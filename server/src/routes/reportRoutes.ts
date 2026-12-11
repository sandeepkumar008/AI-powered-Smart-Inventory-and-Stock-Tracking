import { Router } from 'express';
import { requireAuth, requireOrg, requirePermission } from '../middleware/auth.js';
import { toCsv } from '../services/csvService.js';
import { generateReport, REPORT_DEFINITIONS } from '../services/reportService.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';

export const reportRouter = Router();
reportRouter.use(requireAuth, requireOrg);

function parseReportFilter(req: {
  org?: { _id: unknown };
  query: Record<string, unknown>;
}) {
  return {
    organizationId: req.org!._id as string,
    locationId: typeof req.query.locationId === 'string' && req.query.locationId ? req.query.locationId : undefined,
    category: typeof req.query.category === 'string' && req.query.category ? req.query.category : undefined,
    supplierId: typeof req.query.supplierId === 'string' && req.query.supplierId ? req.query.supplierId : undefined,
    startDate: req.query.startDate ? new Date(String(req.query.startDate)) : undefined,
    endDate: req.query.endDate ? new Date(String(req.query.endDate)) : undefined,
  };
}

reportRouter.get(
  '/definitions',
  requirePermission('reports:read'),
  asyncHandler(async (_req, res) => {
    return ok(res, REPORT_DEFINITIONS);
  })
);

reportRouter.get(
  '/:type/export',
  requirePermission('reports:export'),
  asyncHandler(async (req, res) => {
    const reportType = req.params.type;
    if (!REPORT_DEFINITIONS[reportType]) {
      throw new AppError(400, 'INVALID_REPORT', `Unknown report type: ${reportType}`);
    }
    const report = await generateReport(reportType, parseReportFilter(req));
    const rows = report.rows as Array<Record<string, unknown>>;
    const headers = rows.length > 0 ? Object.keys(rows[0]) : ['message'];
    const csvRows = rows.length > 0 ? rows : [{ message: 'No data matching selected filters' }];
    const csv = toCsv(headers, csvRows);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="smart-inventory-${reportType}-report.csv"`);
    return res.send(csv);
  })
);

reportRouter.get(
  '/:type',
  requirePermission('reports:read'),
  asyncHandler(async (req, res) => {
    const reportType = req.params.type;
    if (!REPORT_DEFINITIONS[reportType]) {
      throw new AppError(400, 'INVALID_REPORT', `Unknown report type: ${reportType}`);
    }
    const report = await generateReport(reportType, parseReportFilter(req));
    return ok(res, report);
  })
);

