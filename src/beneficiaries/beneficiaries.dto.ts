import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BeneficiaryCategory } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class ResolveAccountDto {
  @ApiProperty({ example: '044', description: 'Bank code from GET /banks' })
  @Matches(/^\d{3,6}$/, {
    message: 'bankCode must be a bank code from GET /banks',
  })
  bankCode!: string;

  @ApiProperty({ example: '0690000031' })
  @Matches(/^\d{10}$/, { message: 'accountNumber must be 10 digits' })
  accountNumber!: string;
}

export class CreateBeneficiaryDto extends ResolveAccountDto {
  @ApiProperty({ example: 'Mum' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @ApiProperty({ enum: BeneficiaryCategory, example: 'FAMILY' })
  @IsEnum(BeneficiaryCategory)
  category!: BeneficiaryCategory;

  @ApiPropertyOptional({ example: 'Monthly upkeep' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  narration?: string;
}

export class UpdateBeneficiaryDto {
  @ApiPropertyOptional({ example: 'Mum' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({ enum: BeneficiaryCategory })
  @IsOptional()
  @IsEnum(BeneficiaryCategory)
  category?: BeneficiaryCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  narration?: string;

  @ApiPropertyOptional({
    example: '044',
    description: 'Changing bank details re-validates the account',
  })
  @IsOptional()
  @Matches(/^\d{3,6}$/)
  bankCode?: string;

  @ApiPropertyOptional({ example: '0690000031' })
  @IsOptional()
  @Matches(/^\d{10}$/)
  accountNumber?: string;
}
