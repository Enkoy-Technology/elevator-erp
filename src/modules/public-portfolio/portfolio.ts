import type { AssetStatus } from '../../database/schema/assets';
import type {
  assetCategoryEnum,
  customerTypeEnum,
} from '../../database/schema/enums';
import type { ProjectStatus } from '../../database/schema/projects';
import type {
  PortfolioEntryDto,
  PortfolioResponseDto,
  PortfolioStage,
  PortfolioStatus,
} from './dto/portfolio-response.dto';

/**
 * The public website's project portfolio, built from plain rows so every
 * rule below is testable without a database. The repository reads the rows;
 * this decides what is shown and how. Output is an allow-list: each entry is
 * written field by field, so a column added to a row can never leak.
 */

type AssetCategory = (typeof assetCategoryEnum.enumValues)[number];
type CustomerType = (typeof customerTypeEnum.enumValues)[number];

export interface PortfolioProjectRow {
  id: string;
  name: string;
  buildingName: string | null;
  siteAddressLine1: string | null;
  siteCity: string | null;
  status: ProjectStatus;
  /** product_types.name of the project's product, when it has one. */
  productTypeName: string | null;
  /** The project customer's type. Filtering only — never published. */
  customerType: CustomerType;
}

/** An asset registered against a project: a lift being delivered or installed. */
export interface PortfolioLiftRow {
  id: string;
  projectId: string;
  category: AssetCategory;
  status: AssetStatus;
  specSummary: string | null;
}

/**
 * A proforma line behind one of a project's SIGNED or COMPLETED contracts.
 * The line fields are null for a contract whose proforma has no lines.
 */
export interface PortfolioContractLineRow {
  projectId: string;
  contractId: string;
  /** `YYYY-MM-DD`; null on a contract closed without a signing date. */
  signedAt: string | null;
  createdAt: Date;
  quantity: number | null;
  floorDisplaySummary: string | null;
  calcInput: unknown;
  technicalSpec: unknown;
}

/** An asset under an ACTIVE maintenance contract. */
export interface PortfolioMaintainedAssetRow {
  id: string;
  projectId: string | null;
  /** Grouping only — never published. */
  customerId: string;
  name: string;
  buildingName: string | null;
  specSummary: string | null;
  category: AssetCategory;
  status: AssetStatus;
  /** The maintenance customer's type. Filtering only — never published. */
  customerType: CustomerType;
  /** Type of the customer the asset is sold to, if any. Filtering only. */
  assetCustomerType: CustomerType | null;
}

export interface PortfolioSource {
  projects: PortfolioProjectRow[];
  lifts: PortfolioLiftRow[];
  contractLines: PortfolioContractLineRow[];
  maintainedAssets: PortfolioMaintainedAssetRow[];
}

type LiveLiftStatus = Exclude<AssetStatus, 'DECOMMISSIONED'>;

const LIFT_WEIGHT: Record<LiveLiftStatus, number> = {
  ON_ORDER: 10,
  CHECKING: 25,
  IN_STORE: 40,
  AT_SITE: 70,
  ACTIVE: 100,
  INACTIVE: 100,
};

const LIFT_STAGE: Record<LiveLiftStatus, PortfolioStage> = {
  ON_ORDER: 'procurement',
  CHECKING: 'procurement',
  IN_STORE: 'procurement',
  AT_SITE: 'installation',
  ACTIVE: 'commissioning',
  INACTIVE: 'commissioning',
};

/**
 * How far an ongoing project is, from where its lifts are: the rounded
 * average of each lift's weight, and the stage of the least advanced lift.
 * A project with no lifts registered yet is at the start of procurement.
 */
export const liftProgress = (
  statuses: readonly LiveLiftStatus[],
): { progress: number; stage: PortfolioStage } => {
  if (statuses.length === 0) {
    return { progress: 0, stage: 'procurement' };
  }
  const total = statuses.reduce((sum, status) => sum + LIFT_WEIGHT[status], 0);
  const least = statuses.reduce((a, b) =>
    LIFT_WEIGHT[b] < LIFT_WEIGHT[a] ? b : a,
  );
  return {
    progress: Math.round(total / statuses.length),
    stage: LIFT_STAGE[least],
  };
};

const PROJECT_STATUS: Partial<Record<ProjectStatus, PortfolioStatus>> = {
  COMPLETED: 'completed',
  CONTRACT: 'ongoing',
  EXECUTION: 'ongoing',
};

const STATUS_ORDER: Record<PortfolioStatus, number> = {
  completed: 0,
  ongoing: 1,
  maintenance: 2,
};

// Only spaces and tabs may follow the colon: a blank "Brand:" line must not
// publish the line below it. A trailing full stop is trimmed off the value.
const BRAND_RE = /Brand:[ \t]*([^\n/;,]+)/i;

/** Lifts and escalators are the website's units; stairs and other kit are not. */
const UNIT_CATEGORIES: ReadonlySet<AssetCategory> = new Set([
  'ELEVATOR',
  'ESCALATOR',
]);

/** A lift or escalator that is not decommissioned. */
const isUnit = <T extends { status: AssetStatus; category: AssetCategory }>(
  row: T,
): row is T & { status: LiveLiftStatus } =>
  row.status !== 'DECOMMISSIONED' && UNIT_CATEGORIES.has(row.category);

/** Private individuals' buildings stay off the website. */
const isResidential = (type: CustomerType | null): boolean =>
  type === 'RESIDENTIAL';

const clean = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** Non-empty values, first spelling kept, duplicates (any case) dropped. */
const joinDistinct = (
  values: readonly (string | null | undefined)[],
  separator: string,
): string | null => {
  const distinct = new Map<string, string>();
  for (const value of values) {
    const cleaned = clean(value);
    if (cleaned && !distinct.has(cleaned.toLowerCase())) {
      distinct.set(cleaned.toLowerCase(), cleaned);
    }
  }
  return distinct.size > 0 ? [...distinct.values()].join(separator) : null;
};

const brandOf = (assets: readonly { specSummary: string | null }[]): string | null =>
  joinDistinct(
    assets.map((asset) =>
      asset.specSummary?.match(BRAND_RE)?.[1]?.replace(/[\s.]+$/, ''),
    ),
    ' / ',
  );

/** A positive finite number stored under `key` of a jsonb snapshot, else null. */
const positive = (snapshot: unknown, key: string): number | null => {
  if (typeof snapshot !== 'object' || snapshot === null) {
    return null;
  }
  const value = (snapshot as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
};

/** "800KG / 10 Persons" — a typed override beats the derived figure. */
const capacityOf = (line: PortfolioContractLineRow): string | null => {
  const kg =
    positive(line.calcInput, 'capacityKgOverride') ??
    positive(line.calcInput, 'capacityKg');
  if (kg === null) {
    return null;
  }
  const persons =
    positive(line.calcInput, 'capacityPersonsOverride') ??
    positive(line.technicalSpec, 'capacityPersonsOverride') ??
    positive(line.technicalSpec, 'capacityPersons');
  return persons === null ? `${kg}KG` : `${kg}KG / ${persons} Persons`;
};

const groupBy = <T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) {
      group.push(row);
    } else {
      groups.set(key(row), [row]);
    }
  }
  return groups;
};

const isLater = (
  a: PortfolioContractLineRow,
  b: PortfolioContractLineRow,
): boolean => {
  const aSigned = a.signedAt ?? '';
  const bSigned = b.signedAt ?? '';
  return aSigned !== bSigned ? aSigned > bSigned : a.createdAt > b.createdAt;
};

/** Per project, the lines of its latest signed contract (by signedAt). */
const latestContractLines = (
  rows: readonly PortfolioContractLineRow[],
): Map<string, PortfolioContractLineRow[]> => {
  const latest = new Map<string, PortfolioContractLineRow>();
  for (const row of rows) {
    const current = latest.get(row.projectId);
    if (!current || isLater(row, current)) {
      latest.set(row.projectId, row);
    }
  }
  return groupBy(
    rows.filter((row) => latest.get(row.projectId)?.contractId === row.contractId),
    (row) => row.projectId,
  );
};

const joinParts = (parts: readonly (string | null)[]): string | null =>
  parts.map(clean).filter(Boolean).join(', ') || null;

type ProjectFacts = Pick<
  PortfolioEntryDto,
  'name' | 'location' | 'productType' | 'floors' | 'capacity'
>;

const projectFacts = (
  project: PortfolioProjectRow,
  lines: readonly PortfolioContractLineRow[],
): ProjectFacts => ({
  name: clean(project.buildingName) ?? project.name.trim(),
  location: joinParts([project.siteAddressLine1, project.siteCity]),
  productType: clean(project.productTypeName),
  floors: joinDistinct(
    lines.map((line) => line.floorDisplaySummary),
    ' & ',
  ),
  capacity: joinDistinct(lines.map(capacityOf), ' & '),
});

/** Field by field, so nothing but the published fields can ride along. */
const entry = (fields: PortfolioEntryDto): PortfolioEntryDto => ({
  id: fields.id,
  status: fields.status,
  name: fields.name,
  location: fields.location,
  units: fields.units,
  brand: fields.brand,
  productType: fields.productType,
  floors: fields.floors,
  capacity: fields.capacity,
  progress: fields.progress,
  stage: fields.stage,
});

export const buildPortfolio = (
  source: PortfolioSource,
  now: Date,
): PortfolioResponseDto => {
  const linesByProject = latestContractLines(source.contractLines);
  const liftsByProject = groupBy(source.lifts.filter(isUnit), (lift) => lift.projectId);
  const projectsById = new Map(source.projects.map((project) => [project.id, project]));
  const entries: PortfolioEntryDto[] = [];

  for (const project of source.projects) {
    const status = PROJECT_STATUS[project.status];
    if (!status || isResidential(project.customerType)) {
      continue;
    }
    const lifts = liftsByProject.get(project.id) ?? [];
    const lines = linesByProject.get(project.id) ?? [];
    const orderedUnits = lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0);
    const { progress, stage } =
      status === 'ongoing'
        ? liftProgress(lifts.map((lift) => lift.status))
        : { progress: null, stage: null };
    entries.push(
      entry({
        id: `p-${project.id}`,
        status,
        ...projectFacts(project, lines),
        units: lifts.length > 0 ? lifts.length : orderedUnits || null,
        brand: brandOf(lifts),
        progress,
        stage,
      }),
    );
  }

  // One entry per site, of lifts and escalators only. An asset under two
  // active contracts counts once; sorting by id first makes the group's
  // first asset the lowest id.
  const maintained = [
    ...new Map(
      source.maintainedAssets.filter(isUnit).map((asset) => [asset.id, asset]),
    ).values(),
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  const sites = groupBy(maintained, (asset) => {
    if (asset.projectId) {
      return `project:${asset.projectId}`;
    }
    const place = clean(asset.buildingName) ?? asset.name.trim();
    return `site:${asset.customerId}:${place.toLowerCase().replace(/\s+/g, ' ')}`;
  });
  for (const group of sites.values()) {
    const first = group[0]!;
    const project = first.projectId ? projectsById.get(first.projectId) : undefined;
    if (
      isResidential(project?.customerType ?? null) ||
      group.some(
        (asset) =>
          isResidential(asset.customerType) ||
          isResidential(asset.assetCustomerType),
      )
    ) {
      continue;
    }
    entries.push(
      entry({
        id: `m-${first.projectId ?? first.id}`,
        status: 'maintenance',
        ...(project
          ? projectFacts(project, linesByProject.get(project.id) ?? [])
          : {
              name: clean(first.buildingName) ?? first.name.trim(),
              location: null,
              productType: null,
              floors: null,
              capacity: null,
            }),
        units: group.length,
        brand: brandOf(group),
        progress: null,
        stage: null,
      }),
    );
  }

  entries.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
      a.id.localeCompare(b.id),
  );

  return { generatedAt: now.toISOString(), projects: entries };
};
