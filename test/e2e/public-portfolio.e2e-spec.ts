/**
 * GET /public/portfolio against real Postgres, through the real HTTP layer
 * and guards, with no token: proves the route serves exactly the tenant
 * PUBLIC_PORTFOLIO_TENANT_SLUG names, never another tenant's rows, and none
 * of the private columns sitting next to the published ones.
 *
 * Requires a migrated database (docker compose up -d && pnpm run db:migrate).
 * Skips itself if Postgres is unreachable (see tenant-isolation.e2e-spec.ts
 * for why an unreachable DB is a failure, not a pass, unless opted out).
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';

const ADMIN_URL =
  process.env.DATABASE_ADMIN_URL ??
  'postgresql://postgres:postgres@localhost:5434/elevator_erp';
const APP_URL =
  process.env.DATABASE_URL ??
  'postgresql://app_user:app_password@localhost:5434/elevator_erp';

const canConnect = async (url: string): Promise<boolean> => {
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await pool.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await pool.end();
  }
};

interface PortfolioBody {
  generatedAt: string;
  projects: Array<Record<string, unknown> & { id: string; name: string }>;
}

describe('Public portfolio: one configured tenant, allow-listed fields only', () => {
  let adminPool: Pool;
  let app: INestApplication;
  let available = false;
  let rateVersionId: string;
  const previousSlug = process.env.PUBLIC_PORTFOLIO_TENANT_SLUG;

  const suffix = randomUUID().slice(0, 8);
  const slugA = `portfolio-a-${suffix}`;
  const slugB = `portfolio-b-${suffix}`;
  const ids: Record<string, string> = {};

  const insert = async (text: string, values: unknown[]): Promise<string> => {
    const result = await adminPool.query<{ id: string }>(
      `${text} returning id`,
      values,
    );
    return result.rows[0]!.id;
  };

  const seedTenant = async (slug: string, tag: string): Promise<void> => {
    const tenantId = await insert(
      `insert into tenants (slug, name, subscription_status) values ($1, $2, 'ACTIVE')`,
      [slug, `Portfolio E2E ${slug}`],
    );
    ids[`${tag}Tenant`] = tenantId;
    const customerId = await insert(
      `insert into customers (tenant_id, name, phone, email)
       values ($1, $2, '+251911000111', 'private@customer.example')`,
      [tenantId, `PRIVATE customer ${tag}`],
    );
    ids[`${tag}Customer`] = customerId;
    await insert(
      `insert into product_types (tenant_id, code, name, base_price_etb)
       values ($1, 'PASSENGER', $2, '1000000.00')`,
      [tenantId, `Passenger Lift ${tag}`],
    );

    const project = (
      name: string,
      status: string,
      extra: { building?: string; line1?: string; customer?: string } = {},
    ) =>
      insert(
        `insert into projects (tenant_id, customer_id, name, status, building_name,
           site_address_line1, site_address_line2, site_city, site_latitude,
           site_longitude, notes, quoted_amount_etb, contract_amount_etb, product_type)
         values ($1, $2, $3, $4, $5, $6, 'PRIVATE line 2', 'Addis Ababa', 9.0123456,
           38.7654321, 'PRIVATE notes', '7777777.00', '7777777.00', 'PASSENGER')`,
        [
          tenantId,
          extra.customer ?? customerId,
          name,
          status,
          extra.building ?? null,
          extra.line1 ?? null,
        ],
      );
    const lift = (
      projectId: string | null,
      status: string,
      name: string,
      opts: {
        building?: string;
        spec?: string;
        category?: string;
        customer?: string;
      } = {},
    ) =>
      insert(
        `insert into assets (tenant_id, customer_id, project_id, category, name,
           building_name, spec_summary, status, serial_number, notes, location_notes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'PRIVATE-SERIAL',
           'PRIVATE notes', 'PRIVATE location')`,
        [
          tenantId,
          opts.customer ?? customerId,
          projectId,
          opts.category ?? 'ELEVATOR',
          name,
          opts.building ?? null,
          opts.spec ?? null,
          status,
        ],
      );
    const maintain = (assetId: string, status = 'ACTIVE', customer = customerId) =>
      insert(
        `insert into maintenance_contracts (tenant_id, asset_id, customer_id, status,
           start_date, next_service_at, monthly_fee_etb, notes)
         values ($1, $2, $3, $4, current_date, current_date, '6666666.00', 'PRIVATE notes')`,
        [tenantId, assetId, customer, status],
      );

    if (tag === 'B') {
      // Everything tenant B has would be listed if B were the one configured.
      const bProject = await project('PRIVATE tenant B project', 'COMPLETED', {
        building: 'PRIVATE tenant B tower',
      });
      ids.bProject = bProject;
      await maintain(
        await lift(null, 'ACTIVE', 'PRIVATE tenant B lift', {
          building: 'PRIVATE tenant B mall',
        }),
      );
      return;
    }

    ids.completed = await project('Completed A', 'COMPLETED', {
      building: 'Alpha Tower',
      line1: 'Bole Road',
    });
    const completedLift = await lift(ids.completed, 'ACTIVE', 'Alpha Lift 1', {
      spec: 'Brand: Sigma\nCapacity: 630 kg',
    });
    await maintain(completedLift);

    ids.ongoing = await project('Beta Residences', 'EXECUTION');
    await lift(ids.ongoing, 'AT_SITE', 'Beta Lift 1', { spec: 'Brand: Fuji' });
    await lift(ids.ongoing, 'ACTIVE', 'Beta Lift 2', { spec: 'Brand: Fuji / VVVF' });
    await lift(ids.ongoing, 'DECOMMISSIONED', 'Beta Lift 3', { spec: 'Brand: Otis' });
    // Not lifts: they change neither units, progress, stage nor brand.
    await lift(ids.ongoing, 'ON_ORDER', 'Beta Stairs', {
      spec: 'Brand: PRIVATE stairs',
      category: 'STAIRS',
    });
    await lift(ids.ongoing, 'ON_ORDER', 'Beta Generator', {
      spec: 'Brand: PRIVATE genset',
      category: 'OTHER',
    });

    // quotation -> proforma (with lines) -> contract, for one project.
    const contractChain = async (
      projectId: string,
      tag: string,
      status: string,
      signedAt: string | null,
      lines: ReadonlyArray<readonly [number, string, number, number]>,
    ): Promise<void> => {
      const quotationId = await insert(
        `insert into quotations (tenant_id, project_id, customer_id, quote_number, status,
           calc_input, technical_spec, pricing_breakdown, rate_version_id,
           subtotal_etb, margin_amount_etb, tax_amount_etb, total_price_etb)
         values ($1, $2, $3, $4, 'CONVERTED_TO_PROFORMA', '{}'::jsonb, '{}'::jsonb,
           '{}'::jsonb, $5, '100.00', '0.00', '15.00', '115.00')`,
        [tenantId, projectId, customerId, `Q-${tag}-${suffix}`, rateVersionId],
      );
      const proformaId = await insert(
        `insert into proformas (tenant_id, quotation_id, project_id, customer_id,
           proforma_number, fiscal_year_label, subtotal_etb, vat_etb, total_etb,
           rate_version_id, technical_spec, pricing_breakdown)
         values ($1, $2, $3, $4, $5, '2018/19', '5555555.00', '0.00', '5555555.00',
           $6, '{}'::jsonb, '{}'::jsonb)`,
        [tenantId, quotationId, projectId, customerId, `PF-${tag}-${suffix}`, rateVersionId],
      );
      for (const [index, [quantity, floors, kg, persons]] of lines.entries()) {
        await insert(
          `insert into proforma_lines (tenant_id, proforma_id, sequence, product_type,
             quantity, floor_display_summary, calc_input, technical_spec, unit_price_etb)
           values ($1, $2, $3, 'PASSENGER', $4, $5, $6::jsonb, $7::jsonb, '4444444.00')`,
          [
            tenantId,
            proformaId,
            index + 1,
            quantity,
            floors,
            JSON.stringify({ capacityKg: kg }),
            JSON.stringify({ capacityPersons: persons }),
          ],
        );
      }
      await insert(
        `insert into contracts (tenant_id, proforma_id, project_id, customer_id,
           contract_number, fiscal_year_label, contract_value_etb, status, signed_at)
         values ($1, $2, $3, $4, $5, '2018/19', '5555555.00', $6, $7)`,
        [tenantId, proformaId, projectId, customerId, `C-${tag}-${suffix}`, status, signedAt],
      );
    };

    // Signed, no lifts yet: units, floors and capacity come off the proforma.
    ids.contract = await project('Gamma Plaza', 'CONTRACT');
    await contractChain(ids.contract, 'signed', 'SIGNED', '2026-11-01', [
      [2, 'B+G+10', 800, 10],
      [1, 'G+4', 630, 8],
    ]);
    // Later-dated, but a draft and a cancelled contract never count.
    await contractChain(ids.contract, 'draft', 'DRAFT', '2026-12-01', [
      [7, 'PRIVATE draft floors', 999, 99],
    ]);
    await contractChain(ids.contract, 'cancelled', 'CANCELLED', '2026-12-05', [
      [9, 'PRIVATE cancelled floors', 998, 98],
    ]);

    await project('Lead A', 'LEAD');
    await project('Quotation A', 'QUOTATION');
    await project('Cancelled A', 'CANCELLED');

    // A maintained lift with no project: its own site, named by its building.
    ids.siteAsset = await lift(null, 'ACTIVE', 'Delta Lift', { building: 'Delta Mall' });
    await maintain(ids.siteAsset);
    // An escalator in the same mall counts as a unit; its stairs do not.
    ids.siteEscalator = await lift(null, 'ACTIVE', 'Delta Escalator', {
      building: 'Delta Mall',
      category: 'ESCALATOR',
    });
    await maintain(ids.siteEscalator);
    await maintain(
      await lift(null, 'ACTIVE', 'Delta Stairs', { building: 'Delta Mall', category: 'STAIRS' }),
    );
    // A maintained site with no lift or escalator is not listed at all.
    await maintain(
      await lift(null, 'ACTIVE', 'PRIVATE kit', { building: 'PRIVATE kit site', category: 'OTHER' }),
    );

    // A private individual: neither their project nor any of their
    // maintained lifts may appear.
    const person = await insert(
      `insert into customers (tenant_id, name, phone, customer_type)
       values ($1, 'PRIVATE residential person', '+251911000222', 'RESIDENTIAL')`,
      [tenantId],
    );
    ids.person = person;
    const villa = await project('PRIVATE villa project', 'COMPLETED', {
      building: 'PRIVATE villa',
      customer: person,
    });
    await maintain(
      await lift(villa, 'ACTIVE', 'PRIVATE villa lift', { customer: person }),
      'ACTIVE',
      person,
    );
    await project('PRIVATE residential build', 'EXECUTION', { customer: person });
    await maintain(
      await lift(null, 'ACTIVE', 'PRIVATE flat lift', { building: 'PRIVATE flat', customer: person }),
      'ACTIVE',
      person,
    );

    // None of these may appear: maintenance that is not ACTIVE, a deleted
    // maintenance contract, a deleted asset, a deleted project.
    await maintain(
      await lift(null, 'ACTIVE', 'PRIVATE paused', { building: 'PRIVATE paused site' }),
      'PAUSED',
    );
    await maintain(
      await lift(null, 'ACTIVE', 'PRIVATE ended', { building: 'PRIVATE ended site' }),
      'ENDED',
    );
    const deletedContractAsset = await lift(null, 'ACTIVE', 'PRIVATE x', {
      building: 'PRIVATE deleted contract',
    });
    await adminPool.query(
      `update maintenance_contracts set deleted_at = now() where id = $1`,
      [await maintain(deletedContractAsset)],
    );
    const deletedAsset = await lift(null, 'ACTIVE', 'PRIVATE y', {
      building: 'PRIVATE deleted asset',
    });
    await maintain(deletedAsset);
    await adminPool.query(`update assets set deleted_at = now() where id = $1`, [deletedAsset]);
    const deletedProject = await project('PRIVATE deleted project', 'COMPLETED');
    await adminPool.query(`update projects set deleted_at = now() where id = $1`, [
      deletedProject,
    ]);
  };

  beforeAll(async () => {
    available = (await canConnect(ADMIN_URL)) && (await canConnect(APP_URL));
    if (!available) {
      const message =
        'Public portfolio e2e could not reach Postgres. ' +
        'Run `docker compose up -d && pnpm run db:migrate` first, ' +
        'or set ALLOW_E2E_SKIP=1 to skip deliberately.';
      if (process.env.ALLOW_E2E_SKIP !== '1') {
        throw new Error(message);
      }
      // eslint-disable-next-line no-console
      console.warn(`SKIPPED — ${message}`);
      return;
    }

    adminPool = new Pool({ connectionString: ADMIN_URL, max: 2 });
    rateVersionId = await insert(
      `insert into rate_versions (kind, valid_from, payload, source)
       values ($1, '2020-01-01', '{}'::jsonb, 'e2e-setup')`,
      [`E2E_PORTFOLIO_${suffix}`],
    );
    await seedTenant(slugA, 'A');
    await seedTenant(slugB, 'B');

    // ConfigModule validates the environment when AppModule is first
    // loaded, so the slug must be in place before the import.
    process.env.PUBLIC_PORTFOLIO_TENANT_SLUG = slugA;
    const { AppModule } = await import('../../src/app.module');
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    if (previousSlug === undefined) {
      delete process.env.PUBLIC_PORTFOLIO_TENANT_SLUG;
    } else {
      process.env.PUBLIC_PORTFOLIO_TENANT_SLUG = previousSlug;
    }
    if (!available) {
      return;
    }
    await app?.close();
    const tenants = [ids.ATenant, ids.BTenant].filter(Boolean);
    for (const table of [
      'maintenance_contracts',
      'assets',
      'contracts',
      'proforma_lines',
      'proformas',
      'quotations',
      'projects',
      'product_types',
      'customers',
    ]) {
      await adminPool.query(`delete from ${table} where tenant_id = any($1::uuid[])`, [
        tenants,
      ]);
    }
    await adminPool.query(`delete from tenants where id = any($1::uuid[])`, [tenants]);
    await adminPool.query(`delete from rate_versions where id = $1`, [rateVersionId]);
    await adminPool.end();
  });

  const get = () =>
    request(app.getHttpServer() as Server).get('/public/portfolio');

  // First, while the per-process response cache is still empty: a 404 is
  // never cached, but a 200 would be served for five minutes.
  it('404s while the configured tenant is suspended, without saying why', async () => {
    if (!available) {
      return;
    }
    await adminPool.query(
      `update tenants set subscription_status = 'SUSPENDED' where id = $1`,
      [ids.ATenant],
    );
    try {
      const response = await get().expect(404);
      expect(response.headers['cache-control']).not.toBe('public, max-age=300');
      expect(JSON.stringify(response.body)).not.toMatch(/SUSPENDED|slug|tenant/i);
    } finally {
      await adminPool.query(
        `update tenants set subscription_status = 'ACTIVE' where id = $1`,
        [ids.ATenant],
      );
    }
  });

  it('serves the configured tenant without a token, cacheable for five minutes', async () => {
    if (!available) {
      return;
    }
    const response = await get().expect(200);
    expect(response.headers['cache-control']).toBe('public, max-age=300');

    const body = response.body as PortfolioBody;
    expect(body.projects).toEqual([
      {
        id: `p-${ids.completed}`,
        status: 'completed',
        name: 'Alpha Tower',
        location: 'Bole Road, Addis Ababa',
        units: 1,
        brand: 'Sigma',
        productType: 'Passenger Lift A',
        floors: null,
        capacity: null,
        progress: null,
        stage: null,
      },
      {
        id: `p-${ids.ongoing}`,
        status: 'ongoing',
        name: 'Beta Residences',
        location: 'Addis Ababa',
        units: 2,
        brand: 'Fuji',
        productType: 'Passenger Lift A',
        floors: null,
        capacity: null,
        progress: 85,
        stage: 'installation',
      },
      {
        id: `p-${ids.contract}`,
        status: 'ongoing',
        name: 'Gamma Plaza',
        location: 'Addis Ababa',
        units: 3,
        brand: null,
        productType: 'Passenger Lift A',
        floors: 'B+G+10 & G+4',
        capacity: '800KG / 10 Persons & 630KG / 8 Persons',
        progress: 0,
        stage: 'procurement',
      },
      {
        id: `m-${ids.completed}`,
        status: 'maintenance',
        name: 'Alpha Tower',
        location: 'Bole Road, Addis Ababa',
        units: 1,
        brand: 'Sigma',
        productType: 'Passenger Lift A',
        floors: null,
        capacity: null,
        progress: null,
        stage: null,
      },
      {
        // The lift and the escalator; the stairs are not a unit.
        id: `m-${[ids.siteAsset!, ids.siteEscalator!].sort()[0]}`,
        status: 'maintenance',
        name: 'Delta Mall',
        location: null,
        units: 2,
        brand: null,
        productType: null,
        floors: null,
        capacity: null,
        progress: null,
        stage: null,
      },
    ]);
    expect(Number.isNaN(Date.parse(body.generatedAt))).toBe(false);

    // Built once per five minutes per process: a project added now is not
    // seen until then, and the same body comes back.
    await adminPool.query(
      `insert into projects (tenant_id, customer_id, name, status)
       values ($1, $2, 'Late Addition', 'COMPLETED')`,
      [ids.ATenant, ids.ACustomer],
    );
    const again = await get().expect(200);
    expect(again.headers['cache-control']).toBe('public, max-age=300');
    expect(again.body).toEqual(body);
  });

  it('never returns another tenant’s rows or a private column', async () => {
    if (!available) {
      return;
    }
    const text = JSON.stringify((await get().expect(200)).body);
    expect(text).not.toMatch(/PRIVATE|7777777|6666666|5555555|4444444|9\.0123|38\.765|\+251911000(111|222)/);
    for (const id of [
      ids.ATenant,
      ids.BTenant,
      ids.ACustomer,
      ids.BCustomer,
      ids.bProject,
      ids.person,
    ]) {
      expect(text).not.toContain(id!);
    }
  });
});
