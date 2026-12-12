import { Body, Controller, Get, HttpCode, Ip, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { IdentityDto, SelfieDto } from './kyc.dto';
import { KycService } from './kyc.service';

@ApiTags('KYC')
@ApiBearerAuth()
@Controller('kyc')
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Get()
  @ApiOperation({ summary: 'Current verification status and the next step' })
  status(@CurrentUser() user: AuthUser) {
    return this.kyc.status(user.id);
  }

  @Post('identity')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Step 1: submit a BVN or NIN' })
  identity(
    @CurrentUser() user: AuthUser,
    @Body() dto: IdentityDto,
    @Ip() ip: string,
  ) {
    return this.kyc.submitIdentity(user, dto, ip);
  }

  @Post('selfie')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({
    summary:
      'Step 2: selfie for face match and liveness. On approval the salary account is created.',
  })
  selfie(
    @CurrentUser() user: AuthUser,
    @Body() dto: SelfieDto,
    @Ip() ip: string,
  ) {
    return this.kyc.submitSelfie(user, dto, ip);
  }
}
