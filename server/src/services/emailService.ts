import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  category?: 'auth' | 'invite' | 'alert';
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<{ delivered: boolean; provider: string }>;
}

class ConsoleEmailProvider implements EmailProvider {
  public readonly name = 'console';
  async send(message: EmailMessage) {
    logger.info('Email notification dispatched (console provider)', {
      provider: this.name,
      from: env.EMAIL_FROM,
      to: message.to,
      subject: message.subject,
      category: message.category || 'general',
    });
    return { delivered: true, provider: this.name };
  }
}

class WebhookEmailProvider implements EmailProvider {
  public readonly name = 'webhook';
  async send(message: EmailMessage) {
    if (!env.EMAIL_WEBHOOK_URL) {
      logger.warn('EMAIL_PROVIDER=webhook configured without EMAIL_WEBHOOK_URL; skipping external send');
      return { delivered: false, provider: this.name };
    }
    try {
      const response = await fetch(env.EMAIL_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env.EMAIL_FROM,
          ...message,
          sentAt: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        logger.warn('Email webhook returned non-2xx status', { status: response.status });
        return { delivered: false, provider: this.name };
      }
      return { delivered: true, provider: this.name };
    } catch (err) {
      logger.error('Email webhook dispatch failed', { err });
      return { delivered: false, provider: this.name };
    }
  }
}

export const emailProvider: EmailProvider =
  env.EMAIL_PROVIDER === 'webhook' ? new WebhookEmailProvider() : new ConsoleEmailProvider();

