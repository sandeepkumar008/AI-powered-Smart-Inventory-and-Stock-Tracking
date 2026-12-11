import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { seedDatabase } from '../src/seed/seedData.js';
import { generateTotpCode } from '../src/utils/totp.js';
import { resetTestDb, setupTestDb, teardownTestDb } from './testDb.js';

const app = createApp();

describe('Authentication, Refresh Token Rotation, Tenant Isolation, and RBAC', () => {
  beforeAll(async () => {
    await setupTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
    await seedDatabase({ reset: false });
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  it('signs up a new user with organization and enforces tenant isolation from other orgs', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'New Founder',
      email: 'founder@neworg.test',
      password: 'Password123!',
      organizationName: 'NewOrg Logistics',
    });

    expect(signup.status).toBe(201);
    expect(signup.body.ok).toBe(true);
    const token = signup.body.data.accessToken as string;
    const newOrgId = signup.body.data.organizations[0].id as string;

    // Can access own org products (empty)
    const ownProducts = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', newOrgId);
    expect(ownProducts.status).toBe(200);
    expect(ownProducts.body.data.items).toHaveLength(0);

    // Sign in as Acme Owner to get Acme Org ID
    const acmeLogin = await request(app).post('/api/auth/signin').send({
      email: 'owner@acme.demo',
      password: 'Password123!',
    });
    const acmeOrgId = acmeLogin.body.data.organizations[0].id as string;

    // NewOrg founder MUST NOT access Acme Org
    const crossTenant = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', acmeOrgId);
    expect(crossTenant.status).toBe(403);
    expect(crossTenant.body.error.code).toBe('ORG_ACCESS_DENIED');
  });

  it('rotates refresh tokens and revokes token family on reuse detection', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/signin').send({
      email: 'owner@acme.demo',
      password: 'Password123!',
    });
    expect(login.status).toBe(200);
    const setCookieHeader = login.headers['set-cookie'] as unknown as string[];
    const initialCookie = setCookieHeader.find((c) => c.startsWith('si_refresh='));
    expect(initialCookie).toBeTruthy();

    // First refresh rotates token
    const refresh1 = await agent.post('/api/auth/refresh');
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.data.accessToken).toBeTruthy();

    // Replaying the old initial refresh cookie triggers reuse detection
    const replay = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', initialCookie!);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_REUSED');

    // Family was revoked, so current agent refresh cookie is also invalidated
    const afterRevoke = await agent.post('/api/auth/refresh');
    expect(afterRevoke.status).toBe(401);
  });

  it('enforces API RBAC across viewer, staff, manager, and owner roles', async () => {
    const signInAs = async (email: string) => {
      const r = await request(app)
        .post('/api/auth/signin')
        .send({ email, password: 'Password123!' });
      return {
        token: r.body.data.accessToken as string,
        orgId: r.body.data.organizations[0].id as string,
      };
    };

    const viewer = await signInAs('viewer@acme.demo');
    const staff = await signInAs('staff@acme.demo');
    const manager = await signInAs('manager@acme.demo');

    // Viewer can read reports & products, but cannot create products or adjust stock
    const viewerRead = await request(app)
      .get('/api/reports/valuation')
      .set('Authorization', `Bearer ${viewer.token}`)
      .set('X-Organization-Id', viewer.orgId);
    expect(viewerRead.status).toBe(200);

    const viewerWriteProd = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${viewer.token}`)
      .set('X-Organization-Id', viewer.orgId)
      .send({
        sku: 'NOPE-1',
        name: 'Blocked Item',
        category: 'Test',
        costPrice: 5,
        sellingPrice: 10,
      });
    expect(viewerWriteProd.status).toBe(403);

    // Staff cannot update org settings
    const staffOrgUpdate = await request(app)
      .patch('/api/orgs/current')
      .set('Authorization', `Bearer ${staff.token}`)
      .set('X-Organization-Id', staff.orgId)
      .send({ allowNegativeStock: true });
    expect(staffOrgUpdate.status).toBe(403);

    // Manager cannot invite members or change org settings
    const mgrInvite = await request(app)
      .post('/api/orgs/invites')
      .set('Authorization', `Bearer ${manager.token}`)
      .set('X-Organization-Id', manager.orgId)
      .send({ email: 'new@acme.demo', role: 'staff' });
    expect(mgrInvite.status).toBe(403);
  });

  it('supports optional TOTP MFA setup and sign-in verification', async () => {
    const login = await request(app).post('/api/auth/signin').send({
      email: 'viewer@acme.demo',
      password: 'Password123!',
    });
    const token = login.body.data.accessToken as string;

    const setup = await request(app)
      .post('/api/auth/mfa/setup')
      .set('Authorization', `Bearer ${token}`);
    expect(setup.status).toBe(200);
    const secret = setup.body.data.secret as string;
    const code = generateTotpCode(secret);

    const enable = await request(app)
      .post('/api/auth/mfa/enable')
      .set('Authorization', `Bearer ${token}`)
      .send({ code });
    expect(enable.status).toBe(200);
    expect(enable.body.data.mfaEnabled).toBe(true);

    // Sign in without MFA code -> MFA_REQUIRED
    const noCode = await request(app).post('/api/auth/signin').send({
      email: 'viewer@acme.demo',
      password: 'Password123!',
    });
    expect(noCode.status).toBe(401);
    expect(noCode.body.error.code).toBe('MFA_REQUIRED');

    // Sign in with valid TOTP code -> 200
    const withCode = await request(app).post('/api/auth/signin').send({
      email: 'viewer@acme.demo',
      password: 'Password123!',
      mfaCode: generateTotpCode(secret),
    });
    expect(withCode.status).toBe(200);
  });
});

