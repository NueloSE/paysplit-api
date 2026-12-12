import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import {
  CreateBeneficiaryDto,
  ResolveAccountDto,
  UpdateBeneficiaryDto,
} from './beneficiaries.dto';
import { BeneficiariesService } from './beneficiaries.service';

@ApiTags('Beneficiaries')
@ApiBearerAuth()
@Controller()
export class BeneficiariesController {
  constructor(private readonly beneficiaries: BeneficiariesService) {}

  @Get('banks')
  @ApiOperation({ summary: 'Nigerian banks supported for transfers' })
  banks() {
    return this.beneficiaries.listBanks();
  }

  @Post('beneficiaries/resolve')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({
    summary:
      'Look up the account name so the user can confirm it before saving',
  })
  resolve(@Body() dto: ResolveAccountDto) {
    return this.beneficiaries.resolve(dto.bankCode, dto.accountNumber);
  }

  @Post('beneficiaries')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBeneficiaryDto) {
    return this.beneficiaries.create(user.id, dto);
  }

  @Get('beneficiaries')
  list(@CurrentUser() user: AuthUser) {
    return this.beneficiaries.list(user.id);
  }

  @Get('beneficiaries/:id')
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.beneficiaries.detail(user.id, id);
  }

  @Patch('beneficiaries/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBeneficiaryDto,
  ) {
    return this.beneficiaries.update(user.id, id, dto);
  }

  @Delete('beneficiaries/:id')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.beneficiaries.remove(user.id, id);
  }
}
