import { TextRun, type Table } from 'docx';

import { SWORD_DECORATION } from '../assets/sword-images';
import {
  commercialTermRows,
  lineCells,
  onSwordSheet,
  printsFujiAppendix,
  specHeading,
  specRows,
  swordHeading,
  swordSheet,
  type CommercialDocumentOptions,
  type SheetSection,
} from './commercial-document';
import {
  dataTable,
  fineprint,
  gap,
  heading,
  notesBox,
  paletteOf,
  partiesTable,
  picture,
  plateTable,
  prose,
  run,
  signatureBlock,
  SOFT,
  specTable,
  termsList,
  totalsTable,
  type Block,
  type DocxPalette,
} from './docx-layout';
import { formatEtb, formatQuantity } from './money-format';
import {
  SWORD_OPTIONAL_FUNCTIONS,
  swordStandardFunctionRows,
} from './sword-sheet';

/** The compact tables' 9px, in docx half-points. */
const COMPACT_SIZE = 14;
/** `.sheet`'s 10px under each table, in twips. */
const SHEET_GAP = 150;

/** One of Sword's sheet tables: the numbered label, then a column per lift. */
const sheetTable = (section: SheetSection, palette: DocxPalette): Table =>
  dataTable(
    [
      { header: section.title, width: 36 },
      ...section.columns.map((column) => ({
        header: column,
        width: 64 / section.columns.length,
      })),
    ],
    section.rows.map(([label, values], i) => [
      [
        run(String(i + 1), { size: COMPACT_SIZE, color: SOFT }),
        new TextRun({ text: '\t', size: COMPACT_SIZE }),
        run(label, { size: COMPACT_SIZE }),
      ],
      ...values,
    ]),
    palette,
    { compact: true },
  );

/** renderSwordAppendix, in Word: the functions lists, then the decoration pictures. */
const swordAppendix = (
  lines: CommercialDocumentOptions['lines'],
  palette: DocxPalette,
): Block[] => [
  heading(swordHeading('Functions', lines), palette, { pageBreakBefore: true }),
  dataTable(
    [
      { header: 'No.', width: 8, num: true },
      { header: 'Standard Functions', width: 42 },
      { header: 'No.', width: 8, num: true },
      { header: 'Standard Functions', width: 42 },
    ],
    swordStandardFunctionRows().map((row) => [...row]),
    palette,
    { compact: true },
  ),
  gap(SHEET_GAP),
  dataTable(
    [
      { header: 'No.', width: 8, num: true },
      { header: 'Optional Functions (with Extra Cost)', width: 72 },
      { header: 'Included', width: 20 },
    ],
    SWORD_OPTIONAL_FUNCTIONS.map(([name, included], i) => [
      String(i + 1),
      name,
      included ? 'YES' : 'N/A',
    ]),
    palette,
    { compact: true },
  ),
  heading(swordHeading('Decoration', lines), palette),
  dataTable(
    SWORD_DECORATION.map((p) => ({ header: p.label, width: 20 })),
    [
      // Ids 20+: the headers use 1-6 and the seal 9.
      SWORD_DECORATION.map((p, i) => {
        const image = picture(p.uri, 30, 60, 20 + i, p.label);
        return image ? [image] : '';
      }),
    ],
    palette,
    { compact: true },
  ),
];

/**
 * renderCommercialBody, in Word: the same pages in the same order from the
 * same rows — page 1 the offer, then a page per specification, then the
 * appendix — so the quotation and proforma read the same in either format.
 * Every row comes from the functions the PDF prints (lineCells, specRows,
 * commercialTermRows); only the drawing is Word's.
 */
export const commercialDocxBody = (o: CommercialDocumentOptions): Block[] => {
  const palette = paletteOf(o.branding);
  const terms = commercialTermRows(o.terms);
  const payments = o.paymentTerms ?? [];

  const many = o.lines.length > 1;
  // A lift on Sword's sheet is printed there; the rest keep their number.
  const firstSpec = o.lines.findIndex((line) => !onSwordSheet(line));
  const sheet = swordSheet(o.lines);
  const specPages = o.lines.flatMap((line, index) => {
    if (onSwordSheet(line)) {
      return [];
    }
    const rows = specRows(line);
    return [
      heading(specHeading(line, index, many), palette, {
        pageBreakBefore: index === firstSpec,
      }),
      rows.length > 0
        ? specTable(rows, palette)
        : fineprint('No specification recorded for this line.', 0),
    ];
  });

  const sheetPages: Block[] =
    sheet.length === 0
      ? []
      : [
          heading('Basic Information', palette, {
            pageBreakBefore: firstSpec === -1,
          }),
          ...sheet.flatMap((section) => [
            sheetTable(section, palette),
            gap(SHEET_GAP),
          ]),
        ];
  // Pages 3+: the tenant's prose, then the component table, from a page of
  // their own.
  const fuji = printsFujiAppendix(o.lines);
  const sections = fuji
    ? (o.boilerplate ?? []).filter((s) => s.title || s.body)
    : [];
  const components = fuji ? (o.components ?? []) : [];
  // The first block of the appendix opens its page.
  const appendix: Block[] = [
    ...sections.flatMap((section, i) => [
      ...(section.title
        ? [heading(section.title, palette, { pageBreakBefore: i === 0 })]
        : []),
      ...(section.body
        ? [prose(section.body, { pageBreakBefore: i === 0 && !section.title })]
        : []),
    ]),
    ...(components.length > 0
      ? [
          heading('Component Specification', palette, {
            pageBreakBefore: sections.length === 0,
          }),
          dataTable(
            [
              { header: 'No.', width: 7, num: true },
              { header: 'Component Name', width: 41 },
              { header: 'Brand', width: 20 },
              { header: 'Remark', width: 32 },
            ],
            components.map((c, i) => [
              String(c.sequence ?? i + 1),
              c.componentName,
              c.brand ?? '—',
              c.remark ?? '',
            ]),
            palette,
            { compact: true },
          ),
        ]
      : []),
  ];

  return [
    ...plateTable(o.plate, palette),
    ...partiesTable(o.branding, {
      label: 'To',
      lines: [o.projectName, ...(o.projectAddress ? [o.projectAddress] : [])],
    }),

    heading('Offer', palette),
    dataTable(
      [
        { header: 'Elevator Type', width: 15 },
        { header: 'Specifications', width: 33 },
        { header: 'No of Units', width: 14, num: true },
        { header: 'Unit price /Birr', width: 19, num: true },
        { header: 'Total price /Birr', width: 19, num: true },
      ],
      o.lines.map((line) => [...lineCells(line)]),
      palette,
    ),
    ...totalsTable(
      [
        { label: 'Total', value: formatEtb(o.exVatTotalEtb) },
        {
          label: `VAT${o.vatPercent ? ` (${o.vatPercent}%)` : ''}`,
          value: formatEtb(o.vatEtb),
        },
        {
          label: 'Grand Total',
          value: formatEtb(o.grandTotalEtb),
          grand: true,
        },
      ],
      palette,
    ),

    ...(payments.length > 0
      ? [
          heading('Payment Terms', palette),
          ...termsList(
            payments.map((t) => ({
              percent: formatQuantity(t.percent),
              label: t.label,
              trigger: t.triggerEvent,
            })),
          ),
        ]
      : []),
    ...(terms.length > 0
      ? [
          heading('Terms', palette),
          dataTable(
            [
              { header: '', width: 42 },
              { header: '', width: 58 },
            ],
            terms.map(([label, value]) => [label, value]),
            palette,
            { header: false, soft: [0] },
          ),
        ]
      : []),

    ...(o.notes
      ? [heading('Special notes', palette), ...notesBox(o.notes, palette)]
      : []),

    ...signatureBlock(o.branding),

    ...specPages,
    ...sheetPages,
    // Sword's pages stay together, ahead of FUJI's.
    ...(o.lines.some(onSwordSheet) ? swordAppendix(o.lines, palette) : []),
    ...appendix,
  ];
};
