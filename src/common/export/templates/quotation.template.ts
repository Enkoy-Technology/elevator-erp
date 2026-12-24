import type { TenantBranding } from '../document-pdf.service';
import {
  documentReferenceCode,
  PRODUCT_LABELS,
  renderCommercialBody,
  specLabel,
  type CommercialDocumentOptions,
  type CommercialTermsData,
  type DocumentAppendixContent,
  type DocumentLineData,
  type PaymentTermData,
  isSwordLine,
  withPartner,
} from './commercial-document';
import { renderLayout } from './layout';
import { formatEtb, netOfTaxEtb } from './money-format';

export { formatEtb };

/** Exported for reuse by other renderers of the same template (e.g. the docx renderer). */
export const fmtDate = (d: Date | string | null | undefined): string => {
  if (!d) {
    return '—';
  }
  const parsed = d instanceof Date ? d : new Date(d);
  return Number.isNaN(parsed.getTime())
    ? '—'
    : parsed.toISOString().slice(0, 10);
};

/**
 * Shape `DocumentPdfService.renderDocumentPdf('quotation', data, branding)`
 * expects in `data`. The service's public signature takes `data: object` (a
 * shared binding across every template, per the export interface), so this
 * cast is the one place that shape gets asserted — Phase 3 (quotations) is
 * the caller responsible for actually supplying it.
 */
export interface QuotationTemplateData
  extends CommercialTermsData, DocumentAppendixContent {
  quoteNumber: string;
  /** The workflow state. Stored and exported, never printed on the PDF. */
  status: string;
  createdAt?: Date | string | null;
  validUntil?: Date | string | null;
  /** Not printed since 2026-09-22 (see CommercialDocumentOptions). */
  customerName: string;
  projectName: string;
  /** The project's site address, printed under its name in the To block. */
  projectAddress?: string | null;
  /**
   * The user who created the quotation. Carried (the repository still joins
   * it) but NOT printed since the client's 2026-09-22 decision: the document
   * names its salespeople through `salesName` in the reference code, which
   * is asked for, not inferred from whoever was logged in.
   */
  preparedByName?: string | null;
  technicalSpec?: Record<string, unknown> | null;
  pricingBreakdown?: Record<string, string> | null;
  subtotalEtb?: string | null;
  marginPercent?: string | null;
  marginAmountEtb?: string | null;
  taxPercent?: string | null;
  taxAmountEtb?: string | null;
  totalPriceEtb?: string | null;
  notes?: string | null;
  /**
   * Page 1's line-item table. Absent on a quotation written before line
   * items existed (and on the docx/xlsx fixtures) — the template then prints
   * the single line the header implies, which is what that quote always was.
   */
  lines?: readonly DocumentLineData[];
  paymentTerms?: readonly PaymentTermData[];
}

// Exported (alongside fmtDate above) so the docx renderer mirrors the same
// row set/labels as this PDF template instead of maintaining a second copy.
// Rows are rendered only when the key is present in the stored breakdown, so
// quotes issued before the price-list change keep rendering their own (TAD
// multiplier model) rows and new quotes render the price-list rows.
export const PRICING_ROWS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'basePrice', label: 'Base price' },
  { key: 'stopsAdjustment', label: 'Additional stops / rise' },
  { key: 'capacityAdjustment', label: 'Additional capacity' },
  { key: 'baseCost', label: 'Base equipment' },
  { key: 'stopCost', label: 'Additional stops' },
  { key: 'speedPremium', label: 'Speed premium' },
  { key: 'doorPremium', label: 'Door premium' },
  { key: 'installationCost', label: 'Installation' },
  { key: 'freightCost', label: 'Freight' },
];

// `productType` leads: it is the one row that is always present, and on a
// flat-priced escalator or platform lift it is the ONLY row — the EN 81
// geometry below it is null for those products (see TechnicalSpecs), so the
// `!= null` filter in both renderers drops car/shaft/counterweight/rail
// rather than printing a lift's specification on a machine that has none.
export const TECH_ROWS: ReadonlyArray<{
  key: string;
  label: string;
  unit?: string;
  format?: (value: unknown) => string;
}> = [
  {
    key: 'productType',
    label: 'Product',
    format: (v) => PRODUCT_LABELS[String(v)] ?? String(v),
  },
  { key: 'capacityPersons', label: 'Rated capacity', unit: 'persons' },
  { key: 'carWidthMm', label: 'Car width', unit: 'mm' },
  { key: 'carDepthMm', label: 'Car depth', unit: 'mm' },
  { key: 'shaftWidthMm', label: 'Shaft width', unit: 'mm' },
  { key: 'shaftDepthMm', label: 'Shaft depth', unit: 'mm' },
  { key: 'standardLift', label: 'Standard lift' },
  { key: 'pitDepthMm', label: 'Pit depth', unit: 'mm' },
  { key: 'motorPowerKw', label: 'Motor power', unit: 'kW' },
  { key: 'guideRailSpec', label: 'Guide rail' },
  // Null on an MRL machine, so the `!= null` filter drops these three there.
  { key: 'machineRoomWidthMm', label: 'Machine room width', unit: 'mm' },
  { key: 'machineRoomDepthMm', label: 'Machine room depth', unit: 'mm' },
  { key: 'machineRoomHeightMm', label: 'Machine room height', unit: 'mm' },
];

/**
 * TECH_ROWS as they print for one snapshot: absent figures dropped, every
 * value formatted, every label the product's own (a vehicle lift's
 * platform, an escalator's width — see specLabel). Both Word files and the
 * warranty certificate read this, so none of them can print a raw product
 * code or a car on a machine that has a platform.
 */
export const techRowCells = (
  tech: Record<string, unknown>,
): ReadonlyArray<{ label: string; value: string }> =>
  TECH_ROWS.filter((r) => tech[r.key] != null).map((r) => ({
    label: specLabel(tech.productType, r.key, r.label),
    value: `${withProductPartner(r.key, r.format ? r.format(tech[r.key]) : String(tech[r.key]), tech.partner)}${r.unit ? ` ${r.unit}` : ''}`,
  }));

const withProductPartner = (
  key: string,
  value: string,
  partner: unknown,
): string => (key === 'productType' ? withPartner(value, partner) : value);

/**
 * The single line a document with no line items implies: its own header,
 * priced ex-VAT. Shared by both commercial templates so a pre-lines
 * quotation and a proforma whose lines were never snapshotted still print a
 * real line-item table and a real spec sheet instead of an empty one.
 */
export const impliedLine = (
  technicalSpec: Record<string, unknown> | null | undefined,
  exVatTotalEtb: string,
): DocumentLineData => ({
  sequence: 1,
  productType: (technicalSpec?.productType as string | undefined) ?? null,
  specSummary: null,
  quantity: 1,
  unitPriceEtb: exVatTotalEtb,
  lineTotalEtb: exVatTotalEtb,
  technicalSpec: technicalSpec ?? null,
});

/**
 * What the quotation prints, page by page, for both formats: the PDF below
 * and buildQuotationDocx read this one object, so they cannot disagree.
 *
 * The negotiated discount and the calculated-before-negotiation total are
 * deliberately absent: they are recorded on the quotation for the client's
 * own reporting, and printing either on the customer's copy would hand over
 * the negotiating position.
 */
export const quotationBody = (
  d: QuotationTemplateData,
  branding: TenantBranding | null,
): CommercialDocumentOptions => {
  // total - VAT, so the three printed figures always add up to the cent (see
  // netOfTaxEtb) rather than being re-derived from the pre-margin subtotal.
  const exVatTotalEtb = netOfTaxEtb(d.totalPriceEtb, d.taxAmountEtb);
  const lines =
    d.lines && d.lines.length > 0
      ? d.lines
      : [impliedLine(d.technicalSpec, exVatTotalEtb)];
  const reference = documentReferenceCode(d.salesName, d.referenceCode);
  return {
    branding,
    plate: [
      { label: 'Quote No.', value: d.quoteNumber },
      ...(reference ? [{ label: 'Reference code', value: reference }] : []),
      { label: 'Date', value: fmtDate(d.createdAt) },
    ],
    customerName: d.customerName,
    projectName: d.projectName,
    projectAddress: d.projectAddress,
    lines,
    exVatTotalEtb,
    vatPercent: d.taxPercent ?? null,
    vatEtb: d.taxAmountEtb,
    grandTotalEtb: d.totalPriceEtb,
    paymentTerms: d.paymentTerms,
    terms: d,
    boilerplate: d.boilerplate,
    components: d.components,
    notes: d.notes,
  };
};

/** The quotation's cover lines and fine print, shared by both formats. */
export const quotationFrame = (d: QuotationTemplateData) => ({
  documentTitle: 'QUOTATION',
  swordLogo: d.lines?.some(isSwordLine) ?? false,
  coverLines: ['Project', d.projectName],
  footerNote: `This quotation is valid until ${fmtDate(d.validUntil)}. Prices in ETB.`,
});

/**
 * Build the branded quotation HTML document, in the shape of the client's
 * own 8-page offer: page 1 commercial, page 2 specification, pages 3+ their
 * boilerplate and component table. Pure — no I/O — so it is unit testable
 * and Puppeteer just renders whatever string this returns. Every
 * interpolated data/branding field is HTML-escaped.
 */
export const buildQuotationHtml = (
  data: object,
  branding: TenantBranding | null,
): string => {
  const d = data as QuotationTemplateData;
  return renderLayout({
    branding,
    ...quotationFrame(d),
    bodyHtml: renderCommercialBody(quotationBody(d, branding)),
  });
};
