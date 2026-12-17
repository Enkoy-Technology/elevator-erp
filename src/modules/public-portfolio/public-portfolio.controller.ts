import { Controller, Get, NotFoundException, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { Public } from '../../common/decorators';
import type { Env } from '../../config';
import { PortfolioResponseDto } from './dto/portfolio-response.dto';
import { buildPortfolio } from './portfolio';
import { PublicPortfolioRepository } from './public-portfolio.repository';

export const PORTFOLIO_CACHE_CONTROL = 'public, max-age=300';

/**
 * The company's own website reads its project portfolio here, without a
 * login. The tenant comes from PUBLIC_PORTFOLIO_TENANT_SLUG and never from
 * the request, so no other tenant can be read through it; unset or unknown,
 * the route is a plain 404 that does not say which.
 */
@ApiTags('public')
@Public()
@Controller('public')
export class PublicPortfolioController {
  constructor(
    private readonly repository: PublicPortfolioRepository,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get('portfolio')
  @ApiOperation({
    summary:
      'Completed, ongoing and maintained projects for the public website (no auth)',
  })
  @ApiOkResponse({
    type: PortfolioResponseDto,
    headers: {
      'Cache-Control': {
        description: PORTFOLIO_CACHE_CONTROL,
        schema: { type: 'string' },
      },
    },
  })
  @ApiNotFoundResponse({ description: 'No portfolio is published' })
  async portfolio(
    @Res({ passthrough: true }) res: Response,
  ): Promise<PortfolioResponseDto> {
    const slug = this.config.get('PUBLIC_PORTFOLIO_TENANT_SLUG', {
      infer: true,
    });
    const tenantId = slug ? await this.repository.resolveTenantId(slug) : null;
    if (!tenantId) {
      throw new NotFoundException();
    }
    const portfolio = buildPortfolio(
      await this.repository.load(tenantId),
      new Date(),
    );
    // Set only on success, so a 404 or a 500 is never cached downstream.
    res.setHeader('Cache-Control', PORTFOLIO_CACHE_CONTROL);
    return portfolio;
  }
}
