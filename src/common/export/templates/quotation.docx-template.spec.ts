import { Document, Packer } from 'docx';
import zlib from 'node:zlib';

import type { TenantBranding } from '../document-pdf.service';
import { SWORD_LOGO_DATA_URI } from '../assets/sword-images';
import { buildQuotationDocx } from './quotation.docx-template';
import type { QuotationTemplateData } from './quotation.template';

/**
 * The body XML out of the packed docx. `docx` writes each entry's real size
 * in its local header (no data descriptor), so the entry can be read straight
 * off the first occurrence of its name — the same zlib trick
 * document-docx.service.spec.ts uses, without the central-directory walk.
 */
const documentXml = async (
  doc: Document,
  name = 'word/document.xml',
): Promise<string> => {
  const buf = await Packer.toBuffer(doc);
  const header = buf.indexOf(name) - 30;
  if (buf.readUInt32LE(header) !== 0x04034b50) {
    throw new Error(`zip local header not found for ${name}`);
  }
  const size = buf.readUInt32LE(header + 18);
  const start = header + 30 + name.length + buf.readUInt16LE(header + 28);
  return zlib
    .inflateRawSync(buf.subarray(start, start + size))
    .toString('utf8');
};

describe('buildQuotationDocx', () => {
  const branding: TenantBranding = {
    name: 'Enkoy Elevators PLC',
    slogan: 'Lifting Ethiopia',
    logoUrl: 'https://cdn.example.com/logo.png',
    address: 'Bole Road, Addis Ababa',
    phones: ['+251 11 123 4567', '+251 91 234 5678'],
    primaryColor: '#123456',
  };

  const data: QuotationTemplateData = {
    quoteNumber: 'QTN-2026-ABCD1234',
    status: 'APPROVED',
    createdAt: new Date('2026-07-22T00:00:00.000Z'),
    validUntil: new Date('2026-09-30T00:00:00.000Z'),
    marginPercent: '25.00',
    taxPercent: '15.00',
    subtotalEtb: '100000.00',
    marginAmountEtb: '25000.00',
    taxAmountEtb: '18750.00',
    totalPriceEtb: '143750.00',
    notes: 'Includes 12-month warranty',
    technicalSpec: { capacityPersons: 13, motorPowerKw: '11.00' },
    pricingBreakdown: { baseCost: '80000.00', installationCost: '20000.00' },
    projectName: 'Bole Twin Towers — Lift A',
    customerName: 'Acme Real Estate PLC',
    preparedByName: 'Abebe Kebede',
  };

  it('returns a docx Document instance', () => {
    expect(buildQuotationDocx(data, branding)).toBeInstanceOf(Document);
  });

  it('heads the notes "Special notes", as the PDF does', async () => {
    const xml = await documentXml(buildQuotationDocx(data, branding));
    expect(xml).toContain('SPECIAL NOTES'); // Word headings are set in capitals
  });

  it("names a line's product, not its code, when the line has no summary", async () => {
    const xml = await documentXml(
      buildQuotationDocx(
        {
          ...data,
          lines: [
            {
              productType: 'CAR_STACKING_LIFT',
              specSummary: null,
              quantity: 1,
              unitPriceEtb: '5043478.26',
              lineTotalEtb: '5043478.26',
            },
          ],
        },
        branding,
      ),
    );
    // The offer table's Elevator Type cell, as the PDF prints it.
    expect(xml).toContain('>Car stacking lift<');
    expect(xml).not.toContain('CAR_STACKING_LIFT');
  });

  it('names the project, never the customer and never a Prepared by line', async () => {
    const xml = await documentXml(buildQuotationDocx(data, branding));
    expect(xml).toContain('Bole Twin Towers — Lift A');
    // Removed 2026-09-22: the label was never on the client's paper.
    expect(xml).not.toContain('Prepared by');
    expect(xml).not.toContain('Abebe Kebede');
    expect(xml).not.toContain('Acme Real Estate PLC');
  });

  it('plates the reference code the PDF prints, sales name and all', async () => {
    const xml = await documentXml(
      buildQuotationDocx(
        { ...data, salesName: 'KALKIDAN AND MIKA', referenceCode: 'FUJI-E22' },
        branding,
      ),
    );
    expect(xml).toContain('KALKIDAN AND MIKA FUJI-E22');
    expect(await documentXml(buildQuotationDocx(data, branding))).not.toContain(
      'Reference code',
    );
  });

  // What the calculator stores: a vehicle lift's platform in
  // carWidthMm/carDepthMm, the escalator's width in shaftWidthMm. The Word
  // file prints the PDF's own specification rows (specRows).
  it('labels a passenger car and shaft, a vehicle platform, and an escalator width each by name', async () => {
    const tech = (spec: Record<string, unknown>): Promise<string> =>
      documentXml(
        buildQuotationDocx({ ...data, technicalSpec: spec }, branding),
      );

    const passenger = await tech({
      productType: 'PASSENGER',
      carWidthMm: 1400,
      carDepthMm: 1350,
      carHeightMm: 2300,
      shaftWidthMm: 1900,
      shaftDepthMm: 1750,
    });
    expect(passenger).toContain('Car size (W x D x H)');
    expect(passenger).toContain('W1400 x D1350 x H2300 mm');
    expect(passenger).toContain('Shaft size (W x D)');
    expect(passenger).not.toContain('Platform size');

    for (const productType of [
      'CAR_LIFT',
      'CAR_PLATFORM_LIFT',
      'CAR_STACKING_LIFT',
    ]) {
      const xml = await tech({
        productType,
        carWidthMm: 2800,
        carDepthMm: 5600,
        shaftWidthMm: 3400,
        shaftDepthMm: 6000,
      });
      expect(xml).toContain('Platform size (W x D)');
      expect(xml).toContain('W2800 x D5600 mm');
      expect(xml).toContain('Shaft size (W x D)');
      expect(xml).not.toContain('Car size');
    }

    const escalator = await tech({
      productType: 'ESCALATOR',
      shaftWidthMm: 1000,
    });
    expect(escalator).toContain('>Width<');
    expect(escalator).toContain('1000 mm');
    expect(escalator).not.toContain('Shaft size');
  });

  it('does not throw when branding is absent (falls back to the default accent colour)', () => {
    expect(() => buildQuotationDocx(data, null)).not.toThrow();
  });

  it('does not throw when technicalSpec/pricingBreakdown/notes are absent', () => {
    const minimal: QuotationTemplateData = {
      quoteNumber: 'QTN-0001',
      status: 'DRAFT',
      customerName: 'Test Customer',
      projectName: 'Test Project',
    };
    expect(() => buildQuotationDocx(minimal, branding)).not.toThrow();
  });

  it('does not throw on a 3-digit hex primaryColor (docx rejects 3-digit hex; sanitizeHex must expand it)', () => {
    // Regression: sanitizeHex previously passed 3-digit hex straight through
    // (valid CSS, fine for the PDF's <style> block) but docx's own
    // TextRun `color` validator throws synchronously on anything but a
    // 6-digit hex string, so this used to crash Document construction.
    expect(() =>
      buildQuotationDocx(data, { ...branding, primaryColor: '#abc' }),
    ).not.toThrow();
  });

  it('does not fetch branding.logoUrl (a remote URL is skipped, not embedded)', () => {
    // A remote https logoUrl must not trigger any network I/O — the docx
    // renderer is pure/synchronous. There is nothing to await/mock here;
    // the assertion is simply that building the document from data with a
    // remote logoUrl set succeeds without the function needing network
    // access (jest has no fetch/http mocked and would fail loudly if this
    // template attempted an HTTP call).
    expect(() => buildQuotationDocx(data, branding)).not.toThrow();
  });
  it("prints a Sword quote's sheet, functions and pictures in Word too, and none of FUJI's pages", async () => {
    const sword = {
      sequence: 1,
      productType: 'PASSENGER',
      quantity: 1,
      calcInput: { partner: 'SWORD', capacityKg: 1150, speedMs: 1.75, machineRoomType: 'MR', doorType: 'CENTER_OPEN', doorWidthMm: 1100 },
      technicalSpec: { productType: 'PASSENGER', shaftWidthMm: 2250, shaftDepthMm: 1950, pitDepthMm: 1500 },
    };
    const doc = buildQuotationDocx(
      {
        ...data,
        lines: [sword],
        components: [{ componentName: 'Traction machine', brand: 'FUJI JAPAN' }],
      },
      branding,
    );
    const xml = await documentXml(doc);
    // Headings are set in capitals.
    for (const text of ['BASIC INFORMATION', 'S700P', 'XO-CON8642MR', '2250*1950mm', 'FUNCTIONS', 'Brake Detection', 'DECORATION']) {
      expect(xml).toContain(text);
    }
    expect(xml).not.toContain('FUJI JAPAN');
    expect(await documentXml(doc, 'word/header1.xml')).toContain('Sword logo');
    expect(
      await documentXml(buildQuotationDocx(data, branding), 'word/header1.xml'),
    ).not.toContain('Sword logo');

    // Word repairs a file whose pictures share an id: the letterhead,
    // watermark and Sword logo in both headers, the seal, the five pictures.
    const png = SWORD_LOGO_DATA_URI;
    const full = buildQuotationDocx(
      { ...data, lines: [sword] },
      { ...branding, watermarkUrl: png, stampUrl: png } as TenantBranding,
    );
    const ids = (
      await Promise.all(
        ['word/document.xml', 'word/header1.xml', 'word/header2.xml'].map(
          (name) => documentXml(full, name),
        ),
      )
    ).flatMap((part) =>
      [...part.matchAll(/<wp:docPr id="(\d+)"/g)].map((m) => m[1]),
    );
    expect(ids).toHaveLength(6 + 1 + 5);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
