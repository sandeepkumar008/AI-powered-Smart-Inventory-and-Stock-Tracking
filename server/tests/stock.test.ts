import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { StockMovement } from '../src/models/StockMovement.js';
import { resetTestDb, setupTestDb, teardownTestDb } from './testDb.js';

const app = createApp();

describe('Stock Movements, Transactions, Concurrency, PO Receiving, and Sales/Returns', () => {
  let token = '';
  let orgId = '';
  let mainLocId = '';
  let storeLocId = '';
  let productId = '';
  let supplierId = '';

  beforeAll(async () => {
    await setupTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();

    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Ops Owner',
      email: 'ops@stocktest.dev',
      password: 'Password123!',
      organizationName: 'StockTest Co',
    });
    token = signup.body.data.accessToken;
    orgId = signup.body.data.organizations[0].id;

    const locs = await request(app)
      .get('/api/locations')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    mainLocId = locs.body.data[0].id;

    const storeRes = await request(app)
      .post('/api/locations')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ name: 'Store 1', code: 'STR-1', type: 'store' });
    storeLocId = storeRes.body.data._id;

    const supRes = await request(app)
      .post('/api/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ name: 'Sup A', code: 'SUP-A', leadTimeDays: 5 });
    supplierId = supRes.body.data._id;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        sku: 'TST-001',
        name: 'Test Hardware Unit',
        category: 'Hardware',
        unit: 'pcs',
        costPrice: 20,
        sellingPrice: 50,
        supplierId,
        reorderPoint: 5,
        safetyStock: 2,
      });
    productId = prodRes.body.data.product._id;
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  it('prevents negative stock, records immutable movements, and prevents concurrent overselling', async () => {
    // Receive 10 units
    const recv = await request(app)
      .post('/api/stock/movements')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        productId,
        locationId: mainLocId,
        type: 'receive',
        quantity: 10,
        unitCost: 20,
        reason: 'Initial receipt',
      });
    expect(recv.status).toBe(201);
    expect(recv.body.data.balance.onHand).toBe(10);
    expect(recv.body.data.movement.onHandBefore).toBe(0);
    expect(recv.body.data.movement.onHandAfter).toBe(10);

    // Issuing 15 units fails with 409 INSUFFICIENT_STOCK
    const badIssue = await request(app)
      .post('/api/stock/movements')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        productId,
        locationId: mainLocId,
        type: 'issue',
        quantity: 15,
        reason: 'Too many',
      });
    expect(badIssue.status).toBe(409);
    expect(badIssue.body.error.code).toBe('INSUFFICIENT_STOCK');

    // Attempt to mutate StockMovement throws immutability error
    await expect(
      StockMovement.updateOne(
        { _id: recv.body.data.movement._id },
        { $set: { quantityDelta: 999 } }
      )
    ).rejects.toThrow(/immutable/i);

    // Concurrent oversell protection: two parallel sales for 7 units each (only 10 available)
    const [s1, s2] = await Promise.all([
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          locationId: mainLocId,
          channel: 'pos',
          fulfillImmediately: true,
          lines: [{ productId, quantity: 7 }],
        }),
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          locationId: mainLocId,
          channel: 'pos',
          fulfillImmediately: true,
          lines: [{ productId, quantity: 7 }],
        }),
    ]);

    const statuses = [s1.status, s2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const balCheck = await request(app)
      .get(`/api/stock/balances?locationId=${mainLocId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(balCheck.body.data.items[0].onHand).toBe(3);
  });

  it('handles PO partial/full receiving, inter-location transfer, and sales return restocking', async () => {
    // Create & submit PO for 20 units
    const poRes = await request(app)
      .post('/api/purchase-orders')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        supplierId,
        locationId: mainLocId,
        status: 'submitted',
        lines: [{ productId, orderedQty: 20, unitCost: 22 }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.data.po._id;
    const poLineId = poRes.body.data.lines[0]._id;

    // Partial receive 12
    const partRecv = await request(app)
      .post(`/api/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ lines: [{ lineId: poLineId, receivedQty: 12 }] });
    expect(partRecv.status).toBe(200);
    expect(partRecv.body.data.po.status).toBe('partially_received');

    // Remaining 8
    const fullRecv = await request(app)
      .post(`/api/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ lines: [{ lineId: poLineId, receivedQty: 8 }] });
    expect(fullRecv.status).toBe(200);
    expect(fullRecv.body.data.po.status).toBe('received');

    // Transfer 5 units from Main to Store 1
    const trfCreate = await request(app)
      .post('/api/stock/transfers')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        fromLocationId: mainLocId,
        toLocationId: storeLocId,
        lines: [{ productId, quantity: 5 }],
      });
    expect(trfCreate.status).toBe(201);

    const trfDone = await request(app)
      .post(`/api/stock/transfers/${trfCreate.body.data._id}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(trfDone.status).toBe(200);
    expect(trfDone.body.data.status).toBe('completed');

    // Sell 3 units from Store 1, then return 2 with restock
    const saleRes = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        locationId: storeLocId,
        channel: 'direct',
        fulfillImmediately: true,
        lines: [{ productId, quantity: 3 }],
      });
    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.data.sale._id;
    const saleLineId = saleRes.body.data.lines[0]._id;

    const retRes = await request(app)
      .post(`/api/sales/${saleId}/return`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        reason: 'Customer ordered wrong size',
        restock: true,
        lines: [{ saleLineId, quantity: 2 }],
      });
    expect(retRes.status).toBe(201);
    expect(retRes.body.data.sale.status).toBe('partially_returned');

    // Verify Store 1 balance: 5 transferred - 3 sold + 2 returned = 4
    const storeBal = await request(app)
      .get(`/api/stock/balances?locationId=${storeLocId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(storeBal.body.data.items[0].onHand).toBe(4);
  });
});

