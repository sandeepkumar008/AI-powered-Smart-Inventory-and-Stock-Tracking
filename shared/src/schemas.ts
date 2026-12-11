import { z } from 'zod';
import { ROLES } from './roles.js';

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

export const signUpSchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
  email: z.string().trim().email('Enter a valid email address').toLowerCase(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include at least one letter')
    .regex(/\d/, 'Password must include at least one number'),
  organizationName: z.string().trim().min(2).max(120).optional(),
});

export const signInSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
  mfaCode: z.string().trim().regex(/^\d{6}$/, 'Enter a 6-digit MFA code').optional(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Invalid reset token'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include at least one letter')
    .regex(/\d/, 'Password must include at least one number'),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  jobTitle: z.string().trim().max(80).optional(),
  currentPassword: z.string().optional(),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Za-z]/)
    .regex(/\d/)
    .optional(),
});

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2, 'Organization name must be at least 2 characters').max(120),
  currency: z.string().trim().length(3).toUpperCase().default('USD'),
  timezone: z.string().trim().min(2).max(60).default('UTC'),
  defaultLocationName: z.string().trim().min(2).max(100).optional(),
  defaultLocationCode: z.string().trim().min(2).max(20).optional(),
});

export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  timezone: z.string().trim().min(2).max(60).optional(),
  allowNegativeStock: z.boolean().optional(),
  lowStockThresholdDays: z.coerce.number().int().min(1).max(365).optional(),
  expiryWarningDays: z.coerce.number().int().min(1).max(365).optional(),
  onboardingCompleted: z.boolean().optional(),
  plan: z.enum(['starter', 'growth', 'enterprise']).optional(),
});

export const inviteMemberSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').toLowerCase(),
  role: z.enum(['admin', 'manager', 'staff', 'viewer']),
  name: z.string().trim().min(2).max(100).optional(),
});

export const acceptInviteSchema = z.object({
  token: z.string().trim().min(16),
  name: z.string().trim().min(2).max(100).optional(),
  password: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Za-z]/)
    .regex(/\d/)
    .optional(),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(ROLES),
  status: z.enum(['active', 'suspended']).optional(),
});

export const locationSchema = z.object({
  name: z.string().trim().min(2, 'Location name is required').max(120),
  code: z.string().trim().min(2, 'Location code is required').max(24).toUpperCase(),
  type: z.enum(['warehouse', 'store', 'fulfillment', 'transit', 'other']).default('warehouse'),
  address: z.string().trim().max(300).optional().default(''),
  isDefault: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
});

export const productVariantInputSchema = z.object({
  _id: z.string().optional(),
  sku: z.string().trim().min(1, 'Variant SKU is required').max(64).toUpperCase(),
  barcode: z.string().trim().max(64).optional().default(''),
  name: z.string().trim().min(1, 'Variant name is required').max(120),
  attributes: z.record(z.string(), z.string()).optional().default({}),
  costPrice: z.coerce.number().min(0).optional(),
  sellingPrice: z.coerce.number().min(0).optional(),
  isActive: z.boolean().optional().default(true),
});

export const productSchema = z.object({
  sku: z.string().trim().min(1, 'SKU is required').max(64).toUpperCase(),
  barcode: z.string().trim().max(64).optional().default(''),
  name: z.string().trim().min(2, 'Product name is required').max(160),
  description: z.string().trim().max(2000).optional().default(''),
  category: z.string().trim().min(1, 'Category is required').max(80),
  unit: z.string().trim().min(1, 'Unit is required').max(24).default('pcs'),
  costPrice: z.coerce.number().min(0, 'Cost cannot be negative'),
  sellingPrice: z.coerce.number().min(0, 'Selling price cannot be negative'),
  supplierId: z.string().optional().nullable(),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default('')
    .refine(
      (val) => !val || val.startsWith('https://') || val.startsWith('http://') || val.startsWith('/'),
      'Image URL must start with http://, https://, or /'
    ),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  reorderPoint: z.coerce.number().min(0).default(10),
  safetyStock: z.coerce.number().min(0).default(5),
  leadTimeDays: z.coerce.number().int().min(0).max(365).default(7),
  trackExpiry: z.boolean().default(false),
  trackBatch: z.boolean().default(false),
  hasVariants: z.boolean().default(false),
  variants: z.array(productVariantInputSchema).max(50).optional().default([]),
});

export const stockMovementInputSchema = z.object({
  productId: objectIdSchema,
  variantId: objectIdSchema.optional().nullable(),
  locationId: objectIdSchema,
  type: z.enum(['receive', 'issue', 'adjust', 'reserve', 'release']),
  quantity: z.coerce.number().refine((v) => v !== 0, 'Quantity cannot be zero'),
  unitCost: z.coerce.number().min(0).optional(),
  reason: z.string().trim().min(2, 'Reason is required').max(240),
  reference: z.string().trim().max(120).optional().default(''),
  batchNumber: z.string().trim().max(80).optional().default(''),
  expiryDate: z.string().optional().nullable(),
  allowNegativeOverride: z.boolean().optional().default(false),
});

export const stockTransferCreateSchema = z.object({
  fromLocationId: objectIdSchema,
  toLocationId: objectIdSchema,
  notes: z.string().trim().max(500).optional().default(''),
  lines: z
    .array(
      z.object({
        productId: objectIdSchema,
        variantId: objectIdSchema.optional().nullable(),
        quantity: z.coerce.number().positive('Transfer quantity must be positive'),
        batchNumber: z.string().trim().max(80).optional().default(''),
        expiryDate: z.string().optional().nullable(),
      })
    )
    .min(1, 'At least one item is required'),
});

export const stockCountCreateSchema = z.object({
  locationId: objectIdSchema,
  notes: z.string().trim().max(500).optional().default(''),
  lines: z
    .array(
      z.object({
        productId: objectIdSchema,
        variantId: objectIdSchema.optional().nullable(),
        countedQuantity: z.coerce.number().min(0, 'Counted quantity cannot be negative'),
        batchNumber: z.string().trim().max(80).optional().default(''),
        notes: z.string().trim().max(240).optional().default(''),
      })
    )
    .min(1, 'At least one counted item is required'),
  applyImmediately: z.boolean().optional().default(true),
});

export const supplierSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name is required').max(140),
  code: z.string().trim().min(2, 'Supplier code is required').max(30).toUpperCase(),
  contactName: z.string().trim().max(120).optional().default(''),
  email: z.string().trim().email('Enter a valid supplier email').or(z.literal('')).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  address: z.string().trim().max(300).optional().default(''),
  paymentTerms: z.string().trim().max(80).optional().default('Net 30'),
  leadTimeDays: z.coerce.number().int().min(0).max(365).default(7),
  notes: z.string().trim().max(1000).optional().default(''),
  isActive: z.boolean().optional().default(true),
});

export const purchaseOrderCreateSchema = z.object({
  supplierId: objectIdSchema,
  locationId: objectIdSchema,
  expectedDate: z.string().optional().nullable(),
  notes: z.string().trim().max(1000).optional().default(''),
  status: z.enum(['draft', 'submitted']).optional().default('draft'),
  lines: z
    .array(
      z.object({
        productId: objectIdSchema,
        variantId: objectIdSchema.optional().nullable(),
        orderedQty: z.coerce.number().positive('Ordered quantity must be positive'),
        unitCost: z.coerce.number().min(0, 'Unit cost cannot be negative'),
      })
    )
    .min(1, 'Purchase order must contain at least one line item'),
});

export const purchaseOrderReceiveSchema = z.object({
  notes: z.string().trim().max(500).optional().default(''),
  lines: z
    .array(
      z.object({
        lineId: objectIdSchema,
        receivedQty: z.coerce.number().positive('Received quantity must be positive'),
        batchNumber: z.string().trim().max(80).optional().default(''),
        expiryDate: z.string().optional().nullable(),
      })
    )
    .min(1, 'At least one receipt line is required'),
});

export const saleCreateSchema = z.object({
  locationId: objectIdSchema,
  channel: z.enum(['direct', 'pos', 'ecommerce', 'wholesale', 'csv_import']).default('direct'),
  customerName: z.string().trim().max(140).optional().default('Walk-in / Direct'),
  customerEmail: z.string().trim().email().or(z.literal('')).optional().default(''),
  externalOrderRef: z.string().trim().max(100).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
  fulfillImmediately: z.boolean().optional().default(true),
  allowNegativeOverride: z.boolean().optional().default(false),
  lines: z
    .array(
      z.object({
        productId: objectIdSchema,
        variantId: objectIdSchema.optional().nullable(),
        quantity: z.coerce.number().positive('Sale quantity must be positive'),
        unitPrice: z.coerce.number().min(0).optional(),
        batchNumber: z.string().trim().max(80).optional().default(''),
      })
    )
    .min(1, 'Sale must contain at least one line item'),
});

export const saleReturnSchema = z.object({
  reason: z.string().trim().min(2, 'Return reason is required').max(300),
  restock: z.boolean().default(true),
  lines: z
    .array(
      z.object({
        saleLineId: objectIdSchema,
        quantity: z.coerce.number().positive('Return quantity must be positive'),
      })
    )
    .min(1, 'Select at least one item to return'),
});

export const aiAskSchema = z.object({
  question: z.string().trim().min(3, 'Enter a question').max(600),
  locationId: objectIdSchema.optional().nullable(),
  days: z.coerce.number().int().min(7).max(365).optional().default(30),
});

export const aiNlSearchSchema = z.object({
  query: z.string().trim().min(2, 'Enter a search phrase').max(300),
  target: z.enum(['products', 'movements', 'sales', 'reports']).default('products'),
});

export const aiForecastRequestSchema = z.object({
  productId: objectIdSchema,
  locationId: objectIdSchema.optional().nullable(),
  horizonDays: z.coerce.number().int().min(7).max(90).default(30),
  lookbackDays: z.coerce.number().int().min(14).max(365).default(90),
});

export const aiDecisionSchema = z.object({
  decision: z.enum(['accepted', 'edited', 'rejected']),
  editedQuantity: z.coerce.number().positive().optional(),
  locationId: objectIdSchema.optional(),
  notes: z.string().trim().max(500).optional().default(''),
});

