import { createOpenAI, type OpenAILanguageModelResponsesOptions } from '@ai-sdk/openai';
import { generateText } from 'ai';
import { env } from '../env.js';
import { HttpError } from '../errors.js';
import { logger } from '../logger.js';

const TIMEOUT_MS = 20_000;

export interface OpenAITextRequest {
  instructions: string;
  prompt: string;
  maxOutputTokens: number;
  /** Longest acceptable output (characters, after trimming); longer → 502. */
  maxLength: number;
  /** Names the feature in logs, e.g. "Reply polishing" → "Reply polishing failed". */
  feature: string;
  /** 503 message when no `OPENAI_API_KEY` is configured. */
  notConfiguredMessage: string;
  /** 502 message when the call fails or returns nothing usable. */
  failedMessage: string;
}

/**
 * One OpenAI text generation with the app's settings: model `OPENAI_MODEL`, no reasoning, not
 * stored by OpenAI (prompts hold student data), one retry, 20 s timeout. Returns the trimmed
 * text. 503 without a key; 502 on failure or empty / over-long output. Logs only the error
 * name/status or the output length — never prompt or output text.
 */
export async function generateOpenAIText(request: OpenAITextRequest): Promise<string> {
  if (!env.OPENAI_API_KEY) {
    throw new HttpError(503, request.notConfiguredMessage);
  }
  const openai = createOpenAI({ apiKey: env.OPENAI_API_KEY });

  let text: string;
  try {
    ({ text } = await generateText({
      model: openai(env.OPENAI_MODEL),
      instructions: request.instructions,
      prompt: request.prompt,
      reasoning: 'none',
      maxOutputTokens: request.maxOutputTokens,
      maxRetries: 1,
      timeout: TIMEOUT_MS,
      providerOptions: {
        // Not stored: prompts contain student data (calls don't appear in the dashboard's Logs).
        openai: { store: false } satisfies OpenAILanguageModelResponsesOptions,
      },
    }));
  } catch (err) {
    const { name, statusCode } = err as { name?: string; statusCode?: number };
    logger.error({ openai: { name, statusCode } }, `${request.feature} failed`);
    throw new HttpError(502, request.failedMessage);
  }

  const result = text.trim();
  if (!result || result.length > request.maxLength) {
    logger.error(
      { openai: { length: result.length } },
      `${request.feature} returned unusable text`,
    );
    throw new HttpError(502, request.failedMessage);
  }
  return result;
}
