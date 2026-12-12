import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { WalletCategory } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateWalletDto {
  @ApiProperty({ example: 'Emergency fund' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @ApiProperty({ enum: WalletCategory, example: 'SAVINGS' })
  @IsEnum(WalletCategory)
  category!: WalletCategory;

  @ApiPropertyOptional({
    example: 50000000,
    description:
      'Optional target in kobo (NGN 500,000 = 50000000). Informational only.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  targetKobo?: number;

  @ApiPropertyOptional({ example: 'Three months of expenses' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;
}

export class UpdateWalletDto extends PartialType(CreateWalletDto) {
  // Send null to remove the target.
  @ApiPropertyOptional({ nullable: true, example: null })
  @ValidateIf((_, v) => v !== null)
  @IsOptional()
  @IsInt()
  @Min(1)
  declare targetKobo?: number;
}

export class MoveToSalaryDto {
  @ApiProperty({
    example: 2_000_000,
    description: 'Amount in kobo (NGN 20,000 = 2000000)',
  })
  @IsInt()
  @Min(100)
  amountKobo!: number;
}
