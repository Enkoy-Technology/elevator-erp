'use client';

import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  STANDARD_LIFT_PRODUCTS,
  VEHICLE_STANDARD,
  hasDoor,
  hasMachineRoom,
  isVehicleProduct,
  startingCapacityKg,
  startingSpeedAndDoor,
  usesRise,
  type PassengerShaft,
} from '@/lib/lift-form';
import { Field } from '@/components/form-page';
import {
  btnGhost,
  btnSecondary,
  fieldClass,
  labelClass,
} from '@/components/form-styles';
import {
  ApiError,
  addQuotationLine,
  listProductTypes,
  productName,
  type ProductTypeRow,
  removeQuotationLine,
  reorderQuotationLines,
  updateQuotationLine,
  type QuotationLine,
} from '@/lib/api';
import { formatEtb } from '@/lib/money';

import { describeFloorPlan } from '../../floor-plan';
import { FloorPicker } from '../../floor-picker';
import { CarSizeInput } from '../../car-size-input';
import { NumberInput } from '../../number-input';
import {
  NEW_LINE,
  num,
  speedForDraft,
  toPayload,
  type LineDraft,
} from './line-payload';

/**
 * Page 1 of the client's proforma is a line table with a "No of Units"
 * column: one quotation sells three lifts of two specs. So a quotation is
 * edited as LINES here, each carrying its own duty parameters (which the
 * frozen calculator prices) and its own page-2 spec sheet.
 *
 * Lines save one at a time through their own endpoint rather than with the
 * enclosing form, because the calculator runs server-side — a line has to
 * round-trip before anyone can see what it costs. Same reason the contract
 * instalment editor owns its own Save.
 */

const str = (
  value: number | string | null | undefined,
  fallback = '',
): string => (value === null || value === undefined ? fallback : String(value));

const toDraft = (line: QuotationLine): LineDraft => {
  const calc = line.calcInput;
  return {
    productType: line.productType,
    partner: calc?.partner ?? NEW_LINE.partner,
    shaftWidthMm: str(calc?.shaftWidthMm, NEW_LINE.shaftWidthMm),
    shaftDepthMm: str(calc?.shaftDepthMm, NEW_LINE.shaftDepthMm),
    capacityKg: str(calc?.capacityKg, NEW_LINE.capacityKg),
    capacityKgOverride: str(calc?.capacityKgOverride),
    capacityPersonsOverride: str(calc?.capacityPersonsOverride),
    stops: str(calc?.stops, NEW_LINE.stops),
    travelHeightMOverride: str(calc?.travelHeightMOverride),
    speedMsOverride: str(calc?.speedMsOverride),
    carWidthMmOverride: str(calc?.carWidthMmOverride),
    carDepthMmOverride: str(calc?.carDepthMmOverride),
    carHeightMmOverride: str(calc?.carHeightMmOverride),
    travelHeightM: str(calc?.travelHeightM, NEW_LINE.travelHeightM),
    speedMs: speedForDraft(calc),
    machineRoomType: calc?.machineRoomType ?? NEW_LINE.machineRoomType,
    doorType: calc?.doorType ?? NEW_LINE.doorType,
    doorWidthMm: str(calc?.doorWidthMm, NEW_LINE.doorWidthMm),
    buildingUsage: calc?.buildingUsage ?? NEW_LINE.buildingUsage,
    marginPercent: str(calc?.marginPercent, NEW_LINE.marginPercent),
    quantity: str(line.quantity, '1'),
    machineRoomLabel: str(line.machineRoomLabel),
    floorLabels: str(line.floorLabels),
    floorDisplaySummary: str(line.floorDisplaySummary),
    doorHeightMm: str(line.doorHeightMm),
    ropingRatio: str(line.ropingRatio),
    tractionMachineType: str(line.tractionMachineType),
    controlSystem: str(line.controlSystem),
    powerSupply: str(line.powerSupply),
    lightSupply: str(line.lightSupply),
    entranceCount: str(line.entranceCount),
    specSummary: str(line.specSummary),
  };
};

/** A passenger-class lift is described by its shaft; the standard table fills in the rest. */
const isStandardLift = (draft: LineDraft): boolean =>
  STANDARD_LIFT_PRODUCTS.includes(draft.productType);

const message = (err: unknown, fallback: string): string =>
  err instanceof ApiError ? err.message : fallback;

export const LinesEditor = ({
  quotationId,
  lines,
  onLinesChange,
  editable,
}: {
  quotationId: string;
  lines: QuotationLine[];
  onLinesChange: (lines: QuotationLine[]) => void;
  /** DRAFT only — mirrors the API's own gate on every line endpoint. */
  editable: boolean;
}) => {
  const [products, setProducts] = useState<ProductTypeRow[]>([]);
  useEffect(() => {
    void listProductTypes()
      .then(setProducts)
      .catch(() => undefined);
  }, []);

  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  /** Per line, the shaft it had before it became a vehicle product (see startingSpeedAndDoor). */
  const passengerShafts = useRef<Record<string, PassengerShaft>>({});
  // A lift with no floors yet has never been described — it is the
  // placeholder the create screen opened the quotation with, so open it
  // rather than making someone hunt for the one row that needs work.
  const [openId, setOpenId] = useState<string | null>(
    () => lines.find((line) => !line.floorLabels)?.id ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draftFor = (line: QuotationLine): LineDraft =>
    drafts[line.id] ?? toDraft(line);

  /** A vehicle lift, or a product without lift geometry: no persons unless typed. */
  const noDerivedPersons = (productType: string): boolean =>
    isVehicleProduct(productType) ||
    products.find((p) => p.code === productType)?.liftGeometry === false;

  const setField = <K extends keyof LineDraft>(
    line: QuotationLine,
    field: K,
    value: LineDraft[K],
  ) => {
    const next = { ...draftFor(line), [field]: value };
    setDrafts((prev) => ({ ...prev, [line.id]: next }));
  };

  const isDirty = (line: QuotationLine): boolean => {
    const draft = drafts[line.id];
    return (
      draft !== undefined &&
      JSON.stringify(draft) !== JSON.stringify(toDraft(line))
    );
  };

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(message(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const addLift = () =>
    void run(async () => {
      // Copying the last lift is the right default: a tower is usually two
      // or three of nearly the same machine, and retyping nineteen fields
      // to change the capacity is the burden this screen exists to remove.
      const seed =
        lines.length > 0 ? draftFor(lines[lines.length - 1]) : NEW_LINE;
      const created = await addQuotationLine(
        quotationId,
        // Its own description: the one above describes the lift above.
        toPayload({ ...seed, specSummary: '' }, products),
      );
      onLinesChange([...lines, created]);
      setOpenId(created.id);
    }, 'Failed to add the lift');

  const saveLine = (line: QuotationLine) =>
    void run(async () => {
      const saved = await updateQuotationLine(
        quotationId,
        line.id,
        toPayload(draftFor(line), products),
      );
      onLinesChange(lines.map((l) => (l.id === line.id ? saved : l)));
      setDrafts((prev) => {
        const { [line.id]: _dropped, ...rest } = prev;
        return rest;
      });
    }, 'Failed to save the lift');

  const deleteLine = (line: QuotationLine) =>
    void run(async () => {
      onLinesChange(await removeQuotationLine(quotationId, line.id));
      setDrafts((prev) => {
        const { [line.id]: _dropped, ...rest } = prev;
        return rest;
      });
    }, 'Failed to remove the lift');

  const move = (index: number, delta: number) =>
    void run(async () => {
      const order = lines.map((l) => l.id);
      const target = index + delta;
      [order[index], order[target]] = [order[target], order[index]];
      onLinesChange(await reorderQuotationLines(quotationId, order));
    }, 'Failed to reorder the lifts');

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between">
        <h2 className={labelClass}>Lifts on this offer</h2>
        {editable ? (
          <button
            type="button"
            disabled={busy}
            onClick={addLift}
            className="text-xs font-semibold text-navy-800 hover:underline disabled:opacity-40"
          >
            + Add lift
          </button>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {editable
          ? 'One row per lift, in the order they print. A new lift starts as a copy of the one above it — change what differs. Each lift is priced by the calculator the moment you save it.'
          : 'This quotation has left DRAFT, so its lifts can no longer be changed.'}
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {error}
        </p>
      ) : null}

      <div className="mt-4 space-y-2">
        {lines.length === 0 ? (
          <p className="text-sm text-slate-500">
            No lifts yet — add the first one.
          </p>
        ) : null}

        {lines.map((line, index) => {
          const draft = draftFor(line);
          const open = openId === line.id;
          const plan = describeFloorPlan(
            draft.floorLabels,
            num(draft.entranceCount, 1),
          );
          const dirty = isDirty(line);

          return (
            <div key={line.id} className="rounded-lg border border-slate-200">
              {/* The always-visible row: what a salesperson scans before
                  deciding which lift they came here to change. */}
              <div className="flex items-center gap-2 p-3">
                <span className="font-mono text-xs text-slate-400">
                  {line.sequence}
                </span>
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : line.id)}
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {open ? (
                    <ChevronUp
                      aria-hidden
                      className="h-4 w-4 shrink-0 text-slate-400"
                    />
                  ) : (
                    <ChevronDown
                      aria-hidden
                      className="h-4 w-4 shrink-0 text-slate-400"
                    />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-slate-900">
                      {line.specSummary ??
                        `${productName(products, line.productType)} — ${line.calcInput?.capacityKg ?? draft.capacityKg}kg`}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {draft.quantity} unit
                      {num(draft.quantity, 1) === 1 ? '' : 's'}
                      {plan
                        ? ` · ${plan.displaySummary} · ${plan.floorsStopsDoors}`
                        : ''}
                      {dirty ? ' · unsaved' : ''}
                    </span>
                  </span>
                </button>
                <span className="shrink-0 text-right text-sm font-semibold tabular-nums text-navy-800">
                  {line.lineTotalEtb ? formatEtb(line.lineTotalEtb) : '—'}
                </span>
                {editable ? (
                  <span className="flex shrink-0 items-center">
                    <button
                      type="button"
                      disabled={busy || index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={`Move lift ${line.sequence} up`}
                      title="Move up"
                      className={`${btnGhost} px-1.5 disabled:opacity-25`}
                    >
                      <ChevronUp aria-hidden className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || index === lines.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={`Move lift ${line.sequence} down`}
                      title="Move down"
                      className={`${btnGhost} px-1.5 disabled:opacity-25`}
                    >
                      <ChevronDown aria-hidden className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || lines.length === 1}
                      onClick={() => deleteLine(line)}
                      aria-label={`Remove lift ${line.sequence}`}
                      title={
                        lines.length === 1
                          ? 'A quotation needs at least one lift'
                          : 'Remove this lift'
                      }
                      className={`${btnGhost} px-1.5 text-slate-400 hover:text-red-600 disabled:opacity-25`}
                    >
                      <Trash2 aria-hidden className="h-4 w-4" />
                    </button>
                  </span>
                ) : null}
              </div>

              {open ? (
                <div className="border-t border-slate-200 p-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Partner" htmlFor={`partner-${line.id}`} wide>
                      <select
                        id={`partner-${line.id}`}
                        className={fieldClass}
                        disabled={!editable}
                        value={draft.partner}
                        onChange={(e) => {
                          const partner = e.target.value as 'FUJI' | 'SWORD';
                          setDrafts((prev) => ({
                            ...prev,
                            [line.id]: {
                              ...draftFor(line),
                              partner,
                              // It picks the table a standard lift is read
                              // from, so its typed figures were for another.
                              ...(isStandardLift(draftFor(line))
                                ? {
                                    capacityKgOverride: '',
                                    capacityPersonsOverride: '',
                                    speedMsOverride: '',
                                    carWidthMmOverride: '',
                                    carDepthMmOverride: '',
                                    carHeightMmOverride: '',
                                  }
                                : {}),
                            },
                          }));
                        }}
                      >
                        <option value="FUJI">FUJI</option>
                        <option value="SWORD">Sword</option>
                      </select>
                    </Field>
                    <Field label="Product" htmlFor={`product-${line.id}`} wide>
                      <select
                        id={`product-${line.id}`}
                        className={fieldClass}
                        disabled={!editable}
                        value={draft.productType}
                        onChange={(e) => {
                          const current = draftFor(line);
                          if (!isVehicleProduct(current.productType)) {
                            passengerShafts.current[line.id] = {
                              shaftWidthMm: Number(current.shaftWidthMm) || undefined,
                              shaftDepthMm: Number(current.shaftDepthMm) || undefined,
                            };
                          }
                          const next = {
                            ...current,
                            productType: e.target.value,
                            // Typed for one product, they say nothing of another.
                            capacityKgOverride: '',
                            capacityPersonsOverride: '',
                            travelHeightMOverride: '',
                            speedMsOverride: '',
                            carWidthMmOverride: '',
                            carDepthMmOverride: '',
                            carHeightMmOverride: '',
                          };
                          next.capacityKg = String(
                            startingCapacityKg(
                              products,
                              e.target.value,
                              Number(next.capacityKg) || 0,
                            ),
                          );
                          const specs = startingSpeedAndDoor(
                            e.target.value,
                            {
                              productType: current.productType,
                              speedMs: Number(next.speedMs) || 1,
                              doorWidthMm: Number(next.doorWidthMm) || 900,
                            },
                            passengerShafts.current[line.id] ?? null,
                          );
                          next.speedMs = String(specs.speedMs);
                          next.doorWidthMm = String(specs.doorWidthMm);
                          if (specs.stops !== undefined) {
                            next.stops = String(specs.stops);
                          }
                          if (specs.travelHeightM !== undefined) {
                            next.travelHeightM = String(specs.travelHeightM);
                          }
                          if (specs.shaftWidthMm !== undefined) {
                            next.shaftWidthMm = String(specs.shaftWidthMm);
                            next.shaftDepthMm =
                              specs.shaftDepthMm === undefined
                                ? ''
                                : String(specs.shaftDepthMm);
                          }
                          setDrafts((prev) => ({ ...prev, [line.id]: next }));
                        }}
                      >
                        {products.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="No of units" htmlFor={`qty-${line.id}`}>
                      <NumberInput
                        id={`qty-${line.id}`}
                        disabled={!editable}
                        value={draft.quantity}
                        onValueChange={(v) => setField(line, 'quantity', v)}
                      />
                    </Field>
                    {isStandardLift(draft) ? (
                      <>
                        <Field
                          label="Shaft width (mm)"
                          htmlFor={`sw-${line.id}`}
                        >
                          <NumberInput
                            id={`sw-${line.id}`}
                            disabled={!editable}
                            value={draft.shaftWidthMm}
                            onValueChange={(v) =>
                              setField(line, 'shaftWidthMm', v)
                            }
                          />
                        </Field>
                        <Field
                          label="Shaft depth (mm)"
                          htmlFor={`sd-${line.id}`}
                          hint={
                            line.calcInput?.floors !== undefined &&
                            line.technicalSpec
                              ? `Quoted: ${line.technicalSpec.capacityPersons ?? '—'} persons · ${line.calcInput.capacityKg} kg · ${line.calcInput.speedMs} m/s · car ${line.technicalSpec.carWidthMm === null ? 'to be confirmed' : `${line.technicalSpec.carWidthMm} × ${line.technicalSpec.carDepthMm} × ${line.technicalSpec.carHeightMm} mm`} · door ${line.calcInput.doorWidthMm} mm.` +
                                // What the calculator said when the line was
                                // priced: a shaft too small for its load, a
                                // non-standard shaft, a capped speed.
                                (line.technicalSpec.notes?.length
                                  ? ` ${line.technicalSpec.notes.join(' ')}`
                                  : '')
                              : 'Persons, load, speed, car and door follow from the shaft and the floors.'
                          }
                        >
                          <NumberInput
                            id={`sd-${line.id}`}
                            disabled={!editable}
                            value={draft.shaftDepthMm}
                            onValueChange={(v) =>
                              setField(line, 'shaftDepthMm', v)
                            }
                          />
                        </Field>
                        <Field
                          label="Rated load (kg)"
                          htmlFor={`load-${line.id}`}
                          hint="Prints instead of the table's; the price stays the standard lift's. Blank takes the table's."
                        >
                          <NumberInput
                            id={`load-${line.id}`}
                            disabled={!editable}
                            placeholder="From the table"
                            value={draft.capacityKgOverride}
                            onValueChange={(v) =>
                              setField(line, 'capacityKgOverride', v)
                            }
                          />
                        </Field>
                      </>
                    ) : (
                      <>
                        {VEHICLE_STANDARD[draft.productType] ? (
                          <Field
                            label={
                              draft.productType === 'ESCALATOR'
                                ? 'Width (mm)'
                                : 'Shaft width (mm)'
                            }
                            htmlFor={`sw-${line.id}`}
                          >
                            <NumberInput
                              id={`sw-${line.id}`}
                              disabled={!editable}
                              value={draft.shaftWidthMm}
                              onValueChange={(v) =>
                                setField(line, 'shaftWidthMm', v)
                              }
                            />
                          </Field>
                        ) : null}
                        {VEHICLE_STANDARD[draft.productType]?.shaftDepthMm !==
                        undefined ? (
                          <Field
                            label="Shaft depth (mm)"
                            htmlFor={`sd-${line.id}`}
                            // An opening below the specification's own.
                            hint={line.technicalSpec?.notes?.join(' ')}
                          >
                            <NumberInput
                              id={`sd-${line.id}`}
                              disabled={!editable}
                              value={draft.shaftDepthMm}
                              onValueChange={(v) =>
                                setField(line, 'shaftDepthMm', v)
                              }
                            />
                          </Field>
                        ) : null}
                        {VEHICLE_STANDARD[draft.productType]?.ratedLoad ===
                        false ? null : (
                          <Field
                            label="Capacity (kg)"
                            htmlFor={`cap-${line.id}`}
                          >
                            <NumberInput
                              id={`cap-${line.id}`}
                              disabled={!editable}
                              value={draft.capacityKg}
                              onValueChange={(v) =>
                                setField(line, 'capacityKg', v)
                              }
                            />
                          </Field>
                        )}
                      </>
                    )}
                    {VEHICLE_STANDARD[draft.productType]?.ratedLoad ===
                    false ? null : (
                      <Field
                        label="Persons"
                        htmlFor={`persons-${line.id}`}
                        hint={`Blank ${noDerivedPersons(draft.productType) ? 'prints none' : 'works it out from the load, 75 kg a person'}. Printed, not priced.`}
                      >
                        <NumberInput
                          id={`persons-${line.id}`}
                          disabled={!editable}
                          placeholder={
                            noDerivedPersons(draft.productType)
                              ? 'None'
                              : 'From the load'
                          }
                          value={draft.capacityPersonsOverride}
                          onValueChange={(v) =>
                            setField(line, 'capacityPersonsOverride', v)
                          }
                        />
                      </Field>
                    )}

                    <Field
                      label="Floors served"
                      htmlFor={`floors-${line.id}`}
                      wide
                      // The empty hint has to TEACH the notation, not repeat
                      // the placeholder: B/G/M are not obvious, and this one
                      // field is what produces the stop count, the "B+G+M+10"
                      // on page 1 and the "13/13/13" on the spec sheet.
                      hint={
                        plan
                          ? `${plan.stops} landings · prints as ${plan.displaySummary} · ${plan.floorsStopsDoors} floors/stops/doors`
                          : 'Pick every landing the lift stops at. B = basement, G = ground, M = mezzanine.'
                      }
                    >
                      <FloorPicker
                        value={draft.floorLabels}
                        disabled={!editable}
                        onChange={(next) => setField(line, 'floorLabels', next)}
                      />
                    </Field>

                    <Field
                      label="Stops"
                      htmlFor={`stops-${line.id}`}
                      hint={plan ? 'Counted from the floors above.' : undefined}
                    >
                      <NumberInput
                        id={`stops-${line.id}`}
                        disabled={!editable || plan !== null}
                        value={plan ? String(plan.stops) : draft.stops}
                        onValueChange={(v) => setField(line, 'stops', v)}
                      />
                    </Field>

                    {usesRise(products, draft.productType) ? null : (
                      <Field
                        label="Travel height (m)"
                        htmlFor={`travel-height-${line.id}`}
                      >
                        <NumberInput
                          id={`travel-height-${line.id}`}
                          disabled={!editable}
                          value={draft.travelHeightMOverride}
                          placeholder="3.5 m × stops"
                          onValueChange={(v) =>
                            setField(line, 'travelHeightMOverride', v)
                          }
                        />
                      </Field>
                    )}

                    {isStandardLift(draft) ? (
                      <>
                        <Field
                          label="Speed (m/s)"
                          htmlFor={`speed-${line.id}`}
                          hint="Prints instead of the table's. Not priced. Blank takes the table's."
                        >
                          <NumberInput
                            id={`speed-${line.id}`}
                            disabled={!editable}
                            placeholder="From the table"
                            value={draft.speedMsOverride}
                            onValueChange={(v) =>
                              setField(line, 'speedMsOverride', v)
                            }
                          />
                        </Field>
                        <Field
                          label="Car W × D × CH (mm)"
                          htmlFor={`car-width-${line.id}`}
                          hint="Prints instead of the table's. Not priced. Blank takes the table's; where the table has no car, type the width and depth together."
                        >
                          <CarSizeInput
                            id={`car-width-${line.id}`}
                            disabled={!editable}
                            value={{
                              Width: draft.carWidthMmOverride,
                              Depth: draft.carDepthMmOverride,
                              Height: draft.carHeightMmOverride,
                            }}
                            onChange={(part, raw) =>
                              setField(line, `car${part}MmOverride`, raw)
                            }
                          />
                        </Field>
                      </>
                    ) : (
                      <>
                        {usesRise(products, draft.productType) ? (
                          <Field label="Rise (m)" htmlFor={`travel-${line.id}`}>
                            <NumberInput
                              id={`travel-${line.id}`}
                              disabled={!editable}
                              value={draft.travelHeightM}
                              onValueChange={(v) =>
                                setField(line, 'travelHeightM', v)
                              }
                            />
                          </Field>
                        ) : null}
                        <Field label="Speed (m/s)" htmlFor={`speed-${line.id}`}>
                          <NumberInput
                            id={`speed-${line.id}`}
                            disabled={!editable}
                            value={draft.speedMs}
                            onValueChange={(v) => setField(line, 'speedMs', v)}
                          />
                        </Field>
                      </>
                    )}

                    {hasMachineRoom(draft.productType) ? (
                      <Field label="Machine room" htmlFor={`mr-${line.id}`}>
                        <select
                          id={`mr-${line.id}`}
                          className={fieldClass}
                          disabled={!editable}
                          value={draft.machineRoomType}
                          onChange={(e) => {
                            const machineRoomType = e.target.value as
                              'MR' | 'MRL';
                            setDrafts((prev) => ({
                              ...prev,
                              [line.id]: {
                                ...draftFor(line),
                                machineRoomType,
                                // It picks the FUJI table (2026-12-16), so a
                                // standard lift's typed figures were for another.
                                ...(isStandardLift(draftFor(line))
                                  ? {
                                      capacityKgOverride: '',
                                      capacityPersonsOverride: '',
                                      speedMsOverride: '',
                                      carWidthMmOverride: '',
                                      carDepthMmOverride: '',
                                      carHeightMmOverride: '',
                                    }
                                  : {}),
                                // The printed label follows the choice unless
                                // someone has worded it themselves.
                                machineRoomLabel:
                                  draftFor(line).machineRoomLabel === '' ||
                                  draftFor(line).machineRoomLabel === 'MRL' ||
                                  draftFor(line).machineRoomLabel === 'WITH MR'
                                    ? machineRoomType === 'MRL'
                                      ? 'MRL'
                                      : 'WITH MR'
                                    : draftFor(line).machineRoomLabel,
                              },
                            }));
                          }}
                        >
                          <option value="MRL">MRL (machine-room-less)</option>
                          <option value="MR">With machine room</option>
                        </select>
                      </Field>
                    ) : null}

                    {isStandardLift(draft) || !hasDoor(draft.productType) ? null : (
                      <Field label="Door type" htmlFor={`doortype-${line.id}`}>
                        <select
                          id={`doortype-${line.id}`}
                          className={fieldClass}
                          disabled={!editable}
                          value={draft.doorType}
                          onChange={(e) =>
                            setField(
                              line,
                              'doorType',
                              e.target.value as LineDraft['doorType'],
                            )
                          }
                        >
                          <option value="CENTER_OPEN">Center open</option>
                          <option value="TELESCOPIC">Telescopic</option>
                          <option value="SWING">Side opening</option>
                        </select>
                      </Field>
                    )}
                    <Field label="Building usage" htmlFor={`usage-${line.id}`}>
                      <select
                        id={`usage-${line.id}`}
                        className={fieldClass}
                        disabled={!editable}
                        value={draft.buildingUsage}
                        onChange={(e) =>
                          setField(
                            line,
                            'buildingUsage',
                            e.target.value as LineDraft['buildingUsage'],
                          )
                        }
                      >
                        <option value="RESIDENTIAL">Residential</option>
                        <option value="COMMERCIAL">Commercial</option>
                        <option value="HOSPITAL">Hospital</option>
                        <option value="INDUSTRIAL">Industrial</option>
                      </select>
                    </Field>

                    {isStandardLift(draft) || !hasDoor(draft.productType) ? null : (
                      <Field label="Door width (mm)" htmlFor={`dw-${line.id}`}>
                        <NumberInput
                          id={`dw-${line.id}`}
                          disabled={!editable}
                          value={draft.doorWidthMm}
                          onValueChange={(v) =>
                            setField(line, 'doorWidthMm', v)
                          }
                        />
                      </Field>
                    )}

                    <Field label="Margin (%)" htmlFor={`margin-${line.id}`}>
                      <NumberInput
                        id={`margin-${line.id}`}
                        disabled={!editable}
                        value={draft.marginPercent}
                        onValueChange={(v) =>
                          setField(line, 'marginPercent', v)
                        }
                      />
                    </Field>

                    {/* The spec-sheet details are the company's standard on
                        nine lifts out of ten, so they stay folded until a
                        lift differs. */}
                    <details className="rounded-lg border border-slate-200 bg-slate-50/60 px-4 py-3 sm:col-span-2">
                      <summary className="cursor-pointer text-sm font-medium text-slate-700">
                        Printed on the spec sheet
                      </summary>
                      <p className="mt-1 text-xs text-slate-500">
                        Already filled with the company&apos;s standard details.
                        Change one only when this lift differs.
                      </p>
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        <Field
                          label="Floor display"
                          htmlFor={`floordisplay-${line.id}`}
                          hint="Leave blank to print the compressed form."
                        >
                          <input
                            id={`floordisplay-${line.id}`}
                            className={fieldClass}
                            disabled={!editable}
                            maxLength={60}
                            placeholder="B+G+8+T"
                            value={draft.floorDisplaySummary}
                            onChange={(e) =>
                              setField(
                                line,
                                'floorDisplaySummary',
                                e.target.value,
                              )
                            }
                          />
                        </Field>
                        <Field
                          label="Entrances per stop"
                          htmlFor={`entrances-${line.id}`}
                        >
                          <NumberInput
                            id={`entrances-${line.id}`}
                            disabled={!editable}
                            value={draft.entranceCount}
                            onValueChange={(v) =>
                              setField(line, 'entranceCount', v)
                            }
                          />
                        </Field>
                        {hasMachineRoom(draft.productType) ? (
                          <Field
                            label="Machine room label"
                            htmlFor={`mrl-${line.id}`}
                            hint="As printed on the spec sheet."
                          >
                            <input
                              id={`mrl-${line.id}`}
                              className={fieldClass}
                              disabled={!editable}
                              placeholder="MRL"
                              value={draft.machineRoomLabel}
                              onChange={(e) =>
                                setField(line, 'machineRoomLabel', e.target.value)
                              }
                            />
                          </Field>
                        ) : null}
                        <Field
                          label="Door height (mm)"
                          htmlFor={`dh-${line.id}`}
                        >
                          <NumberInput
                            id={`dh-${line.id}`}
                            disabled={!editable}
                            value={draft.doorHeightMm}
                            onValueChange={(v) =>
                              setField(line, 'doorHeightMm', v)
                            }
                          />
                        </Field>
                        <Field label="Roping" htmlFor={`roping-${line.id}`}>
                          <input
                            id={`roping-${line.id}`}
                            className={fieldClass}
                            disabled={!editable}
                            placeholder="2:1"
                            value={draft.ropingRatio}
                            onChange={(e) =>
                              setField(line, 'ropingRatio', e.target.value)
                            }
                          />
                        </Field>
                        <Field
                          label="Traction machine"
                          htmlFor={`traction-${line.id}`}
                        >
                          <input
                            id={`traction-${line.id}`}
                            className={fieldClass}
                            disabled={!editable}
                            placeholder="Gearless"
                            value={draft.tractionMachineType}
                            onChange={(e) =>
                              setField(
                                line,
                                'tractionMachineType',
                                e.target.value,
                              )
                            }
                          />
                        </Field>
                        <Field
                          label="Control system"
                          htmlFor={`control-${line.id}`}
                        >
                          <input
                            id={`control-${line.id}`}
                            className={fieldClass}
                            disabled={!editable}
                            placeholder="Simplex"
                            value={draft.controlSystem}
                            onChange={(e) =>
                              setField(line, 'controlSystem', e.target.value)
                            }
                          />
                        </Field>
                        <Field
                          label="Power supply"
                          htmlFor={`power-${line.id}`}
                        >
                          <input
                            id={`power-${line.id}`}
                            className={fieldClass}
                            disabled={!editable}
                            placeholder="380V AC 50HZ 3-phase 4 lines"
                            value={draft.powerSupply}
                            onChange={(e) =>
                              setField(line, 'powerSupply', e.target.value)
                            }
                          />
                        </Field>
                        <Field
                          label="Light supply"
                          htmlFor={`light-${line.id}`}
                        >
                          <input
                            id={`light-${line.id}`}
                            className={fieldClass}
                            disabled={!editable}
                            placeholder="240V AC 50HZ Single phase"
                            value={draft.lightSupply}
                            onChange={(e) =>
                              setField(line, 'lightSupply', e.target.value)
                            }
                          />
                        </Field>
                        <Field
                          label="Description on the offer"
                          htmlFor={`summary-${line.id}`}
                          wide
                          hint="Leave blank and the system writes it from the fields above."
                        >
                          <input
                            id={`summary-${line.id}`}
                            className={fieldClass}
                            disabled={!editable}
                            placeholder="800KG -10persons / Speed 1.5m/s / B+G+M+10 / 13 floors/13 doors"
                            value={draft.specSummary}
                            onChange={(e) =>
                              setField(line, 'specSummary', e.target.value)
                            }
                          />
                        </Field>
                      </div>
                    </details>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3">
                    {editable ? (
                      <button
                        type="button"
                        disabled={busy || !dirty}
                        onClick={() => saveLine(line)}
                        className={`${btnSecondary} disabled:opacity-40`}
                      >
                        {busy ? 'Pricing…' : 'Save & price this lift'}
                      </button>
                    ) : null}
                    <span className="text-xs text-slate-500">
                      Calculator:{' '}
                      {line.unitPriceEtb ? formatEtb(line.unitPriceEtb) : '—'}{' '}
                      per unit,{' '}
                      {line.lineTotalEtb ? formatEtb(line.lineTotalEtb) : '—'}{' '}
                      for the line (ex VAT)
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
};
