import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AllocationMethod, DestinationType, RuleStatus } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateRuleDto {
  @ApiProperty({ example: 'Send to Mum' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @ApiProperty({ enum: DestinationType })
  @IsEnum(DestinationType)
  destinationType!: DestinationType;

  @ApiProperty({ description: 'Wallet or beneficiary id' })
  @IsUUID()
  destinationId!: string;

  @ApiProperty({ enum: AllocationMethod })
  @IsEnum(AllocationMethod)
  method!: AllocationMethod;

  @ApiPropertyOptional({
    example: 10000000,
    description: 'Required for FIXED. Amount in kobo (NGN 100,000 = 10000000).',
  })
  @ValidateIf((o) => o.method === 'FIXED')
  @IsInt()
  @Min(100)
  amountKobo?: number;

  @ApiPropertyOptional({
    example: 10,
    description:
      'Required for PERCENT. Percent of the original salary, up to 2 decimals (0.01 - 100).',
  })
  @ValidateIf((o) => o.method === 'PERCENT')
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  percentage?: number;

  @ApiProperty({
    example: 1,
    description: '1 runs first, 10 runs last. Ties: older rule first.',
  })
  @IsInt()
  @Min(1)
  @Max(10)
  priority!: number;
}

export class UpdateRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({ enum: AllocationMethod })
  @IsOptional()
  @IsEnum(AllocationMethod)
  method?: AllocationMethod;

  @ApiPropertyOptional({ description: 'Kobo, for FIXED' })
  @IsOptional()
  @IsInt()
  @Min(100)
  amountKobo?: number;

  @ApiPropertyOptional({ description: 'Percent, for PERCENT' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  percentage?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  priority?: number;
}

export class ListRulesQuery {
  @ApiPropertyOptional({ enum: RuleStatus })
  @IsOptional()
  @IsEnum(RuleStatus)
  status?: RuleStatus;
}
