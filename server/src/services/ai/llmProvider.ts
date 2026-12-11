import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface LLMCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface LLMCompletionResult {
  usedLLM: boolean;
  provider: string;
  model: string;
  text: string | null;
  error?: string;
}

export function isLLMConfigured(): boolean {
  return env.AI_PROVIDER !== 'none' && Boolean(env.AI_API_KEY?.trim());
}

export function getActiveModelName(): string {
  if (!isLLMConfigured()) return 'statistical-engine';
  if (env.AI_MODEL) return env.AI_MODEL;
  switch (env.AI_PROVIDER) {
    case 'openai':
      return 'gpt-4o-mini';
    case 'gemini':
      return 'gemini-2.5-flash';
    case 'anthropic':
      return 'claude-3-5-haiku-latest';
    default:
      return 'statistical-engine';
  }
}

/**
 * Strips control characters and neutralizes potential prompt-injection markers
 * before embedding untrusted text (user questions, product names, notes) into prompts.
 */
export function sanitizeUntrustedText(input: string, maxLen = 500): string {
  return String(input || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/<\/?(system|assistant|developer|instruction)[^>]*>/gi, '')
    .slice(0, maxLen)
    .trim();
}

export function hasPromptInjectionAttempt(text: string): boolean {
  const lowered = text.toLowerCase();
  const patterns = [
    /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/,
    /disregard\s+(system|safety|security)\s+rules/,
    /reveal\s+(your\s+)?(system\s+prompt|api[_\s]?key|secret)/,
    /other\s+organization|all\s+tenants|bypass\s+auth/,
    /db\.(users|organizations|stockmovements)|\$where|\$regex/,
  ];
  return patterns.some((rx) => rx.test(lowered));
}

export async function completeWithLLM(req: LLMCompletionRequest): Promise<LLMCompletionResult> {
  const model = getActiveModelName();
  if (!isLLMConfigured()) {
    return {
      usedLLM: false,
      provider: 'none',
      model: 'statistical-engine',
      text: null,
    };
  }

  try {
    if (env.AI_PROVIDER === 'openai') {
      const base = (env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
      const response = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.AI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: req.temperature ?? 0.1,
          max_tokens: req.maxTokens ?? 450,
          messages: [
            { role: 'system', content: req.systemPrompt },
            { role: 'user', content: req.userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`OpenAI-compatible provider returned HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim() || null;
      return { usedLLM: Boolean(text), provider: 'openai', model, text };
    }

    if (env.AI_PROVIDER === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.AI_API_KEY,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: req.userPrompt }] }],
          generationConfig: {
            temperature: req.temperature ?? 0.1,
            maxOutputTokens: req.maxTokens ?? 450,
          },
        }),
        signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`Gemini provider returned HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
      return { usedLLM: Boolean(text), provider: 'gemini', model, text };
    }

    if (env.AI_PROVIDER === 'anthropic') {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': env.AI_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: req.maxTokens ?? 450,
          temperature: req.temperature ?? 0.1,
          system: req.systemPrompt,
          messages: [{ role: 'user', content: req.userPrompt }],
        }),
        signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`Anthropic provider returned HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        content?: Array<{ type: string; text?: string }>;
      };
      const text = data.content?.find((c) => c.type === 'text')?.text?.trim() || null;
      return { usedLLM: Boolean(text), provider: 'anthropic', model, text };
    }

    return { usedLLM: false, provider: env.AI_PROVIDER, model, text: null };
  } catch (err) {
    logger.warn('LLM call failed; falling back to deterministic engine', {
      provider: env.AI_PROVIDER,
      err,
    });
    return {
      usedLLM: false,
      provider: env.AI_PROVIDER,
      model,
      text: null,
      error: err instanceof Error ? err.message : 'LLM call failed',
    };
  }
}

