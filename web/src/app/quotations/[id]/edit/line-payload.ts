import type {
  CalcInputPayload,
  CreateQuotationLinePayload,
  ProductType,
  ProductTypeRow,
} from '../../../../lib/api';
import {
  VEHICLE_STANDARD,
  figure,
  hasDoor,
  hasMachineRoom,
  isStandardLift,
  usesRise,
} from '../../../../lib/lift-form';

/** Everything a line holds, as strings — what the inputs actually carry. */
export interface LineDraft {
  productType: ProductType;
  /** A passenger lift is picked from the standard table by its shaft. */
  shaftWidthMm: string;
  shaftDepthMm: string;
  capacityKg: string;
  /** Typed over the standard table's load, and the persons; blank derives them. */
  capacityKgOverride: string;
  capacityPersonsOverride: string;
  stops: string;
  /** Typed in place of 3.5 m × the stops; blank derives it. */
  travelHeightMOverride: string;
  /** Typed over the standard table's speed and car; blank takes the table's. */
  speedMsOverride: string;
  carWidthMmOverride: string;
  carDepthMmOverride: string;
  carHeightMmOverride: string;
  travelHeightM: string;
  speedMs: string;
  partner: 'FUJI' | 'SWORD';
  machineRoomType: 'MR' | 'MRL';
  doorType: 'CENTER_OPEN' | 'TELESCOPIC' | 'SWING';
  doorWidthMm: string;
  buildingUsage: 'RESIDENTIAL' | 'COMMERCIAL' | 'HOSPITAL' | 'INDUSTRIAL';
  marginPercent: string;
  quantity: string;
  machineRoomLabel: string;
  floorLabels: string;
  floorDisplaySummary: string;
  doorHeightMm: string;
  ropingRatio: string;
  tractionMachineType: string;
  controlSystem: string;
  powerSupply: string;
  lightSupply: string;
  entranceCount: string;
  specSummary: string;
}

/**
 * The spec-sheet half is prefilled from the client's own proforma rather
 * than left blank: those ten rows are the same on nine quotes out of ten,
 * and a blank field is what made them paste boilerplate that then drifted
 * (their page 2 says Simplex where page 3 says Duplex). Typed-over when
 * a lift is genuinely different, ignored otherwise.
 */
export const NEW_LINE: LineDraft = {
  productType: 'PASSENGER',
  shaftWidthMm: '1835',
  shaftDepthMm: '1750',
  capacityKg: '1000',
  capacityKgOverride: '',
  capacityPersonsOverride: '',
  stops: '12',
  travelHeightMOverride: '',
  speedMsOverride: '',
  carWidthMmOverride: '',
  carDepthMmOverride: '',
  carHeightMmOverride: '',
  travelHeightM: '45',
  speedMs: '1.6',
  partner: 'FUJI',
  machineRoomType: 'MRL',
  doorType: 'CENTER_OPEN',
  doorWidthMm: '900',
  buildingUsage: 'COMMERCIAL',
  marginPercent: '0',
  quantity: '1',
  machineRoomLabel: 'MRL',
  floorLabels: '',
  floorDisplaySummary: '',
  doorHeightMm: '2100',
  ropingRatio: '2:1',
  tractionMachineType: 'Gearless',
  controlSystem: 'Simplex',
  powerSupply: '380V AC 50HZ 3-phase 4 lines',
  lightSupply: '240V AC 50HZ Single phase',
  entranceCount: '1',
  specSummary: '',
};

/**
 * The speed a line's draft holds for a lift outside the table. A typed one
 * prints on the lift it was typed for; kept here, a move to another product
 * would send it as that product's own speed, which sizes its motor and rail.
 */
export const speedForDraft = (
  calc: Partial<Pick<CalcInputPayload, 'speedMs' | 'speedMsOverride'>> | null,
): string =>
  calc?.speedMs == null || calc.speedMsOverride != null
    ? NEW_LINE.speedMs
    : String(calc.speedMs);

export const num = (value: string, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && value.trim() !== '' ? parsed : fallback;
};

/** Blank means "leave it alone": the API's validators reject null on every
 *  spec field, so an empty box omits the key instead of blanking it. */
const text = (value: string): string | undefined =>
  value.trim() === '' ? undefined : value.trim();

export const toPayload = (
  draft: LineDraft,
  products: readonly ProductTypeRow[],
): CreateQuotationLinePayload => {
  const floorLabels = text(draft.floorLabels);
  const overTheTable = (value: string): number | null =>
    isStandardLift(draft.productType) ? (figure(value) ?? null) : null;
  // A calculation box left blank is left out, not filled with the demo lift:
  // a cleared shaft width was saved as 1835 and quoted the 8-person lift
  // (2026-10-23). The server keeps the stored figure on an update and
  // refuses an add that lacks one.
  return {
    productType: draft.productType,
    // Shaft and floors for a standard lift; the classic figures for the rest.
    // Stops (or the floor labels) double as the floor count.
    ...(isStandardLift(draft.productType)
      ? {
          shaftWidthMm: figure(draft.shaftWidthMm),
          shaftDepthMm: figure(draft.shaftDepthMm),
        }
      : {
          // A vehicle product is quoted against the building's opening; an
          // escalator against its width alone, and carries no rated load.
          ...(VEHICLE_STANDARD[draft.productType]
            ? {
                shaftWidthMm: figure(draft.shaftWidthMm),
                ...(VEHICLE_STANDARD[draft.productType]?.shaftDepthMm !==
                undefined
                  ? { shaftDepthMm: figure(draft.shaftDepthMm) }
                  : {}),
              }
            : {}),
          ...(VEHICLE_STANDARD[draft.productType]?.ratedLoad === false
            ? {}
            : { capacityKg: figure(draft.capacityKg) }),
          // Only a rise-priced product (the escalator) sends this: its rise.
          // Every other lift's typed travel goes as the override below.
          ...(usesRise(products, draft.productType)
            ? { travelHeightM: figure(draft.travelHeightM) }
            : {}),
          speedMs: figure(draft.speedMs),
          ...(hasDoor(draft.productType)
            ? {
                doorType: draft.doorType,
                doorWidthMm: figure(draft.doorWidthMm),
              }
            : {}),
        }),
    // Null when blank, unlike the figures above: the server keeps a stored
    // line's absent key, and a cleared box means "derive it again". The load
    // overrides the standard table only; an escalator has no persons.
    capacityKgOverride: isStandardLift(draft.productType)
      ? (figure(draft.capacityKgOverride) ?? null)
      : null,
    capacityPersonsOverride:
      VEHICLE_STANDARD[draft.productType]?.ratedLoad === false
        ? null
        : (figure(draft.capacityPersonsOverride) ?? null),
    travelHeightMOverride: usesRise(products, draft.productType)
      ? null
      : (figure(draft.travelHeightMOverride) ?? null),
    speedMsOverride: overTheTable(draft.speedMsOverride),
    carWidthMmOverride: overTheTable(draft.carWidthMmOverride),
    carDepthMmOverride: overTheTable(draft.carDepthMmOverride),
    carHeightMmOverride: overTheTable(draft.carHeightMmOverride),
    partner: draft.partner,
    ...(hasMachineRoom(draft.productType)
      ? { machineRoomType: draft.machineRoomType }
      : {}),
    buildingUsage: draft.buildingUsage,
    marginPercent: num(draft.marginPercent, 0),
    quantity: num(draft.quantity, 1),
    // Floors win where they are given — their count IS the stop count, and
    // sending both invites the two to disagree.
    ...(floorLabels ? { floorLabels } : { stops: figure(draft.stops) }),
    // An escalator has no machine room; the API clears its label.
    machineRoomLabel: hasMachineRoom(draft.productType)
      ? text(draft.machineRoomLabel)
      : undefined,
    // Sent even when empty, unlike its neighbours: an empty value is a
    // meaningful instruction here — print the compressed form again.
    floorDisplaySummary: draft.floorDisplaySummary.trim(),
    doorHeightMm: draft.doorHeightMm.trim()
      ? num(draft.doorHeightMm, 2100)
      : undefined,
    ropingRatio: text(draft.ropingRatio),
    tractionMachineType: text(draft.tractionMachineType),
    controlSystem: text(draft.controlSystem),
    powerSupply: text(draft.powerSupply),
    lightSupply: text(draft.lightSupply),
    entranceCount: draft.entranceCount.trim()
      ? num(draft.entranceCount, 1)
      : undefined,
    // Sent even when empty, as the floor display is: an empty description
    // means "write it again from the figures".
    specSummary: draft.specSummary.trim(),
  };
};
