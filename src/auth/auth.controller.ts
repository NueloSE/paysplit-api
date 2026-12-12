import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Ip,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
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
import { isTokenFormat, page, resetPasswordForm } from './pages';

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

  // The link in the verification email. Clicking a link is a GET, so this
  // verifies and shows a simple page instead of JSON.
  @Public()
  @Throttle(STRICT)
  @Get('verify-email')
  @ApiExcludeEndpoint()
  @Header('Content-Type', 'text/html; charset=utf-8')
  async verifyEmailLink(
    @Query('token') token: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      if (!isTokenFormat(token)) throw new BadRequestException();
      await this.auth.verifyEmail(token);
      return page(
        'Email verified',
        '<p>Your email is verified. You can now log in to PaySplit.</p>',
      );
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
      res.status(400);
      return page(
        'Link not valid',
        '<p>This link is invalid, expired or already used. Log in and request a new one with POST /api/v1/auth/resend-verification.</p>',
      );
    }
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

  // The link in the reset email. It only shows a form; the password changes
  // when the form is submitted to POST /auth/reset-password. A GET must never
  // change it, because email scanners open links automatically.
  @Public()
  @Get('reset-password')
  @ApiExcludeEndpoint()
  @Header('Content-Type', 'text/html; charset=utf-8')
  resetPasswordPage(
    @Query('token') token: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!isTokenFormat(token)) {
      res.status(400);
      return page(
        'Link not valid',
        '<p>This reset link is not valid. Request a new one with POST /api/v1/auth/forgot-password.</p>',
      );
    }
    return resetPasswordForm(token);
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
