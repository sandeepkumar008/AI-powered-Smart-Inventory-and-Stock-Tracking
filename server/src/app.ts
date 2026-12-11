import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { aiRouter } from './routes/aiRoutes.js';
import { alertRouter } from './routes/alertRoutes.js';
import { authRouter } from './routes/authRoutes.js';
import { dashboardRouter } from './routes/dashboardRoutes.js';
import { healthRouter } from './routes/healthRoutes.js';
import { locationRouter } from './routes/locationRoutes.js';
import { orgRouter } from './routes/orgRoutes.js';
import { productRouter } from './routes/productRoutes.js';
import { purchaseOrderRouter } from './routes/purchaseOrderRoutes.js';
import { reportRouter } from './routes/reportRoutes.js';
import { salesRouter } from './routes/salesRoutes.js';
import { stockRouter } from './routes/stockRoutes.js';
import { supplierRouter } from './routes/supplierRoutes.js';

export function createApp() {
  const app = express();

  const allowedOrigins = new Set(
    env.CLIENT_URL.split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  );
  for (const host of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    if (host) allowedOrigins.add(`https://${host}`);
  }

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  app.use('/api', apiLimiter);

  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (env.NODE_ENV !== 'test') {
        logger.info('HTTP request', {
          method: req.method,
          path: req.originalUrl,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
        });
      }
    });
    next();
  });

  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/orgs', orgRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/products', productRouter);
  app.use('/api/locations', locationRouter);
  app.use('/api/stock', stockRouter);
  app.use('/api/suppliers', supplierRouter);
  app.use('/api/purchase-orders', purchaseOrderRouter);
  app.use('/api/sales', salesRouter);
  app.use('/api/alerts', alertRouter);
  app.use('/api/reports', reportRouter);
  app.use('/api/ai', aiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

