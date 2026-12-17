import { ApiProperty } from '@nestjs/swagger';

export const PORTFOLIO_STATUSES = ['completed', 'ongoing', 'maintenance'] as const;
export type PortfolioStatus = (typeof PORTFOLIO_STATUSES)[number];

export const PORTFOLIO_STAGES = ['procurement', 'installation', 'commissioning'] as const;
export type PortfolioStage = (typeof PORTFOLIO_STAGES)[number];

/**
 * One card on the public website. An allow-list: every field here is safe to
 * publish, and nothing else ever leaves the building — no customer, contact,
 * price, note, coordinate, person or address line 2.
 */
export class PortfolioEntryDto {
  @ApiProperty({ example: 'p-3f1c2a4e-1b2c-4d5e-8f90-123456789abc' })
  id!: string;

  @ApiProperty({ enum: PORTFOLIO_STATUSES })
  status!: PortfolioStatus;

  @ApiProperty({ example: 'Ayat Tower' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Bole Road, Addis Ababa' })
  location!: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 3 })
  units!: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'Fuji' })
  brand!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Passenger Lift' })
  productType!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'B+G+10' })
  floors!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '800KG / 10 Persons' })
  capacity!: string | null;

  @ApiProperty({ type: Number, nullable: true, minimum: 0, maximum: 100, example: 40 })
  progress!: number | null;

  @ApiProperty({ enum: PORTFOLIO_STAGES, nullable: true })
  stage!: PortfolioStage | null;
}

export class PortfolioResponseDto {
  @ApiProperty({ format: 'date-time' })
  generatedAt!: string;

  @ApiProperty({ type: [PortfolioEntryDto] })
  projects!: PortfolioEntryDto[];
}
