import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';

import { BLOCKED_SUBSCRIPTION_STATUSES } from '../../common/security.constants';
import { DRIZZLE } from '../../database/database.constants';
import type { Database } from '../../database/database.types';
import {
  assets,
  contracts,
  maintenanceContracts,
  productTypes,
  proformaLines,
  projects,
} from '../../database/schema';
import { TenantDbService } from '../../database/tenant-db.service';
import type { PortfolioSource } from './portfolio';

@Injectable()
export class PublicPortfolioRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly tenantDb: TenantDbService,
  ) {}

  /**
   * There is no tenant context before this (no token), so the slug goes
   * through the SECURITY DEFINER resolve_tenant_by_slug(), exactly as login
   * does, instead of an RLS-guarded read of `tenants`.
   * A suspended or cancelled tenant resolves to nothing, as at login.
   */
  async resolveTenantId(slug: string): Promise<string | null> {
    const result = await this.db.execute<{
      id: string;
      subscription_status: string;
    }>(sql`select * from resolve_tenant_by_slug(${slug})`);
    const row = result.rows[0];
    return row && !BLOCKED_SUBSCRIPTION_STATUSES.has(row.subscription_status)
      ? row.id
      : null;
  }

  /**
   * Only the columns the portfolio may publish (plus the keys that join
   * them) are selected; buildPortfolio decides what is shown.
   */
  async load(tenantId: string): Promise<PortfolioSource> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const maintainedAssets = await tx
        .selectDistinct({
          id: assets.id,
          projectId: assets.projectId,
          customerId: maintenanceContracts.customerId,
          name: assets.name,
          buildingName: assets.buildingName,
          specSummary: assets.specSummary,
          status: assets.status,
        })
        .from(maintenanceContracts)
        .innerJoin(
          assets,
          and(
            eq(assets.tenantId, maintenanceContracts.tenantId),
            eq(assets.id, maintenanceContracts.assetId),
          ),
        )
        .where(
          and(
            eq(maintenanceContracts.status, 'ACTIVE'),
            isNull(maintenanceContracts.deletedAt),
            isNull(assets.deletedAt),
          ),
        );

      // Maintained sites borrow their project's name, place and spec even
      // when the project itself is not one the portfolio lists.
      const maintainedProjectIds = [
        ...new Set(
          maintainedAssets.flatMap((asset) =>
            asset.projectId ? [asset.projectId] : [],
          ),
        ),
      ];
      const projectRows = await tx
        .select({
          id: projects.id,
          name: projects.name,
          buildingName: projects.buildingName,
          siteAddressLine1: projects.siteAddressLine1,
          siteCity: projects.siteCity,
          status: projects.status,
          productTypeName: productTypes.name,
        })
        .from(projects)
        .leftJoin(
          productTypes,
          and(
            eq(productTypes.tenantId, projects.tenantId),
            eq(productTypes.code, projects.productType),
          ),
        )
        .where(
          and(
            isNull(projects.deletedAt),
            or(
              inArray(projects.status, ['CONTRACT', 'EXECUTION', 'COMPLETED']),
              maintainedProjectIds.length > 0
                ? inArray(projects.id, maintainedProjectIds)
                : undefined,
            ),
          ),
        );

      const projectIds = projectRows.map((project) => project.id);
      if (projectIds.length === 0) {
        return {
          projects: [],
          lifts: [],
          contractLines: [],
          maintainedAssets,
        };
      }

      const liftRows = await tx
        .select({
          id: assets.id,
          projectId: assets.projectId,
          status: assets.status,
          specSummary: assets.specSummary,
        })
        .from(assets)
        .where(
          and(inArray(assets.projectId, projectIds), isNull(assets.deletedAt)),
        )
        // Stable order, so a brand spelled two ways always shows the same one.
        .orderBy(assets.id);

      const contractLines = await tx
        .select({
          projectId: contracts.projectId,
          contractId: contracts.id,
          signedAt: contracts.signedAt,
          createdAt: contracts.createdAt,
          quantity: proformaLines.quantity,
          floorDisplaySummary: proformaLines.floorDisplaySummary,
          calcInput: proformaLines.calcInput,
          technicalSpec: proformaLines.technicalSpec,
        })
        .from(contracts)
        .leftJoin(
          proformaLines,
          and(
            eq(proformaLines.tenantId, contracts.tenantId),
            eq(proformaLines.proformaId, contracts.proformaId),
          ),
        )
        .where(
          and(
            inArray(contracts.status, ['SIGNED', 'COMPLETED']),
            inArray(contracts.projectId, projectIds),
          ),
        )
        .orderBy(contracts.projectId, proformaLines.sequence);

      return {
        projects: projectRows,
        // The where clause already excludes a null projectId.
        lifts: liftRows.flatMap((lift) =>
          lift.projectId ? [{ ...lift, projectId: lift.projectId }] : [],
        ),
        contractLines,
        maintainedAssets,
      };
    });
  }
}
