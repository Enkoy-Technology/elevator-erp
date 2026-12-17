import { Module } from '@nestjs/common';

import { PublicPortfolioController } from './public-portfolio.controller';
import { PublicPortfolioRepository } from './public-portfolio.repository';

@Module({
  controllers: [PublicPortfolioController],
  providers: [PublicPortfolioRepository],
})
export class PublicPortfolioModule {}
