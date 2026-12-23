'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';

import { Field, FormPage, FormSection } from '@/components/form-page';
import { fieldClass } from '@/components/form-styles';
import { NumberInput } from '@/app/quotations/number-input';
import {
  ApiError,
  createSiteSurvey,
  listProductTypes,
  updateSiteSurvey,
  type ProductTypeRow,
  type SiteSurvey,
  type SiteSurveyUpdate,
} from '@/lib/api';

/**
 * One form for both `/surveys/new` and `/surveys/[id]/edit` — the two routes
 * differ only in whether a sheet was loaded first, so they share this rather
 * than keeping two drifting copies of the same eleven fields.
 */

const todayIso = (): string => new Date().toISOString().slice(0, 10);

/** null, not '' — a cleared cell means "not measured", and the column is
 *  nullable on purpose. On create the API treats null the same as absent. */
const text = (value: string): string | null => value.trim() || null;

/** NumberInput keeps the raw digits as a string. '' means the person on site
 *  could not measure it, which is not the same as zero. */
const count = (value: string): number | null =>
  value.trim() === '' ? null : Number(value);

/** A stored number back into the input's string state. */
const digits = (value: number | null): string =>
  value === null ? '' : String(value);

export const SurveyForm = ({ survey }: { survey: SiteSurvey | null }) => {
  const router = useRouter();
  const editId = survey?.id ?? null;

  const [surveyDate, setSurveyDate] = useState(survey?.surveyDate ?? todayIso);
  const [projectName, setProjectName] = useState(survey?.projectName ?? '');
  const [address, setAddress] = useState(survey?.address ?? '');
  const [contactName, setContactName] = useState(survey?.contactName ?? '');
  const [contactPhone, setContactPhone] = useState(survey?.contactPhone ?? '');
  const [shaftWidthMm, setShaftWidthCm] = useState(
    digits(survey?.shaftWidthMm ?? null),
  );
  const [shaftDepthMm, setShaftDepthCm] = useState(
    digits(survey?.shaftDepthMm ?? null),
  );
  const [floors, setFloors] = useState(survey?.floors ?? '');
  const [overheadMm, setOverheadCm] = useState(
    digits(survey?.overheadMm ?? null),
  );
  const [machineRoom, setMachineRoom] = useState(survey?.machineRoom ?? '');
  const [units, setUnits] = useState(survey?.units ?? '');
  const [partner, setPartner] = useState<'' | 'FUJI' | 'SWORD'>(
    survey?.partner ?? '',
  );
  const [productType, setProductType] = useState(survey?.productType ?? '');
  const [capacityKg, setCapacityKg] = useState(
    digits(survey?.capacityKg ?? null),
  );
  const [products, setProducts] = useState<ProductTypeRow[]>([]);

  useEffect(() => {
    void listProductTypes()
      .then(setProducts)
      .catch(() => undefined);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const payload: SiteSurveyUpdate = {
      projectName: projectName.trim(),
      surveyDate: surveyDate || undefined,
      address: text(address),
      contactName: text(contactName),
      contactPhone: text(contactPhone),
      shaftWidthMm: count(shaftWidthMm),
      shaftDepthMm: count(shaftDepthMm),
      floors: text(floors),
      overheadMm: count(overheadMm),
      machineRoom: text(machineRoom),
      units: units.trim() === '' ? null : units.trim(),
      partner: partner === '' ? null : partner,
      productType: productType || null,
      capacityKg: count(capacityKg),
    };
    try {
      if (editId) {
        await updateSiteSurvey(editId, payload);
        router.push(`/surveys/${editId}`);
      } else {
        await createSiteSurvey({ ...payload, projectName: projectName.trim() });
        router.push('/surveys');
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Failed to save the survey',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormPage
      eyebrow="Sales"
      title={editId ? 'Edit site survey' : 'New site survey'}
      description={
        editId
          ? undefined
          : 'The site collection form. Fill what you could measure; leave the rest blank.'
      }
      backHref={editId ? `/surveys/${editId}` : '/surveys'}
      backLabel={editId ? 'Site survey' : 'Site surveys'}
      error={error}
      submitting={submitting}
      submitLabel={editId ? 'Save changes' : 'Submit'}
      onSubmit={(event) => void onSubmit(event)}
    >
      <FormSection title="Site">
        <Field label="Date" htmlFor="surveyDate">
          <input
            id="surveyDate"
            type="date"
            className={fieldClass}
            value={surveyDate}
            onChange={(e) => setSurveyDate(e.target.value)}
          />
        </Field>

        <Field label="Project name" htmlFor="projectName">
          <input
            id="projectName"
            className={fieldClass}
            required
            maxLength={200}
            autoFocus
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
          />
        </Field>

        <Field label="Address" htmlFor="address" wide>
          <input
            id="address"
            className={fieldClass}
            maxLength={300}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </Field>

        <Field label="Contact person" htmlFor="contactName">
          <input
            id="contactName"
            className={fieldClass}
            maxLength={200}
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
        </Field>

        <Field label="Contact telephone" htmlFor="contactPhone">
          <input
            id="contactPhone"
            type="tel"
            inputMode="tel"
            className={fieldClass}
            placeholder="+251911234567"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
          />
        </Field>
      </FormSection>

      <FormSection title="Lift">
        <Field label="Partner" htmlFor="partner">
          <select
            id="partner"
            className={fieldClass}
            value={partner}
            onChange={(e) => setPartner(e.target.value as '' | 'FUJI' | 'SWORD')}
          >
            <option value="">—</option>
            <option value="FUJI">FUJI</option>
            <option value="SWORD">Sword</option>
          </select>
        </Field>

        <Field label="Product" htmlFor="productType">
          <select
            id="productType"
            className={fieldClass}
            value={productType}
            onChange={(e) => setProductType(e.target.value)}
          >
            <option value="">—</option>
            {/* A product renamed or removed since keeps its code here. */}
            {productType && !products.some((p) => p.code === productType) ? (
              <option value={productType}>{productType}</option>
            ) : null}
            {products.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Capacity (kg)"
          htmlFor="capacityKg"
          hint="320 to 5,000 kg, if the customer said."
        >
          <NumberInput
            id="capacityKg"
            value={capacityKg}
            onValueChange={setCapacityKg}
          />
        </Field>
      </FormSection>

      <FormSection title="Measurements">
        <Field label="Shaft width (mm)" htmlFor="shaftWidthMm">
          <NumberInput
            id="shaftWidthMm"
            value={shaftWidthMm}
            onValueChange={setShaftWidthCm}
          />
        </Field>

        <Field label="Shaft depth (mm)" htmlFor="shaftDepthMm">
          <NumberInput
            id="shaftDepthMm"
            value={shaftDepthMm}
            onValueChange={setShaftDepthCm}
          />
        </Field>

        <Field label="Floors" htmlFor="floors">
          <input
            id="floors"
            className={fieldClass}
            maxLength={100}
            placeholder="B+G+11"
            value={floors}
            onChange={(e) => setFloors(e.target.value)}
          />
        </Field>

        <Field label="OH (mm)" htmlFor="overheadMm">
          <NumberInput
            id="overheadMm"
            value={overheadMm}
            onValueChange={setOverheadCm}
          />
        </Field>

        <Field label="Machine room" htmlFor="machineRoom">
          <select
            id="machineRoom"
            className={fieldClass}
            value={machineRoom}
            onChange={(e) => setMachineRoom(e.target.value)}
          >
            <option value="">—</option>
            {/* An imported sheet can hold words neither option offers.
                Keep them selectable so saving never rewrites them away. */}
            {machineRoom &&
            machineRoom !== 'With MR' &&
            machineRoom !== 'MRL' ? (
              <option value={machineRoom}>{machineRoom}</option>
            ) : null}
            <option value="With MR">With MR</option>
            <option value="MRL">MRL</option>
          </select>
        </Field>

        <Field
          label="Units"
          htmlFor="units"
          hint="A number or a word, as written on the form."
        >
          <input
            id="units"
            className={fieldClass}
            value={units}
            onChange={(e) => setUnits(e.target.value)}
          />
        </Field>
      </FormSection>
    </FormPage>
  );
};
