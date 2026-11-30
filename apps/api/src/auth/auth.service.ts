import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  newCode,
  newSessionToken,
  normalizeCode,
  normalizeEmail,
  sha256,
  validEmail,
  validPassword,
  verifyPassword,
} from './auth.crypto.js';
import type { RegistrationMode } from '../config/environment.js';

const S = 'ai_job_hunter';
export const SESSION_DAYS = 7;

export type AuthErrorCode =
  | 'INVALID_INPUT'
  | 'REGISTRATION_FAILED'
  | 'REGISTRATION_CLOSED'
  | 'INVALID_CREDENTIALS'
  | 'RESET_FAILED'
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'REAUTH_FAILED'
  | 'SELF_RESET_FORBIDDEN';

const STATUS: Record<AuthErrorCode, HttpStatus> = {
  INVALID_INPUT: HttpStatus.BAD_REQUEST,
  REGISTRATION_FAILED: HttpStatus.BAD_REQUEST,
  REGISTRATION_CLOSED: HttpStatus.FORBIDDEN,
  INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,
  RESET_FAILED: HttpStatus.BAD_REQUEST,
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  // 403, not 401: a wrong confirmation password must not look like a lost session.
  REAUTH_FAILED: HttpStatus.FORBIDDEN,
  SELF_RESET_FORBIDDEN: HttpStatus.FORBIDDEN,
};

export const authError = (errorCode: AuthErrorCode) =>
  new HttpException({ errorCode }, STATUS[errorCode]);

export interface SessionUser {
  id: string;
  email: string;
}

/** DataSource or a transaction's EntityManager. */
export type Queryable = Pick<DataSource, 'query'>;

export interface IssuedCode {
  id: string;
  /** Plaintext; returned once and never stored or logged. */
  code: string;
  expiresAt: Date;
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

@Injectable()
export class AuthService {
  constructor(private readonly db: DataSource) {}

  /**
   * invite_only redeems a one-time invite atomically (a failed account insert
   * rolls the redemption back); open ignores and never consumes any code.
   * `adminEmails` cannot self-register in open mode: admin rights follow the
   * email, so an unclaimed admin address must arrive through an invite.
   */
  async register(
    body: unknown,
    mode: RegistrationMode = 'invite_only',
    adminEmails: ReadonlySet<string> = new Set(),
  ): Promise<string> {
    if (mode === 'closed') throw authError('REGISTRATION_CLOSED');
    const input = (body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(text(input.email));
    const password = text(input.password);
    const code =
      mode === 'open' ? '' : normalizeCode(text(input.invitationCode));
    if (
      !validEmail(email) ||
      !validPassword(password) ||
      (!code && mode !== 'open')
    )
      throw authError('INVALID_INPUT');
    // Same error as a taken email: does not reveal which addresses are admins.
    if (mode === 'open' && adminEmails.has(email))
      throw authError('REGISTRATION_FAILED');
    // Hash before the transaction so the code row is never locked during scrypt.
    const passwordHash = await hashPassword(password);
    const userId = await this.db.transaction(async (tx) => {
      let presetId: string | null = null;
      if (mode === 'invite_only') {
        // The row lock makes concurrent redemptions of one code serialize; only one sees "usedAt" IS NULL.
        const [invite] = (await tx.query(
          `UPDATE ${S}.auth_codes SET "usedAt" = now()
            WHERE "codeHash" = $1 AND kind = 'INVITE' AND "usedAt" IS NULL AND "expiresAt" > now()
            RETURNING "userId"`,
          [sha256(code)],
        )) as [{ userId: string | null }[], number];
        if (!invite?.[0]) throw authError('REGISTRATION_FAILED');
        presetId = invite[0].userId;
      }
      const [user] = (await tx.query(
        `INSERT INTO ${S}.users (id, email, "passwordHash")
           VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3)
           ON CONFLICT DO NOTHING RETURNING id`,
        [presetId, email, passwordHash],
      )) as { id: string }[];
      // Same error as a bad code: registration does not confirm which emails exist.
      if (!user) throw authError('REGISTRATION_FAILED');
      return user.id;
    });
    return this.createSession(userId);
  }

  async login(body: unknown): Promise<string> {
    const input = (body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(text(input.email));
    const password = text(input.password);
    if (!email || !password || password.length > 1024)
      throw authError('INVALID_CREDENTIALS');
    const [user] = (await this.db.query(
      `SELECT id, "passwordHash" FROM ${S}.users WHERE email = $1`,
      [email],
    )) as { id: string; passwordHash: string }[];
    const ok = await verifyPassword(
      password,
      user?.passwordHash ?? (await DUMMY_PASSWORD_HASH),
    );
    if (!user || !ok) throw authError('INVALID_CREDENTIALS');
    return this.createSession(user.id);
  }

  private async createSession(userId: string): Promise<string> {
    const token = newSessionToken();
    await this.db.query(
      `DELETE FROM ${S}.auth_sessions WHERE "userId" = $1 AND "expiresAt" <= now()`,
      [userId],
    );
    await this.db.query(
      `INSERT INTO ${S}.auth_sessions ("tokenHash", "userId", "expiresAt")
         VALUES ($1, $2, now() + make_interval(days => $3))`,
      [sha256(token), userId, SESSION_DAYS],
    );
    return token;
  }

  async sessionUser(token: string): Promise<SessionUser | null> {
    const [user] = (await this.db.query(
      `SELECT u.id, u.email FROM ${S}.auth_sessions s
         JOIN ${S}.users u ON u.id = s."userId"
        WHERE s."tokenHash" = $1 AND s."expiresAt" > now()`,
      [sha256(token)],
    )) as SessionUser[];
    return user ?? null;
  }

  async logout(token: string): Promise<void> {
    await this.db.query(
      `DELETE FROM ${S}.auth_sessions WHERE "tokenHash" = $1`,
      [sha256(token)],
    );
  }

  /** Consumes an admin-issued reset code, sets the password and revokes every session. */
  async resetPassword(body: unknown): Promise<void> {
    const input = (body ?? {}) as Record<string, unknown>;
    const password = text(input.password);
    const code = normalizeCode(text(input.resetCode));
    if (!validPassword(password) || !code) throw authError('INVALID_INPUT');
    const passwordHash = await hashPassword(password);
    await this.db.transaction(async (tx) => {
      const [rows] = (await tx.query(
        `UPDATE ${S}.auth_codes SET "usedAt" = now()
          WHERE "codeHash" = $1 AND kind = 'RESET' AND "usedAt" IS NULL AND "expiresAt" > now()
          RETURNING "userId"`,
        [sha256(code)],
      )) as [{ userId: string }[], number];
      const userId = rows?.[0]?.userId;
      if (!userId) throw authError('RESET_FAILED');
      await tx.query(
        `UPDATE ${S}.users SET "passwordHash" = $2 WHERE id = $1`,
        [userId, passwordHash],
      );
      await tx.query(`DELETE FROM ${S}.auth_sessions WHERE "userId" = $1`, [
        userId,
      ]);
    });
  }

  /** Admin CLI: returns the plaintext code once; only its hash is stored. */
  async issueInvite(days: number, userId: string | null = null) {
    return (await this.issueCode(this.db, 'INVITE', days * 24, userId)).code;
  }

  /** Admin CLI: replaces any earlier unused reset code for the account. */
  async issueReset(email: string, hours: number): Promise<string | null> {
    const [user] = (await this.db.query(
      `SELECT id FROM ${S}.users WHERE email = $1`,
      [normalizeEmail(email)],
    )) as { id: string }[];
    if (!user) return null;
    return this.db.transaction(
      async (tx) => (await this.issueResetFor(tx, user.id, hours)).code,
    );
  }

  /** Supersedes earlier unused reset codes; run inside the caller's transaction. */
  async issueResetFor(q: Queryable, userId: string, hours: number) {
    await q.query(
      `UPDATE ${S}.auth_codes SET "usedAt" = now()
        WHERE kind = 'RESET' AND "userId" = $1 AND "usedAt" IS NULL`,
      [userId],
    );
    return this.issueCode(q, 'RESET', hours, userId);
  }

  async issueCode(
    q: Queryable,
    kind: 'INVITE' | 'RESET',
    hours: number,
    userId: string | null,
  ): Promise<IssuedCode> {
    const code = newCode();
    const [row] = (await q.query(
      `INSERT INTO ${S}.auth_codes (kind, "codeHash", "userId", "expiresAt")
         VALUES ($1, $2, $3, now() + make_interval(hours => $4))
         RETURNING id, "expiresAt"`,
      [kind, sha256(normalizeCode(code)), userId, hours],
    )) as { id: string; expiresAt: Date }[];
    return { id: row!.id, code, expiresAt: row!.expiresAt };
  }
}
