import { SWORD_DECORATION } from '../assets/sword-images';
import type { TenantBranding } from '../document-pdf.service';
import {
  esc,
  renderParties,
  renderReferencePlate,
  renderSignatureBlock,
  type ReferenceField,
} from './layout';
import { formatAmount, formatEtb, formatQuantity } from './money-format';
import {
  SWORD_CONTROL_SYSTEM,
  SWORD_DOOR_OPENING,
  SWORD_FIXED_SECTIONS,
  SWORD_MODEL,
  SWORD_OPTIONAL_FUNCTIONS,
  SWORD_SHAFT_STRUCTURE,
  SWORD_STANDARD_CODE,
  swordDoorArrangement,
  swordStandardFunctionRows,
} from './sword-sheet';

/**
 * The client's real 8-page proforma, as a data contract.
 *
 * Their document is one shape used twice — the quotation and the proforma
 * differ only in the heading and the leading reference field — so it is
 * built once here and both templates hand it their own plate. Page 1 is the
 * commercial offer (line-item table + totals + terms), page 2 is the
 * specification table (one per line, their nineteen rows plus Entrances),
 * pages 3+ are the tenant's boilerplate prose and the component/brand table.
 * A Sword lift prints on Sword's own sheet instead, followed by its functions
 * and pictures, and an all-Sword quote drops FUJI's pages (2026-12-24).
 *
 * Pure: every function in this file takes data and returns a string. Nothing
 * here queries — the appendix content arrives already loaded (see
 * DocumentContentProvider), which is what stops the two copies of the
 * boilerplate drifting apart the way the client's pasted pages did.
 */

/** What the customer sees instead of the raw enum. */
export const PRODUCT_LABELS: Record<string, string> = {
  PASSENGER: 'Passenger elevator',
  HOSPITAL: 'Hospital elevator',
  PANORAMIC: 'Panoramic elevator',
  HOME: 'Home elevator',
  CARGO: 'Cargo / goods lift',
  CAR_LIFT: 'Car lift',
  CAR_PLATFORM_LIFT: 'Car platform lift',
  CAR_STACKING_LIFT: 'Car stacking lift',
  ESCALATOR: 'Escalator',
};

/**
 * An escalator has no machine room (client, 2026-10-13); lines saved before
 * that still carry one, so the printers drop it here. Mirrors
 * hasMachineRoom in modules/elevator-calc/vehicle-specs.ts.
 */
export const printsMachineRoom = (productType: unknown): boolean =>
  productType !== 'ESCALATOR';

/**
 * An escalator has no ropes, no traction machine and no lift group control,
 * but every line is created with the passenger defaults for all three
 * (2026-10-23), so the printers drop them here.
 */
export const printsTractionDrive = (productType: unknown): boolean =>
  productType !== 'ESCALATOR';

/**
 * The vehicle products a car drives onto. The calculator stores their
 * platform in carWidthMm/carDepthMm and gives them no car height
 * (client, 2026-10-06), so they print it as a platform, not a car.
 */
const PLATFORM_PRODUCTS: readonly string[] = [
  'CAR_LIFT',
  'CAR_PLATFORM_LIFT',
  'CAR_STACKING_LIFT',
];

const isPlatformProduct = (productType: unknown): boolean =>
  typeof productType === 'string' && PLATFORM_PRODUCTS.includes(productType);

/**
 * The name a stored figure prints under for this product, so the Word
 * files, the warranty certificate and the technical proposal call the same
 * dimension what page 2 calls it (2026-10-23): a vehicle lift's car is its
 * platform, and the escalator's one dimension is its width — it has no
 * shaft. Any other key, or any other product, keeps `label`.
 */
export const specLabel = (
  productType: unknown,
  key: string,
  label: string,
): string => {
  if (isPlatformProduct(productType)) {
    if (key === 'carWidthMm') {
      return 'Platform width';
    }
    if (key === 'carDepthMm') {
      return 'Platform depth';
    }
  }
  // The price sheet's L: a stacker's stops are the parking levels it serves.
  if (productType === 'CAR_STACKING_LIFT' && key === 'stops') {
    return 'Parking levels';
  }
  return productType === 'ESCALATOR' && key === 'shaftWidthMm'
    ? 'Width'
    : label;
};

const MACHINE_ROOM_LABELS: Record<string, string> = {
  MR: 'With machine room',
  MRL: 'Without machine room (MRL)',
};

export const DOOR_TYPE_LABELS: Record<string, string> = {
  CENTER_OPEN: 'Center opening',
  TELESCOPIC: 'Telescopic',
  // Stored as SWING; the trade here calls it a side-opening door, and the
  // printed specification has to read the way the customer says it.
  SWING: 'Side opening',
};

/**
 * One row of page 1's line table, and the source of one page-2 spec table.
 *
 * Every field is optional because a line is legitimately incomplete: a
 * hand-entered allowance line has no calculator run behind it, and a
 * quotation written before line items existed is rendered as the single line
 * its header implies. A row whose value is absent is DROPPED from the spec
 * table rather than printed as an empty cell.
 */
export interface DocumentLineData {
  sequence?: number | null;
  productType?: string | null;
  /** Page 1's "Specifications" cell, verbatim as stored. */
  specSummary?: string | null;
  quantity?: number | null;
  unitPriceEtb?: string | null;
  lineTotalEtb?: string | null;

  // Spec-sheet fields a human types (see database/schema/document-lines.ts).
  machineRoomLabel?: string | null;
  /** "B+G+M+10". */
  floorDisplaySummary?: string | null;
  /** "13/13/13" — derived by the mapper, never re-derived here. */
  floorsStopsDoors?: string | null;
  /** Entrances served, as the client's appendix states it. */
  entranceCount?: number | null;
  doorHeightMm?: number | null;
  ropingRatio?: string | null;
  tractionMachineType?: string | null;
  controlSystem?: string | null;
  powerSupply?: string | null;
  lightSupply?: string | null;

  /** The calculator snapshots the rest of the spec table reads. */
  calcInput?: Record<string, unknown> | null;
  technicalSpec?: Record<string, unknown> | null;
}

export interface PaymentTermData {
  /** numeric(5,2) as a string, e.g. "50.00". */
  percent: string;
  label: string;
  triggerEvent?: string | null;
}

/** The commercial prose the client prints under the totals on page 1. */
export interface CommercialTermsData {
  /** Their own offer reference, e.g. "Rodas FUJIHD-E02". */
  referenceCode?: string | null;
  /** The salespeople credited with the offer, e.g. "KALKIDAN AND MIKA".
   *  Printed only as part of the reference code — see documentReferenceCode. */
  salesName?: string | null;
  validityDays?: number | null;
  warrantyPartsMonths?: number | null;
  warrantyFreeServiceMonths?: number | null;
  deliveryDays?: number | null;
}

/**
 * The one value the documents print as "Reference code": the salespeople and
 * the client's own offer code, joined by a single space — their own
 * quotation writes it "KALKIDAN AND MIKA FUJI-E22". Either half may be
 * missing (a quotation written before `sales_name` existed has only the
 * code), and with neither the row is not printed at all — hence null, not ''.
 * Exported so the PDF, the docx and the proforma cannot drift apart.
 */
export const documentReferenceCode = (
  salesName?: string | null,
  referenceCode?: string | null,
): string | null =>
  [salesName, referenceCode]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join(' ') || null;

export interface BoilerplateSectionData {
  title?: string | null;
  body?: string | null;
}

export interface ComponentSpecData {
  sequence?: number | null;
  componentName: string;
  brand?: string | null;
  remark?: string | null;
}

/** The tenant-level appendix both documents append (pages 3+). */
export interface DocumentAppendixContent {
  boilerplate?: readonly BoilerplateSectionData[];
  components?: readonly ComponentSpecData[];
}

export interface CommercialDocumentOptions extends DocumentAppendixContent {
  branding: TenantBranding | null;
  /** The identity plate — the two documents label their number differently. */
  plate: readonly ReferenceField[];
  /**
   * Not printed since 2026-09-22: the document names the project and the
   * salesperson, not the customer. Kept so callers still type-check.
   */
  customerName: string;
  projectName: string;
  /** The project's site address, printed under its name; omitted when null. */
  projectAddress?: string | null;
  lines: readonly DocumentLineData[];
  /**
   * The three figures of the client's totals block. NOTHING about the
   * negotiation appears here: neither templates nor callers pass the
   * discount or the calculated-before-negotiation figure onto a customer
   * document.
   */
  exVatTotalEtb?: string | null;
  vatPercent?: string | null;
  vatEtb?: string | null;
  grandTotalEtb?: string | null;
  paymentTerms?: readonly PaymentTermData[];
  terms?: CommercialTermsData;
  /** Printed under a "Special notes" heading: what this offer has beyond the
   *  standard options. A customer-facing line, not a private memo. */
  notes?: string | null;
}

/**
 * The one coercion point, same trick layout.ts's `esc` relies on: String()
 * of an `unknown` is fine, but String() of a value already narrowed by a
 * null check is an object type as far as no-base-to-string is concerned.
 */
const asString = (value: unknown): string => String(value);

/** A spec value is printed only when it is really there — never as a blank cell. */
const text = (value: unknown): string | null => {
  const rendered = value == null ? '' : asString(value);
  return rendered === '' ? null : rendered;
};

const productLabel = (value: unknown): string | null => {
  const raw = text(value);
  // A product not listed falls back to its own value rather than
  // disappearing off the document.
  return raw === null ? null : (PRODUCT_LABELS[raw] ?? raw);
};

const PARTNER_LABELS: Record<string, string> = { FUJI: 'FUJI', SWORD: 'Sword' };

/**
 * "Passenger elevator (Sword)": whose lift it is, printed beside the product
 * (client, 2026-12-23). A line stored before the partner existed carries
 * none and prints as it always did.
 */
export const withPartner = (label: string, partner: unknown): string => {
  const raw = text(partner);
  return raw === null ? label : `${label} (${PARTNER_LABELS[raw] ?? raw})`;
};

const lineProductLabel = (line: DocumentLineData): string | null => {
  const label = productLabel(line.productType ?? line.technicalSpec?.productType);
  return label === null ? null : withPartner(label, line.calcInput?.partner);
};

/**
 * "W1600 x D1400 mm", the way the client writes a dimension: each number
 * carries the axis letter that says which one it is. Null the moment any
 * dimension is missing — a half-known size is not printed at all.
 */
const dims = (
  axes: readonly string[],
  parts: readonly unknown[],
): string | null => {
  const present = parts.map(text);
  return present.every((part): part is string => part !== null)
    ? `${present.map((part, i) => `${axes[i] ?? ''}${part}`).join(' x ')} mm`
    : null;
};

/**
 * Months as the client states them: a whole number of years reads "5 years"
 * (their warranty line), anything else stays in months.
 */
export const monthsLabel = (months: number): string => {
  if (months > 0 && months % 12 === 0) {
    const years = months / 12;
    return `${years} ${years === 1 ? 'year' : 'years'}`;
  }
  return `${months} ${months === 1 ? 'month' : 'months'}`;
};

/** Page 1's five cells for one line, as both the PDF and the Word file print them. */
export const lineCells = (
  line: DocumentLineData,
): readonly [string, string, string, string, string] => [
  lineProductLabel(line) ?? '—',
  line.specSummary ?? '—',
  formatQuantity(line.quantity),
  formatAmount(line.unitPriceEtb),
  formatAmount(line.lineTotalEtb),
];

/**
 * Their page 1 table, with their column names. `specSummary` is the stored
 * sentence, not a re-derivation — an issued document must never re-render
 * differently after a formatting change.
 */
const renderLineTable = (lines: readonly DocumentLineData[]): string => {
  const rows = lines
    .map((line) => {
      const [type, spec, quantity, unit, total] = lineCells(line);
      return `<tr>
        <td>${esc(type)}</td>
        <td>${esc(spec)}</td>
        <td class="num">${esc(quantity)}</td>
        <td class="num">${unit}</td>
        <td class="num">${total}</td>
      </tr>`;
    })
    .join('');
  return `<table class="lines">
    <thead><tr>
      <th>Elevator Type</th><th>Specifications</th>
      <th class="num">No of Units</th>
      <th class="num">Unit price /Birr</th>
      <th class="num">Total price /Birr</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
};

/** The grand total is the emphasised row, as it is on theirs. */
const renderTotals = (o: CommercialDocumentOptions): string => `
  <div class="sum-block">
  <table class="totals">
    <tbody>
      <tr><td>Total</td><td class="num">${formatEtb(o.exVatTotalEtb)}</td></tr>
      <tr><td>VAT${o.vatPercent ? ` (${esc(o.vatPercent)}%)` : ''}</td><td class="num">${formatEtb(o.vatEtb)}</td></tr>
      <tr class="grand"><td>Grand Total</td><td class="num">${formatEtb(o.grandTotalEtb)}</td></tr>
    </tbody>
  </table>
  </div>`;

const renderPaymentTerms = (terms: readonly PaymentTermData[]): string => {
  if (terms.length === 0) {
    return '';
  }
  const items = terms
    .map(
      (term) =>
        `<li><span class="term-pct">${esc(formatQuantity(term.percent))}%</span>` +
        `<span class="term-label">${esc(term.label)}</span>` +
        (term.triggerEvent
          ? `<span class="term-trigger">${esc(term.triggerEvent)}</span>`
          : '') +
        `</li>`,
    )
    .join('');
  return `<h2>Payment Terms</h2><ol class="terms-list">${items}</ol>`;
};

/** The Terms table's rows that have a value, as both formats print them. */
export const commercialTermRows = (
  terms: CommercialTermsData | undefined,
): ReadonlyArray<readonly [string, string]> => {
  if (!terms) {
    return [];
  }
  const rows: ReadonlyArray<readonly [string, string | null]> = [
    [
      'Offer validity',
      terms.validityDays == null
        ? null
        : `${terms.validityDays} ${terms.validityDays === 1 ? 'day' : 'days'} from the date of issue`,
    ],
    // The label names the parts the warranty covers and the value names the
    // date it runs from, so the appendix's Warranty prose is not restated
    // here as a second, driftable copy of the same promise.
    [
      'Warranty of main parts (Motor, control system and mechanical parts)',
      terms.warrantyPartsMonths == null
        ? null
        : `${monthsLabel(terms.warrantyPartsMonths)} from commissioning date`,
    ],
    [
      'Free manpower maintenance',
      terms.warrantyFreeServiceMonths == null
        ? null
        : `${terms.warrantyFreeServiceMonths} ${terms.warrantyFreeServiceMonths === 1 ? 'month' : 'months'}`,
    ],
    [
      'Delivery time',
      terms.deliveryDays == null ? null : `${terms.deliveryDays} working days`,
    ],
  ];
  return rows.filter(
    (row): row is readonly [string, string] => row[1] !== null,
  );
};

const renderCommercialTerms = (
  terms: CommercialTermsData | undefined,
): string => {
  const body = commercialTermRows(terms)
    .map(
      ([label, value]) =>
        `<tr><td>${esc(label)}</td><td>${esc(value)}</td></tr>`,
    )
    .join('');
  return body
    ? `<h2>Terms</h2><table class="lines terms">${`<tbody>${body}</tbody>`}</table>`
    : '';
};

/**
 * Their page 2, in their order and their wording. Their own sheet lists
 * nineteen rows; Entrances is the twentieth, printed only when the line
 * records one (it is a fact of this lift, so it belongs here rather than in
 * the tenant-wide appendix). Every row is dropped when its value is absent,
 * and the numbering is applied AFTER that filter so it always reads 1..n
 * with no holes.
 */
export const specRows = (
  line: DocumentLineData,
): ReadonlyArray<readonly [string, string]> => {
  const calc = line.calcInput ?? {};
  const tech = line.technicalSpec ?? {};
  const product = line.productType ?? tech.productType;
  const escalator = product === 'ESCALATOR';
  // No door, and the price sheet calls its stops parking levels.
  const stacking = product === 'CAR_STACKING_LIFT';
  const platform = isPlatformProduct(product);
  // 0 is the calculator's placeholder for a product with no rated load (the
  // escalator), not a load of nothing.
  const capacityKg = calc.capacityKg === 0 ? null : text(calc.capacityKg);
  const persons = text(tech.capacityPersons);
  const travelHeightM = calc.travelHeightM;
  const drive = printsTractionDrive(product);

  const rows: ReadonlyArray<readonly [string, string | null]> = [
    ['Elevator Type', lineProductLabel(line)],
    [
      'Ordering quantity',
      line.quantity == null
        ? null
        : `${line.quantity} ${line.quantity === 1 ? 'unit' : 'units'}`,
    ],
    [
      'With or without machine room',
      printsMachineRoom(product)
        ? (line.machineRoomLabel ??
          MACHINE_ROOM_LABELS[String(calc.machineRoomType)] ??
          null)
        : null,
    ],
    [
      'Load (Capacity)',
      capacityKg === null
        ? null
        : `${capacityKg} KG${persons === null ? '' : ` / ${persons} persons`}`,
    ],
    ['Speed', calc.speedMs == null ? null : `${text(calc.speedMs)} m/s`],
    // Stored in metres by the calculator, printed in millimetres as they
    // print it. Guarded on the type rather than coerced, so a string in the
    // snapshot drops the row instead of printing "NaN".
    [
      'Travel height (mm)',
      typeof travelHeightM === 'number'
        ? `${(travelHeightM * 1000).toLocaleString('en-US')}mm`
        : null,
    ],
    // Neither the escalator nor the car stacking lift has floors with doors
    // to count; the stacker states its levels instead.
    [
      'Floors/stops/doors',
      escalator || stacking ? null : text(line.floorsStopsDoors),
    ],
    ['Parking levels', stacking ? text(calc.stops) : null],
    [
      'Entrances',
      line.entranceCount == null
        ? null
        : `${line.entranceCount} ${line.entranceCount === 1 ? 'entrance' : 'entrances'}`,
    ],
    [
      'Floor display',
      escalator || stacking ? null : text(line.floorDisplaySummary),
    ],
    ['Depth of Pit (mm)', text(tech.pitDepthMm)],
    ['O/H height of overhead (mm)', text(tech.overheadClearanceMm)],
    [
      'Shaft size (W x D)',
      escalator
        ? null
        : dims(['W', 'D'], [tech.shaftWidthMm, tech.shaftDepthMm]),
    ],
    // The escalator's one dimension, stored where a lift keeps its shaft.
    ['Width', escalator ? dims([''], [tech.shaftWidthMm]) : null],
    // A vehicle lift's car is its platform, which has no height.
    [
      'Car size (W x D x H)',
      platform
        ? null
        : dims(
            ['W', 'D', 'H'],
            [tech.carWidthMm, tech.carDepthMm, tech.carHeightMm],
          ),
    ],
    [
      'Platform size (W x D)',
      platform ? dims(['W', 'D'], [tech.carWidthMm, tech.carDepthMm]) : null,
    ],
    // A door width of 0 is a product with no door (escalator, car stacking
    // lift): neither row prints.
    [
      'Door size (W x H)',
      calc.doorWidthMm
        ? dims(['W', 'H'], [calc.doorWidthMm, line.doorHeightMm])
        : null,
    ],
    [
      'Car opening type',
      calc.doorWidthMm
        ? (DOOR_TYPE_LABELS[String(calc.doorType)] ?? null)
        : null,
    ],
    ['Power supply', text(line.powerSupply)],
    ['Light supply', text(line.lightSupply)],
    ['Roping', drive ? text(line.ropingRatio) : null],
    ['Traction Machine', drive ? text(line.tractionMachineType) : null],
    ['Control System', drive ? text(line.controlSystem) : null],
  ];
  return rows.filter(
    (row): row is readonly [string, string] => row[1] !== null,
  );
};

const renderSpecTable = (line: DocumentLineData): string => {
  const body = specRows(line)
    .map(
      ([label, value], index) =>
        `<tr><td><span class="rowno">${index + 1}</span>${esc(label)}</td><td>${esc(value)}</td></tr>`,
    )
    .join('');
  return body
    ? `<table class="lines spec"><tbody>${body}</tbody></table>`
    : '<p class="fineprint">No specification recorded for this line.</p>';
};

/** A line's page-2 heading: numbered and named once there is more than one. */
export const specHeading = (
  line: DocumentLineData,
  index: number,
  many: boolean,
): string =>
  many
    ? `Specification — ${line.sequence ?? index + 1}. ${
        lineProductLabel(line) ?? 'Item'
      }`
    : 'Specification';

/** Page 2 proper: one titled spec table per line. */
const renderSpecPage = (lines: readonly DocumentLineData[]): string => {
  const many = lines.length > 1;
  return lines
    .map((line, index) =>
      // A lift on Sword's sheet is printed there; the rest keep their number.
      onSwordSheet(line)
        ? ''
        : `<h2>${esc(specHeading(line, index, many))}</h2>${renderSpecTable(line)}`,
    )
    .join('');
};

export const isSwordLine = (line: DocumentLineData): boolean =>
  line.calcInput?.partner === 'SWORD';

/**
 * The lifts Sword's own sheet describes. Mirrors usesPassengerTable in
 * modules/elevator-calc/passenger-table.ts; a Sword car lift or escalator
 * has no cabin to finish, so it keeps the spec table above.
 */
const SWORD_SHEET_PRODUCTS: readonly string[] = [
  'PASSENGER',
  'HOSPITAL',
  'PANORAMIC',
  'HOME',
  'CARGO',
];

export const onSwordSheet = (line: DocumentLineData): boolean =>
  isSwordLine(line) &&
  SWORD_SHEET_PRODUCTS.includes(
    String(line.productType ?? line.technicalSpec?.productType),
  );

/**
 * FUJI's pages 3+ (its prose and the "FUJI JAPAN" component table) print
 * unless every calculated lift is Sword's (client, 2026-12-24).
 */
export const printsFujiAppendix = (
  lines: readonly DocumentLineData[],
): boolean =>
  !lines.some(isSwordLine) ||
  lines.some((line) => line.calcInput != null && !isSwordLine(line));

/** One titled table of Sword's sheet: a label column, then one per lift. */
export interface SheetSection {
  title: string;
  columns: readonly string[];
  rows: ReadonlyArray<readonly [string, readonly string[]]>;
}

/** "2250*1950mm", their way; null unless every part is there. */
const starred = (parts: readonly unknown[]): string | null => {
  const present = parts.map(text);
  return present.every((part): part is string => part !== null)
    ? `${present.join('*')}mm`
    : null;
};

/** A row per figure, a value per lift; a figure no lift has is dropped, one a lift lacks prints "—". */
const perLift = (
  lifts: readonly DocumentLineData[],
  rows: ReadonlyArray<
    readonly [string, (line: DocumentLineData) => string | null]
  >,
): ReadonlyArray<readonly [string, readonly string[]]> =>
  rows
    .map(([label, value]) => [label, lifts.map(value)] as const)
    .filter(([, values]) => values.some((value) => value !== null))
    .map(([label, values]) => [label, values.map((value) => value ?? '—')]);

const mainFeatureRows = (
  lifts: readonly DocumentLineData[],
): ReadonlyArray<readonly [string, readonly string[]]> =>
  perLift(lifts, [
    [
      'Elevator Type',
      (line) => {
        const product = String(line.productType ?? line.technicalSpec?.productType);
        return SWORD_MODEL[product] ?? productLabel(product);
      },
    ],
    ['Quantity', (line) => text(line.quantity)],
    [
      'Capacity',
      // 0 is the calculator's placeholder for no rated load.
      (line) => (line.calcInput?.capacityKg ? `${text(line.calcInput.capacityKg)}kg` : null),
    ],
    [
      'Speed',
      (line) => (line.calcInput?.speedMs == null ? null : `${text(line.calcInput.speedMs)}m/s`),
    ],
    ['No. of Floors/Stops/Openings', (line) => text(line.floorsStopsDoors)],
    [
      'Rise',
      (line) =>
        typeof line.calcInput?.travelHeightM === 'number'
          ? `${line.calcInput.travelHeightM}m`
          : null,
    ],
    ['Standard Code', () => SWORD_STANDARD_CODE],
    ['Machine Room Location', (line) => text(line.calcInput?.machineRoomType)],
    [
      'Control System',
      (line) => SWORD_CONTROL_SYSTEM[String(line.calcInput?.machineRoomType)] ?? null,
    ],
    ['Operation Type', (line) => text(line.controlSystem)],
    ['Motor Type', (line) => text(line.tractionMachineType)],
    ['Power Supply', (line) => text(line.powerSupply)],
    ['Shaft Structure', () => SWORD_SHAFT_STRUCTURE],
    ['Door Arrangement', (line) => swordDoorArrangement(line.entranceCount)],
    [
      'Door Opening Type',
      (line) => {
        const door = String(line.calcInput?.doorType);
        return SWORD_DOOR_OPENING[door] ?? DOOR_TYPE_LABELS[door] ?? null;
      },
    ],
  ]);

const dimensionRows = (
  lifts: readonly DocumentLineData[],
): ReadonlyArray<readonly [string, readonly string[]]> =>
  perLift(lifts, [
    [
      'Shaft Dimensions (W*D)',
      (line) => starred([line.technicalSpec?.shaftWidthMm, line.technicalSpec?.shaftDepthMm]),
    ],
    [
      'Clear internal cabin dimensions (W*D*H)',
      (line) =>
        starred([
          line.technicalSpec?.carWidthMm,
          line.technicalSpec?.carDepthMm,
          line.technicalSpec?.carHeightMm,
        ]),
    ],
    [
      'Clear Door Opening (W*H)',
      (line) => starred([line.calcInput?.doorWidthMm, line.doorHeightMm]),
    ],
    ['Overhead Space', (line) => starred([line.technicalSpec?.overheadClearanceMm])],
    ['Pit Depth', (line) => starred([line.technicalSpec?.pitDepthMm])],
  ]);

/** "L1", "L4": the lifts on Sword's sheet, by their line number. */
const swordLiftNames = (lines: readonly DocumentLineData[]): string[] =>
  lines.flatMap((line, index) =>
    onSwordSheet(line) ? [`L${line.sequence ?? index + 1}`] : [],
  );

/**
 * A heading on Sword's pages; on a quote with other lines too it names the
 * lifts it covers, so Sword's functions are not read as every lift's.
 */
export const swordHeading = (
  title: string,
  lines: readonly DocumentLineData[],
): string =>
  lines.every(onSwordSheet)
    ? title
    : `${title} — ${swordLiftNames(lines).join(', ')}`;

/** Lifts side by side in one table; more than this and the columns get too narrow to read. */
const LIFTS_PER_TABLE = 4;

/**
 * Sword's "Basic Information" (client, 2026-12-24), in their sections and
 * wording: the lift's own figures a column per lift, then the finishes and
 * panels every Sword lift shares. Empty when no line is on Sword's sheet.
 */
export const swordSheet = (
  lines: readonly DocumentLineData[],
): readonly SheetSection[] => {
  const lifts = lines.filter(onSwordSheet);
  if (lifts.length === 0) {
    return [];
  }
  const names = swordLiftNames(lines);
  // Rows are chosen over every lift, then cut into tables, so row 9 is the
  // same figure in each of them.
  const main = mainFeatureRows(lifts);
  const dimensions = dimensionRows(lifts);
  const slice = (
    rows: ReadonlyArray<readonly [string, readonly string[]]>,
    from: number,
  ) =>
    rows.map(
      ([label, values]) =>
        [label, values.slice(from, from + LIFTS_PER_TABLE)] as const,
    );
  const perLiftSections: SheetSection[] = [];
  for (let i = 0; i < lifts.length; i += LIFTS_PER_TABLE) {
    const columns = names.slice(i, i + LIFTS_PER_TABLE);
    perLiftSections.push(
      { title: 'Main Feature', columns, rows: slice(main, i) },
      { title: 'Dimensions', columns, rows: slice(dimensions, i) },
    );
  }
  // A list, not "L1–L4": a range would take in a FUJI lift between them.
  const all = [names.join(', ')];
  return [
    ...perLiftSections,
    ...SWORD_FIXED_SECTIONS.map((section) => ({
      title: section.title,
      columns: all,
      rows: section.rows.map(([label, value]) => [label, [value]] as const),
    })),
  ];
};

const renderSheetSection = (section: SheetSection): string => {
  const body = section.rows
    .map(
      ([label, values], index) =>
        `<tr><td><span class="rowno">${index + 1}</span>${esc(label)}</td>` +
        values.map((value) => `<td>${esc(value)}</td>`).join('') +
        `</tr>`,
    )
    .join('');
  return `<table class="lines compact sheet">
    <thead><tr><th>${esc(section.title)}</th>${section.columns
      .map((column) => `<th>${esc(column)}</th>`)
      .join('')}</tr></thead>
    <tbody>${body}</tbody>
  </table>`;
};

const renderSwordSheet = (sections: readonly SheetSection[]): string =>
  sections.length === 0
    ? ''
    : `<h2>Basic Information</h2>${sections.map(renderSheetSection).join('')}`;

/** Sword's pages after the sheet: their functions lists and the decoration pictures. */
const renderSwordAppendix = (lines: readonly DocumentLineData[]): string => `<div class="page-break">
  <h2>${esc(swordHeading('Functions', lines))}</h2>
  <table class="lines compact" style="margin-bottom:10px;">
    <thead><tr><th class="num">No.</th><th>Standard Functions</th><th class="num">No.</th><th>Standard Functions</th></tr></thead>
    <tbody>${swordStandardFunctionRows()
      .map(
        ([n1, f1, n2, f2]) =>
          `<tr><td class="num">${n1}</td><td>${esc(f1)}</td><td class="num">${n2}</td><td>${esc(f2)}</td></tr>`,
      )
      .join('')}</tbody>
  </table>
  <table class="lines compact">
    <thead><tr><th class="num">No.</th><th>Optional Functions (with Extra Cost)</th><th>Included</th></tr></thead>
    <tbody>${SWORD_OPTIONAL_FUNCTIONS.map(
      ([name, included], index) =>
        `<tr><td class="num">${index + 1}</td><td>${esc(name)}</td><td>${included ? '<b>YES</b>' : 'N/A'}</td></tr>`,
    ).join('')}</tbody>
  </table>
  <h2>${esc(swordHeading('Decoration', lines))}</h2>
  <table class="lines decoration">
    <thead><tr>${SWORD_DECORATION.map((picture) => `<th>${esc(picture.label)}</th>`).join('')}</tr></thead>
    <tbody><tr>${SWORD_DECORATION.map(
      (picture) => `<td><img src="${picture.uri}" alt="${esc(picture.label)}" /></td>`,
    ).join('')}</tr></tbody>
  </table>
</div>`;

/**
 * Pages 3+. The boilerplate is the tenant's own prose, rendered from the one
 * row that owns it; `white-space: pre-line` keeps the paragraphing they typed
 * without letting any markup through (`esc` runs first).
 */
const renderAppendix = (o: CommercialDocumentOptions): string => {
  const sections = (o.boilerplate ?? [])
    .filter((section) => section.title || section.body)
    .map(
      (section) =>
        `${section.title ? `<h2>${esc(section.title)}</h2>` : ''}` +
        `${section.body ? `<div class="prose">${esc(section.body)}</div>` : ''}`,
    )
    .join('');

  const components = o.components ?? [];
  const componentTable =
    components.length === 0
      ? ''
      : `<h2>Component Specification</h2>
      <table class="lines compact">
        <thead><tr><th class="num">No.</th><th>Component Name</th><th>Brand</th><th>Remark</th></tr></thead>
        <tbody>${components
          .map(
            (component, index) =>
              `<tr><td class="num">${esc(component.sequence ?? index + 1)}</td>` +
              `<td>${esc(component.componentName)}</td>` +
              `<td>${esc(component.brand ?? '—')}</td>` +
              `<td>${esc(component.remark ?? '')}</td></tr>`,
          )
          .join('')}</tbody>
      </table>`;

  return sections || componentTable
    ? `<div class="page-break">${sections}${componentTable}</div>`
    : '';
};

/**
 * The whole body, pages 1..n, ready to hand to `renderLayout`. The letterhead
 * and footer are NOT here: they are page margin boxes drawn by Chromium on
 * every page (see layout.ts / DocumentPdfService).
 */
export const renderCommercialBody = (o: CommercialDocumentOptions): string => `
  ${renderReferencePlate(o.plate)}

  ${renderParties(o.branding, {
    label: 'To',
    lines: [o.projectName, ...(o.projectAddress ? [o.projectAddress] : [])],
  })}

  <h2>Offer</h2>
  ${renderLineTable(o.lines)}
  ${renderTotals(o)}

  ${renderPaymentTerms(o.paymentTerms ?? [])}
  ${renderCommercialTerms(o.terms)}

  ${o.notes ? `<h2>Special notes</h2><div class="notes">${esc(o.notes)}</div>` : ''}

  ${renderSignatureBlock(o.branding)}

  <div class="page-break">${renderSpecPage(o.lines)}${renderSwordSheet(swordSheet(o.lines))}</div>

  ${o.lines.some(onSwordSheet) ? renderSwordAppendix(o.lines) : ''}
  ${printsFujiAppendix(o.lines) ? renderAppendix(o) : ''}`;
