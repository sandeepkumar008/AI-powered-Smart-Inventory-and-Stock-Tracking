import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/errors.js';

export function notFoundHandler(_req: Request, res: Response) {
  return res.status(404).json({
    ok: false,
    error: {
      code: 'NOT_FOUND',
      message: 'The requested endpoint does not exist.',
    },
  });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error('Application error', { code: err.code, path: req.originalUrl, err });
    }
    return res.status(err.statusCode).json({
      ok: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Input validation failed.',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }

  if (err && typeof err === 'object') {
    const anyErr = err as { name?: string; code?: number; keyValue?: Record<string, unknown>; message?: string };

    if (anyErr.name === 'MongoServerError' && anyErr.code === 11000) {
      const fields = Object.keys(anyErr.keyValue || {});
      return res.status(409).json({
        ok: false,
        error: {
          code: 'DUPLICATE_CONFLICT',
          message: `A record with the same ${fields.join(', ') || 'unique key'} already exists.`,
          details: fields,
        },
      });
    }

    if (anyErr.name === 'CastError') {
      return res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_ID',
          message: 'One or more provided identifiers are malformed.',
        },
      });
    }

    if (anyErr.name === 'ValidationError') {
      return res.status(400).json({
        ok: false,
        error: {
          code: 'MONGOOSE_VALIDATION_ERROR',
          message: anyErr.message || 'Database validation failed.',
        },
      });
    }

    if (anyErr.name === 'JsonWebTokenError' || anyErr.name === 'TokenExpiredError') {
      return res.status(401).json({
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication token is invalid or expired.',
        },
      });
    }
  }

  logger.error('Unhandled server error', {
    method: req.method,
    path: req.originalUrl,
    err,
  });

  return res.status(500).json({
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred. Please try again.',
    },
  });
}

