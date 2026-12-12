import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { receiptPdf, statementCsv, statementPdf } from './documents';
import {
  ListTransactionsQuery,
  ReceiptQuery,
  StatementQuery,
} from './transactions.dto';
import { TransactionsService } from './transactions.service';

@ApiTags('Transactions')
@ApiBearerAuth()
@Controller()
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get('transactions')
  @ApiOperation({ summary: 'Transaction history with filters and search' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListTransactionsQuery) {
    return this.transactions.list(user.id, query);
  }

  @Get('transactions/:id')
  @ApiOperation({
    summary: 'One transaction with its rule, run and provider reference',
  })
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transactions.detail(user.id, id);
  }

  @Get('transactions/:id/receipt')
  @ApiProduces('application/pdf', 'application/json')
  @ApiOperation({
    summary: 'Receipt for a completed transaction (PDF by default)',
  })
  async receipt(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ReceiptQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const receipt = await this.transactions.receipt(user.id, id);
    if (query.format === 'json') return receipt;

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="paysplit-receipt-${receipt.receiptNumber}.pdf"`,
    });
    return new StreamableFile(await receiptPdf(receipt));
  }

  @Get('statements')
  @ApiProduces('text/csv', 'application/pdf', 'application/json')
  @ApiOperation({
    summary: 'Statement for the salary account or a wallet (CSV by default)',
  })
  async statement(
    @CurrentUser() user: AuthUser,
    @Query() query: StatementQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const statement = await this.transactions.statement(user.id, query);
    const format = query.format ?? 'csv';
    if (format === 'json') return statement;

    const name = `paysplit-statement-${statement.from.toISOString().slice(0, 10)}-to-${statement.to.toISOString().slice(0, 10)}`;
    if (format === 'pdf') {
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${name}.pdf"`,
      });
      return new StreamableFile(await statementPdf(statement));
    }
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}.csv"`,
    });
    return statementCsv(statement);
  }
}
