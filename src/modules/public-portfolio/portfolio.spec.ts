import type { AssetStatus } from '../../database/schema/assets';
import {
  buildPortfolio,
  liftProgress,
  type PortfolioContractLineRow,
  type PortfolioLiftRow,
  type PortfolioMaintainedAssetRow,
  type PortfolioProjectRow,
  type PortfolioSource,
} from './portfolio';

const NOW = new Date('2026-12-17T12:00:00.000Z');

const project = (
  id: string,
  overrides: Partial<PortfolioProjectRow> = {},
): PortfolioProjectRow => ({
  id,
  name: `Project ${id}`,
  buildingName: null,
  siteAddressLine1: null,
  siteCity: null,
  status: 'COMPLETED',
  productTypeName: null,
  customerType: 'COMMERCIAL',
  ...overrides,
});

const lift = (
  id: string,
  projectId: string,
  status: AssetStatus,
  specSummary: string | null = null,
  category: PortfolioLiftRow['category'] = 'ELEVATOR',
): PortfolioLiftRow => ({ id, projectId, category, status, specSummary });

const line = (
  projectId: string,
  overrides: Partial<PortfolioContractLineRow> = {},
): PortfolioContractLineRow => ({
  projectId,
  contractId: `c-${projectId}`,
  signedAt: '2026-01-10',
  createdAt: new Date('2026-01-10T08:00:00Z'),
  quantity: 1,
  floorDisplaySummary: null,
  calcInput: null,
  technicalSpec: null,
  ...overrides,
});

const maintained = (
  id: string,
  overrides: Partial<PortfolioMaintainedAssetRow> = {},
): PortfolioMaintainedAssetRow => ({
  id,
  projectId: null,
  customerId: 'cust-1',
  name: `Lift ${id}`,
  buildingName: null,
  specSummary: null,
  category: 'ELEVATOR',
  status: 'ACTIVE',
  customerType: 'COMMERCIAL',
  assetCustomerType: null,
  ...overrides,
});

const build = (source: Partial<PortfolioSource>) =>
  buildPortfolio(
    {
      projects: [],
      lifts: [],
      contractLines: [],
      maintainedAssets: [],
      ...source,
    },
    NOW,
  );

describe('liftProgress', () => {
  it.each<[string, Exclude<AssetStatus, 'DECOMMISSIONED'>[], number, string]>([
    ['no lifts yet', [], 0, 'procurement'],
    ['one on order', ['ON_ORDER'], 10, 'procurement'],
    ['one checking', ['CHECKING'], 25, 'procurement'],
    ['one in store', ['IN_STORE'], 40, 'procurement'],
    ['one at site', ['AT_SITE'], 70, 'installation'],
    ['one in service', ['ACTIVE'], 100, 'commissioning'],
    ['one out of service', ['INACTIVE'], 100, 'commissioning'],
    ['all in or out of service', ['ACTIVE', 'INACTIVE'], 100, 'commissioning'],
    ['least advanced decides the stage', ['ON_ORDER', 'ACTIVE'], 55, 'procurement'],
    ['at site beside in service', ['AT_SITE', 'ACTIVE'], 85, 'installation'],
    ['half rounds up', ['CHECKING', 'AT_SITE'], 48, 'procurement'],
    ['rounds to nearest', ['ON_ORDER', 'ON_ORDER', 'ON_ORDER', 'CHECKING'], 14, 'procurement'],
    ['three stages mixed', ['IN_STORE', 'AT_SITE', 'ACTIVE'], 70, 'procurement'],
  ])('%s', (_name, statuses, progress, stage) => {
    expect(liftProgress(statuses)).toEqual({ progress, stage });
  });
});

describe('buildPortfolio', () => {
  it('stamps generatedAt and returns an empty list for an empty tenant', () => {
    expect(build({})).toEqual({
      generatedAt: '2026-12-17T12:00:00.000Z',
      projects: [],
    });
  });

  it('lists COMPLETED as completed, CONTRACT/EXECUTION as ongoing, and leaves out LEAD, QUOTATION and CANCELLED', () => {
    const result = build({
      projects: [
        project('lead', { status: 'LEAD' }),
        project('quote', { status: 'QUOTATION' }),
        project('cancelled', { status: 'CANCELLED' }),
        project('contract', { status: 'CONTRACT' }),
        project('execution', { status: 'EXECUTION' }),
        project('done', { status: 'COMPLETED' }),
      ],
    });
    expect(result.projects.map((p) => [p.id, p.status])).toEqual([
      ['p-done', 'completed'],
      ['p-contract', 'ongoing'],
      ['p-execution', 'ongoing'],
    ]);
  });

  it('derives an ongoing project’s progress, stage, units and brand from its lifts, ignoring decommissioned ones', () => {
    const [entry] = build({
      projects: [project('p1', { status: 'EXECUTION' })],
      lifts: [
        lift('l1', 'p1', 'AT_SITE', 'Brand: Fuji\nCapacity: 630 kg'),
        lift('l2', 'p1', 'ACTIVE', 'brand:  FUJI '),
        lift('l3', 'p1', 'DECOMMISSIONED', 'Brand: Sigma'),
        lift('other', 'p2', 'ON_ORDER', 'Brand: Otis'),
      ],
    }).projects;
    expect(entry).toMatchObject({
      status: 'ongoing',
      units: 2,
      brand: 'Fuji',
      progress: 85,
      stage: 'installation',
    });
  });

  it('parses the brand up to a line break, slash, semicolon or comma, never from the next line', () => {
    const [entry] = build({
      projects: [project('p1')],
      lifts: [
        lift('l1', 'p1', 'ACTIVE', 'Brand:\nCapacity: 630 kg'),
        lift('l2', 'p1', 'ACTIVE', 'Brand: Fuji / VVVF'),
        lift('l3', 'p1', 'ACTIVE', 'Stops: 12\r\nBRAND:\tFUJI.\r\n'),
        lift('l4', 'p1', 'ACTIVE', 'Brand: Sigma; Capacity: 800 kg'),
        lift('l5', 'p1', 'ACTIVE', 'Capacity: 630 kg'),
        lift('l6', 'p1', 'ACTIVE', null),
      ],
    }).projects;
    expect(entry?.brand).toBe('Fuji / Sigma');
  });

  it('gives an ongoing project with no lifts 0% procurement, and completed entries no progress or stage', () => {
    const result = build({
      projects: [
        project('ongoing', { status: 'CONTRACT' }),
        project('done', { status: 'COMPLETED' }),
      ],
      lifts: [lift('l1', 'done', 'ACTIVE')],
    }).projects;
    expect(result.find((p) => p.id === 'p-ongoing')).toMatchObject({
      progress: 0,
      stage: 'procurement',
    });
    expect(result.find((p) => p.id === 'p-done')).toMatchObject({
      units: 1,
      progress: null,
      stage: null,
    });
  });

  it('falls back to the latest signed contract’s line quantities for units, else null', () => {
    const result = build({
      projects: [
        project('ordered', { status: 'CONTRACT' }),
        project('nothing', { status: 'CONTRACT' }),
        project('no-lines', { status: 'CONTRACT' }),
      ],
      contractLines: [
        // An older contract is ignored once a later one is signed.
        line('ordered', { contractId: 'old', signedAt: '2025-03-01', quantity: 9 }),
        line('ordered', { contractId: 'new', signedAt: '2026-02-01', quantity: 2 }),
        line('ordered', { contractId: 'new', signedAt: '2026-02-01', quantity: 1 }),
        line('no-lines', { quantity: null }),
      ],
    }).projects;
    expect(Object.fromEntries(result.map((p) => [p.id, p.units]))).toEqual({
      'p-ordered': 3,
      'p-nothing': null,
      'p-no-lines': null,
    });
  });

  it('picks the latest contract by signedAt, then by creation, with an unsigned date oldest', () => {
    const [entry] = build({
      projects: [project('p1')],
      contractLines: [
        line('p1', { contractId: 'undated', signedAt: null, createdAt: new Date('2026-06-01'), floorDisplaySummary: 'X' }),
        line('p1', { contractId: 'early', signedAt: '2026-03-01', createdAt: new Date('2026-03-01'), floorDisplaySummary: 'A' }),
        line('p1', { contractId: 'late', signedAt: '2026-03-01', createdAt: new Date('2026-03-02'), floorDisplaySummary: 'B' }),
      ],
    }).projects;
    expect(entry?.floors).toBe('B');
  });

  it('joins distinct floors and capacities, overrides winning and lines without a load skipped', () => {
    const [entry] = build({
      projects: [project('p1')],
      contractLines: [
        line('p1', {
          floorDisplaySummary: 'B+G+10',
          calcInput: { capacityKg: 630, capacityKgOverride: 800 },
          technicalSpec: { capacityPersons: 8 },
        }),
        line('p1', {
          floorDisplaySummary: ' b+g+10 ',
          calcInput: { capacityKg: 800, capacityPersonsOverride: 10 },
          technicalSpec: { capacityPersons: 8 },
        }),
        line('p1', {
          floorDisplaySummary: 'G+4',
          calcInput: { capacityKg: 630 },
          technicalSpec: { capacityPersons: 8, capacityPersonsOverride: 9 },
        }),
        // An escalator: no rated load, so no capacity.
        line('p1', {
          floorDisplaySummary: '',
          calcInput: { capacityKg: 0 },
          technicalSpec: { capacityPersons: null },
        }),
        // A load with no head count prints the load alone.
        line('p1', { calcInput: { capacityKg: 3500 }, technicalSpec: {} }),
        line('p1', { calcInput: 'not an object', technicalSpec: null }),
      ],
    }).projects;
    expect(entry?.floors).toBe('B+G+10 & G+4');
    expect(entry?.capacity).toBe(
      '800KG / 8 Persons & 800KG / 10 Persons & 630KG / 9 Persons & 3500KG',
    );
  });

  it('is null for floors, capacity, brand, location and productType when there is nothing to show', () => {
    const [entry] = build({ projects: [project('p1', { name: 'Plain' })] })
      .projects;
    expect(entry).toEqual({
      id: 'p-p1',
      status: 'completed',
      name: 'Plain',
      location: null,
      units: null,
      brand: null,
      productType: null,
      floors: null,
      capacity: null,
      progress: null,
      stage: null,
    });
  });

  it('names by building, else project name, and places by address line 1 and city', () => {
    const result = build({
      projects: [
        project('a', {
          name: 'Ayat — Lifts 1-2',
          buildingName: 'Ayat Tower',
          siteAddressLine1: 'Bole Road',
          siteCity: 'Addis Ababa',
          productTypeName: 'Passenger Lift',
        }),
        project('b', { name: 'Hilton Lift', buildingName: '  ', siteCity: 'Adama' }),
      ],
    }).projects;
    expect(result.map((p) => [p.name, p.location, p.productType])).toEqual([
      ['Ayat Tower', 'Bole Road, Addis Ababa', 'Passenger Lift'],
      ['Hilton Lift', 'Adama', null],
    ]);
  });

  describe('maintenance', () => {
    it('groups by project when the asset has one, using the project’s facts', () => {
      const result = build({
        projects: [
          project('p1', {
            status: 'COMPLETED',
            buildingName: 'Ayat Tower',
            siteCity: 'Addis Ababa',
            productTypeName: 'Passenger Lift',
          }),
        ],
        contractLines: [
          line('p1', {
            quantity: 2,
            floorDisplaySummary: 'G+9',
            calcInput: { capacityKg: 630 },
            technicalSpec: { capacityPersons: 8 },
          }),
        ],
        lifts: [lift('a1', 'p1', 'ACTIVE'), lift('a2', 'p1', 'ACTIVE')],
        maintainedAssets: [
          maintained('a2', { projectId: 'p1', specSummary: 'Brand: Fuji' }),
          maintained('a1', { projectId: 'p1', specSummary: 'Brand: Sigma' }),
        ],
      }).projects;
      // A completed project under maintenance appears once as each.
      expect(result).toEqual([
        expect.objectContaining({ id: 'p-p1', status: 'completed', units: 2 }),
        {
          id: 'm-p1',
          status: 'maintenance',
          name: 'Ayat Tower',
          location: 'Addis Ababa',
          units: 2,
          brand: 'Sigma / Fuji',
          productType: 'Passenger Lift',
          floors: 'G+9',
          capacity: '630KG / 8 Persons',
          progress: null,
          stage: null,
        },
      ]);
    });

    it('still uses the project’s facts when that project is not itself listed', () => {
      const [entry] = build({
        projects: [project('lead', { status: 'LEAD', name: 'Old Hotel' })],
        maintainedAssets: [maintained('a1', { projectId: 'lead' })],
      }).projects;
      expect(entry).toMatchObject({ id: 'm-lead', name: 'Old Hotel' });
    });

    it('groups project-less assets by customer and normalised building name, else asset name', () => {
      const result = build({
        maintainedAssets: [
          maintained('b2', { buildingName: 'Sheger  Plaza ' }),
          maintained('b1', { buildingName: 'sheger plaza', name: 'Lift 2' }),
          // Same building name, another customer: another site.
          maintained('c1', { buildingName: 'Sheger Plaza', customerId: 'cust-2' }),
          // No building: the asset's own name is the site.
          maintained('d1', { name: 'Kality Depot Lift' }),
          maintained('d2', { name: 'kality depot lift' }),
          maintained('x1', { buildingName: 'Gone', status: 'DECOMMISSIONED' }),
        ],
      }).projects;
      expect(result.map((p) => [p.id, p.name, p.units, p.location])).toEqual([
        ['m-d1', 'Kality Depot Lift', 2, null],
        ['m-b1', 'sheger plaza', 2, null],
        ['m-c1', 'Sheger Plaza', 1, null],
      ]);
    });

    it('counts an asset under two active contracts once', () => {
      const [entry] = build({
        maintainedAssets: [
          maintained('a1', { buildingName: 'Edna Mall' }),
          maintained('a1', { buildingName: 'Edna Mall' }),
        ],
      }).projects;
      expect(entry?.units).toBe(1);
    });
  });

  describe('private individuals', () => {
    it('leaves out every project whose customer is residential', () => {
      const result = build({
        projects: [
          project('home', { status: 'COMPLETED', customerType: 'RESIDENTIAL' }),
          project('villa', { status: 'EXECUTION', customerType: 'RESIDENTIAL' }),
          project('office', { status: 'COMPLETED', customerType: 'COMMERCIAL' }),
          project('ministry', { status: 'CONTRACT', customerType: 'GOVERNMENT' }),
        ],
      }).projects;
      // Completed first, then ongoing.
      expect(result.map((p) => p.id)).toEqual(['p-office', 'p-ministry']);
    });

    it('leaves out a maintained site when its project, maintenance or asset customer is residential', () => {
      const result = build({
        projects: [
          project('home', { status: 'COMPLETED', customerType: 'RESIDENTIAL', name: 'Home' }),
        ],
        maintainedAssets: [
          // The project's customer is a private person, the contract is not.
          maintained('a1', { projectId: 'home' }),
          // The maintenance customer is a private person.
          maintained('a2', { buildingName: 'Villa', customerType: 'RESIDENTIAL' }),
          // Sold to a private person, maintained through someone else.
          maintained('a3', { buildingName: 'Flat', assetCustomerType: 'RESIDENTIAL' }),
          // One private asset hides its whole site.
          maintained('a4', { buildingName: 'Shared' }),
          maintained('a5', { buildingName: 'Shared', customerType: 'RESIDENTIAL', customerId: 'cust-1' }),
          maintained('a6', { buildingName: 'Edna Mall' }),
        ],
      }).projects;
      expect(result.map((p) => [p.id, p.name])).toEqual([['m-a6', 'Edna Mall']]);
    });
  });

  describe('lifts and escalators only', () => {
    it('counts lifts and escalators for units, progress, stage and brand, never stairs or other kit', () => {
      const [entry] = build({
        projects: [project('p1', { status: 'EXECUTION' })],
        lifts: [
          lift('l1', 'p1', 'ACTIVE', 'Brand: Fuji', 'ELEVATOR'),
          lift('l2', 'p1', 'AT_SITE', 'Brand: Schindler', 'ESCALATOR'),
          lift('l3', 'p1', 'ON_ORDER', 'Brand: Stairco', 'STAIRS'),
          lift('l4', 'p1', 'ON_ORDER', 'Brand: Genset', 'OTHER'),
        ],
      }).projects;
      expect(entry).toMatchObject({
        units: 2,
        brand: 'Fuji / Schindler',
        progress: 85,
        stage: 'installation',
      });
    });

    it('falls back to the proforma when a project has only stairs or other kit', () => {
      const [entry] = build({
        projects: [project('p1', { status: 'CONTRACT' })],
        lifts: [lift('s1', 'p1', 'AT_SITE', null, 'STAIRS')],
        contractLines: [line('p1', { quantity: 4 })],
      }).projects;
      expect(entry).toMatchObject({ units: 4, progress: 0, stage: 'procurement' });
    });

    it('counts only lifts and escalators in a maintained site, and drops a site with none', () => {
      const result = build({
        maintainedAssets: [
          maintained('a1', { buildingName: 'Bole Mall', category: 'ELEVATOR' }),
          maintained('a2', { buildingName: 'Bole Mall', category: 'ESCALATOR' }),
          maintained('a0', { buildingName: 'Bole Mall', category: 'STAIRS' }),
          maintained('b1', { buildingName: 'Depot', category: 'OTHER' }),
        ],
      }).projects;
      expect(result.map((p) => [p.id, p.units])).toEqual([['m-a1', 2]]);
    });
  });

  it('orders completed, ongoing, then maintenance, each by name ignoring case', () => {
    const result = build({
      projects: [
        project('1', { name: 'zeta', status: 'EXECUTION' }),
        project('2', { name: 'Beta', status: 'COMPLETED' }),
        project('3', { name: 'alpha', status: 'CONTRACT' }),
        project('4', { name: 'Gamma', status: 'COMPLETED' }),
        project('5', { name: 'alpha', status: 'COMPLETED' }),
      ],
      maintainedAssets: [
        maintained('m2', { buildingName: 'Aster' }),
        maintained('m1', { buildingName: 'aardvark', customerId: 'cust-9' }),
      ],
    }).projects;
    expect(result.map((p) => `${p.status}:${p.name}`)).toEqual([
      'completed:alpha',
      'completed:Beta',
      'completed:Gamma',
      'ongoing:alpha',
      'ongoing:zeta',
      'maintenance:aardvark',
      'maintenance:Aster',
    ]);
  });

  it('publishes only the allow-listed fields, never a customer, row id of a person or address line 2', () => {
    const source = {
      projects: [
        {
          ...project('p1', { status: 'EXECUTION', name: 'Secret Name Inc' }),
          // Columns a careless select could add — must not ride along.
          siteAddressLine2: 'PRIVATE-LINE-2',
          customerId: 'PRIVATE-CUSTOMER',
          notes: 'PRIVATE-NOTE',
          contractAmountEtb: '9999999.00',
        } as PortfolioProjectRow,
      ],
      lifts: [lift('l1', 'p1', 'IN_STORE')],
      contractLines: [],
      maintainedAssets: [
        {
          ...maintained('a1', { customerId: 'PRIVATE-CUSTOMER' }),
          notes: 'PRIVATE-NOTE',
        } as PortfolioMaintainedAssetRow,
      ],
    };
    const result = buildPortfolio(source, NOW);
    for (const entry of result.projects) {
      expect(Object.keys(entry)).toEqual([
        'id',
        'status',
        'name',
        'location',
        'units',
        'brand',
        'productType',
        'floors',
        'capacity',
        'progress',
        'stage',
      ]);
    }
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|9999999/);
  });
});
