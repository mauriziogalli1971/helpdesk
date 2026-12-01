import { createOpenAI, type OpenAILanguageModelResponsesOptions } from '@ai-sdk/openai';
import { generateText, Output } from 'ai';
import type { z } from 'zod';
import { env } from '../env.js';
import { HttpError } from '../errors.js';
import { logger } from '../logger.js';

const TIMEOUT_MS = 20_000;

interface OpenAIRequest {
  instructions: string;
  prompt: string;
  maxOutputTokens: number;
  /** Names the feature in logs, e.g. "Reply polishing" → "Reply polishing failed". */
  feature: string;
  /** 503 message when no `OPENAI_API_KEY` is configured. */
  notConfiguredMessage: string;
  /** 502 message when the call fails or returns nothing usable. */
  failedMessage: string;
}

export interface OpenAITextRequest extends OpenAIRequest {
  /** Longest acceptable output (characters, after trimming); longer → 502. */
  maxLength: number;
}

export interface OpenAIObjectRequest<T> extends OpenAIRequest {
  /** Shape of the output; the model is constrained to it and the result validated. */
  schema: z.ZodType<T>;
}

/** Whether OpenAI features can run (an `OPENAI_API_KEY` is configured). */
export const isOpenAIConfigured = () => Boolean(env.OPENAI_API_KEY);

/**
 * One OpenAI call with the app's settings: model `OPENAI_MODEL`, no reasoning, not stored by
 * OpenAI (prompts hold student data), one retry, 20 s timeout. 503 without a key; 502 when the
 * call fails. Logs only the error name/status — never prompt or output.
 */
async function callOpenAI<T>(
  request: OpenAIRequest,
  run: (options: Parameters<typeof generateText>[0]) => Promise<T>,
): Promise<T> {
  if (!env.OPENAI_API_KEY) {
    throw new HttpError(503, request.notConfiguredMessage);
  }
  const openai = createOpenAI({ apiKey: env.OPENAI_API_KEY });
  try {
    return await run({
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
    });
  } catch (err) {
    const { name, statusCode } = err as { name?: string; statusCode?: number };
    logger.error({ openai: { name, statusCode } }, `${request.feature} failed`);
    throw new HttpError(502, request.failedMessage);
  }
}

/**
 * Generates text (see `callOpenAI` for the settings). Returns the trimmed text; 502 on empty /
 * over-long output (logs only its length).
 */
export async function generateOpenAIText(request: OpenAITextRequest): Promise<string> {
  const { text } = await callOpenAI(request, (options) => generateText(options));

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

/**
 * Generates a structured object matching `request.schema` (see `callOpenAI` for the settings).
 * Output that doesn't match the schema → 502.
 */
export async function generateOpenAIObject<T>(request: OpenAIObjectRequest<T>): Promise<T> {
  const { output } = await callOpenAI(request, (options) =>
    generateText({ ...options, output: Output.object({ schema: request.schema }) }),
  );
  return output as T;
}
