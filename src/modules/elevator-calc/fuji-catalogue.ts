import type { DoorType, MachineRoomType } from './types';

/**
 * The FUJI Precision catalogue's construction sketches (pp. 59–70), sent by
 * the client on 2026-12-14 as "Machine-room observation elevator con-sketch".
 * A standard lift's shaft is read against these tables first; the company
 * table in `passenger-table.ts` stays the fallback (client, 2026-12-16).
 *
 * Figures are as printed, likely typos included: 1350 kg at 1.75 m/s is
 * 14.0 kW on both observation tables but 15.1 on the passenger one, and
 * TGJ2000 repeats TGJ1600's power.
 */

type Size = readonly [widthMm: number, depthMm: number];

export interface FujiSpeed {
  speedMs: number;
  pitMm: number;
  overheadMm: number;
  powerKw: number;
}

export interface FujiLift {
  /** The catalogue's type before the load, e.g. "TKJW" in "TKJW630/1.0". */
  series: string;
  loadKg: number;
  /** Null on the freight tables, which print no head count. */
  persons: number | null;
  carWidthMm: number;
  carDepthMm: number;
  doorWidthMm: number;
  /** Null where the table names no door type (the home lift). */
  doorType: DoorType | null;
  shaftWidthMm: number;
  shaftDepthMm: number;
  /** Width × depth, on the machine-room tables that print one. */
  machineRoom: { widthMm: number; depthMm: number } | null;
  /** Slowest first. */
  speeds: readonly FujiSpeed[];
}

/** Speed, pit and overhead per speed; a load brings its own power for each. */
type Profile = readonly (readonly [speedMs: number, pitMm: number, overheadMm: number])[];

/** One door variant of a load: its door type, its shaft and its machine room. */
type Variant = readonly [doorType: DoorType | null, shaft: Size, machineRoom?: Size];

const CO = 'CENTER_OPEN';
const SO = 'SWING';

const rows = (
  series: string,
  loadKg: number,
  persons: number | null,
  profile: Profile,
  powerKw: readonly number[],
  [carWidthMm, carDepthMm]: Size,
  doorWidthMm: number,
  variants: readonly Variant[],
): FujiLift[] =>
  variants.map(([doorType, [shaftWidthMm, shaftDepthMm], machineRoom]) => ({
    series,
    loadKg,
    persons,
    carWidthMm,
    carDepthMm,
    doorWidthMm,
    doorType,
    shaftWidthMm,
    shaftDepthMm,
    machineRoom: machineRoom
      ? { widthMm: machineRoom[0], depthMm: machineRoom[1] }
      : null,
    speeds: profile.map(([speedMs, pitMm, overheadMm], i) => ({
      speedMs,
      pitMm,
      overheadMm,
      powerKw: powerKw[i]!,
    })),
  }));

/** p. 59–60, machine room-less passenger elevator (compact). */
const PASSENGER_MRL_SPEEDS: Profile = [[1.0, 1500, 4400], [1.5, 1600, 4500], [1.75, 1600, 4600]];
const PASSENGER_MRL = [
  rows('TKJW', 450, 6, PASSENGER_MRL_SPEEDS, [4.0, 6.0, 7.0], [1100, 1100], 700, [[CO, [1800, 1500]], [SO, [1800, 1600]]]),
  rows('TKJW', 630, 8, PASSENGER_MRL_SPEEDS, [4.0, 6.0, 7.0], [1100, 1400], 800, [[CO, [1800, 1800]], [SO, [1800, 1900]]]),
  rows('TKJW', 800, 10, PASSENGER_MRL_SPEEDS, [5.1, 7.7, 9.0], [1400, 1400], 900, [[CO, [2100, 1800]], [SO, [2100, 1900]]]),
  rows('TKJW', 1000, 13, PASSENGER_MRL_SPEEDS, [6.4, 9.6, 11.2], [1600, 1400], 900, [[CO, [2300, 1800]], [SO, [2300, 1900]]]),
  rows('TKJW', 1150, 15, PASSENGER_MRL_SPEEDS, [7.4, 11.1, 12.9], [1700, 1500], 1000, [[CO, [2400, 1900]], [SO, [2400, 2000]]]),
  rows('TKJW', 1250, 16, PASSENGER_MRL_SPEEDS, [8.0, 12.0, 14.0], [1900, 1500], 1100, [[CO, [2700, 1900]], [SO, [2700, 2000]]]),
  rows('TKJW', 1350, 18, PASSENGER_MRL_SPEEDS, [8.6, 12.9, 15.1], [1900, 1600], 1100, [[CO, [2700, 2000]], [SO, [2700, 2100]]]),
  rows('TKJW', 1600, 21, PASSENGER_MRL_SPEEDS, [10.3, 15.6, 18.2], [2000, 1750], 1200, [[CO, [2800, 2200]], [SO, [2800, 2250]]]),
].flat();

/** p. 65–66, machine-room observation elevator (square). */
const OBSERVATION_MR_SPEEDS: Profile = [[1.0, 1400, 4400], [1.5, 1500, 4500], [1.75, 1600, 4600]];
const OBSERVATION_MR = [
  rows('TGJ', 450, 6, OBSERVATION_MR_SPEEDS, [4.2, 6.3, 7.3], [1100, 1100], 800, [[CO, [1900, 1600], [1900, 1600]], [SO, [1900, 1600], [1900, 1600]]]),
  rows('TGJ', 630, 8, OBSERVATION_MR_SPEEDS, [4.2, 6.3, 7.3], [1100, 1400], 800, [[CO, [1900, 1800], [1900, 1800]], [SO, [1900, 1900], [1900, 1900]]]),
  rows('TGJ', 800, 10, OBSERVATION_MR_SPEEDS, [5.2, 7.8, 9.1], [1400, 1400], 900, [[CO, [2200, 1800], [2200, 1800]], [SO, [2200, 1900], [2200, 1900]]]),
  rows('TGJ', 1000, 13, OBSERVATION_MR_SPEEDS, [6.5, 9.7, 11.4], [1600, 1400], 900, [[CO, [2400, 1800], [2400, 1800]], [SO, [2400, 1900], [2400, 1900]]]),
  rows('TGJ', 1000, 13, OBSERVATION_MR_SPEEDS, [6.5, 9.7, 11.4], [1100, 2100], 900, [[CO, [2000, 2500], [2000, 2500]], [SO, [1900, 2600], [1900, 2600]]]),
  rows('TGJ', 1150, 15, OBSERVATION_MR_SPEEDS, [7.5, 11.2, 13.1], [1700, 1500], 1000, [[CO, [2500, 1900], [2500, 1900]], [SO, [2500, 2000], [2500, 2000]]]),
  rows('TGJ', 1250, 16, OBSERVATION_MR_SPEEDS, [8.0, 12.0, 14.0], [1900, 1500], 1100, [[CO, [2750, 2050], [2750, 2050]], [SO, [2750, 2100], [2750, 2100]]]),
  rows('TGJ', 1350, 18, OBSERVATION_MR_SPEEDS, [8.6, 12.9, 14.0], [1900, 1600], 1100, [[CO, [2750, 2100], [2750, 2100]], [SO, [2750, 2150], [2750, 2100]]]),
  rows('TGJ', 1600, 21, OBSERVATION_MR_SPEEDS, [10.3, 15.6, 18.2], [2000, 1750], 1200, [[CO, [2850, 2200], [2750, 2200]], [SO, [2850, 2250], [2750, 2200]]]),
  rows('TGJ', 2000, 26, OBSERVATION_MR_SPEEDS, [10.3, 15.6, 18.2], [2000, 2000], 1200, [[CO, [2900, 2500], [2900, 2500]], [SO, [2900, 2550], [2900, 2550]]]),
].flat();

/**
 * p. 63–64, machine room-less observation elevator. Its shaft is printed
 * "2400×1050-2000": width, then the depth of the straight back part ("HD
 * min" on the plan), then the full depth to the round glass front. A
 * rectangular shaft holds it at the full depth, which is what is kept.
 */
const OBSERVATION_MRL_SPEEDS: Profile = [[1.0, 1700, 4600], [1.5, 1800, 4700], [1.75, 1800, 4700]];
const OBSERVATION_MRL = [
  rows('TKJW', 450, 6, OBSERVATION_MRL_SPEEDS, [4.2, 6.3, 7.3], [1000, 1400], 700, [[CO, [2400, 2000]]]),
  rows('TKJW', 630, 8, OBSERVATION_MRL_SPEEDS, [4.2, 6.3, 7.3], [1100, 1600], 800, [[CO, [2500, 2200]]]),
  rows('TKJW', 800, 10, OBSERVATION_MRL_SPEEDS, [5.2, 7.8, 9.1], [1200, 1800], 800, [[CO, [2600, 2400]]]),
  rows('TKJW', 1000, 13, OBSERVATION_MRL_SPEEDS, [6.5, 9.7, 11.4], [1300, 1900], 900, [[CO, [2700, 2500]]]),
  rows('TKJW', 1250, 16, OBSERVATION_MRL_SPEEDS, [8.0, 12.0, 14.0], [1500, 2000], 1000, [[CO, [2900, 2500]]]),
  rows('TKJW', 1350, 18, OBSERVATION_MRL_SPEEDS, [8.6, 12.9, 14.0], [1600, 2000], 1000, [[CO, [3000, 2500]]]),
  rows('TKJW', 1600, 21, OBSERVATION_MRL_SPEEDS, [10.3, 15.6, 18.2], [1700, 2200], 1100, [[CO, [3100, 2800]]]),
].flat();

/** p. 62, stretcher elevator: the hospital lift with a machine room. */
const STRETCHER_MR_SPEEDS: Profile = [[1.0, 1400, 4400], [1.5, 1500, 4500], [1.75, 1600, 4600]];
const STRETCHER_MR = [
  rows('TBJ', 1600, 21, STRETCHER_MR_SPEEDS, [10.3, 15.6, 18.2], [1400, 2400], 1100, [[CO, [2500, 2850], [2500, 2850]], [SO, [2300, 2900], [2300, 2900]]]),
  rows('TBJ', 2000, 26, STRETCHER_MR_SPEEDS, [13.1, 19.4, 22.7], [1600, 2500], 1200, [[CO, [2700, 2950], [2700, 2950]], [SO, [2500, 3000], [2500, 3000]]]),
].flat();

/** p. 67, hospital elevator, machine room-less. */
const HOSPITAL_MRL_SPEEDS: Profile = [[1.0, 1600, 4600], [1.5, 1700, 4700], [1.75, 1700, 4700]];
const HOSPITAL_MRL = [
  rows('TKJW', 1600, 21, HOSPITAL_MRL_SPEEDS, [10.3, 15.6, 18.2], [1400, 2400], 1100, [[CO, [2600, 2850]], [SO, [2400, 2900]]]),
  rows('TKJW', 2000, 26, HOSPITAL_MRL_SPEEDS, [13.1, 19.4, 22.7], [1600, 2500], 1200, [[CO, [2900, 2950]], [SO, [2800, 3000]]]),
].flat();

/** p. 68, home elevator: one table, whatever machine room is chosen. Its door is 2000 high. */
const HOME_SPEEDS: Profile = [[0.4, 500, 3200]];
const HOME = [
  rows('TKJ', 320, 4, HOME_SPEEDS, [1.9], [1000, 1000], 700, [[null, [1700, 1400]]]),
  rows('TKJ', 400, 5, HOME_SPEEDS, [1.9], [1000, 1200], 700, [[null, [1700, 1600]]]),
].flat();

/** p. 69, machine-room freight elevator. Pit and overhead go by the load, not the speed. */
const freight = (pitMm: number, overheadMm: number): Profile => [[0.5, pitMm, overheadMm], [1.0, pitMm, overheadMm]];
const FREIGHT_MR = [
  rows('THJ', 1600, null, freight(1400, 4200), [5.2, 10.4], [1500, 2300], 1400, [[SO, [2500, 2800]]]),
  rows('THJ', 2000, null, freight(1400, 4200), [6.5, 13.0], [1800, 2300], 1500, [[CO, [2950, 2800]]]),
  rows('THJ', 3000, null, freight(1400, 4200), [9.5, 19.2], [2000, 2800], 1800, [[CO, [3350, 3300]]]),
  rows('THJ', 3500, null, freight(1400, 4200), [11.3, 22.8], [2300, 2800], 1800, [[CO, [3500, 3300]]]),
  rows('THJ', 5000, null, freight(1600, 5000), [11.3, 22.8], [2400, 3600], 2200, [[CO, [3900, 4100]]]),
].flat();

/** p. 70, machine room-less freight elevator. */
const FREIGHT_MRL = [
  rows('THJW', 1600, null, freight(1500, 4500), [5.2, 10.4], [1500, 2300], 1500, [[CO, [2900, 2800]]]),
  rows('THJW', 2000, null, freight(1500, 4500), [6.5, 13.0], [1800, 2300], 1500, [[CO, [3100, 2800]]]),
  rows('THJW', 3000, null, freight(1600, 4600), [9.5, 19.2], [2000, 2800], 1800, [[CO, [3500, 3300]]]),
  rows('THJW', 3500, null, freight(1600, 4600), [11.3, 22.8], [2300, 2800], 1800, [[CO, [3800, 3300]]]),
  rows('THJW', 5000, null, freight(1600, 5000), [11.3, 22.8], [2400, 3600], 2200, [[CO, [4100, 4100]]]),
].flat();

/**
 * Which table a product reads, by machine room (client, 2026-12-16). A
 * passenger lift with a machine room has no table here and stays on the
 * company's; the high-speed, dumbwaiter, moving-walk and escalator pages
 * match no product and are not read.
 */
const CATALOGUE: Readonly<
  Record<string, Partial<Record<MachineRoomType, readonly FujiLift[]>>>
> = {
  PASSENGER: { MRL: PASSENGER_MRL },
  PANORAMIC: { MR: OBSERVATION_MR, MRL: OBSERVATION_MRL },
  HOSPITAL: { MR: STRETCHER_MR, MRL: HOSPITAL_MRL },
  HOME: { MR: HOME, MRL: HOME },
  CARGO: { MR: FREIGHT_MR, MRL: FREIGHT_MRL },
};

/**
 * The widest and the deepest shaft a product's table reaches, or null when it
 * has no table. A shaft beyond both is above the catalogue's range ("if
 * specification exceeds above range, please contact FUJI"), and the company
 * table quotes it instead (client, 2026-12-16).
 */
export const fujiRange = (
  productType: string,
  machineRoomType: MachineRoomType,
): { widthMm: number; depthMm: number } | null => {
  const table = CATALOGUE[productType]?.[machineRoomType];
  return table
    ? {
        widthMm: Math.max(...table.map((lift) => lift.shaftWidthMm)),
        depthMm: Math.max(...table.map((lift) => lift.shaftDepthMm)),
      }
    : null;
};

/**
 * The biggest catalogue lift whose shaft fits inside the one entered; at
 * the same load, the table's order decides, centre opening first. Null
 * when none fits or the product has no table, and the company table
 * applies instead.
 */
export const selectFujiLift = (
  productType: string,
  machineRoomType: MachineRoomType,
  shaftWidthMm: number,
  shaftDepthMm: number,
): FujiLift | null =>
  (CATALOGUE[productType]?.[machineRoomType] ?? [])
    .filter(
      (lift) =>
        lift.shaftWidthMm <= shaftWidthMm && lift.shaftDepthMm <= shaftDepthMm,
    )
    .sort((a, b) => b.loadKg - a.loadKg)[0] ?? null;

/**
 * The figures for a speed: the slowest row at or above it, so a pit and an
 * overhead are never a slower lift's smaller ones; above the table, its
 * fastest.
 */
export const fujiSpeed = (lift: FujiLift, speedMs: number): FujiSpeed =>
  lift.speeds.find((row) => row.speedMs >= speedMs) ??
  lift.speeds[lift.speeds.length - 1]!;

/** The catalogue's own name for the lift at a speed, e.g. "TKJW630/1.0". */
export const fujiType = (lift: FujiLift, speedMs: number): string =>
  `${lift.series}${lift.loadKg}/${Number.isInteger(speedMs) ? speedMs.toFixed(1) : speedMs}`;
