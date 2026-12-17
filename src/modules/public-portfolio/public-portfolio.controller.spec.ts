import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';

import { IS_PUBLIC_KEY } from '../../common/decorators';
import type { Env } from '../../config';
import { PublicPortfolioController } from './public-portfolio.controller';
import type { PublicPortfolioRepository } from './public-portfolio.repository';

const TENANT_ID = '22222222-2222-2222-2222-222222222222';

const SOURCE = {
  projects: [
    {
      id: 'p1',
      name: 'Ayat Tower',
      buildingName: null,
      siteAddressLine1: null,
      siteCity: 'Addis Ababa',
      status: 'COMPLETED',
      productTypeName: null,
      customerType: 'COMMERCIAL',
    },
  ],
  lifts: [],
  contractLines: [],
  maintainedAssets: [],
};

describe('PublicPortfolioController', () => {
  const repository = { resolveTenantId: jest.fn(), load: jest.fn() };
  const res = { setHeader: jest.fn() };

  const controllerWith = (slug: string | undefined) =>
    new PublicPortfolioController(
      repository as unknown as PublicPortfolioRepository,
      { get: jest.fn(() => slug) } as unknown as ConfigService<Env, true>,
    );

  // The response cache lives for the whole file, so each test that builds a
  // response uses its own slug.
  beforeEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it('is public: no token, tenant or role guard applies', () => {
    expect(
      new Reflector().get<boolean>(IS_PUBLIC_KEY, PublicPortfolioController),
    ).toBe(true);
  });

  it.each([
    ['unset', undefined],
    ['blank', ''],
  ])('404s without touching the database when the slug is %s', async (_name, slug) => {
    await expect(
      controllerWith(slug).portfolio(res as unknown as Response),
    ).rejects.toThrow(NotFoundException);
    expect(repository.resolveTenantId).not.toHaveBeenCalled();
    expect(repository.load).not.toHaveBeenCalled();
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('404s when the slug does not resolve to a live tenant', async () => {
    repository.resolveTenantId.mockResolvedValue(null);
    await expect(
      controllerWith('nobody').portfolio(res as unknown as Response),
    ).rejects.toThrow(NotFoundException);
    expect(repository.resolveTenantId).toHaveBeenCalledWith('nobody');
    expect(repository.load).not.toHaveBeenCalled();
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('serves the configured tenant’s portfolio with a 5-minute public cache', async () => {
    repository.resolveTenantId.mockResolvedValue(TENANT_ID);
    repository.load.mockResolvedValue(SOURCE);

    const result = await controllerWith('shining-star').portfolio(
      res as unknown as Response,
    );

    expect(repository.load).toHaveBeenCalledWith(TENANT_ID);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'public, max-age=300',
    );
    expect(result.projects).toEqual([
      expect.objectContaining({
        id: 'p-p1',
        status: 'completed',
        name: 'Ayat Tower',
        location: 'Addis Ababa',
      }),
    ]);
    expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false);
  });

  it('serves the built response from memory for five minutes, then rebuilds', async () => {
    repository.resolveTenantId.mockResolvedValue(TENANT_ID);
    repository.load.mockResolvedValue(SOURCE);
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const controller = controllerWith('cached');

    const first = await controller.portfolio(res as unknown as Response);
    now.mockReturnValue(1_000_000 + 299_999);
    const second = await controller.portfolio(res as unknown as Response);
    expect(second).toBe(first);
    expect(repository.resolveTenantId).toHaveBeenCalledTimes(1);
    expect(repository.load).toHaveBeenCalledTimes(1);
    expect(res.setHeader).toHaveBeenCalledTimes(2);

    now.mockReturnValue(1_000_000 + 300_000);
    await controller.portfolio(res as unknown as Response);
    expect(repository.resolveTenantId).toHaveBeenCalledTimes(2);
    expect(repository.load).toHaveBeenCalledTimes(2);
  });

  it('never caches a 404', async () => {
    repository.resolveTenantId.mockResolvedValueOnce(null);
    repository.resolveTenantId.mockResolvedValueOnce(TENANT_ID);
    repository.load.mockResolvedValue(SOURCE);
    const controller = controllerWith('not-yet');

    await expect(
      controller.portfolio(res as unknown as Response),
    ).rejects.toThrow(NotFoundException);
    await expect(
      controller.portfolio(res as unknown as Response),
    ).resolves.toMatchObject({ projects: [expect.objectContaining({ id: 'p-p1' })] });
    expect(repository.resolveTenantId).toHaveBeenCalledTimes(2);
  });
});
