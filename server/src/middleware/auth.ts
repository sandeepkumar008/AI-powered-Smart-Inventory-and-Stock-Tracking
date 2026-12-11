import type { NextFunction, Request, Response } from 'express';
import { hasAnyPermission, hasPermission, type Permission, type Role } from '@smart-inventory/shared';
import { Membership, type IMembership } from '../models/Membership.js';
import { Organization, type IOrganization } from '../models/Organization.js';
import { User, type IUser } from '../models/User.js';
import { verifyAccessToken } from '../services/authService.js';
import { AppError } from '../utils/errors.js';

declare global {
  namespace Express {
    interface Request {
      authUser?: IUser;
      org?: IOrganization;
      membership?: IMembership;
      role?: Role;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }
    const token = authHeader.slice(7).trim();
    const payload = verifyAccessToken(token);
    const user = await User.findById(payload.sub);
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.');
    }
    req.authUser = user;
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireOrg(req: Request, _res: Response, next: NextFunction) {
  try {
    if (!req.authUser) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }
    const headerOrgId = req.header('x-organization-id');
    const orgId = headerOrgId || (req.params.orgId as string | undefined);
    if (!orgId) {
      throw new AppError(
        400,
        'ORG_HEADER_REQUIRED',
        'X-Organization-Id header is required for organization-scoped endpoints.'
      );
    }

    const membership = await Membership.findOne({
      userId: req.authUser._id,
      organizationId: orgId,
      status: 'active',
    });

    if (!membership) {
      throw new AppError(
        403,
        'ORG_ACCESS_DENIED',
        'You do not have active access to the requested organization.'
      );
    }

    const org = await Organization.findById(orgId);
    if (!org) {
      throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found.');
    }

    req.membership = membership;
    req.org = org;
    req.role = membership.role as Role;
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.role || !hasPermission(req.role, permission)) {
      return next(
        new AppError(
          403,
          'FORBIDDEN',
          `Your role (${req.role ?? 'none'}) lacks permission: ${permission}`
        )
      );
    }
    next();
  };
}

export function requireAnyPermission(permissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.role || !hasAnyPermission(req.role, permissions)) {
      return next(
        new AppError(
          403,
          'FORBIDDEN',
          `Your role (${req.role ?? 'none'}) is not authorized for this action.`
        )
      );
    }
    next();
  };
}

