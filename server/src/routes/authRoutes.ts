import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  updateProfileSchema,
} from '@smart-inventory/shared';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { User } from '../models/User.js';
import {
  beginMfaSetup,
  disableMfa,
  getUserOrganizations,
  hashPassword,
  requestPasswordReset,
  resetUserPassword,
  revokeRefreshSession,
  rotateRefreshSession,
  signInUser,
  signUpUser,
  toAuthUserDTO,
  verifyAndEnableMfa,
  verifyPassword,
} from '../services/authService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'si_refresh';

function isHttpsRequest(req: Request): boolean {
  return env.COOKIE_SECURE || req.secure || req.headers['x-forwarded-proto'] === 'https';
}

function setRefreshCookie(req: Request, res: Response, token: string, expiresAt: Date) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/api/auth',
    expires: expiresAt,
  });
}

function clearRefreshCookie(req: Request, res: Response) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/api/auth',
  });
}

authRouter.post(
  '/signup',
  authLimiter,
  validate({ body: signUpSchema }),
  asyncHandler(async (req, res) => {
    const result = await signUpUser(req.body, {
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setRefreshCookie(req, res, result.refreshToken, result.expiresAt);
    return ok(
      res,
      {
        user: result.user,
        organizations: result.organizations,
        accessToken: result.accessToken,
      },
      201
    );
  })
);

authRouter.post(
  '/signin',
  authLimiter,
  validate({ body: signInSchema }),
  asyncHandler(async (req, res) => {
    const result = await signInUser(req.body, {
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setRefreshCookie(req, res, result.refreshToken, result.expiresAt);
    return ok(res, {
      user: result.user,
      organizations: result.organizations,
      accessToken: result.accessToken,
    });
  })
);

authRouter.post(
  '/refresh',
  authLimiter,
  asyncHandler(async (req, res) => {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE] || req.body?.refreshToken;
    const result = await rotateRefreshSession(rawRefresh, {
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setRefreshCookie(req, res, result.refreshToken, result.expiresAt);
    return ok(res, {
      user: result.user,
      organizations: result.organizations,
      accessToken: result.accessToken,
    });
  })
);

authRouter.post(
  '/signout',
  asyncHandler(async (req, res) => {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE] || req.body?.refreshToken;
    await revokeRefreshSession(rawRefresh);
    clearRefreshCookie(req, res);
    return ok(res, { signedOut: true });
  })
);

authRouter.post(
  '/forgot-password',
  authLimiter,
  validate({ body: forgotPasswordSchema }),
  asyncHandler(async (req, res) => {
    const result = await requestPasswordReset(req.body.email);
    return ok(res, result);
  })
);

authRouter.post(
  '/reset-password',
  authLimiter,
  validate({ body: resetPasswordSchema }),
  asyncHandler(async (req, res) => {
    const result = await resetUserPassword(req.body.token, req.body.password);
    clearRefreshCookie(req, res);
    return ok(res, result);
  })
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const organizations = await getUserOrganizations(req.authUser!._id.toString());
    return ok(res, {
      user: toAuthUserDTO(req.authUser!),
      organizations,
    });
  })
);

authRouter.patch(
  '/me',
  requireAuth,
  validate({ body: updateProfileSchema }),
  asyncHandler(async (req, res) => {
    const { name, jobTitle, currentPassword, newPassword } = req.body;
    const user = await User.findById(req.authUser!._id).select('+passwordHash');
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');

    if (name !== undefined) user.name = name;
    if (jobTitle !== undefined) user.jobTitle = jobTitle;

    if (newPassword) {
      if (!currentPassword) {
        throw new AppError(400, 'CURRENT_PASSWORD_REQUIRED', 'Enter your current password to set a new password.');
      }
      const matches = await verifyPassword(currentPassword, user.passwordHash);
      if (!matches) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
      }
      user.passwordHash = await hashPassword(newPassword);
    }

    await user.save();
    return ok(res, { user: toAuthUserDTO(user) });
  })
);

authRouter.post(
  '/mfa/setup',
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = await beginMfaSetup(req.authUser!._id.toString());
    return ok(res, data);
  })
);

authRouter.post(
  '/mfa/enable',
  requireAuth,
  validate({ body: z.object({ code: z.string().trim().regex(/^\d{6}$/) }) }),
  asyncHandler(async (req, res) => {
    const data = await verifyAndEnableMfa(req.authUser!._id.toString(), req.body.code);
    return ok(res, data);
  })
);

authRouter.post(
  '/mfa/disable',
  requireAuth,
  validate({ body: z.object({ password: z.string().min(1) }) }),
  asyncHandler(async (req, res) => {
    const data = await disableMfa(req.authUser!._id.toString(), req.body.password);
    return ok(res, data);
  })
);

