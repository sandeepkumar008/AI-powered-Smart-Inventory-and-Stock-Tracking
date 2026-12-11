import mongoose from 'mongoose';
import { logger } from '../config/logger.js';
import { AIRecommendation } from '../models/AIRecommendation.js';
import { AuditLog } from '../models/AuditLog.js';
import { Forecast } from '../models/Forecast.js';
import { InventoryBalance } from '../models/InventoryBalance.js';
import { Invite } from '../models/Invite.js';
import { Location } from '../models/Location.js';
import { Membership } from '../models/Membership.js';
import { Notification } from '../models/Notification.js';
import { Organization } from '../models/Organization.js';
import { Product } from '../models/Product.js';
import { ProductVariant } from '../models/ProductVariant.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { PurchaseOrderLine } from '../models/PurchaseOrderLine.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { Return } from '../models/Return.js';
import { Sale } from '../models/Sale.js';
import { SaleLine } from '../models/SaleLine.js';
import { StockCount } from '../models/StockCount.js';
import { StockMovement } from '../models/StockMovement.js';
import { StockTransfer } from '../models/StockTransfer.js';
import { Supplier } from '../models/Supplier.js';
import { User } from '../models/User.js';
import { detectInventoryAnomalies } from '../services/ai/anomalyEngine.js';
import { generateAndSyncReorderRecommendations } from '../services/ai/reorderEngine.js';
import { evaluateProductBalanceAlerts } from '../services/alertService.js';
import { hashPassword } from '../services/authService.js';
import { createPurchaseOrder, receivePurchaseOrder } from '../services/purchaseService.js';
import { createSaleOrder } from '../services/salesService.js';
import { applyStockMovement, createStockTransfer } from '../services/stockService.js';

export async function clearAllCollections() {
  const models = [
    AIRecommendation,
    AuditLog,
    Forecast,
    InventoryBalance,
    Invite,
    Location,
    Membership,
    Notification,
    Organization,
    Product,
    ProductVariant,
    PurchaseOrder,
    PurchaseOrderLine,
    RefreshToken,
    Return,
    Sale,
    SaleLine,
    StockCount,
    StockMovement,
    StockTransfer,
    Supplier,
    User,
  ];
  for (const m of models) {
    await m.collection.deleteMany({}).catch(() => {});
  }
}

export async function seedDatabase(options: { reset?: boolean } = {}) {
  if (options.reset) {
    await clearAllCollections();
  } else {
    const existingOrg = await Organization.findOne({ slug: 'acme-supply' });
    if (existingOrg) {
      logger.info('Seed skipped: Acme Supply already exists');
      return { skipped: true };
    }
  }

  const passwordHash = await hashPassword('Password123!');

  // Users
  const [owner, manager, staff, viewer, beaconOwner] = await User.create([
    {
      email: 'owner@acme.demo',
      name: 'Elena Vance',
      jobTitle: 'Operations Director',
      passwordHash,
      emailVerified: true,
    },
    {
      email: 'manager@acme.demo',
      name: 'Marcus Chen',
      jobTitle: 'Inventory Manager',
      passwordHash,
      emailVerified: true,
    },
    {
      email: 'staff@acme.demo',
      name: 'Priya Nair',
      jobTitle: 'Warehouse Associate',
      passwordHash,
      emailVerified: true,
    },
    {
      email: 'viewer@acme.demo',
      name: 'Jordan Blake',
      jobTitle: 'Finance Analyst',
      passwordHash,
      emailVerified: true,
    },
    {
      email: 'beacon@beacon.demo',
      name: 'Samira Patel',
      jobTitle: 'Store Owner',
      passwordHash,
      emailVerified: true,
    },
  ]);

  // Organizations
  const [acme, beacon] = await Organization.create([
    {
      name: 'Acme Supply Co.',
      slug: 'acme-supply',
      currency: 'USD',
      timezone: 'America/New_York',
      allowNegativeStock: false,
      lowStockThresholdDays: 14,
      expiryWarningDays: 30,
      onboardingCompleted: true,
      plan: 'growth',
      billingStatus: 'active',
      seatLimit: 50,
      createdBy: owner._id,
    },
    {
      name: 'Beacon Retail Group',
      slug: 'beacon-retail',
      currency: 'USD',
      timezone: 'America/Chicago',
      onboardingCompleted: true,
      plan: 'starter',
      billingStatus: 'trialing',
      seatLimit: 10,
      createdBy: beaconOwner._id,
    },
  ]);

  // Memberships
  await Membership.create([
    { userId: owner._id, organizationId: acme._id, role: 'owner', status: 'active' },
    { userId: manager._id, organizationId: acme._id, role: 'manager', status: 'active' },
    { userId: staff._id, organizationId: acme._id, role: 'staff', status: 'active' },
    { userId: viewer._id, organizationId: acme._id, role: 'viewer', status: 'active' },
    { userId: beaconOwner._id, organizationId: beacon._id, role: 'owner', status: 'active' },
  ]);

  // Locations
  const [mainWh, downtownStore, eastCenter, beaconWh] = await Location.create([
    {
      organizationId: acme._id,
      name: 'Main Warehouse',
      code: 'MAIN',
      type: 'warehouse',
      address: '420 Industrial Pkwy, Newark, NJ',
      isDefault: true,
      isActive: true,
    },
    {
      organizationId: acme._id,
      name: 'Downtown Retail Store',
      code: 'STORE-DT',
      type: 'store',
      address: '88 Mercer St, New York, NY',
      isDefault: false,
      isActive: true,
    },
    {
      organizationId: acme._id,
      name: 'East Fulfillment Hub',
      code: 'EAST',
      type: 'fulfillment',
      address: '15 Harbor Rd, Boston, MA',
      isDefault: false,
      isActive: true,
    },
    {
      organizationId: beacon._id,
      name: 'Beacon Central Depot',
      code: 'BCN-01',
      type: 'warehouse',
      isDefault: true,
      isActive: true,
    },
  ]);

  // Suppliers
  const [supTech, supOffice, supFresh] = await Supplier.create([
    {
      organizationId: acme._id,
      name: 'Apex Components Ltd.',
      code: 'SUP-APEX',
      contactName: 'David Kim',
      email: 'orders@apexcomponents.example',
      phone: '+1-555-0140',
      paymentTerms: 'Net 30',
      leadTimeDays: 5,
    },
    {
      organizationId: acme._id,
      name: 'Vertex Office & Ergonomics',
      code: 'SUP-VRTX',
      contactName: 'Hannah Brooks',
      email: 'supply@vertexoffice.example',
      phone: '+1-555-0188',
      paymentTerms: 'Net 15',
      leadTimeDays: 7,
    },
    {
      organizationId: acme._id,
      name: 'Roast & Steep Artisans',
      code: 'SUP-ROAST',
      contactName: 'Mateo Silva',
      email: 'wholesale@roaststeep.example',
      phone: '+1-555-0192',
      paymentTerms: 'Prepaid',
      leadTimeDays: 4,
    },
  ]);

  // Products (Acme)
  const createdProducts = await Product.create([
    {
      organizationId: acme._id,
      sku: 'ELEC-101',
      barcode: '8901100101',
      name: 'USB-C Docking Station Pro',
      description: 'Dual 4K 100W PD Thunderbolt/USB-C hub',
      category: 'Electronics',
      unit: 'pcs',
      costPrice: 68,
      sellingPrice: 139,
      supplierId: supTech._id,
      reorderPoint: 20,
      safetyStock: 10,
      leadTimeDays: 5,
      tags: ['fast-mover', 'b2b'],
      createdBy: owner._id,
    },
    {
      organizationId: acme._id,
      sku: 'ELEC-102',
      barcode: '8901100102',
      name: 'Wireless Barcode Scanner',
      description: '2D QR & 1D handheld Bluetooth scanner',
      category: 'Electronics',
      unit: 'pcs',
      costPrice: 38,
      sellingPrice: 89,
      supplierId: supTech._id,
      reorderPoint: 15,
      safetyStock: 8,
      leadTimeDays: 5,
      tags: ['warehouse-gear'],
      createdBy: owner._id,
    },
    {
      organizationId: acme._id,
      sku: 'AUD-201',
      barcode: '8901200201',
      name: 'Noise-Cancelling Headset',
      description: 'Active noise cancellation wireless office headset',
      category: 'Audio',
      unit: 'pcs',
      costPrice: 54,
      sellingPrice: 129,
      supplierId: supTech._id,
      reorderPoint: 18,
      safetyStock: 8,
      leadTimeDays: 6,
      hasVariants: true,
      tags: ['remote-work'],
      createdBy: owner._id,
    },
    {
      organizationId: acme._id,
      sku: 'PERI-301',
      barcode: '8901300301',
      name: 'Mechanical Keyboard Compact',
      description: 'Hot-swappable 75% tactile wireless keyboard',
      category: 'Peripherals',
      unit: 'pcs',
      costPrice: 42,
      sellingPrice: 95,
      supplierId: supTech._id,
      reorderPoint: 15,
      safetyStock: 5,
      leadTimeDays: 5,
      createdBy: owner._id,
    },
    {
      organizationId: acme._id,
      sku: 'OFF-401',
      barcode: '8901400401',
      name: 'Standing Desk Converter',
      description: 'Gas-spring dual monitor desk riser',
      category: 'Office',
      unit: 'pcs',
      costPrice: 95,
      sellingPrice: 210,
      supplierId: supOffice._id,
      reorderPoint: 8,
      safetyStock: 4,
      leadTimeDays: 10,
      createdBy: owner._id,
    },
    {
      organizationId: acme._id,
      sku: 'OFF-402',
      barcode: '8901400402',
      name: 'Ergonomic Mesh Lumbar Cushion',
      description: 'Memory foam ventilated office chair support',
      category: 'Office',
      unit: 'pcs',
      costPrice: 14,
      sellingPrice: 36,
      supplierId: supOffice._id,
      reorderPoint: 12,
      safetyStock: 5,
      leadTimeDays: 7,
      createdAt: new Date(Date.now() - 60 * 86_400_000),
      createdBy: owner._id,
    },
    {
      organizationId: acme._id,
      sku: 'BEV-501',
      barcode: '8901500501',
      name: 'Cold Brew Concentrate 1L',
      description: 'Single-origin specialty cold brew concentrate',
      category: 'Beverages',
      unit: 'bottle',
      costPrice: 7.5,
      sellingPrice: 18,
      supplierId: supFresh._id,
      reorderPoint: 25,
      safetyStock: 10,
      leadTimeDays: 4,
      trackBatch: true,
      trackExpiry: true,
      createdBy: owner._id,
    },
    {
      organizationId: acme._id,
      sku: 'BEV-502',
      barcode: '8901500502',
      name: 'Matcha Ceremonial Tin 100g',
      description: 'First-harvest ceremonial matcha powder',
      category: 'Beverages',
      unit: 'tin',
      costPrice: 12,
      sellingPrice: 29,
      supplierId: supFresh._id,
      reorderPoint: 15,
      safetyStock: 5,
      leadTimeDays: 4,
      trackBatch: true,
      trackExpiry: true,
      createdBy: owner._id,
    },
  ]);

  const [dock, scanner, headset, keyboard, desk, cushion, coldBrew, matcha] = createdProducts;

  // Product Variants for Headset
  await ProductVariant.create([
    {
      organizationId: acme._id,
      productId: headset._id,
      sku: 'AUD-201-BLK',
      barcode: '89012002011',
      name: 'Matte Black',
      attributes: { color: 'Black' },
      isActive: true,
    },
    {
      organizationId: acme._id,
      productId: headset._id,
      sku: 'AUD-201-SLV',
      barcode: '89012002012',
      name: 'Silver Mist',
      attributes: { color: 'Silver' },
      isActive: true,
    },
  ]);

  // Isolated Beacon product
  const beaconProd = await Product.create({
    organizationId: beacon._id,
    sku: 'BCN-900',
    barcode: '999000900',
    name: 'Beacon Smart POS Stand',
    category: 'Hardware',
    unit: 'pcs',
    costPrice: 45,
    sellingPrice: 99,
    reorderPoint: 10,
    safetyStock: 4,
    leadTimeDays: 5,
    createdBy: beaconOwner._id,
  });

  // Initial stock receipts across Acme locations
  const initialReceipts: Array<{
    product: typeof dock;
    location: typeof mainWh;
    qty: number;
    batch?: string;
    expiry?: Date;
  }> = [
    { product: dock, location: mainWh, qty: 110 },
    { product: dock, location: downtownStore, qty: 24 },
    { product: scanner, location: mainWh, qty: 22 }, // will fall into low stock after sales!
    { product: headset, location: mainWh, qty: 65 },
    { product: headset, location: eastCenter, qty: 20 },
    { product: keyboard, location: mainWh, qty: 40 },
    { product: desk, location: mainWh, qty: 6 }, // already low stock!
    { product: cushion, location: mainWh, qty: 45 }, // dead stock (0 outbound)!
    {
      product: coldBrew,
      location: mainWh,
      qty: 55,
      batch: 'CB-LOT-26A',
      expiry: new Date(Date.now() + 14 * 86_400_000), // expiring soon!
    },
    {
      product: matcha,
      location: downtownStore,
      qty: 12,
      batch: 'MT-LOT-25Z',
      expiry: new Date(Date.now() - 3 * 86_400_000), // expired!
    },
  ];

  for (const r of initialReceipts) {
    await applyStockMovement({
      organizationId: acme._id,
      productId: r.product._id,
      locationId: r.location._id,
      type: 'receive',
      quantity: r.qty,
      unitCost: r.product.costPrice,
      reason: 'Opening inventory balance',
      reference: 'OPEN-2026',
      batchNumber: r.batch || '',
      expiryDate: r.expiry || null,
      performedBy: owner._id,
      performedByEmail: owner.email,
      performedByRole: 'owner',
    });
  }

  // Beacon stock
  await applyStockMovement({
    organizationId: beacon._id,
    productId: beaconProd._id,
    locationId: beaconWh._id,
    type: 'receive',
    quantity: 35,
    unitCost: beaconProd.costPrice,
    reason: 'Opening balance',
    reference: 'BCN-INIT',
    performedBy: beaconOwner._id,
    performedByEmail: beaconOwner.email,
    performedByRole: 'owner',
  });

  // Backdate realistic 30 days of historical sales movements for forecasting & velocity charts
  const now = Date.now();
  const historicalSalesPlan: Array<{
    prod: typeof dock;
    loc: typeof mainWh;
    dailyPattern: number[];
    batch?: string;
  }> = [
    { prod: dock, loc: mainWh, dailyPattern: [3, 2, 4, 3, 5, 2, 1] },
    { prod: headset, loc: mainWh, dailyPattern: [2, 1, 2, 3, 2, 1, 1] },
    { prod: keyboard, loc: mainWh, dailyPattern: [1, 1, 2, 1, 1, 0, 1] },
    { prod: coldBrew, loc: mainWh, dailyPattern: [1, 2, 1, 2, 3, 2, 1], batch: 'CB-LOT-26A' },
  ];

  for (let dayAgo = 28; dayAgo >= 1; dayAgo--) {
    const dt = new Date(now - dayAgo * 86_400_000);
    for (const plan of historicalSalesPlan) {
      const qty = plan.dailyPattern[dayAgo % plan.dailyPattern.length];
      if (qty <= 0) continue;
      const res = await applyStockMovement({
        organizationId: acme._id,
        productId: plan.prod._id,
        locationId: plan.loc._id,
        type: 'sale',
        quantity: qty,
        unitCost: plan.prod.costPrice,
        reason: 'Historical daily POS/ecommerce fulfillment',
        reference: `HIST-${dt.toISOString().slice(0, 10)}`,
        batchNumber: plan.batch || '',
        performedBy: staff._id,
        performedByEmail: staff.email,
        performedByRole: 'staff',
      });
      // Update movement timestamp via direct collection update to simulate 28-day history in seed only
      await StockMovement.collection.updateOne(
        { _id: res.movement._id },
        { $set: { createdAt: dt } }
      );
    }
  }

  // Create recent Sale orders (fulfilled + pending)
  await createSaleOrder({
    organizationId: acme._id,
    locationId: mainWh._id.toString(),
    channel: 'ecommerce',
    customerName: 'Summit Tech Partners',
    fulfillImmediately: true,
    lines: [
      { productId: dock._id.toString(), quantity: 4, unitPrice: dock.sellingPrice },
      { productId: scanner._id.toString(), quantity: 14, unitPrice: scanner.sellingPrice },
    ],
    userId: staff._id,
    userEmail: staff.email,
    userRole: 'staff',
  });

  await createSaleOrder({
    organizationId: acme._id,
    locationId: downtownStore._id.toString(),
    channel: 'pos',
    customerName: 'Retail Walk-In',
    fulfillImmediately: true,
    lines: [{ productId: dock._id.toString(), quantity: 3, unitPrice: dock.sellingPrice }],
    userId: staff._id,
    userEmail: staff.email,
    userRole: 'staff',
  });

  // Unusual negative adjustment so Anomaly Detection immediately highlights a real case
  await applyStockMovement({
    organizationId: acme._id,
    productId: keyboard._id,
    locationId: mainWh._id,
    type: 'adjust',
    quantity: -10,
    reason: 'Water damage discovered in rack C-04',
    reference: 'INC-404',
    performedBy: manager._id,
    performedByEmail: manager.email,
    performedByRole: 'manager',
  });

  // Purchase Orders: 1 received, 1 submitted
  const po1 = await createPurchaseOrder({
    organizationId: acme._id,
    supplierId: supTech._id.toString(),
    locationId: mainWh._id.toString(),
    status: 'submitted',
    expectedDate: new Date(now + 4 * 86_400_000).toISOString(),
    lines: [
      { productId: scanner._id.toString(), orderedQty: 25, unitCost: scanner.costPrice },
      { productId: dock._id.toString(), orderedQty: 30, unitCost: dock.costPrice },
    ],
    userId: manager._id,
    userEmail: manager.email,
    userRole: 'manager',
  });

  const po2 = await createPurchaseOrder({
    organizationId: acme._id,
    supplierId: supOffice._id.toString(),
    locationId: mainWh._id.toString(),
    status: 'submitted',
    lines: [{ productId: cushion._id.toString(), orderedQty: 10, unitCost: cushion.costPrice }],
    userId: manager._id,
    userEmail: manager.email,
    userRole: 'manager',
  });

  await receivePurchaseOrder({
    organizationId: acme._id,
    purchaseOrderId: po2.po._id.toString(),
    notes: 'Delivered in full',
    lines: [{ lineId: po2.lines[0]._id.toString(), receivedQty: 10 }],
    userId: staff._id,
    userEmail: staff.email,
    userRole: 'staff',
  });

  // Pending stock transfer
  await createStockTransfer({
    organizationId: acme._id,
    fromLocationId: mainWh._id.toString(),
    toLocationId: downtownStore._id.toString(),
    notes: 'Weekly downtown replenishment',
    lines: [{ productId: headset._id.toString(), quantity: 10 }],
    userId: manager._id,
    userEmail: manager.email,
    userRole: 'manager',
  });

  // Refresh alerts & AI recommendations
  for (const prod of createdProducts) {
    await evaluateProductBalanceAlerts(acme._id, prod._id, mainWh._id);
  }
  await evaluateProductBalanceAlerts(acme._id, matcha._id, downtownStore._id);
  await generateAndSyncReorderRecommendations(acme._id);
  await detectInventoryAnomalies(acme._id);

  logger.info('Database seeded successfully', {
    organizations: ['Acme Supply Co.', 'Beacon Retail Group'],
    poCount: 2,
    samplePo: po1.po.poNumber,
    mongooseConnectionState: mongoose.connection.readyState,
  });

  return { skipped: false };
}

const globalForSeed = globalThis as typeof globalThis & {
  __smartInventorySeedChecked?: boolean;
  __smartInventorySeedPromise?: Promise<{ seeded: boolean }> | null;
};

/**
 * Safely seeds demo organizations and accounts once when connecting to a completely empty database.
 * Concurrency-safe across simultaneous serverless cold starts.
 */
export async function ensureDemoSeeded(): Promise<{ seeded: boolean }> {
  if (globalForSeed.__smartInventorySeedChecked) {
    return { seeded: false };
  }

  if (!globalForSeed.__smartInventorySeedPromise) {
    globalForSeed.__smartInventorySeedPromise = (async () => {
      const [orgCount, userCount] = await Promise.all([
        Organization.estimatedDocumentCount(),
        User.estimatedDocumentCount(),
      ]);

      if (orgCount > 0 || userCount > 0) {
        globalForSeed.__smartInventorySeedChecked = true;
        return { seeded: false };
      }

      try {
        const res = await seedDatabase({ reset: false });
        globalForSeed.__smartInventorySeedChecked = true;
        return { seeded: !res.skipped };
      } catch (err) {
        const duplicateKey =
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: number }).code === 11000;
        if (duplicateKey) {
          globalForSeed.__smartInventorySeedChecked = true;
          return { seeded: false };
        }
        globalForSeed.__smartInventorySeedPromise = null;
        throw err;
      }
    })();
  }

  return globalForSeed.__smartInventorySeedPromise;
}

