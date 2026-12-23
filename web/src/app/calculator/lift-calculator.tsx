'use client';

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import { CarSizeInput } from '@/app/quotations/car-size-input';
import { NumberInput } from '@/app/quotations/number-input';
import { btnGhost, btnPrimary, btnSecondary } from '@/components/form-styles';

import { formatNumber, sumEtb } from '@/lib/money';
import {
  ApiError,
  calculateSpecs,
  productName,
  type CalcInputPayload,
  type CalcResult,
  type ProductTypeRow,
} from '@/lib/api';
import {
  NO_TYPED_SPECS,
  VEHICLE_STANDARD,
  hasDoor,
  hasMachineRoom,
  isStandardLift,
  specEdit,
  figure,
  isVehicleProduct,
  usesRise,
  withProduct,
  type PassengerShaft,
  type SpecEdit,
  type SpecFigures,
  toRequest,
} from '@/lib/lift-form';

/** A calculation and the figures it was made from. */
export type Calculated = { form: CalcInputPayload; result: CalcResult };

/**
 * Calculates when Calculate is pressed, and only then. What comes back
 * belongs to the figures it was calculated from: change the lift and it is
 * `stale`, shown faded and kept off a quotation until Calculate is pressed
 * again (client, 2026-10-30: a changed shaft kept the last one's price).
 */
export const useCalculation = (
  form: CalcInputPayload,
  products: readonly ProductTypeRow[],
) => {
  const [calculated, setCalculated] = useState<Calculated | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [calculating, setCalculating] = useState(false);
  const calculate = async () => {
    setError(null);
    setCalculating(true);
    try {
      setCalculated({
        form,
        result: await calculateSpecs(toRequest(form, products)),
      });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Calculation request failed',
      );
    } finally {
      setCalculating(false);
    }
  };
  return {
    calculated,
    setCalculated,
    error,
    calculating,
    calculate,
    stale: calculated !== null && calculated.form !== form,
    clear: () => {
      setCalculated(null);
      setError(null);
    },
  };
};

/** Said above faded figures, so a price that is out of date reads as one. */
export const StaleNote = () => (
  <p
    role="status"
    className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
  >
    The lift has changed. Press Calculate to update these figures.
  </p>
);

const field =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm ' +
  'outline-none transition focus:border-navy-600 focus:ring-2 focus:ring-navy-600/20';

const label =
  'mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500';

type NumberKey =
  | 'shaftWidthMm'
  | 'shaftDepthMm'
  | 'floors'
  | 'capacityKg'
  | 'stops'
  | 'travelHeightM'
  | 'travelHeightMOverride'
  | 'speedMs'
  | 'doorWidthMm';

/** A figure typed on the specification belongs to the lift it was typed for. */
const NAMES_THE_LIFT: readonly NumberKey[] = [
  'shaftWidthMm',
  'shaftDepthMm',
  'capacityKg',
];

const CAR_LABEL = 'Car W×D×CH (mm)';

const doorLabel = (input: CalcInputPayload): string =>
  `${input.doorType === 'CENTER_OPEN' ? 'CO' : input.doorType === 'TELESCOPIC' ? '2S' : 'SO'} ${formatNumber(input.doorWidthMm)} × 2,100`;

export const formatMoney = (value: string): string =>
  new Intl.NumberFormat('en-ET', {
    style: 'currency',
    currency: 'ETB',
  }).format(Number(value));

/**
 * The lift as the salesperson describes it: the product, then — for a
 * standard passenger lift — the shaft and the floors, or the classic
 * figures for everything else. Shared by the calculator and by the start
 * of a quotation, so a lift is described the same way in both places.
 */
export const LiftInputs = ({
  form,
  setForm,
  products,
  passengerShaft,
}: {
  form: CalcInputPayload;
  setForm: Dispatch<SetStateAction<CalcInputPayload>>;
  products: readonly ProductTypeRow[];
  /** The page's, so a product chosen by its project shares it (see withProduct). */
  passengerShaft: { current: PassengerShaft | null };
}) => {
  // What the salesperson has typed, kept as text so "1." survives until the
  // next digit; the form only ever sees the number. A browser number input
  // here showed spinner arrows and could not be cleared to retype — the
  // client asked for typing, not arrows.
  const [drafts, setDrafts] = useState<Partial<Record<NumberKey, string>>>({});
  const numberField = (key: NumberKey, text: string, placeholder?: string) => {
    // A draft is only shown while it still means the form's value; a Reset
    // or any other outside change to the form drops it.
    const draft = drafts[key];
    const value =
      draft !== undefined && Number(draft) === form[key]
        ? draft
        : String(form[key] ?? '');
    return (
      <label>
        <span className={label}>{text}</span>
        <NumberInput
          className={field}
          value={value}
          placeholder={placeholder}
          onValueChange={(raw) => {
            setDrafts((prev) => ({ ...prev, [key]: raw }));
            setForm((prev) => ({
              ...prev,
              // The travel alone can stay blank: that is 3.5 m a floor.
              [key]:
                key === 'travelHeightMOverride' ? figure(raw) : Number(raw),
              ...(NAMES_THE_LIFT.includes(key) ? NO_TYPED_SPECS : {}),
            }));
          }}
        />
      </label>
    );
  };
  const standard = isStandardLift(form.productType);
  const rise = usesRise(products, form.productType);
  const travelField = (per: string) =>
    rise
      ? null
      : numberField('travelHeightMOverride', 'Travel height (m)', per);

  return (
    <>
      <label className="block">
        <span className={label}>Partner</span>
        <select
          className={field}
          value={form.partner ?? 'FUJI'}
          onChange={(e) =>
            setForm((prev) => ({
              ...prev,
              partner: e.target.value as 'FUJI' | 'SWORD',
              // It picks the table a standard lift is read from.
              ...(standard ? NO_TYPED_SPECS : {}),
            }))
          }
        >
          <option value="FUJI">FUJI</option>
          <option value="SWORD">Sword</option>
        </select>
      </label>

      <label className="block">
        <span className={label}>Product</span>
        <select
          className={field}
          value={form.productType}
          onChange={(e) =>
            setForm(withProduct(form, e.target.value, products, passengerShaft))
          }
        >
          {products.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </select>
        {/* The escalator's rates are 0 too, but its rise moves the price. */}
        {!rise &&
          products.some(
            (p) =>
              p.code === form.productType &&
              Number(p.perStopEtb) === 0 &&
              Number(p.perKgEtb) === 0,
          ) && (
            <span className="mt-1 block text-xs text-slate-500">
              Flat price — stops and capacity do not change it.
            </span>
          )}
      </label>

      {standard ? (
        <div className="grid grid-cols-2 gap-3">
          {numberField('shaftWidthMm', 'Shaft width (mm)')}
          {numberField('shaftDepthMm', 'Shaft depth (mm)')}
          {numberField('floors', 'Number of floors')}
          {travelField('3.5 m × floors')}
          <p className="col-span-2 text-xs text-slate-500">
            Persons, rated load, speed, car and door follow from the shaft, the
            floors and the machine room — the FUJI catalogue, or the
            company&apos;s standard table where no catalogue lift fits (always
            for Sword). Edit on
            the specifications changes the persons, load, speed and car
            printed. Travel height can be typed, or left blank for 3.5 m a
            floor; it does not change the list price.
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        {standard ? null : (
          <>
            {VEHICLE_STANDARD[form.productType]
              ? numberField(
                  'shaftWidthMm',
                  form.productType === 'ESCALATOR'
                    ? 'Width (mm)'
                    : 'Shaft width (mm)',
                )
              : null}
            {VEHICLE_STANDARD[form.productType]?.shaftDepthMm !== undefined
              ? numberField('shaftDepthMm', 'Shaft depth (mm)')
              : null}
            {VEHICLE_STANDARD[form.productType]?.ratedLoad === false
              ? null
              : numberField('capacityKg', 'Capacity (kg)')}
            {numberField('stops', 'Stops')}
            {rise ? numberField('travelHeightM', 'Rise (m)') : null}
            {travelField('3.5 m × stops')}
            {numberField('speedMs', 'Speed (m/s)')}
            {hasDoor(form.productType)
              ? numberField('doorWidthMm', 'Door width (mm)')
              : null}
          </>
        )}
      </div>

      {hasMachineRoom(form.productType) ? (
        <label className="block">
          <span className={label}>Machine room</span>
          <select
            className={field}
            value={form.machineRoomType}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                machineRoomType: e.target.value as 'MR' | 'MRL',
                // It picks the FUJI table, so it can name another lift.
                ...(standard ? NO_TYPED_SPECS : {}),
              }))
            }
          >
            <option value="MR">Machine Room (MR)</option>
            <option value="MRL">Machine Room Less (MRL)</option>
          </select>
        </label>
      ) : null}

      {standard || !hasDoor(form.productType) ? null : (
        <label className="block">
          <span className={label}>Door type</span>
          <select
            className={field}
            value={form.doorType}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                doorType: e.target.value as CalcInputPayload['doorType'],
              }))
            }
          >
            <option value="CENTER_OPEN">Center open</option>
            <option value="TELESCOPIC">Telescopic</option>
            <option value="SWING">Side opening</option>
          </select>
        </label>
      )}

      <label className="block">
        <span className={label}>Building usage</span>
        <select
          className={field}
          value={form.buildingUsage}
          onChange={(e) =>
            setForm((prev) => ({
              ...prev,
              buildingUsage: e.target
                .value as CalcInputPayload['buildingUsage'],
            }))
          }
        >
          <option value="RESIDENTIAL">Residential</option>
          <option value="COMMERCIAL">Commercial</option>
          <option value="HOSPITAL">Hospital</option>
          <option value="INDUSTRIAL">Industrial</option>
        </select>
      </label>
    </>
  );
};

/** What the calculator found: the list price, the specs, the working, the breakdown. */
export const LiftResult = ({
  result,
  products,
  onEditSpecs,
  onEditingChange,
}: {
  result: CalcResult;
  products: readonly ProductTypeRow[];
  /** Recalculates with the edited figures, throwing if the API refuses them. Without it there is no Edit: left off while the figures are out of date. */
  onEditSpecs?: (edit: SpecEdit) => Promise<void>;
  /** Told while the figures are open for editing, so nothing saves the lift without them. */
  onEditingChange?: (editing: boolean) => void;
}) => {
  const [opened, setOpened] = useState<
    (SpecFigures & { of: CalcResult }) | null
  >(null);
  // Typed over the result it was opened on; a recalculation closes it, and
  // so does a changed lift, whose page takes Edit away (see StaleNote).
  const draft = onEditSpecs && opened?.of === result ? opened : null;
  const setDraft = (figures: SpecFigures | null) =>
    setOpened(figures && { ...figures, of: result });
  const editing = draft !== null;
  useEffect(() => {
    onEditingChange?.(editing);
    return () => onEditingChange?.(false);
  }, [editing, onEditingChange]);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const standard = result.input.floors !== undefined;
  const shown = {
    kg: String(result.input.capacityKg),
    persons: String(result.technical.capacityPersons ?? ''),
    speed: String(result.input.speedMs),
    carWidth: String(result.technical.carWidthMm ?? ''),
    carDepth: String(result.technical.carDepthMm ?? ''),
    carHeight: String(result.technical.carHeightMm ?? ''),
  };
  // A standard lift's load, speed and car are printed over the table's and
  // never priced; anywhere else the load is the priced capacity and the speed
  // the lift's own, typed with the lift.
  const editable: Partial<Record<string, keyof SpecFigures>> = standard
    ? { Persons: 'persons', 'Rated load (kg)': 'kg', 'Speed (m/s)': 'speed' }
    : { Persons: 'persons' };
  const canEdit =
    onEditSpecs !== undefined &&
    result.input.capacityKg > 0 &&
    (standard ||
      isVehicleProduct(result.technical.productType) ||
      result.technical.carWidthMm !== null);

  const save = async (typed: SpecFigures) => {
    const edit = specEdit(typed, shown, standard);
    if ('error' in edit) {
      setEditError(edit.error);
      return;
    }
    setSaving(true);
    setEditError(null);
    try {
      await onEditSpecs?.(edit);
      setDraft(null);
    } catch (err) {
      setEditError(
        err instanceof ApiError ? err.message : 'Calculation request failed',
      );
    } finally {
      setSaving(false);
    }
  };

  const box = (key: keyof SpecFigures, name: string, placeholder: string) =>
    draft && (
      <NumberInput
        key={key}
        className={field}
        ariaLabel={name}
        value={draft[key]}
        placeholder={placeholder}
        onValueChange={(raw) => setDraft({ ...draft, [key]: raw })}
      />
    );

  const cell = ([k, v]: readonly [string, string]) => {
    const key = editable[k];
    // Three figures want two cells: one cannot show 1,350 three times.
    const car = draft !== null && standard && k === CAR_LABEL;
    return (
      <div key={k} className={car ? 'col-span-2' : undefined}>
        <dt className="text-xs text-slate-500">{k}</dt>
        <dd className="font-medium text-slate-900">
          {car ? (
            <CarSizeInput
              value={{
                Width: draft.carWidth,
                Depth: draft.carDepth,
                Height: draft.carHeight,
              }}
              onChange={(part, raw) =>
                setDraft({ ...draft, [`car${part}`]: raw })
              }
            />
          ) : draft && key ? (
            box(key, k, 'Calculated')
          ) : (
            v
          )}
        </dd>
      </div>
    );
  };

  return (
    <>
      <section className="rounded-2xl bg-navy-800 p-6 text-white">
        <p className="text-sm text-navy-100/70">List price</p>
        <p className="font-display mt-1 text-3xl font-bold tracking-tight text-gold-400">
          {/* The sheet's own figure, VAT in — what the customer pays. The
            quotation shows the net and the VAT it splits into. */}
          {formatMoney(
            result.pricing.listVatIncluded
              ? sumEtb([
                  result.pricing.totalBeforeMargin,
                  result.pricing.listVatIncluded,
                ])
              : result.pricing.totalBeforeMargin,
          )}
        </p>
        <p className="mt-2 text-xs text-navy-100/60">
          {result.pricing.listVatIncluded
            ? "VAT included, as on the company's price sheet."
            : 'The quotation adds VAT at the statutory rate.'}
        </p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Technical specifications
          </h2>
          {canEdit && draft === null ? (
            <button
              type="button"
              className={btnSecondary}
              onClick={() => {
                setEditError(null);
                setDraft(shown);
              }}
            >
              Edit
            </button>
          ) : null}
        </div>
        {result.input.floors !== undefined ? (
          <>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              {(
                [
                  ['Persons', formatNumber(result.technical.capacityPersons)],
                  ['Rated load (kg)', formatNumber(result.input.capacityKg)],
                  ['Speed (m/s)', String(result.input.speedMs)],
                  [
                    CAR_LABEL,
                    result.technical.carWidthMm === null
                      ? 'To be confirmed'
                      : `${formatNumber(result.technical.carWidthMm)} × ${formatNumber(result.technical.carDepthMm)} × ${formatNumber(result.technical.carHeightMm)}`,
                  ],
                  ['Door (mm)', doorLabel(result.input)],
                  [
                    'Shaft W×D (mm)',
                    `${formatNumber(result.technical.shaftWidthMm)} × ${formatNumber(result.technical.shaftDepthMm)}`,
                  ],
                  ['Standard lift', result.technical.standardLift ?? '—'],
                  ['Floors / stops', formatNumber(result.input.stops)],
                  [
                    'Travel (mm)',
                    formatNumber(Math.round(result.input.travelHeightM * 1000)),
                  ],
                  [
                    'Overhead (mm)',
                    formatNumber(result.technical.overheadClearanceMm),
                  ],
                  // The FUJI catalogue gives these (2026-12-16); the company
                  // table does not, so a fallback lift shows none.
                  ...(result.technical.pitDepthMm === null
                    ? []
                    : ([
                        [
                          'Pit depth (mm)',
                          formatNumber(result.technical.pitDepthMm),
                        ],
                        [
                          'Motor (kW)',
                          formatNumber(result.technical.motorPowerKw, {
                            decimals: 2,
                          }),
                        ],
                      ] as const)),
                  ...(result.technical.machineRoomWidthMm === null
                    ? []
                    : ([
                        [
                          'Machine room W×D (mm)',
                          `${formatNumber(result.technical.machineRoomWidthMm)} × ${formatNumber(result.technical.machineRoomDepthMm)}`,
                        ],
                      ] as const)),
                ] as const
              ).map(cell)}
            </dl>
          </>
        ) : isVehicleProduct(result.technical.productType) ? (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
            {[
              ...(result.input.capacityKg > 0
                ? [
                    [
                      'Rated load (kg)',
                      formatNumber(result.input.capacityKg),
                    ] as const,
                  ]
                : []),
              // A car lift carries no persons until some are typed.
              ...(result.technical.capacityPersons !== null || draft
                ? [
                    [
                      'Persons',
                      formatNumber(result.technical.capacityPersons),
                    ] as const,
                  ]
                : []),
              ['Speed (m/s)', String(result.input.speedMs)] as const,
              ...(result.technical.carWidthMm !== null
                ? [
                    [
                      'Platform W×D (mm)',
                      `${formatNumber(result.technical.carWidthMm)} × ${formatNumber(result.technical.carDepthMm)}`,
                    ] as const,
                  ]
                : []),
              ...(hasDoor(result.technical.productType)
                ? [['Door (mm)', doorLabel(result.input)] as const]
                : []),
              [
                result.technical.shaftDepthMm === null
                  ? 'Width (mm)'
                  : 'Shaft W×D (mm)',
                result.technical.shaftDepthMm === null
                  ? formatNumber(result.technical.shaftWidthMm)
                  : `${formatNumber(result.technical.shaftWidthMm)} × ${formatNumber(result.technical.shaftDepthMm)}`,
              ] as const,
              ['Stops', formatNumber(result.input.stops)] as const,
              [
                result.technical.productType === 'ESCALATOR'
                  ? 'Rise (mm)'
                  : 'Travel (mm)',
                formatNumber(Math.round(result.input.travelHeightM * 1000)),
              ] as const,
              ...(result.technical.overheadClearanceMm !== null
                ? [
                    [
                      'Overhead (mm)',
                      formatNumber(result.technical.overheadClearanceMm),
                    ] as const,
                  ]
                : []),
            ].map(cell)}
          </dl>
        ) : result.technical.carWidthMm === null ? (
          <p className="text-sm text-slate-500">
            {productName(products, result.technical.productType)} is priced as a
            flat product — the EN 81 shaft and machine calculations apply to
            passenger lifts only.
          </p>
        ) : (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
            {(
              [
                ['Persons', formatNumber(result.technical.capacityPersons)],
                ['Stops', formatNumber(result.input.stops)],
                [
                  'Travel (mm)',
                  formatNumber(Math.round(result.input.travelHeightM * 1000)),
                ],
                [
                  'Car W×D×H (mm)',
                  `${formatNumber(result.technical.carWidthMm)}×${formatNumber(result.technical.carDepthMm)}×${formatNumber(result.technical.carHeightMm)}`,
                ],
                [
                  'Shaft W×D (mm)',
                  `${formatNumber(result.technical.shaftWidthMm)}×${formatNumber(result.technical.shaftDepthMm)}`,
                ],
                ['Pit depth (mm)', formatNumber(result.technical.pitDepthMm)],
                [
                  'Overhead (mm)',
                  formatNumber(result.technical.overheadClearanceMm),
                ],
                [
                  'Counterweight (kg)',
                  formatNumber(result.technical.counterweightMassKg, {
                    decimals: 2,
                  }),
                ],
                [
                  'Motor (kW)',
                  formatNumber(result.technical.motorPowerKw, {
                    decimals: 2,
                  }),
                ],
                ['Guide rail', result.technical.guideRailSpec ?? '—'],
                [
                  'Machine room W×D×H (mm)',
                  result.technical.machineRoomWidthMm === null
                    ? 'None (MRL)'
                    : `${formatNumber(result.technical.machineRoomWidthMm)}×${formatNumber(result.technical.machineRoomDepthMm)}×${formatNumber(result.technical.machineRoomHeightMm)}`,
                ],
              ] as const
            ).map(cell)}
          </dl>
        )}
        {draft ? (
          <div className="mt-4 space-y-2">
            <p className="text-xs text-slate-500">
              What you type prints on the specification and the quotation; the
              price does not change. Clear a box to go back to the calculated
              figure.
            </p>
            {editError ? (
              <p
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              >
                {editError}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button
                type="button"
                className={btnPrimary}
                disabled={saving}
                onClick={() => void save(draft)}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                className={btnGhost}
                disabled={saving}
                onClick={() => setDraft(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
        {result.notes.length > 0 ? (
          <ul className="mt-4 space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {result.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
          How the price is calculated
        </h2>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Formula</dt>
            <dd className="font-mono text-[13px] text-slate-900">
              {result.formula.text}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">This lift</dt>
            <dd className="font-mono text-[13px] text-slate-900">
              {result.formula.working}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-slate-400">
          Edit the formula under Settings → Pricing, or per product under
          Products &amp; prices.
        </p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">
          Pricing breakdown (ETB)
        </h2>
        <dl className="space-y-2 text-sm">
          {(
            [
              ['Base price', result.pricing.basePrice],
              ['Additional stops / rise', result.pricing.stopsAdjustment],
              ['Additional capacity', result.pricing.capacityAdjustment],
              ...(result.pricing.listVatIncluded
                ? ([
                    [
                      'Less VAT included in list',
                      `-${result.pricing.listVatIncluded}`,
                    ],
                  ] as const)
                : []),
              // The headline is the list, VAT in; with VAT divided out this
              // row is the net, and two "List price" figures read as one.
              [
                result.pricing.listVatIncluded ? 'Net of VAT' : 'List price',
                result.pricing.totalBeforeMargin,
              ],
            ] as const
          ).map(([k, v]) => (
            <div
              key={k}
              className="flex items-center justify-between border-b border-slate-100 py-1.5 last:border-0"
            >
              <dt className="text-slate-500">{k}</dt>
              <dd className="font-medium tabular-nums">{formatMoney(v)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
};
