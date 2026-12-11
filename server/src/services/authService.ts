import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {
  ROLE_PERMISSIONS,
  type AuthUserDTO,
  type OrganizationSummaryDTO,
  type Role,
} from '@smart-inventory/shared';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Location } from '../models/Location.js';
import { Membership } from '../models/Membership.js';
import { Organization } from '../models/Organization.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { User, type IUser } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import { buildOtpAuthUri, generateTotpSecret, verifyTotpCode } from '../utils/totp.js';
import { emailProvider } from './emailService.js';
import { runInTransaction } from './transaction.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  type: 'access';
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function generateOpaqueToken(bytes = 40): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, env.BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

function parseDurationMs(spec: string, fallbackMs: number): number {
  const match = /^(\d+)([smhd])$/i.exec(spec.trim());
  if (!match) return fallbackMs;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const mult =
    unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return amount * mult;
}

export function signAccessToken(user: { _id: { toString(): string }; email: string }): string {
  const payload: AccessTokenPayload = {
    sub: user._id.toString(),
    email: user.email,
    type: 'access',
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
  if (!decoded || decoded.type !== 'access' || !decoded.sub) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid access token.');
  }
  return decoded;
}

export function toAuthUserDTO(user: IUser): AuthUserDTO {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    jobTitle: user.jobTitle,
    mfaEnabled: user.mfaEnabled,
    emailVerified: user.emailVerified,
  };
}

export async function getUserOrganizations(userId: string): Promise<OrganizationSummaryDTO[]> {
  const memberships = await Membership.find({ userId, status: 'active' }).lean();
  if (memberships.length === 0) return [];
  const orgIds = memberships.map((m) => m.organizationId);
  const orgs = await Organization.find({ _id: { $in: orgIds } }).lean();
  const orgMap = new Map(orgs.map((o) => [o._id.toString(), o]));

  const summaries: OrganizationSummaryDTO[] = [];
  for (const m of memberships) {
    const org = orgMap.get(m.organizationId.toString());
    if (!org) continue;
    summaries.push({
      id: org._id.toString(),
      name: org.name,
      slug: org.slug,
      currency: org.currency,
      timezone: org.timezone,
      role: m.role as Role,
      permissions: Array.from(ROLE_PERMISSIONS[m.role as Role] ?? []),
      allowNegativeStock: org.allowNegativeStock,
      lowStockThresholdDays: org.lowStockThresholdDays,
      expiryWarningDays: org.expiryWarningDays,
      plan: org.plan,
      billingStatus: org.billingStatus,
      onboardingCompleted: org.onboardingCompleted,
    });
  }
  return summaries;
}

export async function issueSessionTokens(
  user: IUser,
  meta: { userAgent?: string; ip?: string; familyId?: string } = {}
): Promise<{ accessToken: string; refreshToken: string; expiresAt: Date }> {
  const rawRefresh = generateOpaqueToken(48);
  const tokenHash = hashToken(rawRefresh);
  const refreshTtlMs = parseDurationMs(env.JWT_REFRESH_EXPIRES_IN, 7 * 86_400_000);
  const expiresAt = new Date(Date.now() + refreshTtlMs);
  const familyId = meta.familyId || generateOpaqueToken(16);

  await RefreshToken.create({
    userId: user._id,
    tokenHash,
    familyId,
    expiresAt,
    userAgent: meta.userAgent,
    ip: meta.ip,
  });

  const accessToken = signAccessToken(user);
  return { accessToken, refreshToken: rawRefresh, expiresAt };
}

export async function rotateRefreshSession(
  rawRefreshToken: string,
  meta: { userAgent?: string; ip?: string } = {}
): Promise<{
  user: AuthUserDTO;
  organizations: OrganizationSummaryDTO[];
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}> {
  if (!rawRefreshToken) {
    throw new AppError(401, 'REFRESH_MISSING', 'Refresh token is missing.');
  }

  const existingHash = hashToken(rawRefreshToken);
  const tokenDoc = await RefreshToken.findOne({ tokenHash: existingHash });

  if (!tokenDoc) {
    throw new AppError(401, 'REFRESH_INVALID', 'Session is invalid or expired. Please sign in again.');
  }

  if (tokenDoc.revokedAt) {
    // Token reuse detected -> revoke entire token family
    await RefreshToken.updateMany(
      { familyId: tokenDoc.familyId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } }
    );
    logger.warn('Refresh token reuse detected; family revoked', {
      userId: tokenDoc.userId.toString(),
      familyId: tokenDoc.familyId,
    });
    throw new AppError(401, 'REFRESH_REUSED', 'Session invalidated due to token reuse. Please sign in again.');
  }

  if (tokenDoc.expiresAt.getTime() < Date.now()) {
    tokenDoc.revokedAt = new Date();
    await tokenDoc.save();
    throw new AppError(401, 'REFRESH_EXPIRED', 'Session expired. Please sign in again.');
  }

  const user = await User.findById(tokenDoc.userId);
  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'User account not found.');
  }

  const newSession = await issueSessionTokens(user, {
    ...meta,
    familyId: tokenDoc.familyId,
  });

  tokenDoc.revokedAt = new Date();
  tokenDoc.replacedByTokenHash = hashToken(newSession.refreshToken);
  await tokenDoc.save();

  const organizations = await getUserOrganizations(user._id.toString());

  return {
    user: toAuthUserDTO(user),
    organizations,
    ...newSession,
  };
}

export async function revokeRefreshSession(rawRefreshToken?: string): Promise<void> {
  if (!rawRefreshToken) return;
  const tokenHash = hashToken(rawRefreshToken);
  await RefreshToken.updateOne(
    { tokenHash, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );
}

export async function slugifyOrgName(name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 48) || 'org';
  let candidate = base;
  let suffix = 1;
  while (await Organization.exists({ slug: candidate })) {
    candidate = `${base}-${suffix++}`;
  }
  return candidate;
}

export async function signUpUser(
  input: { name: string; email: string; password: string; organizationName?: string },
  meta: { userAgent?: string; ip?: string } = {}
) {
  const existing = await User.findOne({ email: input.email.toLowerCase() });
  if (existing) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
  }

  const passwordHash = await hashPassword(input.password);
  const slug = input.organizationName ? await slugifyOrgName(input.organizationName) : null;

  const created = await runInTransaction(async (session) => {
    const opts = session ? { session } : undefined;
    const [user] = await User.create(
      [
        {
          name: input.name,
          email: input.email.toLowerCase(),
          passwordHash,
          emailVerified: true,
        },
      ],
      opts
    );

    if (input.organizationName && slug) {
      const [org] = await Organization.create(
        [
          {
            name: input.organizationName,
            slug,
            currency: 'USD',
            timezone: 'UTC',
            onboardingCompleted: false,
            createdBy: user._id,
          },
        ],
        opts
      );

      await Membership.create(
        [
          {
            userId: user._id,
            organizationId: org._id,
            role: 'owner',
            status: 'active',
          },
        ],
        opts
      );

      await Location.create(
        [
          {
            organizationId: org._id,
            name: 'Main Warehouse',
            code: 'MAIN',
            type: 'warehouse',
            isDefault: true,
            isActive: true,
          },
        ],
        opts
      );
    }

    return user;
  });

  const sessionTokens = await issueSessionTokens(created, meta);
  const organizations = await getUserOrganizations(created._id.toString());

  return {
    user: toAuthUserDTO(created),
    organizations,
    ...sessionTokens,
  };
}

export async function signInUser(
  input: { email: string; password: string; mfaCode?: string },
  meta: { userAgent?: string; ip?: string } = {}
) {
  const user = await User.findOne({ email: input.email.toLowerCase() }).select(
    '+passwordHash +mfaSecret +failedLoginAttempts +lockUntil'
  );

  if (!user) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
    throw new AppError(
      423,
      'ACCOUNT_LOCKED',
      'Account temporarily locked due to repeated failed sign-in attempts. Try again later.'
    );
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    const attempts = (user.failedLoginAttempts || 0) + 1;
    const update: Record<string, unknown> = { failedLoginAttempts: attempts };
    if (attempts >= 5) {
      update.lockUntil = new Date(Date.now() + 10 * 60_000);
    }
    await User.updateOne({ _id: user._id }, { $set: update });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  if (user.mfaEnabled) {
    if (!input.mfaCode) {
      throw new AppError(401, 'MFA_REQUIRED', 'Enter the 6-digit MFA authenticator code.');
    }
    if (!user.mfaSecret || !verifyTotpCode(user.mfaSecret, input.mfaCode)) {
      throw new AppError(401, 'MFA_INVALID', 'Invalid MFA verification code.');
    }
  }

  await User.updateOne(
    { _id: user._id },
    {
      $set: { failedLoginAttempts: 0, lastLoginAt: new Date() },
      $unset: { lockUntil: '' },
    }
  );

  const sessionTokens = await issueSessionTokens(user, meta);
  const organizations = await getUserOrganizations(user._id.toString());

  return {
    user: toAuthUserDTO(user),
    organizations,
    ...sessionTokens,
  };
}

export async function requestPasswordReset(email: string) {
  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user) {
    // Prevent email enumeration
    return { sent: true };
  }

  const rawToken = generateOpaqueToken(24);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 60_000);

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: expiresAt,
      },
    }
  );

  await emailProvider.send({
    to: user.email,
    subject: 'Smart Inventory password reset instructions',
    text: `Use this reset token within 30 minutes: ${rawToken}`,
    category: 'auth',
  });

  return {
    sent: true,
    ...(env.NODE_ENV !== 'production' && env.EMAIL_PROVIDER === 'console'
      ? { devResetToken: rawToken }
      : {}),
  };
}

export async function resetUserPassword(rawToken: string, newPassword: string) {
  const tokenHash = hashToken(rawToken);
  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetExpiresAt: { $gt: new Date() },
  }).select('+passwordResetTokenHash +passwordResetExpiresAt');

  if (!user) {
    throw new AppError(400, 'INVALID_RESET_TOKEN', 'Password reset token is invalid or expired.');
  }

  const passwordHash = await hashPassword(newPassword);

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordHash,
        failedLoginAttempts: 0,
      },
      $unset: {
        passwordResetTokenHash: '',
        passwordResetExpiresAt: '',
        lockUntil: '',
      },
    }
  );

  // Revoke all refresh tokens after password reset
  await RefreshToken.updateMany(
    { userId: user._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );

  return { reset: true };
}

export async function beginMfaSetup(userId: string) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  const secret = generateTotpSecret();
  await User.updateOne({ _id: user._id }, { $set: { mfaPendingSecret: secret } });
  return {
    secret,
    otpAuthUri: buildOtpAuthUri(user.email, secret),
  };
}

export async function verifyAndEnableMfa(userId: string, code: string) {
  const user = await User.findById(userId).select('+mfaPendingSecret');
  if (!user || !user.mfaPendingSecret) {
    throw new AppError(400, 'MFA_NOT_PENDING', 'Start MFA setup before verifying a code.');
  }
  if (!verifyTotpCode(user.mfaPendingSecret, code)) {
    throw new AppError(400, 'MFA_INVALID', 'Invalid 6-digit MFA code.');
  }
  await User.updateOne(
    { _id: user._id },
    {
      $set: { mfaEnabled: true, mfaSecret: user.mfaPendingSecret },
      $unset: { mfaPendingSecret: '' },
    }
  );
  return { mfaEnabled: true };
}

export async function disableMfa(userId: string, password: string) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
  }
  await User.updateOne(
    { _id: user._id },
    {
      $set: { mfaEnabled: false },
      $unset: { mfaSecret: '', mfaPendingSecret: '' },
    }
  );
  return { mfaEnabled: false };
}

