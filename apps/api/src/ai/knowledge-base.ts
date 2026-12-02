import { readFileSync } from 'node:fs';
import { logger } from '../logger.js';
import { isOpenAIConfigured } from './openai.js';

/** `apps/api/knowledge-base.md` — two levels up from both `src/ai` and `dist/ai`. */
const KNOWLEDGE_BASE_FILE = new URL('../../knowledge-base.md', import.meta.url);

let cached: string | null | undefined;

/**
 * The support knowledge base (Markdown), read once and cached. Null (logged once) when the file
 * is missing or empty — auto-resolution is then off. The whole file goes into the prompt; RAG
 * over a Google Doc replaces it in Phase 10.
 */
export function getKnowledgeBase(): string | null {
  if (cached !== undefined) return cached;
  try {
    cached = readFileSync(KNOWLEDGE_BASE_FILE, 'utf8').trim() || null;
  } catch {
    cached = null;
  }
  if (!cached) logger.warn('Knowledge base file missing or empty, auto-resolution disabled');
  return cached;
}

/** Whether new tickets can be auto-resolved: an OpenAI key and a knowledge base. */
export const isAutoResolveEnabled = () => isOpenAIConfigured() && getKnowledgeBase() !== null;
