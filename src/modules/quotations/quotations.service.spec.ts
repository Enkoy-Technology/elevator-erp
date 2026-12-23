import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';

import {
  DiscountApprovalRequiredError,
  WorkflowTransitionError,
} from '../../common/exceptions';
import { DEFAULT_PRICING_FORMULA } from '../../common/formula';
import type { AuthenticatedUser } from '../../types/auth.types';
import { ElevatorCalcService } from '../elevator-calc/elevator-calc.service';
import { DEFAULT_PRODUCT_TYPES } from '../elevator-calc/product-types.repository';
import type { CalcResult } from '../elevator-calc/types';
import type { QuotationRecord } from './quotations.repository';
import { QuotationsService } from './quotations.service';

describe('QuotationsService', () => {
  const user: AuthenticatedUser = {
    userId: '11111111-1111-1111-1111-111111111111',
    tenantId: '22222222-2222-2222-2222-222222222222',
    role: 'SALES_MANAGER',
  };

  const project = {
    id: '55555555-5555-5555-5555-555555555555',
    customerId: '66666666-6666-6666-6666-666666666666',
  };

  const draft: QuotationRecord = {
    tenantId: user.tenantId,
    id: '44444444-4444-4444-4444-444444444444',
    projectId: project.id,
    customerId: project.customerId,
    quoteNumber: 'QTN-2026-ABCD1234',
    status: 'DRAFT',
    version: 1,
    calcInput: {},
    technicalSpec: {},
    pricingBreakdown: {},
    rateVersionId: '77777777-7777-7777-7777-777777777777',
    marginPercent: '25.00',
    taxPercent: '15.00',
    vatApplies: true,
    subtotalEtb: '100.00',
    marginAmountEtb: '25.00',
    taxAmountEtb: '18.75',
    totalPriceEtb: '143.75',
    calculatedTotalEtb: null,
    discountAmountEtb: null,
    discountPercent: null,
    discountApprovedByUserId: null,
    referenceCode: null,
    salesName: null,
    deliveryDays: null,
    warrantyPartsMonths: null,
    warrantyFreeServiceMonths: null,
    validityDays: null,
    validUntil: null,
    notes: null,
    approvedByUserId: null,
    approvedAt: null,
    rejectedReason: null,
    statusChangedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdByUserId: user.userId,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
  };

  const repo = {
    list: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    updateStatus: jest.fn(),
    listLines: jest.fn(),
    addLine: jest.fn(),
    updateLine: jest.fn(),
    removeLine: jest.fn(),
    reorderLines: jest.fn(),
    applyPricing: jest.fn(),
    setDiscountApprovedBy: jest.fn(),
    getDiscountApprovalThresholdPercent: jest.fn(),
    updateTerms: jest.fn(),
    listPaymentTerms: jest.fn(),
    replacePaymentTerms: jest.fn(),
  };
  const calc = { calculateSpecs: jest.fn() };
  const projectsService = { getById: jest.fn() };
  const rates = { resolve: jest.fn() };

  const service = new QuotationsService(
    repo as never,
    calc as never,
    projectsService as never,
    rates as never,
  );

  beforeEach(() => jest.clearAllMocks());

  describe('createForProject', () => {
    const calcResult: CalcResult = {
      input: {
        productType: 'PASSENGER',
        capacityKg: 1000,
        stops: 12,
        travelHeightM: 45,
        speedMs: 1.6,
        machineRoomType: 'MRL',
        doorType: 'CENTER_OPEN',
        doorWidthMm: 900,
        buildingUsage: 'COMMERCIAL',
        marginPercent: 25,
        taxPercent: 0,
      },
      notes: [],
      formula: { text: '', working: '' },
      technical: { capacityPersons: 13 } as CalcResult['technical'],
      pricing: {
        // PASSENGER, 5 stops (floors to 0), 1000 kg: 7,000,000 + 370,000
        basePrice: '7000000.00',
        stopsAdjustment: '0.00',
        capacityAdjustment: '370000.00',
        totalBeforeMargin: '7370000.00',
        marginAmount: '1842500.00',
        subtotalWithMargin: '9212500.00',
        // Placeholders from calc's own (unused, taxPercent=0) math — the
        // service must overwrite these with the VAT-resolved figures.
        taxAmount: '0.00',
        totalPrice: '9212500.00',
      },
    };

    const dto = {
      productType: 'PASSENGER',
      capacityKg: 1000,
      stops: 5,
      travelHeightM: 15,
      speedMs: 1.6,
      machineRoomType: 'MRL',
      doorType: 'CENTER_OPEN',
      doorWidthMm: 900,
      buildingUsage: 'COMMERCIAL',
      marginPercent: 25,
    } as never;

    beforeEach(() => {
      projectsService.getById.mockResolvedValue(project);
      calc.calculateSpecs.mockReturnValue(calcResult);
      rates.resolve.mockResolvedValue({
        id: '77777777-7777-7777-7777-777777777777',
        kind: 'VAT',
        validFrom: '2024-08-21',
        validTo: null,
        payload: { percent: '15' },
      });
      repo.create.mockResolvedValue(draft);
    });

    it('resolves VAT from RatesService (never a client-supplied or hardcoded percent) and stores the rate version', async () => {
      await service.createForProject(user, project.id, dto);

      expect(rates.resolve).toHaveBeenCalledWith(
        'VAT',
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      );
      const [, values] = repo.create.mock.calls[0]!;
      expect(values.rateVersionId).toBe('77777777-7777-7777-7777-777777777777');
    });

    it("computes tax/total off the resolved VAT percent with decimal.js, not calc's placeholder", async () => {
      await service.createForProject(user, project.id, dto);

      const [, values] = repo.create.mock.calls[0]!;
      // 9,212,500.00 * 15% = 1,381,875.00; total = 10,594,375.00
      expect(values.taxAmountEtb).toBe('1381875.00');
      expect(values.totalPriceEtb).toBe('10594375.00');
      expect(values.taxPercent).toBe('15.00');
      expect(values.pricingBreakdown.taxAmount).toBe('1381875.00');
      expect(values.pricingBreakdown.totalPrice).toBe('10594375.00');
    });

    it('never passes the client a way to set taxPercent — calc is called with a 0 placeholder', async () => {
      await service.createForProject(user, project.id, dto);
      expect(calc.calculateSpecs).toHaveBeenCalledWith(
        user.tenantId,
        expect.objectContaining({ taxPercent: 0 }),
      );
    });

    it('creates the quotation as DRAFT under the calling project/customer', async () => {
      const result = await service.createForProject(user, project.id, dto);
      expect(result).toEqual(draft);
      const [tenantId, values] = repo.create.mock.calls[0]!;
      expect(tenantId).toBe(user.tenantId);
      expect(values.status).toBe('DRAFT');
      expect(values.projectId).toBe(project.id);
      expect(values.customerId).toBe(project.customerId);
    });
  });

  describe('transitions', () => {
    it('submits a DRAFT quote to PENDING_APPROVAL', async () => {
      repo.findById.mockResolvedValue(draft);
      repo.updateStatus.mockResolvedValue({
        ...draft,
        status: 'PENDING_APPROVAL',
      });
      await expect(service.submit(user, draft.id)).resolves.toMatchObject({
        status: 'PENDING_APPROVAL',
      });
      expect(repo.updateStatus).toHaveBeenCalledWith(
        user.tenantId,
        draft.id,
        'DRAFT',
        'PENDING_APPROVAL',
        {},
      );
    });

    it('approves a PENDING_APPROVAL quote and stamps approvedByUserId', async () => {
      const pending = { ...draft, status: 'PENDING_APPROVAL' as const };
      repo.findById.mockResolvedValue(pending);
      repo.updateStatus.mockResolvedValue({ ...pending, status: 'APPROVED' });
      await expect(service.approve(user, draft.id)).resolves.toMatchObject({
        status: 'APPROVED',
      });
      expect(repo.updateStatus).toHaveBeenCalledWith(
        user.tenantId,
        draft.id,
        'PENDING_APPROVAL',
        'APPROVED',
        expect.objectContaining({ approvedByUserId: user.userId }),
      );
    });

    it('rejects skipping submission (DRAFT → APPROVED)', async () => {
      repo.findById.mockResolvedValue(draft);
      await expect(service.approve(user, draft.id)).rejects.toBeInstanceOf(
        WorkflowTransitionError,
      );
      expect(repo.updateStatus).not.toHaveBeenCalled();
    });

    it('rejects a PENDING_APPROVAL quote with a reason', async () => {
      const pending = { ...draft, status: 'PENDING_APPROVAL' as const };
      repo.findById.mockResolvedValue(pending);
      repo.updateStatus.mockResolvedValue({
        ...pending,
        status: 'REJECTED',
        rejectedReason: 'Too expensive',
      });
      await expect(
        service.reject(user, draft.id, 'Too expensive'),
      ).resolves.toMatchObject({ status: 'REJECTED' });
      expect(repo.updateStatus).toHaveBeenCalledWith(
        user.tenantId,
        draft.id,
        'PENDING_APPROVAL',
        'REJECTED',
        { rejectedReason: 'Too expensive' },
      );
    });

    it('expires a DRAFT quote', async () => {
      repo.findById.mockResolvedValue(draft);
      repo.updateStatus.mockResolvedValue({ ...draft, status: 'EXPIRED' });
      await expect(service.expire(user, draft.id)).resolves.toMatchObject({
        status: 'EXPIRED',
      });
    });

    it('cannot resurrect a REJECTED quote', async () => {
      repo.findById.mockResolvedValue({
        ...draft,
        status: 'REJECTED' as const,
      });
      await expect(service.approve(user, draft.id)).rejects.toBeInstanceOf(
        WorkflowTransitionError,
      );
    });

    it('propagates a 409 WorkflowTransitionError from a concurrent CAS conflict', async () => {
      // The repository does the actual compare-and-swap; simulate someone
      // else moving the row between our read and our write.
      repo.findById.mockResolvedValue(draft);
      repo.updateStatus.mockRejectedValue(
        new WorkflowTransitionError(
          'Quotation status changed concurrently — reload and retry',
        ),
      );
      await expect(service.submit(user, draft.id)).rejects.toBeInstanceOf(
        WorkflowTransitionError,
      );
    });

    it('throws NotFoundException for a missing quote', async () => {
      repo.findById.mockResolvedValue(null);
      await expect(service.submit(user, draft.id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  // -------------------------------------------------------------------------
  // Line items, negotiated pricing, discount sign-off, commercial terms.
  // -------------------------------------------------------------------------

  /** A priced line as the calculator left it: ex-VAT selling price per unit. */
  const line = (
    id: string,
    subtotalWithMargin: string,
    quantity = 1,
  ): Record<string, unknown> => ({
    id,
    quotationId: draft.id,
    sequence: 1,
    quantity,
    productType: 'PASSENGER',
    calcInput: { productType: 'PASSENGER', stops: 13 },
    technicalSpec: {},
    pricingBreakdown: { subtotalWithMargin },
    unitPriceEtb: subtotalWithMargin,
    lineTotalEtb: subtotalWithMargin,
  });

  describe('priceFromGrandTotal', () => {
    beforeEach(() => {
      repo.findById.mockResolvedValue(draft);
      repo.applyPricing.mockImplementation(async () => draft);
    });

    it("reproduces the client's real proforma to the cent from the round total they typed", async () => {
      // Formula: 7,410,000.00 ex-VAT -> 8,521,500.00 incl VAT.
      // Agreed with the customer: 7,835,000.00.
      repo.listLines.mockResolvedValue([line('L1', '7410000.00')]);

      await service.priceFromGrandTotal(user, draft.id, {
        grandTotalEtb: '7835000.00',
      });

      const [, , header, amounts] = repo.applyPricing.mock.calls[0]!;
      expect(header).toMatchObject({
        subtotalEtb: '6813043.48',
        taxAmountEtb: '1021956.52',
        totalPriceEtb: '7835000.00',
        calculatedTotalEtb: '8521500.00',
        discountAmountEtb: '686500.00',
        discountPercent: '8.06',
      });
      expect(amounts).toEqual([
        { id: 'L1', lineTotalEtb: '6813043.48', unitPriceEtb: '6813043.48' },
      ]);
    });

    it("the header's subtotal is exactly the sum of its lines' totals", async () => {
      repo.listLines.mockResolvedValue([
        line('L1', '7410000.00'),
        line('L2', '3000000.00', 2),
        line('L3', '1234567.89'),
      ]);

      await service.priceFromGrandTotal(user, draft.id, {
        grandTotalEtb: '7835000.00',
      });

      const call = repo.applyPricing.mock.calls[0]!;
      const header = call[2] as Record<string, string>;
      const amounts = call[3] as { lineTotalEtb: string }[];
      const summed = amounts.reduce(
        (sum, amount) => sum.plus(new Decimal(amount.lineTotalEtb)),
        new Decimal(0),
      );
      expect(summed.toFixed(2)).toBe(header.subtotalEtb);
      // ...and the document still balances around it.
      expect(
        new Decimal(header.subtotalEtb!).plus(header.taxAmountEtb!).toFixed(2),
      ).toBe(header.totalPriceEtb);
    });

    it('zeroes the margin amount, because the negotiated subtotal already contains it', async () => {
      repo.listLines.mockResolvedValue([line('L1', '7410000.00')]);
      await service.priceFromGrandTotal(user, draft.id, {
        grandTotalEtb: '7835000.00',
      });
      const [, , header] = repo.applyPricing.mock.calls[0]!;
      expect(header.marginAmountEtb).toBe('0.00');
    });

    it("measures the discount against the CALCULATOR, not against last week's negotiation", async () => {
      // A line already priced down once: its stored amounts are negotiated,
      // its pricingBreakdown is still the formula's.
      const alreadyPriced = {
        ...line('L1', '7410000.00'),
        unitPriceEtb: '6813043.48',
        lineTotalEtb: '6813043.48',
      };
      repo.listLines.mockResolvedValue([alreadyPriced]);

      await service.priceFromGrandTotal(user, draft.id, {
        grandTotalEtb: '7835000.00',
      });

      const [, , header] = repo.applyPricing.mock.calls[0]!;
      expect(header.calculatedTotalEtb).toBe('8521500.00');
      expect(header.discountPercent).toBe('8.06');
    });

    it('records a premium as a negative discount rather than clamping it', async () => {
      repo.listLines.mockResolvedValue([line('L1', '1000000.00')]);
      await service.priceFromGrandTotal(user, draft.id, {
        grandTotalEtb: '1265000.00',
      });
      const [, , header] = repo.applyPricing.mock.calls[0]!;
      // 1,000,000 * 1.15 = 1,150,000 calculated; quoted 1,265,000.
      expect(header.discountAmountEtb).toBe('-115000.00');
      expect(header.discountPercent).toBe('-10.00');
    });
  });

  describe('discount approval', () => {
    const discounted: QuotationRecord = {
      ...draft,
      calculatedTotalEtb: '8521500.00',
      discountAmountEtb: '686500.00',
      discountPercent: '8.06',
    };

    it('never even asks for the threshold when nothing was negotiated', async () => {
      repo.findById.mockResolvedValue(draft);
      repo.updateStatus.mockResolvedValue({
        ...draft,
        status: 'PENDING_APPROVAL',
      });
      await service.submit(user, draft.id);
      expect(repo.getDiscountApprovalThresholdPercent).not.toHaveBeenCalled();
    });

    it('lets a discounted quote through untouched when the tenant set no threshold — the default', async () => {
      repo.findById.mockResolvedValue(discounted);
      repo.getDiscountApprovalThresholdPercent.mockResolvedValue(null);
      repo.updateStatus.mockResolvedValue({
        ...discounted,
        status: 'PENDING_APPROVAL',
      });
      await expect(service.submit(user, draft.id)).resolves.toMatchObject({
        status: 'PENDING_APPROVAL',
      });
    });

    it('blocks submission when the discount is over the threshold and nobody signed it off', async () => {
      repo.findById.mockResolvedValue(discounted);
      repo.getDiscountApprovalThresholdPercent.mockResolvedValue('5.00');
      await expect(service.submit(user, draft.id)).rejects.toBeInstanceOf(
        DiscountApprovalRequiredError,
      );
      expect(repo.updateStatus).not.toHaveBeenCalled();
    });

    it('lets it through once someone has signed it off', async () => {
      repo.findById.mockResolvedValue({
        ...discounted,
        discountApprovedByUserId: '99999999-9999-9999-9999-999999999999',
      });
      repo.getDiscountApprovalThresholdPercent.mockResolvedValue('5.00');
      repo.updateStatus.mockResolvedValue({
        ...discounted,
        status: 'PENDING_APPROVAL',
      });
      await expect(service.submit(user, draft.id)).resolves.toMatchObject({
        status: 'PENDING_APPROVAL',
      });
    });

    it('leaves a discount at or under the threshold alone', async () => {
      repo.findById.mockResolvedValue({
        ...discounted,
        discountPercent: '5.00',
      });
      repo.getDiscountApprovalThresholdPercent.mockResolvedValue('5.00');
      repo.updateStatus.mockResolvedValue({
        ...discounted,
        status: 'PENDING_APPROVAL',
      });
      await expect(service.submit(user, draft.id)).resolves.toBeDefined();
    });

    it('never blocks a PREMIUM — a negative discount is a quote above the formula', async () => {
      repo.findById.mockResolvedValue({
        ...discounted,
        discountPercent: '-10.00',
      });
      repo.getDiscountApprovalThresholdPercent.mockResolvedValue('5.00');
      repo.updateStatus.mockResolvedValue({
        ...discounted,
        status: 'PENDING_APPROVAL',
      });
      await expect(service.submit(user, draft.id)).resolves.toBeDefined();
    });

    it('does not gate EXPIRED behind an unapproved discount — an offer lapses regardless', async () => {
      repo.findById.mockResolvedValue(discounted);
      repo.getDiscountApprovalThresholdPercent.mockResolvedValue('5.00');
      repo.updateStatus.mockResolvedValue({ ...discounted, status: 'EXPIRED' });
      await expect(service.expire(user, draft.id)).resolves.toMatchObject({
        status: 'EXPIRED',
      });
    });

    it('stamps the approver as the caller, never as whoever the body names', async () => {
      repo.findById.mockResolvedValue(discounted);
      repo.setDiscountApprovedBy.mockResolvedValue(discounted);
      await service.approveDiscount(user, draft.id);
      expect(repo.setDiscountApprovedBy).toHaveBeenCalledWith(
        user.tenantId,
        draft.id,
        user.userId,
      );
    });

    it('refuses to approve a discount that does not exist yet', async () => {
      repo.findById.mockResolvedValue(draft);
      await expect(
        service.approveDiscount(user, draft.id),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('commercial terms', () => {
    beforeEach(() => {
      repo.updateTerms.mockResolvedValue(draft);
      repo.replacePaymentTerms.mockResolvedValue([]);
      repo.listPaymentTerms.mockResolvedValue([]);
    });

    it('rejects a payment schedule that totals 95% and writes nothing', async () => {
      await expect(
        service.updateTerms(user, draft.id, {
          paymentTerms: [
            { label: 'On signing', percent: '50.00' },
            { label: 'On shipping documents', percent: '30.00' },
            { label: 'On delivery', percent: '10.00' },
            { label: 'After commissioning', percent: '5.00' },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.replacePaymentTerms).not.toHaveBeenCalled();
      expect(repo.updateTerms).not.toHaveBeenCalled();
    });

    it("saves the client's 50/30/10/10 schedule alongside the prose", async () => {
      await service.updateTerms(user, draft.id, {
        referenceCode: 'Rodas FUJIHD-E02',
        salesName: 'KALKIDAN AND MIKA',
        deliveryDays: 150,
        warrantyPartsMonths: 60,
        warrantyFreeServiceMonths: 12,
        validityDays: 5,
        paymentTerms: [
          { label: 'On signing', percent: '50.00' },
          { label: 'On shipping documents', percent: '30.00' },
          { label: 'On delivery', percent: '10.00' },
          { label: 'After commissioning', percent: '10.00' },
        ],
      });

      expect(repo.updateTerms).toHaveBeenCalledWith(user.tenantId, draft.id, {
        referenceCode: 'Rodas FUJIHD-E02',
        salesName: 'KALKIDAN AND MIKA',
        deliveryDays: 150,
        warrantyPartsMonths: 60,
        warrantyFreeServiceMonths: 12,
        validityDays: 5,
      });
      expect(repo.replacePaymentTerms.mock.calls[0]![2]).toHaveLength(4);
    });

    it('a patch that mentions one field does not blank the others', async () => {
      await service.updateTerms(user, draft.id, {
        deliveryDays: 120,
        referenceCode: undefined,
        salesName: undefined,
      });
      expect(repo.updateTerms).toHaveBeenCalledWith(user.tenantId, draft.id, {
        deliveryDays: 120,
      });
    });

    it('writes an explicit null sales name through, to clear it', async () => {
      await service.updateTerms(user, draft.id, { salesName: null });
      expect(repo.updateTerms).toHaveBeenCalledWith(user.tenantId, draft.id, {
        salesName: null,
      });
    });

    it('writes the special notes that print on page 1, empty to clear', async () => {
      await service.updateTerms(user, draft.id, {
        notes: 'Access Card, Music In The Cabin, LED Display in the lobby',
      });
      expect(repo.updateTerms).toHaveBeenCalledWith(user.tenantId, draft.id, {
        notes: 'Access Card, Music In The Cabin, LED Display in the lobby',
      });

      await service.updateTerms(user, draft.id, { notes: '' });
      expect(repo.updateTerms).toHaveBeenLastCalledWith(
        user.tenantId,
        draft.id,
        { notes: '' },
      );
    });

    it('leaves an untouched schedule alone rather than clearing it', async () => {
      await service.updateTerms(user, draft.id, { deliveryDays: 120 });
      expect(repo.replacePaymentTerms).not.toHaveBeenCalled();
    });
  });

  describe('addLine', () => {
    const calcResultForLine: CalcResult = {
      input: {
        productType: 'PASSENGER',
        capacityKg: 800,
        stops: 13,
        travelHeightM: 39,
        speedMs: 1.5,
        machineRoomType: 'MR',
        doorType: 'CENTER_OPEN',
        doorWidthMm: 900,
        buildingUsage: 'COMMERCIAL',
        marginPercent: 0,
        taxPercent: 0,
      },
      notes: [],
      formula: { text: '', working: '' },
      technical: { capacityPersons: 10 } as CalcResult['technical'],
      pricing: {
        basePrice: '7000000.00',
        stopsAdjustment: '240000.00',
        capacityAdjustment: '170000.00',
        totalBeforeMargin: '7410000.00',
        marginAmount: '0.00',
        subtotalWithMargin: '7410000.00',
        taxAmount: '0.00',
        totalPrice: '7410000.00',
      },
    };

    const lineDto = {
      productType: 'PASSENGER',
      capacityKg: 800,
      travelHeightM: 39,
      speedMs: 1.5,
      machineRoomType: 'MR',
      doorType: 'CENTER_OPEN',
      doorWidthMm: 900,
      buildingUsage: 'COMMERCIAL',
      marginPercent: 0,
      floorLabels: 'B,G,M,1,2,3,4,5,6,7,8,9,10',
      entranceCount: 1,
    } satisfies Record<string, unknown>;

    beforeEach(() => {
      repo.findById.mockResolvedValue(draft);
      calc.calculateSpecs.mockReturnValue(calcResultForLine);
      repo.addLine.mockImplementation(async () => ({}));
    });

    it("fills the frozen formula's stops from the floor labels", async () => {
      await service.addLine(user, draft.id, lineDto as never);
      expect(calc.calculateSpecs).toHaveBeenCalledWith(
        user.tenantId,
        expect.objectContaining({ stops: 13, taxPercent: 0 }),
      );
    });

    it('re-picks a standard lift off the new stop count, not the floors stored last time', async () => {
      repo.listLines.mockResolvedValue([
        {
          id: 'line-1',
          quantity: 1,
          calcInput: {
            ...calcResultForLine.input,
            shaftWidthMm: 1835,
            shaftDepthMm: 1750,
            floors: 8,
            stops: 8,
          },
        },
      ]);
      repo.updateLine.mockImplementation(async () => ({}));
      await service.updateLine(user, draft.id, 'line-1', { stops: 13 });
      expect(calc.calculateSpecs).toHaveBeenLastCalledWith(
        user.tenantId,
        expect.objectContaining({ shaftWidthMm: 1835, stops: 13, floors: 13 }),
      );
    });

    describe('a line edited after its travel was stored', () => {
      const stored = (extra: Record<string, unknown> = {}) => {
        repo.listLines.mockResolvedValue([
          {
            id: 'line-1',
            quantity: 1,
            calcInput: {
              ...calcResultForLine.input,
              shaftWidthMm: 1835,
              shaftDepthMm: 1750,
              floors: 8,
              stops: 8,
              travelHeightM: 28,
              ...extra,
            },
          },
        ]);
        repo.updateLine.mockImplementation(async () => ({}));
      };

      it('follows the floors when nobody typed the stored travel', async () => {
        stored();
        await service.updateLine(user, draft.id, 'line-1', { stops: 13 });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        expect(request.travelHeightMOverride).toBeUndefined();
      });

      it('keeps a typed travel through an edit that does not touch it', async () => {
        stored({ travelHeightMOverride: 30 });
        await service.updateLine(user, draft.id, 'line-1', { stops: 13 });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        expect(request.travelHeightMOverride).toBe(30);
      });

      it('never hands a typed travel back as a rise, or a rise-priced product would price it', async () => {
        stored({ travelHeightM: 30, travelHeightMOverride: 30 });
        await service.updateLine(user, draft.id, 'line-1', { quantity: 2 });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        expect(request.travelHeightM).toBeUndefined();
      });

      it('keeps a rise sent with the edit, and a stored figure nobody typed', async () => {
        stored({ travelHeightM: 30, travelHeightMOverride: 30 });
        await service.updateLine(user, draft.id, 'line-1', {
          travelHeightM: 10,
        });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1].travelHeightM).toBe(10);
        stored({ travelHeightM: 28 });
        await service.updateLine(user, draft.id, 'line-1', { quantity: 2 });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1].travelHeightM).toBe(28);
      });

      it('drops a typed travel when the product changes', async () => {
        stored({ travelHeightMOverride: 30 });
        await service.updateLine(user, draft.id, 'line-1', {
          productType: 'CAR_LIFT',
        });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        expect(request.travelHeightMOverride).toBeUndefined();
      });

      const TYPED = {
        speedMsOverride: 1.6,
        carWidthMmOverride: 1200,
        carDepthMmOverride: 1500,
        carHeightMmOverride: 2300,
      };

      it('keeps a typed speed and car through an edit that does not touch them', async () => {
        stored(TYPED);
        await service.updateLine(user, draft.id, 'line-1', { stops: 13 });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1]).toMatchObject(TYPED);
      });

      it('drops a typed speed and car when the product changes', async () => {
        stored(TYPED);
        await service.updateLine(user, draft.id, 'line-1', {
          productType: 'CAR_LIFT',
        });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        for (const key of Object.keys(TYPED) as (keyof typeof TYPED)[]) {
          expect(request[key]).toBeUndefined();
        }
      });

      it('drops a typed speed and car when the machine room changes, since it picks the FUJI table', async () => {
        stored({ ...TYPED, machineRoomType: 'MRL' });
        await service.updateLine(user, draft.id, 'line-1', {
          machineRoomType: 'MR',
        });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        for (const key of Object.keys(TYPED) as (keyof typeof TYPED)[]) {
          expect(request[key]).toBeUndefined();
        }
        stored({ ...TYPED, machineRoomType: 'MRL' });
        await service.updateLine(user, draft.id, 'line-1', {
          machineRoomType: 'MRL',
        });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1]).toMatchObject(TYPED);
      });

      it('passes the partner on, and drops typed figures when it changes', async () => {
        stored({ ...TYPED, partner: 'FUJI' });
        await service.updateLine(user, draft.id, 'line-1', { partner: 'SWORD' });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        expect(request.partner).toBe('SWORD');
        for (const key of Object.keys(TYPED) as (keyof typeof TYPED)[]) {
          expect(request[key]).toBeUndefined();
        }
        stored({ ...TYPED, partner: 'SWORD' });
        await service.updateLine(user, draft.id, 'line-1', { stops: 13 });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1]).toMatchObject({
          ...TYPED,
          partner: 'SWORD',
        });
      });

      it('does not hand a typed speed to the next product as its real one', async () => {
        stored({ ...TYPED, speedMs: 1.6 });
        await service.updateLine(user, draft.id, 'line-1', {
          productType: 'SERVICE_LIFT',
        });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1].speedMs).toBeUndefined();
      });

      it('keeps a speed nobody typed, and one the edit states itself', async () => {
        stored({ speedMs: 1.5 });
        await service.updateLine(user, draft.id, 'line-1', {
          productType: 'SERVICE_LIFT',
        });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1].speedMs).toBe(1.5);
        stored({ ...TYPED, speedMs: 1.6 });
        await service.updateLine(user, draft.id, 'line-1', {
          productType: 'SERVICE_LIFT',
          speedMs: 1,
        });
        expect(calc.calculateSpecs.mock.calls.at(-1)![1].speedMs).toBe(1);
      });

      it('lets go of a typed speed and car cleared with null', async () => {
        stored(TYPED);
        const cleared = {
          speedMsOverride: null,
          carWidthMmOverride: null,
          carDepthMmOverride: null,
          carHeightMmOverride: null,
        };
        await service.updateLine(user, draft.id, 'line-1', cleared);
        expect(calc.calculateSpecs.mock.calls.at(-1)![1]).toMatchObject(cleared);
      });

      it('lets go of a typed travel cleared with null', async () => {
        stored({ travelHeightMOverride: 30 });
        await service.updateLine(user, draft.id, 'line-1', {
          travelHeightMOverride: null,
        });
        const [, request] = calc.calculateSpecs.mock.calls.at(-1)!;
        expect(request.travelHeightMOverride).toBeNull();
      });
    });

    it('derives the page-1 cell and the compressed floor summary', async () => {
      await service.addLine(user, draft.id, lineDto as never);
      const [, , values] = repo.addLine.mock.calls[0]!;
      expect(values.specSummary).toBe(
        '800KG -10persons / Speed 1.5m/s / B+G+M+10 / 13 floors/13 doors',
      );
      expect(values.floorDisplaySummary).toBe('B+G+M+10');
    });

    it('takes an empty floor display as "print the compressed form again"', async () => {
      repo.listLines.mockResolvedValue([
        {
          id: 'line-1',
          quantity: 1,
          calcInput: calcResultForLine.input,
          floorLabels: 'B,G,M,1,2,3,4,5,6,7,8,9,10',
          floorDisplaySummary: 'BF,GF,MF,1F,2F,3F,4F,5F,6F,7F,8F,9F,10F',
        },
      ]);
      repo.updateLine.mockImplementation(async () => ({}));
      await service.updateLine(user, draft.id, 'line-1', {
        floorDisplaySummary: '',
      });
      const [, , , values] = repo.updateLine.mock.calls[0]!;
      expect(values.floorDisplaySummary).toBe('B+G+M+10');
    });

    it("prices the line's own VAT off the quotation's resolved rate, in decimal", async () => {
      await service.addLine(user, draft.id, lineDto as never);
      const [, , values] = repo.addLine.mock.calls[0]!;
      expect(values.pricingBreakdown.taxAmount).toBe('1111500.00');
      expect(values.pricingBreakdown.totalPrice).toBe('8521500.00');
      expect(values.lineTotalEtb).toBe('7410000.00');
    });

    it('multiplies the line total by the number of units', async () => {
      await service.addLine(user, draft.id, {
        ...lineDto,
        quantity: 3,
      } as never);
      const [, , values] = repo.addLine.mock.calls[0]!;
      expect(values.unitPriceEtb).toBe('7410000.00');
      expect(values.lineTotalEtb).toBe('22230000.00');
    });

    it('refuses a line that states neither stops nor floor labels', async () => {
      const { floorLabels: _drop, ...noFloors } = lineDto;
      await expect(
        service.addLine(user, draft.id, noFloors as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts an explicit stop count when there is no floor plan', async () => {
      const { floorLabels: _drop, ...noFloors } = lineDto;
      await service.addLine(user, draft.id, {
        ...noFloors,
        stops: 6,
      } as never);
      expect(calc.calculateSpecs).toHaveBeenCalledWith(
        user.tenantId,
        expect.objectContaining({ stops: 6 }),
      );
    });
  });

  // The demo tenant's sheet is VAT-inclusive (price_list_vat_percent 15.00);
  // these run the real calculator so the figures are the sheet's own.
  describe('a VAT-inclusive price sheet', () => {
    const settings = {
      formula: DEFAULT_PRICING_FORMULA,
      priceListVatPercent: '15.00' as string | null,
    };
    const realCalc = new ElevatorCalcService({
      findByCode: async (_tenantId: string, code: string) => {
        const row = DEFAULT_PRODUCT_TYPES.find((p) => p.code === code);
        return row ? { ...row, tenantId: user.tenantId, id: code } : null;
      },
      pricingSettings: async () => settings,
    } as never);
    const sheetService = new QuotationsService(
      repo as never,
      realCalc,
      projectsService as never,
      rates as never,
    );

    /** Passenger, typed in full (the classic path): 800 kg, 15 stops is 7,570,000 on the sheet. */
    const passenger = (overrides: Record<string, unknown> = {}) =>
      ({
        productType: 'PASSENGER',
        capacityKg: 800,
        stops: 15,
        speedMs: 1.6,
        machineRoomType: 'MRL',
        doorType: 'CENTER_OPEN',
        doorWidthMm: 900,
        buildingUsage: 'COMMERCIAL',
        marginPercent: 0,
        ...overrides,
      }) as never;

    const created = async (dto: never) => {
      await sheetService.createForProject(user, project.id, dto);
      const [, values] = repo.create.mock.calls.at(-1)!;
      return values as Record<string, string> & {
        pricingBreakdown: Record<string, string>;
      };
    };

    beforeEach(() => {
      settings.priceListVatPercent = '15.00';
      projectsService.getById.mockResolvedValue(project);
      rates.resolve.mockResolvedValue({
        id: '77777777-7777-7777-7777-777777777777',
        kind: 'VAT',
        validFrom: '2024-08-21',
        validTo: null,
        payload: { percent: '15' },
      });
      repo.create.mockResolvedValue(draft);
      repo.findById.mockResolvedValue(draft);
      repo.addLine.mockImplementation(async () => ({}));
      repo.applyPricing.mockImplementation(async () => draft);
    });

    it("totals exactly the sheet's 7,570,000.00, not 7,570,000.01", async () => {
      const values = await created(passenger());
      expect(values.totalPriceEtb).toBe('7570000.00');
      expect(values.taxAmountEtb).toBe('987391.30');
      expect(values.pricingBreakdown.totalPrice).toBe('7570000.00');
      expect(values.pricingBreakdown.taxAmount).toBe('987391.30');
    });

    it("totals the live proforma's 7,890,000.00, not 7,890,000.01", async () => {
      const values = await created(passenger({ stops: 19 }));
      expect(values.totalPriceEtb).toBe('7890000.00');
      expect(values.taxAmountEtb).toBe('1029130.43');
    });

    it('puts the margin on the sheet figure: 25% on 7,000,000 is 8,750,000.00', async () => {
      const values = await created(
        passenger({ stops: 10, capacityKg: 630, marginPercent: 25 }),
      );
      expect(values.totalPriceEtb).toBe('8750000.00');
    });

    it('is unchanged for a tenant whose sheet is ex-VAT', async () => {
      settings.priceListVatPercent = null;
      const values = await created(passenger());
      // 7,570,000 net + 15% = 8,705,500
      expect(values.taxAmountEtb).toBe('1135500.00');
      expect(values.totalPriceEtb).toBe('8705500.00');
    });

    it('charges the net alone when VAT is off', async () => {
      const values = await created(passenger({ vatApplies: false }));
      expect(values.taxAmountEtb).toBe('0.00');
      expect(values.totalPriceEtb).toBe('6582608.70');
    });

    it("keeps the calculator's note on a line whose shaft no lift fits", async () => {
      // The line editor has no calculator screen: the note is what tells the
      // salesperson the 4-person was quoted for a shaft below its own.
      await sheetService.addLine(user, draft.id, {
        productType: 'HOSPITAL',
        shaftWidthMm: 1100,
        shaftDepthMm: 1100,
        stops: 12,
        machineRoomType: 'MRL',
        buildingUsage: 'COMMERCIAL',
        marginPercent: 0,
      } as never);
      const [, , values] = repo.addLine.mock.calls.at(-1)!;
      expect(values.technicalSpec).toMatchObject({
        capacityPersons: 4,
        notes: expect.arrayContaining([
          expect.stringMatching(
            /1100 × 1100 mm works out at.*no shaft for the 4-person.*manufacturer/,
          ),
        ]),
      });
    });

    describe('a load or persons typed on the specification (client, 2026-10-29)', () => {
      const standardLine = (extra: Record<string, unknown> = {}) =>
        ({
          productType: 'PASSENGER',
          shaftWidthMm: 1600,
          shaftDepthMm: 1850,
          stops: 12,
          machineRoomType: 'MRL',
          buildingUsage: 'COMMERCIAL',
          marginPercent: 0,
          ...extra,
        }) as never;

      /** The line as the repository stores it after an addLine. */
      const stored = async (extra: Record<string, unknown>) => {
        await sheetService.addLine(user, draft.id, standardLine(extra));
        const [, , values] = repo.addLine.mock.calls.at(-1)!;
        return { id: 'line-1', ...values } as Record<string, unknown>;
      };
      const updated = async (
        line: Record<string, unknown>,
        dto: Record<string, unknown>,
      ) => {
        repo.listLines.mockResolvedValue([line]);
        repo.updateLine.mockImplementation(async () => ({}));
        await sheetService.updateLine(user, draft.id, 'line-1', dto);
        const [, , , values] = repo.updateLine.mock.calls.at(-1)!;
        return values as {
          calcInput: Record<string, unknown>;
          technicalSpec: Record<string, unknown>;
          specSummary: string | null;
        };
      };

      it("prints them on the line and its description, at the standard lift's price", async () => {
        const line = await stored({
          capacityKgOverride: 800,
          capacityPersonsOverride: 10,
        });
        expect(line.calcInput).toMatchObject({
          capacityKg: 800,
          capacityKgOverride: 800,
          capacityPersonsOverride: 10,
        });
        expect(line.technicalSpec).toMatchObject({ capacityPersons: 10 });
        expect(line.specSummary).toBe('800KG -10persons / Speed 1.5m/s');
        // The 8-person 630 kg at 12 floors, as on the sheet.
        expect(line.pricingBreakdown).toMatchObject({ totalPrice: '7160000.00' });
      });

      it('keeps them on the quotation a calculation starts', async () => {
        const values = await created({
          productType: 'PASSENGER',
          shaftWidthMm: 1600,
          shaftDepthMm: 1850,
          floors: 12,
          machineRoomType: 'MRL',
          buildingUsage: 'COMMERCIAL',
          marginPercent: 0,
          capacityKgOverride: 800,
          capacityPersonsOverride: 10,
        } as never);
        expect(values.calcInput).toMatchObject({
          capacityKg: 800,
          capacityKgOverride: 800,
          capacityPersonsOverride: 10,
        });
        expect(values.technicalSpec).toMatchObject({ capacityPersons: 10 });
        expect(values.totalPriceEtb).toBe('7160000.00');
      });

      it('follows a description the create page wrote before the floors were picked', async () => {
        // The create page saves the lift, then its floors without a
        // description: the stored one has no floor plan in it.
        const line: Record<string, unknown> = {
          ...(await stored({})),
          floorLabels: 'G,1,2,3,4,5,6,7,8,9,10,11',
          entranceCount: 1,
        };
        expect(line.specSummary).toBe('630KG -8persons / Speed 1.5m/s');
        const values = await updated(line, {
          capacityPersonsOverride: 10,
          specSummary: line.specSummary,
        });
        expect(values.specSummary).toBe(
          '630KG -10persons / Speed 1.5m/s / G+11 / 12 floors/12 doors',
        );
      });

      it('keeps a description just trimmed by hand, though the system wrote it first', async () => {
        const line: Record<string, unknown> = {
          ...(await stored({})),
          floorLabels: 'G,1,2,3,4,5,6,7,8,9,10,11',
          entranceCount: 1,
          specSummary:
            '630KG -8persons / Speed 1.5m/s / G+11 / 12 floors/12 doors',
        };
        const values = await updated(line, {
          specSummary: '630KG -8persons / Speed 1.5m/s',
        });
        expect(values.specSummary).toBe('630KG -8persons / Speed 1.5m/s');
      });

      it('writes the description again when its box is cleared', async () => {
        const line = { ...(await stored({})), specSummary: 'Typed by hand' };
        const values = await updated(line, { specSummary: '' });
        expect(values.specSummary).toBe('630KG -8persons / Speed 1.5m/s');
      });

      it('drops them when the line becomes another product, unless the edit gives them', async () => {
        const line = await stored({ capacityPersonsOverride: 10 });
        const car = {
          productType: 'CAR_LIFT',
          capacityKg: 3500,
          speedMs: 0.5,
          doorType: 'CENTER_OPEN',
          doorWidthMm: 2600,
          shaftWidthMm: 3400,
          shaftDepthMm: 6500,
          stops: 2,
        };
        const values = await updated(line, car);
        expect(values.technicalSpec.capacityPersons).toBeNull();
        expect(values.calcInput).not.toHaveProperty('capacityPersonsOverride');
        const kept = await updated(line, { ...car, capacityPersonsOverride: 2 });
        expect(kept.technicalSpec.capacityPersons).toBe(2);
      });

      it("goes back to the table when they are cleared, and rewrites the description it wrote", async () => {
        const line = await stored({
          capacityKgOverride: 800,
          capacityPersonsOverride: 10,
        });
        // The editor sends the stored description back as it found it.
        const values = await updated(line, {
          capacityKgOverride: null,
          capacityPersonsOverride: null,
          specSummary: line.specSummary,
        });
        expect(values.calcInput.capacityKg).toBe(630);
        expect(values.calcInput).not.toHaveProperty('capacityKgOverride');
        expect(values.calcInput).not.toHaveProperty('capacityPersonsOverride');
        expect(values.technicalSpec.capacityPersons).toBe(8);
        expect(values.specSummary).toBe('630KG -8persons / Speed 1.5m/s');
      });

      it('keeps them through an edit that does not mention them', async () => {
        const line = await stored({ capacityPersonsOverride: 7 });
        const values = await updated(line, { stops: 13 });
        expect(values.technicalSpec.capacityPersons).toBe(7);
        expect(values.specSummary).toBe('630KG -7persons / Speed 1.5m/s');
      });

      it('keeps a description typed by hand', async () => {
        const line = {
          ...(await stored({})),
          specSummary: 'Hospital bed lift, 8 persons',
        };
        const values = await updated(line, { capacityPersonsOverride: 10 });
        expect(values.technicalSpec.capacityPersons).toBe(10);
        expect(values.specSummary).toBe('Hospital bed lift, 8 persons');
      });
    });

    it("prices a line's own unit at the sheet figure", async () => {
      await sheetService.addLine(user, draft.id, passenger({ quantity: 3 }));
      const [, , values] = repo.addLine.mock.calls[0]!;
      expect(values.pricingBreakdown.totalPrice).toBe('7570000.00');
      expect(values.pricingBreakdown.taxAmount).toBe('987391.30');
      expect(values.unitPriceEtb).toBe('6582608.70');
      expect(values.lineTotalEtb).toBe('19747826.10');
    });

    it('shows no discount on a quotation agreed at exactly the sheet figure', async () => {
      const { pricingBreakdown } = await created(passenger());
      repo.listLines.mockResolvedValue([
        {
          ...line('L1', pricingBreakdown.subtotalWithMargin!),
          calcInput: { productType: 'PASSENGER', marginPercent: 0 },
          pricingBreakdown,
        },
      ]);
      await sheetService.priceFromGrandTotal(user, draft.id, {
        grandTotalEtb: '7570000.00',
      });
      const [, , header] = repo.applyPricing.mock.calls[0]!;
      expect(header).toMatchObject({
        calculatedTotalEtb: '7570000.00',
        totalPriceEtb: '7570000.00',
        taxAmountEtb: '987391.30',
        discountAmountEtb: '0.00',
        discountPercent: '0.00',
      });
    });

    it('measures a snapshot from before the sheet rate was recorded as it always was', async () => {
      const { pricingBreakdown } = await created(passenger());
      const { listVatPercent: _old, ...oldSnapshot } = pricingBreakdown;
      repo.listLines.mockResolvedValue([
        {
          ...line('L1', pricingBreakdown.subtotalWithMargin!),
          calcInput: { productType: 'PASSENGER', marginPercent: 0 },
          pricingBreakdown: oldSnapshot,
        },
      ]);
      await sheetService.priceFromGrandTotal(user, draft.id, {
        grandTotalEtb: '7570000.00',
      });
      const [, , header] = repo.applyPricing.mock.calls[0]!;
      // 6,582,608.70 × 1.15 = 7,570,000.005
      expect(header.calculatedTotalEtb).toBe('7570000.01');
    });
  });
});
