import { BadRequestException, Injectable } from '@nestjs/common';

import {
  FormulaError,
  formulaUsesRise,
  renderFormula,
} from '../../common/formula';

import {
  computeCarDimensions,
  computeCounterweightMassKg,
  computeMachineRoom,
  computeMotorPowerKw,
  computePitDepthMm,
  computeProductPrice,
  computeShaftDimensions,
  D,
  money,
  passengerCapacity,
  qty2,
  selectGuideRail,
} from './calc-math';
import {
  type FujiLift,
  fujiSpeed,
  fujiRange,
  fujiType,
  selectFujiLift,
} from './fuji-catalogue';
import { hasDoor, hasMachineRoom, VEHICLE_SPECS } from './vehicle-specs';
import {
  doorForShaft,
  PASSENGER_CAR_HEIGHT_MM,
  type PassengerLift,
  selectPassengerLift,
  shaftLabel,
  speedForFloors,
  usesPassengerTable,
} from './passenger-table';
import { ProductTypesRepository } from './product-types.repository';
import type {
  CalcInput,
  CalcResult,
  TechnicalSpecs,
  CalcRequest,
} from './types';

/**
 * §4.1 defines lift geometry only. Escalators and car platform lifts are
 * priced flat (§4.2.1) and have no EN 81 car, shaft, counterweight or rail —
 * so they carry no technical block rather than a lift's one.
 */
const EMPTY_GEOMETRY: Omit<TechnicalSpecs, 'productType'> = {
  capacityPersons: null,
  carWidthMm: null,
  carDepthMm: null,
  carHeightMm: null,
  shaftWidthMm: null,
  shaftDepthMm: null,
  standardLift: null,
  pitDepthMm: null,
  overheadClearanceMm: null,
  counterweightMassKg: null,
  motorPowerKw: null,
  guideRailSpec: null,
  machineRoomWidthMm: null,
  machineRoomDepthMm: null,
  machineRoomHeightMm: null,
};

@Injectable()
export class ElevatorCalcService {
  constructor(private readonly productTypes: ProductTypesRepository) {}

  async calculateSpecs(
    tenantId: string,
    request: CalcRequest,
  ): Promise<CalcResult> {
    const [product, { formula, priceListVatPercent }] = await Promise.all([
      this.productTypes.findByCode(tenantId, request.productType),
      this.productTypes.pricingSettings(tenantId),
    ]);
    if (!product) {
      throw new BadRequestException(
        `Unknown product type "${request.productType}" — add it under Settings → Products & prices`,
      );
    }

    const applied = product.formula ?? formula;
    const pricesOnRise = formulaUsesRise(applied);
    const { input, technical, notes, pricedKg } = withTypedTravel(
      request,
      withTypedPersons(
        request,
        resolve(request, product.liftGeometry, pricesOnRise),
      ),
      pricesOnRise,
    );
    if (product.minCapacityKg !== null && pricedKg < product.minCapacityKg) {
      throw new BadRequestException(
        `${product.name} is sold from ${product.minCapacityKg.toLocaleString('en-US')} kg — ${pricedKg.toLocaleString('en-US')} kg is below the minimum.`,
      );
    }
    const vehicle = VEHICLE_SPECS[product.code];
    if (vehicle) {
      if (input.speedMs < vehicle.speed.min || input.speedMs > vehicle.speed.max) {
        throw new BadRequestException(
          `${product.name} is specified at ${vehicle.speed.min}–${vehicle.speed.max} m/s — ${input.speedMs} m/s is outside the company's standard.`,
        );
      }
      if (
        vehicle.door &&
        (input.doorWidthMm < vehicle.door.min ||
          input.doorWidthMm > vehicle.door.max)
      ) {
        throw new BadRequestException(
          `${product.name} is specified with a ${vehicle.door.min.toLocaleString('en-US')}–${vehicle.door.max.toLocaleString('en-US')} mm door opening — ${input.doorWidthMm.toLocaleString('en-US')} mm is outside the company's standard.`,
        );
      }
    }

    // Sword's passenger-class lifts list at FUJI's base plus the premium; its
    // car lifts and escalator at FUJI's own price (client, 2026-12-23).
    const sword =
      input.partner === 'SWORD' && usesPassengerTable(product.code);
    const rates = sword
      ? {
          ...product,
          basePriceEtb: D(product.basePriceEtb)
            .plus(SWORD_BASE_PREMIUM_ETB)
            .toFixed(2),
        }
      : product;
    if (sword) {
      notes.push(
        `Sword: ${SWORD_BASE_PREMIUM_ETB.toLocaleString('en-US')} ETB on the base price.`,
      );
    }

    let priced: ReturnType<typeof computeProductPrice>;
    try {
      priced = computeProductPrice(
        rates,
        input.stops,
        pricedKg,
        input.travelHeightM,
        applied,
      );
    } catch (err) {
      if (err instanceof FormulaError) {
        throw new BadRequestException(
          `The pricing formula ${product.formula ? `on ${product.name}` : 'under Settings'} cannot be evaluated: ${err.message}`,
        );
      }
      throw err;
    }
    const { basePrice, stopsAdjustment, capacityAdjustment } = priced;
    const listPrice = basePrice.plus(stopsAdjustment).plus(capacityAdjustment);
    if (!listPrice.isFinite() || listPrice.isNegative()) {
      throw new BadRequestException(
        `The pricing formula under Settings gives ${listPrice.toFixed(2)} for ${input.stops} stops at ${pricedKg} kg; a list price cannot be negative.`,
      );
    }
    // The client's sheet is gross — 7,000,000 is what the customer pays,
    // VAT in — so the net is the list divided by 1.15, and VAT is what is
    // left, not list × 15%: that way net + VAT is the sheet figure exactly.
    const listVatIncluded =
      priceListVatPercent === null || D(priceListVatPercent).isZero()
        ? null
        : listPrice.minus(
            listPrice.div(D(1).plus(D(priceListVatPercent).div(100))).toDP(2),
          );
    const totalBeforeMargin =
      listVatIncluded === null ? listPrice : listPrice.minus(listVatIncluded);
    const marginAmount = totalBeforeMargin.mul(D(input.marginPercent).div(100));
    const subtotalWithMargin = totalBeforeMargin.plus(marginAmount);
    const taxAmount = subtotalWithMargin.mul(D(input.taxPercent).div(100));
    const totalPrice = subtotalWithMargin.plus(taxAmount);

    const productValues = {
      perStop: product.perStopEtb,
      perKg: product.perKgEtb,
      refN: product.refStops,
      refC: product.refCapacityKg,
      kgStep: product.kgStep,
    };

    return {
      // Documents fed only by the technical block (the warranty certificate)
      // print the partner from here.
      technical: {
        ...technical,
        partner: input.partner,
        ...(sword ? { pitDepthMm: SWORD_PIT_MM } : {}),
      },
      formula: {
        text: renderFormula(applied, productValues),
        working: `${renderFormula(applied, {
          ...productValues,
          base: rates.basePriceEtb,
          N: input.stops,
          C: pricedKg,
          rise: input.travelHeightM,
        })} = ${renderFormula(money(listPrice), {})}${
          listVatIncluded === null
            ? ''
            : `; less ${priceListVatPercent}% VAT included in the list = ${renderFormula(money(totalBeforeMargin), {})}`
        }`,
      },
      pricing: {
        basePrice: money(basePrice),
        stopsAdjustment: money(stopsAdjustment),
        capacityAdjustment: money(capacityAdjustment),
        ...(listVatIncluded === null
          ? {}
          : {
              listVatIncluded: money(listVatIncluded),
              listVatPercent: D(priceListVatPercent!).toFixed(2),
            }),
        totalBeforeMargin: money(totalBeforeMargin),
        marginAmount: money(marginAmount),
        subtotalWithMargin: money(subtotalWithMargin),
        taxAmount: money(taxAmount),
        totalPrice: money(totalPrice),
      },
      input,
      notes,
    };
  }
}

type Resolved = {
  input: CalcInput;
  technical: TechnicalSpecs;
  notes: string[];
  /** The load of the machine sold, which the formula prices: a typed rated load only prints. */
  pricedKg: number;
};

/**
 * Complete the request. Standard-lift mode (a passenger-class request
 * carrying a shaft and floors) reads the FUJI catalogue first: the biggest
 * lift whose shaft fits brings its car, door, pit, overhead, power and
 * machine room. Where none fits, the company's table is the fallback: the
 * shaft's area picks the lift, the shaft's width gives the door, and the
 * overhead is the standard one. Either way the floors give stops, travel
 * (3.5 m a floor) and the speed band, capped at what that lift allows, and a
 * figure typed over the table's prints in its place. A Sword lift reads the
 * company's table alone. Classic mode requires every figure and computes the
 * EN 81 geometry.
 */
const resolve = (
  request: CalcRequest,
  liftGeometry: boolean,
  pricesOnRise: boolean,
): Resolved => {
  const notes: string[] = [];
  const partner = request.partner ?? 'FUJI';
  const machineRoomType = request.machineRoomType ?? 'MRL';
  const buildingUsage = request.buildingUsage ?? 'COMMERCIAL';

  const standard =
    usesPassengerTable(request.productType) &&
    request.shaftWidthMm !== undefined &&
    request.shaftDepthMm !== undefined &&
    request.floors !== undefined;

  if (standard) {
    const shaftWidthMm = request.shaftWidthMm!;
    const shaftDepthMm = request.shaftDepthMm!;
    const floors = request.floors!;
    // The FUJI catalogue first, the company table as the fallback, and for
    // a shaft above the catalogue's range (client, 2026-12-16). A Sword lift
    // reads the company table alone (2026-12-23).
    const range =
      partner === 'FUJI' ? fujiRange(request.productType, machineRoomType) : null;
    const aboveRange =
      range !== null &&
      shaftWidthMm > range.widthMm &&
      shaftDepthMm > range.depthMm;
    const fuji =
      aboveRange || range === null
        ? null
      : selectFujiLift(
          request.productType,
          machineRoomType,
          shaftWidthMm,
          shaftDepthMm,
        );
    if (aboveRange) {
      notes.push(
        `${shaftWidthMm} × ${shaftDepthMm} mm is bigger than every FUJI catalogue shaft (up to ${range.widthMm} × ${range.depthMm} mm); quoted from the company table.`,
      );
    } else if (!fuji && range !== null) {
      notes.push(
        `No FUJI catalogue lift fits ${shaftWidthMm} × ${shaftDepthMm} mm; quoted from the company table.`,
      );
    }
    const lift = fuji
      ? fujiAsTableRow(fuji)
      : companyTableLift(request, shaftWidthMm, shaftDepthMm, notes);
    const bandSpeed = speedForFloors(floors);
    const tableSpeed = Math.min(bandSpeed, lift.maxSpeedMs);
    // The speed and the car are typed over the table's on the specification
    // (client, 2026-11-05). Neither is in any price formula.
    const typedSpeed = request.speedMsOverride ?? undefined;
    // Pit, overhead and power follow the speed printed, as near as the
    // catalogue has it.
    const printedSpeed = typedSpeed ?? tableSpeed;
    const fujiFigures = fuji ? fujiSpeed(fuji, printedSpeed) : null;
    if (fuji && fujiFigures) {
      const exact =
        fuji.shaftWidthMm === shaftWidthMm && fuji.shaftDepthMm === shaftDepthMm;
      const door =
        fuji.doorType === null
          ? ''
          : fuji.doorType === 'SWING'
            ? ', side opening'
            : ', centre opening';
      notes.push(
        `FUJI catalogue ${fujiType(fuji, fujiFigures.speedMs)}${door}, for a ${fuji.shaftWidthMm} × ${fuji.shaftDepthMm} mm shaft${exact ? '' : `: the biggest in the catalogue that fits ${shaftWidthMm} × ${shaftDepthMm} mm`}.`,
      );
      if (printedSpeed > fujiFigures.speedMs) {
        notes.push(
          `Pit, overhead and motor are the catalogue's for ${fujiFigures.speedMs} m/s, its fastest; ${printedSpeed} m/s is above it, to be confirmed by the manufacturer's drawing.`,
        );
      }
    }
    if ((typedSpeed ?? tableSpeed) === tableSpeed && tableSpeed < bandSpeed) {
      notes.push(
        `${floors} floors call for ${bandSpeed} m/s; this lift's maximum is ${lift.maxSpeedMs} m/s, so that is what is quoted.`,
      );
    }
    if (typedSpeed !== undefined && typedSpeed !== tableSpeed) {
      notes.push(
        `Speed typed as ${typedSpeed} m/s; the table gives this lift ${tableSpeed} m/s. The list price stays the same.`,
      );
    }
    const carWidthMm = request.carWidthMmOverride ?? lift.carWidthMm;
    const carDepthMm = request.carDepthMmOverride ?? lift.carDepthMm;
    const carHeightMm = request.carHeightMmOverride ?? PASSENGER_CAR_HEIGHT_MM;
    // The documents leave out a car with a size missing, so half of one
    // would vanish from the offer while the screen showed it.
    if (
      (carWidthMm === null) !== (carDepthMm === null) ||
      (carWidthMm === null && request.carHeightMmOverride != null)
    ) {
      throw new BadRequestException(
        `The table has no car for ${lift.loadKg} kg: type its width and depth together.`,
      );
    }
    const typedCar = `${carWidthMm} × ${carDepthMm} × ${carHeightMm} mm`;
    const tableCar = `${lift.carWidthMm} × ${lift.carDepthMm} × ${PASSENGER_CAR_HEIGHT_MM} mm`;
    if (carWidthMm !== null && carDepthMm !== null && typedCar !== tableCar) {
      notes.push(
        `Car typed as ${typedCar}; the table's is ${lift.carWidthMm === null ? 'still to be confirmed' : tableCar}. The list price stays the same.`,
      );
    }
    // Said, not refused, as with a vehicle's opening (client, 2026-10-23). The
    // table's own car can miss too: the formula sees a shaft's area, not its shape.
    if (
      carWidthMm !== null &&
      carDepthMm !== null &&
      (carWidthMm >= shaftWidthMm || carDepthMm >= shaftDepthMm)
    ) {
      notes.push(
        `A ${carWidthMm} × ${carDepthMm} mm car does not fit a ${shaftWidthMm} × ${shaftDepthMm} mm shaft; to be confirmed by the manufacturer's drawing.`,
      );
    }
    // A catalogue lift brings its own door; the home lift's table names no
    // type, so the shaft's width still decides that.
    const door = fuji
      ? {
          doorType: fuji.doorType ?? doorForShaft(shaftWidthMm, lift).doorType,
          doorWidthMm: fuji.doorWidthMm,
        }
      : doorForShaft(shaftWidthMm, lift);
    if (carWidthMm !== null && door.doorWidthMm > carWidthMm) {
      notes.push(
        `A ${door.doorWidthMm} mm door is wider than the ${carWidthMm} mm car; to be confirmed by the manufacturer's drawing.`,
      );
    }
    // A typed load prints in place of the table's (client, 2026-10-29); the
    // shaft still names the machine, and that is what is priced. Pricing the
    // typed load let a lower one cut the price past the discount sign-off
    // while the bigger machine was still installed (security review).
    const typedKg = request.capacityKgOverride ?? undefined;
    const capacityKg = typedKg ?? lift.loadKg;
    if (typedKg !== undefined && typedKg !== lift.loadKg) {
      notes.push(
        `Rated load typed as ${typedKg} kg; the standard lift for this shaft is the ${lift.persons}-person ${lift.loadKg} kg, and it is priced as that lift.`,
      );
    }
    // The row's head count beside a different one typed would contradict it
    // on the documents; a typed figure that is the table's own changes nothing.
    const persons =
      request.capacityPersonsOverride ??
      (typedKg === undefined ? lift.persons : passengerCapacity(capacityKg));
    const asTable = capacityKg === lift.loadKg && persons === lift.persons;
    const input: CalcInput = {
      productType: request.productType,
      partner,
      capacityKg,
      stops: floors,
      // The client's rule: 3,500 mm per floor, times the floor count.
      travelHeightM: Number((floors * FLOOR_HEIGHT_M).toFixed(2)),
      speedMs: typedSpeed ?? tableSpeed,
      machineRoomType,
      ...door,
      buildingUsage,
      marginPercent: request.marginPercent,
      taxPercent: request.taxPercent,
      shaftWidthMm,
      shaftDepthMm,
      floors,
      ...(typedKg === undefined ? {} : { capacityKgOverride: typedKg }),
      speedMsOverride: typedSpeed,
      carWidthMmOverride: request.carWidthMmOverride ?? undefined,
      carDepthMmOverride: request.carDepthMmOverride ?? undefined,
      carHeightMmOverride: request.carHeightMmOverride ?? undefined,
    };
    const technical: TechnicalSpecs = {
      ...EMPTY_GEOMETRY,
      productType: request.productType,
      // withTypedPersons puts a typed head count in its place.
      capacityPersons:
        typedKg === undefined ? lift.persons : passengerCapacity(capacityKg),
      carWidthMm,
      carDepthMm,
      carHeightMm,
      overheadClearanceMm: fujiFigures?.overheadMm ?? STANDARD_OVERHEAD_MM,
      ...(fuji && fujiFigures
        ? {
            pitDepthMm: fujiFigures.pitMm,
            motorPowerKw: fujiFigures.powerKw.toFixed(2),
            // The catalogue gives the room's floor, not its height.
            machineRoomWidthMm: fuji.machineRoom?.widthMm ?? null,
            machineRoomDepthMm: fuji.machineRoom?.depthMm ?? null,
          }
        : {}),
      // The building's shaft, as entered — what the salesperson typed must
      // be what the spec sheet says. The standard row it maps to is named
      // beside it rather than silently replacing it.
      shaftWidthMm,
      shaftDepthMm,
      standardLift: `${asTable ? `${lift.persons}-person lift, ` : ''}${shaftLabel(lift)}`,
    };
    return { input, technical, notes, pricedKg: lift.loadKg };
  }

  const vehicle = VEHICLE_SPECS[request.productType];
  const required: (keyof CalcRequest)[] = ['stops', 'speedMs'];
  if (hasDoor(request.productType)) {
    required.push('doorType', 'doorWidthMm');
  }
  if (!vehicle || vehicle.ratedLoad) {
    required.push('capacityKg');
  }
  if (vehicle) {
    // Every vehicle product is quoted against the building's opening; the
    // escalator against its width alone (client, 2026-10-07).
    required.push('shaftWidthMm');
    if (vehicle.shaftMm.minDepth !== undefined) {
      required.push('shaftDepthMm');
    }
  }
  const missing = required.filter((key) => request[key] === undefined);
  if (missing.length > 0) {
    throw new BadRequestException(
      usesPassengerTable(request.productType)
        ? 'Give the shaft (shaftWidthMm, shaftDepthMm) and floors, or every figure: ' +
            missing.join(', ')
        : `Missing ${missing.join(', ')}`,
    );
  }
  if (vehicle) {
    const { minWidth, minDepth } = vehicle.shaftMm;
    if (request.shaftWidthMm! < minWidth) {
      throw new BadRequestException(
        `${request.productType === 'ESCALATOR' ? `An escalator needs a width of at least ${minWidth.toLocaleString('en-US')} mm` : `This product needs an opening at least ${minWidth.toLocaleString('en-US')} mm wide`} — ${request.shaftWidthMm!.toLocaleString('en-US')} mm is below the company's standard.`,
      );
    }
    if (minDepth !== undefined && request.shaftDepthMm! < minDepth) {
      throw new BadRequestException(
        `This product needs a shaft at least ${minDepth.toLocaleString('en-US')} mm deep — ${request.shaftDepthMm!.toLocaleString('en-US')} mm is below the company's standard.`,
      );
    }
  }
  const input: CalcInput = {
    productType: request.productType,
    partner,
    // An escalator has no rated load; 0 keeps the price formula's C defined.
    capacityKg: vehicle && !vehicle.ratedLoad ? 0 : request.capacityKg!,
    stops: request.stops!,
    // The client's rule for every lift, unless a travel is typed (see
    // withTypedTravel): 3,500 mm per floor × the stops. Only a product priced
    // on its rise (the escalator) keeps its own figure here. Anything else sent here is stale — a line edit merges the
    // stored input, so a 2-stop car lift re-saved with 5 stops still
    // carried 7 m (client testing, 2026-10-23).
    travelHeightM:
      (pricesOnRise ? request.travelHeightM : undefined) ??
      Number((request.stops! * FLOOR_HEIGHT_M).toFixed(2)),
    speedMs: request.speedMs!,
    // An escalator has no machine room; the key is left out, so no
    // document prints one.
    ...(hasMachineRoom(request.productType) ? { machineRoomType } : {}),
    // A doorless product (escalator, car stacking lift) carries 0 here, and
    // every renderer leaves the door out on 0.
    doorType: request.doorType ?? 'CENTER_OPEN',
    doorWidthMm: hasDoor(request.productType) ? request.doorWidthMm! : 0,
    buildingUsage,
    marginPercent: request.marginPercent,
    taxPercent: request.taxPercent,
    ...(vehicle
      ? { shaftWidthMm: request.shaftWidthMm, shaftDepthMm: request.shaftDepthMm }
      : {}),
  };
  if (vehicle) {
    // The client takes openings below the specification's own (2026-10-23);
    // say so rather than print a platform bigger than its shaft unremarked.
    const reference = vehicle.clearShaftMm ?? vehicle.platformMm;
    if (
      reference &&
      (request.shaftWidthMm! < reference.width ||
        request.shaftDepthMm! < reference.depth)
    ) {
      notes.push(
        `The ${request.shaftWidthMm} × ${request.shaftDepthMm} mm opening is smaller than the ${reference.width} × ${reference.depth} mm ${vehicle.clearShaftMm ? 'clear shaft' : 'platform'} in the specification; to be confirmed by the manufacturer's drawing.`,
      );
    }
    // The company's standard figures, not EN 81 geometry: the platform is
    // the car, the building's opening the shaft; no machine to size.
    const technical: TechnicalSpecs = {
      ...EMPTY_GEOMETRY,
      productType: input.productType,
      carWidthMm: vehicle.platformMm?.width ?? null,
      carDepthMm: vehicle.platformMm?.depth ?? null,
      // An escalator has no shaft top to clear.
      overheadClearanceMm:
        request.productType === 'ESCALATOR' ? null : STANDARD_OVERHEAD_MM,
      // The building's opening, as entered; the document's clear shaft is
      // on the sheet beside it.
      shaftWidthMm: request.shaftWidthMm ?? null,
      shaftDepthMm: request.shaftDepthMm ?? null,
    };
    return { input, technical, notes, pricedKg: input.capacityKg };
  }
  const technical: TechnicalSpecs = {
    productType: input.productType,
    ...(liftGeometry ? computeLiftGeometry(input) : EMPTY_GEOMETRY),
  };
  return { input, technical, notes, pricedKg: input.capacityKg };
};

/**
 * The company table's lift for a shaft (the fallback since 2026-12-16), and
 * what the salesperson is told about the match.
 */
const companyTableLift = (
  request: CalcRequest,
  shaftWidthMm: number,
  shaftDepthMm: number,
  notes: string[],
): PassengerLift => {
  const { lift, formulaPersons, formulaKg, exact, undersized, largerThanRange } =
    selectPassengerLift(shaftWidthMm, shaftDepthMm);
  const carTyped =
    request.carWidthMmOverride != null && request.carDepthMmOverride != null;
  const workedOut = `${shaftWidthMm} × ${shaftDepthMm} mm works out at ${formulaPersons.toFixed(1)} persons, ${Number(formulaKg.toFixed(1))} kg`;
  if (undersized) {
    notes.push(
      `${workedOut}, but no shaft for the ${lift.persons}-person ${lift.loadKg} kg fits inside it; to be confirmed by the manufacturer's drawing.`,
    );
  } else if (!exact) {
    notes.push(
      `${workedOut}; the nearest standard lift is the ${lift.persons}-person ${lift.loadKg} kg (${shaftLabel(lift)})${lift.range && !carTyped ? `, ${lift.carWidthMm === null ? 'its car size' : "its load's standard car"} to be confirmed by the manufacturer's drawing` : ''}.`,
    );
  }
  if (largerThanRange) {
    notes.push(
      `${shaftWidthMm} × ${shaftDepthMm} mm is bigger than the ${largerThanRange} mm range for ${lift.loadKg} kg; ask the manufacturer whether a bigger lift fits.`,
    );
  }
  return lift;
};

/**
 * A catalogue lift in the company table's shape, so the speed band, the
 * typed figures, the label and the price treat it as they treat a row. The
 * freight tables print no head count: the load gives it, as on a typed load.
 */
const fujiAsTableRow = (fuji: FujiLift): PassengerLift => ({
  persons: fuji.persons ?? passengerCapacity(fuji.loadKg),
  loadKg: fuji.loadKg,
  maxSpeedMs: fuji.speeds[fuji.speeds.length - 1]!.speedMs,
  carWidthMm: fuji.carWidthMm,
  carDepthMm: fuji.carDepthMm,
  door: fuji.doorType === 'SWING' ? '2S' : 'CO',
  doorWidthMm: fuji.doorWidthMm,
  shaftWidthMm: fuji.shaftWidthMm,
  shaftDepthMm: fuji.shaftDepthMm,
  range: null,
});

/**
 * The persons typed on the specification (client, 2026-10-29), on any
 * product with a rated load: printed as typed, never priced. More persons
 * than the load carries at 75 kg each is quoted, and said.
 */
const withTypedPersons = (
  request: CalcRequest,
  resolved: Resolved,
): Resolved => {
  const persons = request.capacityPersonsOverride ?? undefined;
  if (
    persons === undefined ||
    VEHICLE_SPECS[request.productType]?.ratedLoad === false
  ) {
    return resolved;
  }
  const { input, technical, notes } = resolved;
  const carries = passengerCapacity(input.capacityKg);
  return {
    ...resolved,
    input: { ...input, capacityPersonsOverride: persons },
    technical: { ...technical, capacityPersons: persons },
    notes:
      persons > carries
        ? [
            ...notes,
            `${persons} persons is more than ${input.capacityKg} kg carries at 75 kg a person (${carries}).`,
          ]
        : notes,
  };
};

/**
 * The travel typed in place of 3.5 m a floor (client, 2026-11-04), on any
 * lift: printed as typed, never priced. A product priced on its rise has
 * its own figure, `travelHeightM`, and takes nothing from this one.
 */
const withTypedTravel = (
  request: CalcRequest,
  resolved: Resolved,
  pricesOnRise: boolean,
): Resolved => {
  const travel = request.travelHeightMOverride ?? undefined;
  if (travel === undefined || pricesOnRise) {
    return resolved;
  }
  const { input, notes } = resolved;
  return {
    ...resolved,
    input: { ...input, travelHeightM: travel, travelHeightMOverride: travel },
    notes:
      travel === input.travelHeightM
        ? notes
        : [
            ...notes,
            `Travel typed as ${travel} m; 3.5 m a floor would be ${input.travelHeightM} m. The list price stays the same.`,
          ],
  };
};

/**
 * On a Sword passenger-class lift's base price (client, 2026-12-23: "8m for
 * Sword, +1m until cargo").
 * ponytail: a constant; a Settings field if the client starts changing it.
 */
const SWORD_BASE_PREMIUM_ETB = 1_000_000;

/** Every Sword passenger-class lift's pit (client, 2026-12-24: the AFRICON quote's 1500, whatever the speed). */
const SWORD_PIT_MM = 1500;

/** Floor pitch when only the floor count is known — the client's 3,500 mm per floor. */
const FLOOR_HEIGHT_M = 3.5;

/**
 * One overhead for every lift, of any size or speed (client, 2026-11-04:
 * "450", in cm), except a FUJI catalogue lift, which has its own.
 */
const STANDARD_OVERHEAD_MM = 4500;

/** The §4.1 EN 81 lift block, for every product with lift geometry on. */
const computeLiftGeometry = (
  input: CalcInput,
): Omit<TechnicalSpecs, 'productType'> => {
  // Only the escalator omits it, and it never reaches the lift geometry.
  const machineRoomType = input.machineRoomType ?? 'MRL';
  const car = computeCarDimensions(input.capacityKg, input.buildingUsage);
  const shaft = computeShaftDimensions(car.widthMm, car.depthMm, input.speedMs);
  const counterweight = computeCounterweightMassKg(
    input.capacityKg,
    input.speedMs,
    input.buildingUsage,
  );
  const motorKw = computeMotorPowerKw(input.capacityKg, input.speedMs);
  const machineRoom = computeMachineRoom(
    machineRoomType,
    shaft.widthMm,
    shaft.depthMm,
    input.speedMs,
  );

  return {
    capacityPersons: passengerCapacity(input.capacityKg),
    carWidthMm: car.widthMm,
    carDepthMm: car.depthMm,
    carHeightMm: car.heightMm,
    shaftWidthMm: shaft.widthMm,
    shaftDepthMm: shaft.depthMm,
    standardLift: null,
    pitDepthMm: computePitDepthMm(input.stops, input.speedMs),
    overheadClearanceMm: STANDARD_OVERHEAD_MM,
    counterweightMassKg: qty2(counterweight),
    motorPowerKw: qty2(motorKw),
    guideRailSpec: selectGuideRail(input.capacityKg, input.speedMs),
    machineRoomWidthMm: machineRoom.widthMm,
    machineRoomDepthMm: machineRoom.depthMm,
    machineRoomHeightMm: machineRoom.heightMm,
  };
};
