import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  UseFilters,
  Res,
} from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { AuthErrors } from './auth-errors.filter.js';
import { AuthService, authError } from './auth.service.js';
import { sessionCookie } from './auth.http.js';
import type { AuthRequest } from './auth.http.js';
import {
  ADMIN_EMAILS,
  AUTH_SECURE_COOKIES,
  REGISTRATION_MODE,
} from './auth.tokens.js';
import type { RegistrationMode } from '../config/environment.js';

@Controller('auth')
@UseFilters(AuthErrors)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(AUTH_SECURE_COOKIES) private readonly secure: boolean,
    @Inject(ADMIN_EMAILS) private readonly admins: ReadonlySet<string>,
    @Inject(REGISTRATION_MODE) private readonly mode: RegistrationMode,
  ) {}

  private me(req: AuthRequest) {
    const user = req.authUser;
    if (!user) throw authError('UNAUTHENTICATED');
    return { email: user.email, isAdmin: this.admins.has(user.email) };
  }

  /** Public: lets the sign-up page show the right form. The server still enforces the mode. */
  @Get('registration')
  @Header('Cache-Control', 'no-store')
  registration() {
    return { mode: this.mode };
  }

  @Post('register')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async register(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    res.setHeader(
      'Set-Cookie',
      sessionCookie(
        await this.auth.register(body, this.mode, this.admins),
        this.secure,
      ),
    );
    return { ok: true };
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    res.setHeader(
      'Set-Cookie',
      sessionCookie(await this.auth.login(body), this.secure),
    );
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    if (req.sessionToken) await this.auth.logout(req.sessionToken);
    res.setHeader('Set-Cookie', sessionCookie(null, this.secure));
  }

  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@Body() body: unknown) {
    await this.auth.resetPassword(body);
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  current(@Req() req: AuthRequest) {
    return this.me(req);
  }
}
