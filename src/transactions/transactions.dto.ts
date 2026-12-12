import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const transactionTypes = [
  'SALARY_RECEIVED',
  'WALLET_ALLOCATION',
  'BENEFICIARY_TRANSFER',
  'REVERSAL',
  'WALLET_TO_SALARY',
] as const;
export type TransactionType = (typeof transactionTypes)[number];

export class ListTransactionsQuery {
  @ApiPropertyOptional({ enum: transactionTypes })
  @IsOptional()
  @IsIn(transactionTypes)
  type?: TransactionType;

  @ApiPropertyOptional({
    enum: ['SUCCESS', 'PENDING', 'FAILED'],
    description: 'PENDING includes transfers being retried',
  })
  @IsOptional()
  @IsIn(['SUCCESS', 'PENDING', 'FAILED'])
  status?: 'SUCCESS' | 'PENDING' | 'FAILED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  walletId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  beneficiaryId?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59Z' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'Search descriptions and references' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'nextCursor from the previous page' })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class StatementQuery {
  @ApiPropertyOptional({
    description: 'Defaults to the start of the current month',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'Defaults to now' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({
    description: 'Statement for one wallet instead of the salary account',
  })
  @IsOptional()
  @IsUUID()
  walletId?: string;

  @ApiPropertyOptional({ enum: ['csv', 'pdf', 'json'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv', 'pdf', 'json'])
  format?: 'csv' | 'pdf' | 'json';
}

export class ReceiptQuery {
  @ApiPropertyOptional({ enum: ['pdf', 'json'], default: 'pdf' })
  @IsOptional()
  @IsIn(['pdf', 'json'])
  format?: 'pdf' | 'json';
}
