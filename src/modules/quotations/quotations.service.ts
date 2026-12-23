import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { todayIso } from '../../common/business-time';
import { discountNeedsSignOff } from '../../common/discount-sign-off';
import {
  DiscountApprovalRequiredError,
  WorkflowTransitionError,
} from '../../common/exceptions';
import type { PaginatedResult } from '../../common/pagination';
import { DEFAULT_WARRANTY_MONTHS } from '../../common/contract-defaults';
import type { QuoteStatus } from '../../database/schema';
import type { AuthenticatedUser } from '../../types/auth.types';
import { D, money } from '../elevator-calc/calc-math';
import { ElevatorCalcService } from '../elevator-calc/elevator-calc.service';
import type {
  CalcInput,
  CalcRequest,
  CalcResult,
  PricingBreakdown,
  TechnicalSpecs,
} from '../elevator-calc/types';
import { usesPassengerTable } from '../elevator-calc/passenger-table';
import { hasMachineRoom } from '../elevator-calc/vehicle-specs';
import { ProjectsService } from '../projects/projects.service';
import { ratePayloadSchemaFor } from '../rates/rate-payloads';
import { RatesService } from '../rates/rates.service';
import type { CreateQuotationDto } from './dto/create-quotation.dto';
import type { PriceQuotationDto } from './dto/price-quotation.dto';
import type {
  CreateQuotationLineDto,
  ReorderQuotationLinesDto,
  UpdateQuotationLineDto,
} from './dto/quotation-line.dto';
import type { UpdateQuotationTermsDto } from './dto/quotation-terms.dto';
import type { QuotationDocumentRow } from './quotation-document.mapper';
import {
  allocateToLines,
  computeDiscount,
  deriveFromGrandTotal,
  quoteTotals,
  sheetGrossEtb,
} from './quote-pricing';
import {
  buildSpecSummary,
  describeFloorPlan,
  paymentTermsMismatchReason,
} from './quote-spec';
import { canTransitionQuoteStatus } from './quote-status';
import {
  QuotationsRepository,
  type QuotationInsert,
  type QuotationLineRecord,
  type QuotationLineValues,
  type QuotationPaymentTermRecord,
  type QuotationRecord,
} from './quotations.repository';

@Injectable()
export class QuotationsService {
  constructor(
    private readonly quotationsRepository: QuotationsRepository,
    private readonly calcService: ElevatorCalcService,
    private readonly projectsService: ProjectsService,
    private readonly ratesService: RatesService,
  ) {}

  list(
    user: AuthenticatedUser,
    options: {
      projectId?: string;
      status?: QuoteStatus;
      page?: string;
      pageSize?: string;
    },
  ): Promise<PaginatedResult<QuotationRecord>> {
    return this.quotationsRepository.list(user.tenantId, options);
  }

  async getById(user: AuthenticatedUser, id: string): Promise<QuotationRecord> {
    const row = await this.quotationsRepository.findById(user.tenantId, id);
    if (!row) {
      throw new NotFoundException('Quotation not found');
    }
    return row;
  }

  async createForProject(
    user: AuthenticatedUser,
    projectId: string,
    dto: CreateQuotationDto,
  ): Promise<QuotationRecord> {
    // Reuses the exported ProjectsService (tenant-scoped, 404s on missing).
    // Deliberately does NOT gate on project status: quoting is allowed from
    // any stage, and the project's stage is advanced to QUOTATION as a
    // consequence of the insert — see QuotationsRepository.create, which does
    // it in the insert's own transaction.
    const project = await this.projectsService.getById(user, projectId);

    const { validUntil, notes, vatApplies = true, ...calcInput } = dto;

    // VAT is a statutory rate, never a client-supplied or hardcoded percent:
    // resolve today's open rate version and do the tax math ourselves in
    // decimal.js off its string payload, so the money never round-trips
    // through a float.
    const rateVersion = await this.ratesService.resolve('VAT', todayIso());
    const vatPayload = ratePayloadSchemaFor('VAT').parse(
      rateVersion.payload,
    ) as { percent: string };
    // An offer without VAT is priced at 0% — the rate version is still
    // recorded, so switching VAT back on knows what it would have been.
    const vatPercent = vatApplies ? D(vatPayload.percent) : D(0);

    // calc's own taxPercent input is unused here — pass 0 as a placeholder
    // and override the tax/total lines below with the VAT computed above,
    // so the persisted snapshot matches the persisted numeric columns.
    const result = await this.calcService.calculateSpecs(user.tenantId, {
      ...calcInput,
      taxPercent: 0,
    });
    // Store what was resolved, not what was typed: a standard passenger
    // lift arrives as shaft + floors and the header must still carry the
    // capacity and speed the technical proposal prints.
    const { taxPercent: _placeholder, ...resolvedInput } = result.input;

    // At the sheet figure when the sheet is VAT-inclusive at this rate;
    // net + VAT × rate otherwise — see sheetGrossEtb.
    const { taxAmountEtb, totalEtb: totalPriceEtb } = unitTotals(
      result.pricing,
      resolvedInput,
      vatPercent.toFixed(2),
    );

    const pricingBreakdown: PricingBreakdown = {
      ...result.pricing,
      taxAmount: taxAmountEtb,
      totalPrice: totalPriceEtb,
    };

    const id = randomUUID();
    return this.quotationsRepository.create(user.tenantId, {
      tenantId: user.tenantId,
      id,
      projectId: project.id,
      customerId: project.customerId,
      quoteNumber: buildQuoteNumber(id),
      status: 'DRAFT',
      warrantyPartsMonths: DEFAULT_WARRANTY_MONTHS,
      version: 1,
      calcInput: resolvedInput,
      technicalSpec: withNotes(result),
      pricingBreakdown,
      rateVersionId: rateVersion.id,
      marginPercent: String(calcInput.marginPercent),
      taxPercent: vatPercent.toFixed(2),
      vatApplies,
      subtotalEtb: result.pricing.totalBeforeMargin,
      marginAmountEtb: result.pricing.marginAmount,
      taxAmountEtb,
      totalPriceEtb,
      validUntil: validUntil ? new Date(validUntil) : null,
      notes: notes ?? null,
      createdByUserId: user.userId,
      statusChangedAt: new Date(),
    });
  }

  /**
   * Row + customer/project display names for document rendering (pdf/docx/
   * xlsx). Allowed regardless of status — including DRAFT — per the task-3
   * brief: no watermark, no gate; flagged there as a product follow-up.
   */
  async getDocumentData(
    user: AuthenticatedUser,
    id: string,
  ): Promise<QuotationDocumentData> {
    const row = await this.quotationsRepository.findByIdForDocument(
      user.tenantId,
      id,
    );
    if (!row) {
      throw new NotFoundException('Quotation not found');
    }
    // Additive: `lines` and `paymentTerms` are new keys alongside everything
    // the existing templates already read, so a renderer that ignores them
    // renders exactly what it rendered before. `listLines` synthesizes the
    // single line a pre-lines quotation implies, so this is never empty.
    const [lines, paymentTerms] = await Promise.all([
      this.quotationsRepository.listLines(user.tenantId, id),
      this.quotationsRepository.listPaymentTerms(user.tenantId, id),
    ]);
    return { ...row, lines, paymentTerms };
  }

  submit(user: AuthenticatedUser, id: string): Promise<QuotationRecord> {
    return this.transition(user, id, 'PENDING_APPROVAL');
  }

  approve(user: AuthenticatedUser, id: string): Promise<QuotationRecord> {
    return this.transition(user, id, 'APPROVED', {
      approvedByUserId: user.userId,
      approvedAt: new Date(),
    });
  }

  reject(
    user: AuthenticatedUser,
    id: string,
    reason: string,
  ): Promise<QuotationRecord> {
    return this.transition(user, id, 'REJECTED', { rejectedReason: reason });
  }

  expire(user: AuthenticatedUser, id: string): Promise<QuotationRecord> {
    return this.transition(user, id, 'EXPIRED');
  }

  // ---------------------------------------------------------------------
  // Line items. One quotation can sell three lifts of two different specs
  // (their page 1 has a "No of Units" column), and each line is priced by
  // its OWN calculator run — the same call the single-spec flow above makes.
  // ---------------------------------------------------------------------

  async listLines(
    user: AuthenticatedUser,
    id: string,
  ): Promise<QuotationLineRecord[]> {
    return this.quotationsRepository.listLines(user.tenantId, id);
  }

  async addLine(
    user: AuthenticatedUser,
    id: string,
    dto: CreateQuotationLineDto,
  ): Promise<QuotationLineRecord> {
    const quote = await this.getById(user, id);
    return this.quotationsRepository.addLine(
      user.tenantId,
      id,
      await this.buildLineValues(user.tenantId, quote.taxPercent, dto),
    );
  }

  /**
   * Patch semantics: the body is merged onto the line's stored `calcInput`
   * and spec fields, and the calculator is re-run off the merged result — so
   * changing the control system does not require restating the capacity, and
   * changing the floor labels re-derives the stops the price uses.
   */
  async updateLine(
    user: AuthenticatedUser,
    id: string,
    lineId: string,
    dto: UpdateQuotationLineDto,
  ): Promise<QuotationLineRecord> {
    const quote = await this.getById(user, id);
    const lines = await this.quotationsRepository.listLines(user.tenantId, id);
    const line = lines.find((candidate) => candidate.id === lineId);
    if (!line) {
      throw new NotFoundException('Quotation line not found');
    }
    const merged = {
      ...(line.calcInput as Record<string, unknown>),
      quantity: line.quantity,
      specSummary: line.specSummary,
      machineRoomLabel: line.machineRoomLabel,
      floorLabels: line.floorLabels,
      floorDisplaySummary: line.floorDisplaySummary,
      doorHeightMm: line.doorHeightMm,
      ropingRatio: line.ropingRatio,
      tractionMachineType: line.tractionMachineType,
      controlSystem: line.controlSystem,
      powerSupply: line.powerSupply,
      lightSupply: line.lightSupply,
      entranceCount: line.entranceCount,
      ...definedOnly(dto),
    } as CreateQuotationLineDto;
    // Figures typed for one product say nothing of another.
    if (dto.productType !== undefined && dto.productType !== line.productType) {
      merged.capacityKgOverride = dto.capacityKgOverride;
      merged.capacityPersonsOverride = dto.capacityPersonsOverride;
      merged.travelHeightMOverride = dto.travelHeightMOverride;
      merged.speedMsOverride = dto.speedMsOverride;
      merged.carWidthMmOverride = dto.carWidthMmOverride;
      merged.carDepthMmOverride = dto.carDepthMmOverride;
      merged.carHeightMmOverride = dto.carHeightMmOverride;
    }
    // The machine room and the partner pick the table (FUJI's, 2026-12-16;
    // the company's for Sword, 2026-12-23), so a change of either can name
    // another lift, and what was typed for the old one goes too.
    const stored = line.calcInput as {
      machineRoomType?: string;
      partner?: string;
    } | null;
    if (
      (dto.machineRoomType !== undefined &&
        dto.machineRoomType !== (stored?.machineRoomType ?? 'MRL')) ||
      (usesPassengerTable(merged.productType) &&
        dto.partner !== undefined &&
        dto.partner !== (stored?.partner ?? 'FUJI'))
    ) {
      merged.capacityKgOverride = dto.capacityKgOverride;
      merged.capacityPersonsOverride = dto.capacityPersonsOverride;
      merged.speedMsOverride = dto.speedMsOverride;
      merged.carWidthMmOverride = dto.carWidthMmOverride;
      merged.carDepthMmOverride = dto.carDepthMmOverride;
      merged.carHeightMmOverride = dto.carHeightMmOverride;
    }
    // A typed travel is also stored as travelHeightM, to print. Merged back
    // as that, a formula or product priced on its rise would price it, and a
    // typed travel is never priced.
    if (
      (line.calcInput as Partial<CalcInput> | null)?.travelHeightMOverride !=
        null &&
      dto.travelHeightM === undefined
    ) {
      merged.travelHeightM = undefined;
    }
    // A typed speed is also stored as speedMs, to print. Merged back as that,
    // a product outside the table would size its motor, rail and pit on it.
    if (
      (line.calcInput as Partial<CalcInput> | null)?.speedMsOverride != null &&
      dto.speedMs === undefined
    ) {
      merged.speedMs = undefined;
    }
    // A description the system wrote follows the lift it describes, so a
    // typed load or head count reaches page 1; one typed by hand stays. Only
    // the stored text can be the system's — the editor sends it back as it
    // found it — never a text this edit brings.
    if (
      (dto.specSummary === undefined || dto.specSummary === line.specSummary) &&
      writtenSummaries(line).includes(line.specSummary)
    ) {
      merged.specSummary = undefined;
    }
    return this.quotationsRepository.updateLine(
      user.tenantId,
      id,
      lineId,
      await this.buildLineValues(user.tenantId, quote.taxPercent, merged),
    );
  }

  async removeLine(
    user: AuthenticatedUser,
    id: string,
    lineId: string,
  ): Promise<QuotationLineRecord[]> {
    return this.quotationsRepository.removeLine(user.tenantId, id, lineId);
  }

  async reorderLines(
    user: AuthenticatedUser,
    id: string,
    dto: ReorderQuotationLinesDto,
  ): Promise<QuotationLineRecord[]> {
    return this.quotationsRepository.reorderLines(
      user.tenantId,
      id,
      dto.lineIds,
    );
  }

  // ---------------------------------------------------------------------
  // Negotiated pricing.
  // ---------------------------------------------------------------------

  /**
   * Switch VAT on or off on a DRAFT offer. The header totals are rebuilt
   * from the lines at the new rate; a price already agreed with the
   * customer is applied again as the same figure, so what the customer
   * pays does not move — only its split into net and VAT does.
   */
  async setVat(
    user: AuthenticatedUser,
    id: string,
    vatApplies: boolean,
  ): Promise<QuotationRecord> {
    const before = await this.getById(user, id);
    const rateVersion = await this.ratesService.resolve('VAT', todayIso());
    const vatPayload = ratePayloadSchemaFor('VAT').parse(
      rateVersion.payload,
    ) as { percent: string };
    const after = await this.quotationsRepository.setVat(user.tenantId, id, {
      vatApplies,
      taxPercent: vatApplies ? D(vatPayload.percent).toFixed(2) : '0.00',
      rateVersionId: rateVersion.id,
    });
    if (before.calculatedTotalEtb !== null) {
      return this.priceFromGrandTotal(user, id, {
        grandTotalEtb: before.totalPriceEtb,
      });
    }
    return after;
  }

  /**
   * Price the quotation BACKWARD from the round figure the customer pays,
   * which is how this client actually sells: their proforma reads
   * 7,835,000.00 where the formula gives 8,521,500.00, and the document's
   * ex-VAT and VAT lines are derived from the total, never the other way
   * round.
   *
   * `marginAmountEtb` is zeroed because the negotiated subtotal IS the
   * selling price and already contains the margin — leaving the calculator's
   * margin on the header would print a document whose Subtotal + Margin +
   * VAT does not equal its Total, which is the exact class of drift this
   * work exists to remove. `marginPercent` is left alone: it is the INPUT
   * the calculator was run with, and it is what makes `calculatedTotalEtb`
   * reproducible.
   */
  async priceFromGrandTotal(
    user: AuthenticatedUser,
    id: string,
    dto: PriceQuotationDto,
  ): Promise<QuotationRecord> {
    const quote = await this.getById(user, id);
    const lines = await this.quotationsRepository.listLines(user.tenantId, id);

    // The CALCULATOR's own list totals, not the lines' current amounts:
    // re-pricing an already-negotiated quotation must measure the discount
    // against the formula, not against last week's negotiation.
    const listTotals = lines.map((line) => listTotalEtb(line));
    // A quotation agreed at exactly the sheet figure is no discount.
    const { totalEtb: calculatedTotalEtb } = quoteTotals(
      lines.map((line, index) => ({
        netEtb: listTotals[index]!,
        grossEtb: sheetGrossEtb(line, quote.taxPercent),
      })),
      quote.taxPercent,
    );

    const { subtotalEtb, taxAmountEtb, totalEtb } = deriveFromGrandTotal(
      dto.grandTotalEtb,
      quote.taxPercent,
    );
    const allocated = allocateToLines(listTotals, subtotalEtb);
    const { discountAmountEtb, discountPercent } = computeDiscount(
      calculatedTotalEtb,
      totalEtb,
    );
    // discount_percent is numeric(5,2): it can hold +/-999.99 and no more.
    // A fat-fingered extra zero on the grand total yields a four-digit
    // premium, which Postgres rejects with 22003 and the exception filter
    // renders as a 500. A price that far from the formula is a typo, not a
    // negotiation, so name it at the boundary and return a 400.
    if (D(discountPercent).abs().greaterThan(999.99)) {
      throw new BadRequestException(
        `Quoted total ${dto.grandTotalEtb} ETB is ${discountPercent}% away from the calculated ${calculatedTotalEtb} ETB. Check the figure — a difference beyond 999.99% is treated as a typo.`,
      );
    }

    return this.quotationsRepository.applyPricing(
      user.tenantId,
      id,
      {
        subtotalEtb,
        marginAmountEtb: '0.00',
        taxAmountEtb,
        totalPriceEtb: totalEtb,
        calculatedTotalEtb,
        discountAmountEtb,
        discountPercent,
      },
      lines.map((line, index) => {
        const lineTotalEtb = allocated[index]!;
        return {
          id: line.id,
          lineTotalEtb,
          // Derived by division, so unit * units can differ from the line
          // total by a cent — which is exactly the rounding the client
          // absorbs when they agree a round grand total (see the
          // `line_total_etb` note in document-lines.ts).
          unitPriceEtb: money(D(lineTotalEtb).div(Math.max(1, line.quantity))),
        };
      }),
    );
  }

  /**
   * Sign the discount off, as yourself. Deliberately not a field on the
   * pricing body: an approver names themselves, they are not named by the
   * person whose discount is being approved.
   */
  async approveDiscount(
    user: AuthenticatedUser,
    id: string,
  ): Promise<QuotationRecord> {
    const quote = await this.getById(user, id);
    if (quote.discountPercent === null) {
      throw new BadRequestException(
        'This quotation has no negotiated discount to approve — price it first.',
      );
    }
    return this.quotationsRepository.setDiscountApprovedBy(
      user.tenantId,
      id,
      user.userId,
    );
  }

  /**
   * NULL threshold — the default — means no approval is required at all and
   * the sales manager just saves. The lookup only happens on a quotation
   * that actually carries a negotiated discount.
   */
  private async assertDiscountApproved(
    user: AuthenticatedUser,
    quote: QuotationRecord,
  ): Promise<void> {
    if (quote.discountPercent === null || quote.discountApprovedByUserId) {
      return;
    }
    const threshold =
      await this.quotationsRepository.getDiscountApprovalThresholdPercent(
        user.tenantId,
      );
    // The same rule the proforma enforces at issue; a premium passes.
    if (
      discountNeedsSignOff(
        quote.discountPercent,
        quote.discountApprovedByUserId,
        threshold,
      )
    ) {
      throw new DiscountApprovalRequiredError(quote.discountPercent, threshold!);
    }
  }

  // ---------------------------------------------------------------------
  // Commercial terms (page 1's prose + the payment schedule).
  // ---------------------------------------------------------------------

  async listPaymentTerms(
    user: AuthenticatedUser,
    id: string,
  ): Promise<QuotationPaymentTermRecord[]> {
    return this.quotationsRepository.listPaymentTerms(user.tenantId, id);
  }

  async updateTerms(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateQuotationTermsDto,
  ): Promise<{
    quotation: QuotationRecord;
    paymentTerms: QuotationPaymentTermRecord[];
  }> {
    const { paymentTerms, ...terms } = dto;
    if (paymentTerms) {
      const mismatch = paymentTermsMismatchReason(paymentTerms);
      if (mismatch) {
        throw new BadRequestException(mismatch);
      }
    }
    const quotation = await this.quotationsRepository.updateTerms(
      user.tenantId,
      id,
      definedOnly(terms),
    );
    const saved = paymentTerms
      ? await this.quotationsRepository.replacePaymentTerms(
          user.tenantId,
          id,
          paymentTerms,
        )
      : await this.quotationsRepository.listPaymentTerms(user.tenantId, id);
    return { quotation, paymentTerms: saved };
  }

  /**
   * One line's calculator run, plus the page-2 spec fields a human types.
   *
   * `stops` is the ONE place the two halves meet: when floor labels are
   * given, their count fills the existing `calcInput.stops`. How stops feed
   * the price is untouched — the frozen formula is called with the same
   * field it has always been called with.
   */
  private async buildLineValues(
    tenantId: string,
    taxPercent: string,
    dto: CreateQuotationLineDto,
  ): Promise<QuotationLineValues> {
    const plan = describeFloorPlan(dto.floorLabels, dto.entranceCount);
    const stops = plan?.stops ?? dto.stops ?? dto.floors;
    if (stops === undefined) {
      throw new BadRequestException(
        'A line needs either stops or floorLabels (the floor count is what fills stops).',
      );
    }

    // The request may be a standard passenger lift (shaft + floors) or every
    // figure typed; the calculator resolves either into a complete input.
    const request: CalcRequest = {
      productType: dto.productType,
      capacityKg: dto.capacityKg,
      stops,
      // The stop count is authoritative: an edit that changes the stops (or
      // the floor labels) re-picks the speed band off the new count, never
      // off the floors stored with the line last time.
      floors: dto.shaftWidthMm !== undefined ? stops : undefined,
      shaftWidthMm: dto.shaftWidthMm,
      shaftDepthMm: dto.shaftDepthMm,
      travelHeightM: dto.travelHeightM,
      speedMs: dto.speedMs,
      partner: dto.partner,
      machineRoomType: dto.machineRoomType,
      doorType: dto.doorType,
      doorWidthMm: dto.doorWidthMm,
      buildingUsage: dto.buildingUsage,
      capacityKgOverride: dto.capacityKgOverride,
      capacityPersonsOverride: dto.capacityPersonsOverride,
      travelHeightMOverride: dto.travelHeightMOverride,
      speedMsOverride: dto.speedMsOverride,
      carWidthMmOverride: dto.carWidthMmOverride,
      carDepthMmOverride: dto.carDepthMmOverride,
      carHeightMmOverride: dto.carHeightMmOverride,
      marginPercent: dto.marginPercent,
      // Same placeholder as createForProject: VAT is the statutory rate
      // already resolved onto the quotation header, applied below in
      // decimal.js so no money round-trips through a float.
      taxPercent: 0,
    };
    const result = await this.calcService.calculateSpecs(tenantId, request);
    const calcInput = result.input;
    const { taxPercent: _unused, ...storedCalcInput } = calcInput;

    // Per unit, by the same rule as the header — see sheetGrossEtb.
    const subtotalWithMargin = D(result.pricing.subtotalWithMargin);
    const unit = unitTotals(result.pricing, storedCalcInput, taxPercent);
    const pricingBreakdown: PricingBreakdown = {
      ...result.pricing,
      taxAmount: unit.taxAmountEtb,
      totalPrice: unit.totalEtb,
    };

    const quantity = dto.quantity ?? 1;

    return {
      productType: dto.productType,
      calcInput: storedCalcInput,
      technicalSpec: withNotes(result),
      pricingBreakdown,
      quantity,
      // List prices. A negotiated grand total overwrites both — see
      // priceFromGrandTotal.
      unitPriceEtb: money(subtotalWithMargin),
      lineTotalEtb: money(subtotalWithMargin.mul(quantity)),
      // `||`, as for the floor display below: an empty box means "write it
      // again from the figures".
      specSummary:
        dto.specSummary ||
        buildSpecSummary({
          productType: dto.productType,
          capacityKg: calcInput.capacityKg,
          capacityPersons: result.technical.capacityPersons,
          speedMs: calcInput.speedMs,
          plan,
        }),
      // An escalator has no machine room, whatever the line carried before.
      machineRoomLabel: hasMachineRoom(dto.productType)
        ? (dto.machineRoomLabel ?? null)
        : null,
      floorLabels: dto.floorLabels ?? null,
      // `||`, not `??`: the editor sends an empty string to mean "go back to
      // the compressed form", and a merged update would otherwise keep the
      // wording typed last time forever.
      floorDisplaySummary:
        dto.floorDisplaySummary || plan?.displaySummary || null,
      doorHeightMm: dto.doorHeightMm ?? null,
      ropingRatio: dto.ropingRatio ?? null,
      tractionMachineType: dto.tractionMachineType ?? null,
      controlSystem: dto.controlSystem ?? null,
      powerSupply: dto.powerSupply ?? null,
      lightSupply: dto.lightSupply ?? null,
      entranceCount: dto.entranceCount ?? null,
    };
  }

  private async transition(
    user: AuthenticatedUser,
    id: string,
    to: QuoteStatus,
    extra: Partial<
      Pick<
        QuotationInsert,
        'approvedByUserId' | 'approvedAt' | 'rejectedReason'
      >
    > = {},
  ): Promise<QuotationRecord> {
    const quote = await this.getById(user, id);
    if (!canTransitionQuoteStatus(quote.status, to)) {
      throw new WorkflowTransitionError(
        `Cannot transition quotation from ${quote.status} to ${to}`,
      );
    }
    if (to === 'PENDING_APPROVAL') {
      await this.assertDiscountApproved(user, quote);
    }
    return this.quotationsRepository.updateStatus(
      user.tenantId,
      id,
      quote.status,
      to,
      extra,
    );
  }
}

// ponytail: non-sequential quote number (year + first 8 hex of the id) — unique
// with no cross-transaction sequence/race. Swap to a per-tenant sequence if
// finance ever needs gap-free numbering.
const buildQuoteNumber = (id: string): string =>
  `QTN-${new Date().getFullYear()}-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

/**
 * Everything the document renderers read, in one shape: the quotation row
 * with its display names (unchanged), plus its lines and payment schedule.
 */
export type QuotationDocumentData = QuotationDocumentRow & {
  lines: QuotationLineRecord[];
  paymentTerms: QuotationPaymentTermRecord[];
};

/**
 * The technical block with the calculator's notes on it, so a stored line
 * keeps what the salesperson was told about the lift (see
 * TechnicalSpecs.notes): the line editor has no calculator screen to show it.
 */
const withNotes = (result: CalcResult): TechnicalSpecs =>
  result.notes.length > 0
    ? { ...result.technical, notes: result.notes }
    : result.technical;

/**
 * The page-1 descriptions the system writes for the line as stored: with its
 * floor plan, and without one — what a quotation started on the create page
 * keeps, its floors being saved after it.
 */
const writtenSummaries = (line: QuotationLineRecord): (string | null)[] => {
  const input = line.calcInput as Partial<CalcInput> | null;
  const lift = {
    productType: line.productType,
    capacityKg: input?.capacityKg,
    capacityPersons: (line.technicalSpec as Partial<TechnicalSpecs> | null)
      ?.capacityPersons,
    speedMs: input?.speedMs,
  };
  return [
    buildSpecSummary({
      ...lift,
      plan: describeFloorPlan(line.floorLabels, line.entranceCount),
    }),
    buildSpecSummary(lift),
  ];
};

/**
 * One unit of a calculated lift at `vatPercent`: the sheet figure when the
 * price list is VAT-inclusive at that rate, net + VAT × rate otherwise. The
 * header (createForProject) and each line (buildLineValues) both price
 * through this, so the two cannot drift apart.
 */
const unitTotals = (
  pricing: PricingBreakdown,
  calcInput: unknown,
  vatPercent: string,
): ReturnType<typeof quoteTotals> =>
  quoteTotals(
    [
      {
        netEtb: pricing.subtotalWithMargin,
        grossEtb: sheetGrossEtb(
          { pricingBreakdown: pricing, calcInput, quantity: 1 },
          vatPercent,
        ),
      },
    ],
    vatPercent,
  );

/**
 * A PATCH body must not blank what it does not mention. TypeScript class
 * fields are defined-as-undefined under this tsconfig, so an absent optional
 * property is present-and-undefined on the DTO instance and would spread
 * over a stored value.
 */
const definedOnly = <T extends object>(source: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined),
  ) as Partial<T>;

/**
 * What the CALCULATOR says a line is worth, ex-VAT — the basis both the
 * discount and the pro-rata allocation are measured against, so neither
 * drifts when a quotation is re-priced. Falls back to the stored line total
 * for a hand-entered line no calculator run produced.
 */
const listTotalEtb = (line: QuotationLineRecord): string => {
  const breakdown = line.pricingBreakdown as {
    subtotalWithMargin?: string;
  } | null;
  return breakdown?.subtotalWithMargin
    ? money(D(breakdown.subtotalWithMargin).mul(line.quantity))
    : (line.lineTotalEtb ?? '0.00');
};
