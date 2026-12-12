import { Body, Controller, HttpCode, Ip, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  AllowUnverifiedEmail,
  AuthUser,
  CurrentUser,
  Public,
} from '../common/auth.decorators';
import {
  ChangePasswordDto,
  EmailDto,
  LoginDto,
  RefreshDto,
  ResetPasswordDto,
  SignupDto,
  TokenDto,
} from './auth.dto';
import { AuthService } from './auth.service';

// Auth endpoints get a much lower rate limit than the rest of the API.
const STRICT = { default: { ttl: 60_000, limit: 5 } };

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(STRICT)
  @Post('signup')
  @ApiOperation({ summary: 'Create an account and send a verification email' })
  signup(@Body() dto: SignupDto, @Ip() ip: string) {
    return this.auth.signup(dto, ip);
  }

  @Public()
  @Throttle(STRICT)
  @Post('verify-email')
  @HttpCode(200)
  verifyEmail(@Body() dto: TokenDto) {
    return this.auth.verifyEmail(dto.token);
  }

  @Public()
  @Throttle(STRICT)
  @Post('resend-verification')
  @HttpCode(200)
  resendVerification(@Body() dto: EmailDto) {
    return this.auth.resendVerification(dto.email);
  }

  // Unverified users can log in; the API then only allows a few routes until
  // the email is verified (see JwtAuthGuard).
  @Public()
  @Throttle(STRICT)
  @Post('login')
  @HttpCode(200)
  // The user agent is read from the request instead of @Headers() so Swagger
  // doesn't list it as a required field. Browsers set it themselves.
  login(@Body() dto: LoginDto, @Ip() ip: string, @Req() req: Request) {
    return this.auth.login(dto.email, dto.password, ip, req.get('user-agent'));
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Swap a refresh token for a new access + refresh token pair',
  })
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Body() dto: RefreshDto) {
    return this.auth.logout(dto.refreshToken);
  }

  @Public()
  @Throttle(STRICT)
  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() dto: EmailDto, @Ip() ip: string) {
    return this.auth.forgotPassword(dto.email, ip);
  }

  @Public()
  @Throttle(STRICT)
  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto, @Ip() ip: string) {
    return this.auth.resetPassword(dto, ip);
  }

  @ApiBearerAuth()
  @AllowUnverifiedEmail()
  @Throttle(STRICT)
  @Post('change-password')
  @HttpCode(200)
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(
      user.id,
      dto.currentPassword,
      dto.newPassword,
    );
  }
}
