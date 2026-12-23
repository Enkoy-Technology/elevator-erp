export const MACHINE_ROOM_TYPES = ['MR', 'MRL'] as const;
export type MachineRoomType = (typeof MACHINE_ROOM_TYPES)[number];

/**
 * Whose lift is quoted (client, 2026-12-23). Sword's passenger-class base
 * price is the product's own plus `SWORD_BASE_PREMIUM_ETB`, and its specification comes
 * from the company table, as Sword has no catalogue here yet.
 */
export const PARTNERS = ['FUJI', 'SWORD'] as const;
export type Partner = (typeof PARTNERS)[number];

export const DOOR_TYPES = ['CENTER_OPEN', 'TELESCOPIC', 'SWING'] as const;
export type DoorType = (typeof DOOR_TYPES)[number];

export const BUILDING_USAGES = [
  'RESIDENTIAL',
  'COMMERCIAL',
  'HOSPITAL',
  'INDUSTRIAL',
] as const;
export type BuildingUsage = (typeof BUILDING_USAGES)[number];

/**
 * What is being sold: the `code` of a row in the tenant's product list
 * (`product_types`, editable under Settings). Drives the base price and the
 * per-stop / per-kg rates; the technical block is still computed with the
 * EN 81 lift formulas for any product whose `liftGeometry` is on.
 */
export type ProductType = string;

export interface CalcInput {
  productType: ProductType;
  /** FUJI when not sent; absent on lines stored before 2026-12-23. */
  partner?: Partner;
  capacityKg: number;
  stops: number;
  travelHeightM: number;
  speedMs: number;
  /** Absent for an escalator, which has no machine room. */
  machineRoomType?: MachineRoomType;
  doorType: DoorType;
  doorWidthMm: number;
  buildingUsage: BuildingUsage;
  marginPercent: number;
  taxPercent: number;
  /**
   * Standard-lift mode (passenger lifts): the building's shaft and floor
   * count pick a row of the company's table, which then fills capacity,
   * stops, travel, speed and door above. Kept on the input so a quotation
   * line remembers what was typed, not only what was derived.
   */
  shaftWidthMm?: number;
  shaftDepthMm?: number;
  floors?: number;
  /**
   * Typed over what the calculator derives (client, 2026-10-29): a rated
   * load in place of the standard table's — a lift outside the table types
   * its load as `capacityKg` — and the persons the specification prints.
   * Kept apart from `capacityKg` so a line remembers which figure was typed
   * and which came from the table.
   */
  capacityKgOverride?: number;
  capacityPersonsOverride?: number;
  /**
   * The travel typed in place of 3.5 m × the floors (client, 2026-11-04):
   * printed, never priced. Kept apart from `travelHeightM`, which a stored
   * line carries back on every edit: only this one says a person typed it,
   * so a travel nobody typed still follows the floors.
   */
  travelHeightMOverride?: number;
  /**
   * The speed and the car typed over a standard lift's table figures, or in
   * place of a car the table does not have (client, 2026-11-05): printed,
   * never priced. A lift outside the table types its speed as `speedMs`.
   */
  speedMsOverride?: number;
  carWidthMmOverride?: number;
  carDepthMmOverride?: number;
  carHeightMmOverride?: number;
}

/**
 * What the calculator was asked: the classic fields are optional because a
 * passenger lift can be fully described by its shaft and floors instead.
 * `ElevatorCalcService.resolve` turns this into a complete CalcInput.
 */
export type CalcRequest = Pick<
  CalcInput,
  | 'productType'
  | 'marginPercent'
  | 'taxPercent'
  | 'shaftWidthMm'
  | 'shaftDepthMm'
  | 'floors'
> &
  Partial<
    Pick<
      CalcInput,
      | 'capacityKg'
      | 'stops'
      | 'travelHeightM'
      | 'speedMs'
      | 'partner'
      | 'machineRoomType'
      | 'doorType'
      | 'doorWidthMm'
      | 'buildingUsage'
    >
  > & {
    /** Null clears a typed figure: how a line goes back to the derived one. */
    capacityKgOverride?: number | null;
    capacityPersonsOverride?: number | null;
    travelHeightMOverride?: number | null;
    speedMsOverride?: number | null;
    carWidthMmOverride?: number | null;
    carDepthMmOverride?: number | null;
    carHeightMmOverride?: number | null;
  };

/**
 * Every field except `productType` is null for products without lift geometry: §4.1
 * defines EN 81 *lift* geometry, and an escalator has no car, counterweight
 * or guide rail. Nulling them here — at the one place that produces them —
 * is what keeps a counterweight mass off an escalator quotation, since both
 * document renderers and the calculator screen already drop absent keys.
 */
export interface TechnicalSpecs {
  productType: ProductType;
  /** Absent on snapshots taken before 2026-12-23. */
  partner?: Partner;
  capacityPersons: number | null;
  carWidthMm: number | null;
  carDepthMm: number | null;
  carHeightMm: number | null;
  /** The shaft the lift is specified for — the building's own, as entered. */
  shaftWidthMm: number | null;
  shaftDepthMm: number | null;
  /**
   * For a standard passenger lift: the table row it is built as, e.g.
   * "8-person lift, 1835 × 1750 mm standard shaft". Null for the classic
   * (computed) geometry and on snapshots taken before this field existed.
   */
  standardLift: string | null;
  pitDepthMm: number | null;
  overheadClearanceMm: number | null;
  counterweightMassKg: string | null;
  motorPowerKw: string | null;
  guideRailSpec: string | null;
  machineRoomWidthMm: number | null;
  machineRoomDepthMm: number | null;
  machineRoomHeightMm: number | null;
  /**
   * What the calculator told the salesperson about this lift (a shaft too
   * small for its load, a non-standard shaft, a capped speed), kept with a
   * stored line so the line editor, which has no calculator screen, still
   * shows it. Never printed; absent when there was nothing to say.
   */
  notes?: string[];
}

/** Money fields serialized to 2-decimal strings (ETB). */
export interface PricingBreakdown {
  basePrice: string;
  stopsAdjustment: string;
  capacityAdjustment: string;
  /**
   * Present only when the tenant's price list is VAT-inclusive: the VAT
   * divided out of the list figure so that `totalBeforeMargin` is net.
   * base + stops + capacity − this = totalBeforeMargin.
   */
  listVatIncluded?: string;
  /**
   * The tenant's VAT percent that `listVatIncluded` was divided out at,
   * e.g. '15.00' — set whenever it is. A quotation charging this same rate
   * prices the line at the sheet figure itself rather than re-adding VAT to
   * the rounded net, which drifted a cent off the sheet (client testing,
   * 2026-10-23). Absent on snapshots taken before it existed.
   */
  listVatPercent?: string;
  totalBeforeMargin: string;
  marginAmount: string;
  subtotalWithMargin: string;
  taxAmount: string;
  totalPrice: string;
}

export interface CalcResult {
  technical: TechnicalSpecs;
  pricing: PricingBreakdown;
  /** The complete input the figures were computed from — derived fields filled in. */
  input: CalcInput;
  /** Things worth telling the person quoting: a non-standard shaft, a capped speed. */
  notes: string[];
  /** How the list price was built: the formula that applied, and the same with this lift's figures in. */
  formula: { text: string; working: string };
}
