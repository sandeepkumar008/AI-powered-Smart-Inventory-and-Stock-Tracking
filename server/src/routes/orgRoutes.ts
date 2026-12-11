import { Router } from 'express';
import {
  acceptInviteSchema,
  createOrganizationSchema,
  inviteMemberSchema,
  objectIdSchema,
  updateMemberRoleSchema,
  updateOrganizationSchema,
  type Role,
} from '@smart-inventory/shared';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { AuditLog } from '../models/AuditLog.js';
import { Invite } from '../models/Invite.js';
import { Location } from '../models/Location.js';
import { Membership } from '../models/Membership.js';
import { Organization } from '../models/Organization.js';
import { User } from '../models/User.js';
import { recordAuditLog } from '../services/auditService.js';
import {
  generateOpaqueToken,
  getUserOrganizations,
  hashPassword,
  hashToken,
  slugifyOrgName,
} from '../services/authService.js';
import { emailProvider } from '../services/emailService.js';
import { runInTransaction } from '../services/transaction.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const orgRouter = Router();

orgRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgs = await getUserOrganizations(req.authUser!._id.toString());
    return ok(res, orgs);
  })
);

orgRouter.post(
  '/',
  requireAuth,
  validate({ body: createOrganizationSchema }),
  asyncHandler(async (req, res) => {
    const { name, currency, timezone, defaultLocationName, defaultLocationCode } = req.body;
    const slug = await slugifyOrgName(name);

    const org = await runInTransaction(async (session) => {
      const opts = session ? { session } : undefined;
      const [createdOrg] = await Organization.create(
        [
          {
            name,
            slug,
            currency,
            timezone,
            createdBy: req.authUser!._id,
            onboardingCompleted: true,
          },
        ],
        opts
      );

      await Membership.create(
        [
          {
            userId: req.authUser!._id,
            organizationId: createdOrg._id,
            role: 'owner',
            status: 'active',
          },
        ],
        opts
      );

      await Location.create(
        [
          {
            organizationId: createdOrg._id,
            name: defaultLocationName || 'Main Warehouse',
            code: defaultLocationCode || 'MAIN',
            type: 'warehouse',
            isDefault: true,
            isActive: true,
          },
        ],
        opts
      );

      await recordAuditLog(
        {
          organizationId: createdOrg._id,
          actorId: req.authUser!._id,
          actorEmail: req.authUser!.email,
          actorRole: 'owner',
          action: 'org.created',
          resourceType: 'Organization',
          resourceId: createdOrg._id.toString(),
          summary: `Created organization "${name}"`,
          ip: req.ip,
        },
        session
      );

      return createdOrg;
    });

    const organizations = await getUserOrganizations(req.authUser!._id.toString());
    const createdSummary = organizations.find((o) => o.id === org._id.toString());
    return ok(res, createdSummary, 201);
  })
);

orgRouter.post(
  '/invites/accept',
  validate({ body: acceptInviteSchema }),
  asyncHandler(async (req, res) => {
    const { token, name, password } = req.body;
    const tokenHash = hashToken(token);
    const invite = await Invite.findOne({
      tokenHash,
      acceptedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    });

    if (!invite) {
      throw new AppError(400, 'INVALID_INVITE', 'Invitation is invalid or has expired.');
    }

    let user = await User.findOne({ email: invite.email });
    if (!user) {
      if (!name || !password) {
        throw new AppError(
          400,
          'ACCOUNT_DETAILS_REQUIRED',
          'Provide your full name and password to accept this invitation.'
        );
      }
      const passwordHash = await hashPassword(password);
      user = await User.create({
        email: invite.email,
        name,
        passwordHash,
        emailVerified: true,
      });
    }

    await Membership.findOneAndUpdate(
      { userId: user._id, organizationId: invite.organizationId },
      {
        $set: {
          role: invite.role,
          status: 'active',
          invitedBy: invite.invitedBy,
        },
      },
      { upsert: true, new: true }
    );

    invite.acceptedAt = new Date();
    await invite.save();

    await recordAuditLog({
      organizationId: invite.organizationId,
      actorId: user._id,
      actorEmail: user.email,
      actorRole: invite.role,
      action: 'member.invite_accepted',
      resourceType: 'Membership',
      summary: `${user.email} accepted invitation as ${invite.role}`,
      ip: req.ip,
    });

    return ok(res, {
      accepted: true,
      email: user.email,
      organizationId: invite.organizationId.toString(),
      role: invite.role,
    });
  })
);

orgRouter.get(
  '/current',
  requireAuth,
  requireOrg,
  requirePermission('org:read'),
  asyncHandler(async (req, res) => {
    const org = req.org!;
    const activeMembers = await Membership.countDocuments({
      organizationId: org._id,
      status: 'active',
    });
    return ok(res, {
      id: org._id.toString(),
      name: org.name,
      slug: org.slug,
      currency: org.currency,
      timezone: org.timezone,
      allowNegativeStock: org.allowNegativeStock,
      lowStockThresholdDays: org.lowStockThresholdDays,
      expiryWarningDays: org.expiryWarningDays,
      onboardingCompleted: org.onboardingCompleted,
      plan: org.plan,
      billingStatus: org.billingStatus,
      billingEmail: org.billingEmail,
      seatLimit: org.seatLimit,
      activeMembers,
      role: req.role,
    });
  })
);

orgRouter.patch(
  '/current',
  requireAuth,
  requireOrg,
  requirePermission('org:update'),
  validate({ body: updateOrganizationSchema }),
  asyncHandler(async (req, res) => {
    const org = req.org!;
    const updates = req.body;
    if (updates.plan !== undefined && req.role !== 'owner' && req.role !== 'admin') {
      throw new AppError(403, 'FORBIDDEN', 'Only owners or admins can update billing plans.');
    }

    if (updates.plan === 'starter') org.seatLimit = 10;
    if (updates.plan === 'growth') org.seatLimit = 50;
    if (updates.plan === 'enterprise') org.seatLimit = 250;

    Object.assign(org, updates);
    await org.save();

    await recordAuditLog({
      organizationId: org._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'org.updated',
      resourceType: 'Organization',
      resourceId: org._id.toString(),
      summary: `Updated organization settings (${Object.keys(updates).join(', ')})`,
      metadata: updates,
      ip: req.ip,
    });

    return ok(res, org);
  })
);

orgRouter.get(
  '/members',
  requireAuth,
  requireOrg,
  requirePermission('users:read'),
  asyncHandler(async (req, res) => {
    const [memberships, pendingInvites] = await Promise.all([
      Membership.find({ organizationId: req.org!._id })
        .populate('userId', 'name email jobTitle mfaEnabled lastLoginAt')
        .sort({ createdAt: 1 })
        .lean(),
      Invite.find({
        organizationId: req.org!._id,
        acceptedAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      })
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    return ok(res, {
      members: memberships.map((m) => {
        const user = m.userId as unknown as {
          _id: string;
          name: string;
          email: string;
          jobTitle?: string;
          mfaEnabled?: boolean;
          lastLoginAt?: Date;
        };
        return {
          id: m._id.toString(),
          userId: user?._id?.toString(),
          name: user?.name || 'Unknown',
          email: user?.email || '',
          jobTitle: user?.jobTitle || '',
          mfaEnabled: Boolean(user?.mfaEnabled),
          lastLoginAt: user?.lastLoginAt || null,
          role: m.role,
          status: m.status,
          createdAt: m.createdAt,
        };
      }),
      invites: pendingInvites.map((inv) => ({
        id: inv._id.toString(),
        email: inv.email,
        name: inv.name || '',
        role: inv.role,
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
      })),
    });
  })
);

orgRouter.post(
  '/invites',
  requireAuth,
  requireOrg,
  requirePermission('users:invite'),
  validate({ body: inviteMemberSchema }),
  asyncHandler(async (req, res) => {
    const { email, role, name } = req.body;
    const org = req.org!;

    const activeCount = await Membership.countDocuments({
      organizationId: org._id,
      status: 'active',
    });
    if (activeCount >= org.seatLimit) {
      throw new AppError(
        402,
        'SEAT_LIMIT_REACHED',
        `Organization seat limit (${org.seatLimit}) reached. Upgrade plan in Organization Settings.`
      );
    }

    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      const existingMember = await Membership.findOne({
        userId: existingUser._id,
        organizationId: org._id,
      });
      if (existingMember) {
        throw new AppError(409, 'ALREADY_MEMBER', 'This user already belongs to the organization.');
      }
    }

    const rawToken = generateOpaqueToken(24);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 86_400_000);

    const invite = await Invite.create({
      organizationId: org._id,
      email: email.toLowerCase(),
      name,
      role,
      tokenHash,
      invitedBy: req.authUser!._id,
      expiresAt,
    });

    await emailProvider.send({
      to: email.toLowerCase(),
      subject: `Invitation to join ${org.name} on Smart Inventory`,
      text: `You have been invited as ${role}. Invite token: ${rawToken}`,
      category: 'invite',
    });

    await recordAuditLog({
      organizationId: org._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'member.invited',
      resourceType: 'Invite',
      resourceId: invite._id.toString(),
      summary: `Invited ${email.toLowerCase()} with role ${role}`,
      ip: req.ip,
    });

    return ok(
      res,
      {
        id: invite._id.toString(),
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expiresAt,
        ...(env.NODE_ENV !== 'production' && env.EMAIL_PROVIDER === 'console'
          ? { devInviteToken: rawToken }
          : {}),
      },
      201
    );
  })
);

orgRouter.patch(
  '/members/:membershipId',
  requireAuth,
  requireOrg,
  requirePermission('users:manage'),
  validate({
    params: z.object({ membershipId: objectIdSchema }),
    body: updateMemberRoleSchema,
  }),
  asyncHandler(async (req, res) => {
    const target = await Membership.findOne({
      _id: req.params.membershipId,
      organizationId: req.org!._id,
    });
    if (!target) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Team member not found in this organization.');
    }

    const newRole = req.body.role as Role;
    if (target.role === 'owner' && req.role !== 'owner') {
      throw new AppError(403, 'FORBIDDEN', 'Only an organization owner can modify another owner.');
    }
    if (newRole === 'owner' && req.role !== 'owner') {
      throw new AppError(403, 'FORBIDDEN', 'Only an organization owner can promote a member to owner.');
    }
    if (target.role === 'owner' && (newRole !== 'owner' || req.body.status === 'suspended')) {
      const ownerCount = await Membership.countDocuments({
        organizationId: req.org!._id,
        role: 'owner',
        status: 'active',
      });
      if (ownerCount <= 1) {
        throw new AppError(400, 'LAST_OWNER', 'Organization must retain at least one active owner.');
      }
    }

    const previousRole = target.role;
    target.role = newRole;
    if (req.body.status) target.status = req.body.status;
    await target.save();

    await recordAuditLog({
      organizationId: req.org!._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'member.updated',
      resourceType: 'Membership',
      resourceId: target._id.toString(),
      summary: `Updated member role from ${previousRole} to ${target.role} (${target.status})`,
      ip: req.ip,
    });

    return ok(res, target);
  })
);

orgRouter.delete(
  '/members/:membershipId',
  requireAuth,
  requireOrg,
  requirePermission('users:manage'),
  validate({ params: z.object({ membershipId: objectIdSchema }) }),
  asyncHandler(async (req, res) => {
    const target = await Membership.findOne({
      _id: req.params.membershipId,
      organizationId: req.org!._id,
    });
    if (!target) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Team member not found.');
    }
    if (target.role === 'owner') {
      const ownerCount = await Membership.countDocuments({
        organizationId: req.org!._id,
        role: 'owner',
        status: 'active',
      });
      if (ownerCount <= 1) {
        throw new AppError(400, 'LAST_OWNER', 'Cannot remove the last active owner.');
      }
    }
    await Membership.deleteOne({ _id: target._id, organizationId: req.org!._id });

    await recordAuditLog({
      organizationId: req.org!._id,
      actorId: req.authUser!._id,
      actorEmail: req.authUser!.email,
      actorRole: req.role!,
      action: 'member.removed',
      resourceType: 'Membership',
      resourceId: target._id.toString(),
      summary: `Removed member ${target.userId.toString()}`,
      ip: req.ip,
    });

    return ok(res, { removed: true });
  })
);

orgRouter.get(
  '/audit-logs',
  requireAuth,
  requireOrg,
  requirePermission('audit:read'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter: Record<string, unknown> = { organizationId: req.org!._id };
    if (typeof req.query.resourceType === 'string' && req.query.resourceType) {
      filter.resourceType = req.query.resourceType;
    }

    const [items, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    return ok(res, {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

