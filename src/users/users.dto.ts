import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const SUPPORTED_COUNTRIES = ['NG'] as const;

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Ada' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Okafor' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  lastName?: string;

  @ApiPropertyOptional({
    example: 'NG',
    enum: SUPPORTED_COUNTRIES,
    description: 'ISO 3166-1 alpha-2',
  })
  @IsOptional()
  @IsIn(SUPPORTED_COUNTRIES)
  country?: string;

  @ApiPropertyOptional({
    example: '+2348012345678',
    description: 'Nigerian number, +234 or 0 prefix',
  })
  @IsOptional()
  @Matches(/^(\+234|0)[789][01]\d{8}$/, {
    message: 'Enter a valid Nigerian phone number',
  })
  phone?: string;

  @ApiPropertyOptional({
    example: 25,
    description:
      'Day of the month salary is expected (1-31). Display only: it never triggers a split.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  salaryDay?: number;
}
