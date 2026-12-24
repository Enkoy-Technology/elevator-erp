/**
 * Sword's fixed specification, from the quotation the client sent for
 * AFRICON GROUP (Downloads/4 AFRICO GROUP.docx final (2).docx). Every Sword
 * quote prints it as it stands (client, 2026-12-24: "same on every quote").
 * The per-lift figures (load, speed, shaft, car, door...) come from the line;
 * only what the line does not carry lives here.
 *
 * Four of their function names are spelling-corrected: Break → Brake,
 * Motor Overhead → Motor Overheat, and "Projection" → "Protection" twice.
 *
 * ponytail: constants; editable per quote (Settings or the line) once the
 * client starts varying them.
 */

/** Their "Elevator Type" is the model. Only the passenger lift's is known (S700P); every other product prints its own name. */
export const SWORD_MODEL: Readonly<Record<string, string>> = {
  PASSENGER: 'S700P',
};

/** Their controller, named for the machine room. Only the MR one is known; an MRL lift prints none. */
export const SWORD_CONTROL_SYSTEM: Readonly<Record<string, string>> = {
  MR: 'XO-CON8642MR',
};

/** Their door code for a centre-opening door; any other door prints its plain name. */
export const SWORD_DOOR_OPENING: Readonly<Record<string, string>> = {
  CENTER_OPEN: '2P-CO',
};

export const SWORD_STANDARD_CODE = 'EN81';
export const SWORD_SHAFT_STRUCTURE = 'Concrete structure';
/** Their "Single Door"; a lift with an entrance on each side (entranceCount 2) is a through car. */
export const swordDoorArrangement = (entranceCount: number | null | undefined): string =>
  (entranceCount ?? 1) > 1 ? 'Through Door' : 'Single Door';

/** The sections that read the same for every lift: one value column. */
export const SWORD_FIXED_SECTIONS: ReadonlyArray<{
  title: string;
  rows: ReadonlyArray<readonly [string, string]>;
}> = [
  {
    title: 'Cabin Interior Finishes',
    rows: [
      ['Cabin Wall - Rear Wall', 'Hairline stainless steel'],
      ['Cabin Wall - Side Wall', 'Hairline stainless steel'],
      ['Ceiling', 'XO-Z0394(L)'],
      ['Floor', 'XO-Z0479(PVC)'],
      ['Handrails', 'XO-Z0509(Rear Wall)'],
      ['Mirror', 'N/A'],
    ],
  },
  {
    title: 'Doors Finishes',
    rows: [
      ['Landing Doors - Main Floor', 'Hairline stainless steel'],
      ['Landing Doors - Typical Floors', 'Hairline stainless steel'],
      ['Cabin Door', 'Hairline stainless steel'],
      ['Jambs - Main Floor', 'Narrow Jambs: Hairline stainless steel'],
      ['Jambs - Typical Floors', 'Narrow Jambs: Hairline stainless steel'],
      ['Transom', 'N/A'],
    ],
  },
  {
    title: 'Car & Landing Operating Panels',
    rows: [
      ['COP Qty', '1 PC'],
      ['COP Type', 'COP6'],
      ['COP Panel', 'Hairline stainless steel'],
      ['COP Display', '10" BND-LEDW'],
      ['COP Buttons', 'BR34B (Hairline stainless steel)'],
      ['Hall Call Type', 'XHB21-A'],
      ['Hall Call Display', '4.3" BND-LEDW'],
      ['Hall Call Buttons', 'BR36E (Hairline stainless steel)'],
    ],
  },
];

export const SWORD_STANDARD_FUNCTIONS: readonly string[] = [
  'Full Collective Operation',
  'Full Load Non Stop',
  'Auto Homing',
  'Hoistway Floor Space Self Learning',
  'Fault Diagnosis',
  'Anti-Nuisance Protection At Light Load',
  'Cancel Error Calls',
  'Door Opening / Closing Button',
  'Re-Initialization',
  'Door Opening / Closing Time Adjustment',
  'Re-Opening For Landing Door',
  'End Protection',
  'Motor Overheat Protection',
  'Closing Torque Protection',
  'Over-speed / Under-speed Protection',
  'Contactor Detection',
  'Power Grid Detection',
  'Light Curtain',
  'Overload Protection',
  'Door Close Delay Protection',
  'Brake Detection',
  'Emergency Electric Operation In Machine Room',
  'Emergency Light In Car',
  'Alarm Bell',
  'Lighting & Fan Auto Control In Car',
  'Door Hold Cancel',
  'Auto Parking',
  'Passing Chime In Car',
  'Car Top Inspection',
  'Attendant Service',
  'Independent Service',
  'Attendant Non-Stop',
];

/** "Optional Functions (with Extra Cost)": YES where their quote includes it, N/A otherwise. */
export const SWORD_OPTIONAL_FUNCTIONS: ReadonlyArray<readonly [string, boolean]> =
  [
    ['Door Hold Button', false],
    ['Timer Switch', false],
    ['Voice Announcer', true],
    ['Hall Chime', false],
    ['Emergency Fireman Operation', true],
    ['Area Elevator System', false],
    ['Automatic Rescue Device', true],
    ['IC Card Management', false],
    ['Passport Service', false],
    ['Group Control / Duplex Control', false],
  ];

/** The standard list in their two columns: 1–16 beside 17–32. */
export const swordStandardFunctionRows = (): ReadonlyArray<
  readonly [string, string, string, string]
> => {
  const half = Math.ceil(SWORD_STANDARD_FUNCTIONS.length / 2);
  return SWORD_STANDARD_FUNCTIONS.slice(0, half).map(
    (name, i) =>
      [
        String(i + 1),
        name,
        SWORD_STANDARD_FUNCTIONS[i + half] === undefined ? '' : String(i + half + 1),
        SWORD_STANDARD_FUNCTIONS[i + half] ?? '',
      ] as const,
  );
};
