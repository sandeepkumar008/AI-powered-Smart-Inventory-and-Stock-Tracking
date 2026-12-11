import type { Types } from 'mongoose';
import type { Role } from '@smart-inventory/shared';
import { AIRecommendation } from '../../models/AIRecommendation.js';
import { Location } from '../../models/Location.js';
import { Product } from '../../models/Product.js';
import { Supplier } from '../../models/Supplier.js';
import { AppError } from '../../utils/errors.js';
import { recordAuditLog } from '../auditService.js';
import { computeReorderSuggestions, createPurchaseOrder } from '../purchaseService.js';

export async function generateAndSyncReorderRecommendations(
  organizationId: Types.ObjectId | string,
  locationId?: string | null
) {
  const suggestions = await computeReorderSuggestions(organizationId, locationId);

  const synced = [];
  for (const s of suggestions) {
    const confidence: 'high' | 'moderate' | 'low' =
      s.avgDailyDemand >= 0.5 ? 'high' : s.avgDailyDemand > 0 ? 'moderate' : 'low';

    const timing =
      s.urgency === 'immediate'
        ? 'Order immediately (stock below safety buffer or lead-time cover)'
        : s.urgency === 'soon'
          ? `Order within ${Math.max(1, Math.floor((s.daysOfCover ?? s.leadTimeDays) - s.leadTimeDays))} day(s)`
          : 'Monitor for next supplier cycle';

    const existing = await AIRecommendation.findOne({
      organizationId,
      type: 'reorder',
      productId: s.productId,
      status: 'pending',
    });

    const payload = {
      locationId: s.locationId,
      supplierId: s.supplierId,
      title: `Reorder ${s.suggestedQuantity} ${s.unit} of ${s.name} (${s.sku})`,
      summary: `Available: ${s.availableStock}, On-order: ${s.incomingOnOrder}, Reorder point: ${s.reorderPoint}, Avg demand: ${s.avgDailyDemand}/day, Lead time: ${s.leadTimeDays}d.`,
      recommendedQuantity: s.suggestedQuantity,
      recommendedTiming: timing,
      urgency: s.urgency,
      confidence,
      method: 'Lead-Time Demand + Safety Stock Formula',
      calculationInputs: s as unknown as Record<string, unknown>,
    };

    if (existing) {
      Object.assign(existing, payload);
      await existing.save();
      synced.push(existing);
    } else {
      const created = await AIRecommendation.create({
        organizationId,
        type: 'reorder',
        productId: s.productId,
        ...payload,
        status: 'pending',
      });
      synced.push(created);
    }
  }

  return synced;
}

export async function decideReorderRecommendation(params: {
  organizationId: Types.ObjectId | string;
  recommendationId: string;
  decision: 'accepted' | 'edited' | 'rejected';
  editedQuantity?: number;
  locationId?: string;
  notes?: string;
  userId: Types.ObjectId | string;
  userEmail: string;
  userRole: Role;
}) {
  const rec = await AIRecommendation.findOne({
    _id: params.recommendationId,
    organizationId: params.organizationId,
  });
  if (!rec) throw new AppError(404, 'RECOMMENDATION_NOT_FOUND', 'Recommendation not found.');
  if (rec.status !== 'pending') {
    throw new AppError(400, 'ALREADY_DECIDED', `Recommendation already marked as ${rec.status}.`);
  }

  rec.status = params.decision;
  rec.decisionNotes = params.notes || '';
  rec.decisionBy = params.userId as Types.ObjectId;
  rec.decisionAt = new Date();
  if (params.decision === 'edited') {
    rec.editedQuantity = params.editedQuantity ?? rec.recommendedQuantity;
  }

  let draftPO = null;

  if (params.decision === 'accepted' || params.decision === 'edited') {
    const qty =
      params.decision === 'edited'
        ? params.editedQuantity ?? rec.recommendedQuantity ?? 1
        : rec.recommendedQuantity ?? 1;

    const product = await Product.findOne({
      _id: rec.productId,
      organizationId: params.organizationId,
    }).lean();
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Linked product not found.');

    const supplierId =
      rec.supplierId?.toString() ||
      product.supplierId?.toString() ||
      (await Supplier.findOne({ organizationId: params.organizationId, isActive: true }).lean())?._id?.toString();

    if (!supplierId) {
      throw new AppError(
        400,
        'SUPPLIER_REQUIRED',
        'Assign a supplier to this product or create an active supplier before generating a draft PO.'
      );
    }

    const targetLocationId =
      params.locationId ||
      rec.locationId?.toString() ||
      (
        await Location.findOne({ organizationId: params.organizationId, isActive: true })
          .sort({ isDefault: -1 })
          .lean()
      )?._id?.toString();

    if (!targetLocationId) {
      throw new AppError(400, 'LOCATION_REQUIRED', 'No active location found for draft purchase order.');
    }

    // Never submit automatically — always create as DRAFT requiring human review & submission
    const createdPoRes = await createPurchaseOrder({
      organizationId: params.organizationId,
      supplierId,
      locationId: targetLocationId,
      status: 'draft',
      notes: `Generated from AI Reorder Recommendation (${params.decision}). ${params.notes || ''}`.trim(),
      lines: [
        {
          productId: product._id.toString(),
          orderedQty: qty,
          unitCost: product.costPrice,
        },
      ],
      userId: params.userId,
      userEmail: params.userEmail,
      userRole: params.userRole,
    });

    draftPO = createdPoRes.po;
    rec.linkedPurchaseOrderId = draftPO._id;
  }

  await rec.save();

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.userId,
    actorEmail: params.userEmail,
    actorRole: params.userRole,
    action: `ai_recommendation.${params.decision}`,
    resourceType: 'AIRecommendation',
    resourceId: rec._id.toString(),
    summary: `${params.decision} AI recommendation "${rec.title}"${
      draftPO ? ` -> Created Draft PO ${draftPO.poNumber}` : ''
    }`,
  });

  return { recommendation: rec, draftPO };
}

