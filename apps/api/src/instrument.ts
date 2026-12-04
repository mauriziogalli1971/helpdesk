/**
 * Sentry (errors, tracing, logs). Loaded with `--import` before the app (`dev` and `start`
 * scripts), so the SDK wraps Express, http, pg, pino and the AI SDK before they're imported.
 * Without SENTRY_DSN the SDK stays off (E2E, unit tests, anyone without a DSN).
 *
 * Reads process.env directly: importing env.ts here would load app modules before init.
 * The same variables are validated in env.ts.
 *
 * Privacy: tickets are student emails, and they must never leave through Sentry. So no request
 * or response bodies, headers, cookies, query strings (the ticket search can hold an email),
 * IP addresses, AI prompts/outputs (whole email threads), DB query parameters, job payloads or
 * local variables.
 */
import * as Sentry from '@sentry/node';

const blank = (v: string | undefined) => (v?.trim() ? v.trim() : undefined);

const isProduction = process.env.NODE_ENV === 'production';
const sampleRate = Number(blank(process.env.SENTRY_TRACES_SAMPLE_RATE) ?? (isProduction ? 0.1 : 1));

Sentry.init({
  dsn: blank(process.env.SENTRY_DSN),
  environment: blank(process.env.SENTRY_ENVIRONMENT) ?? process.env.NODE_ENV ?? 'development',
  release: blank(process.env.SENTRY_RELEASE),
  tracesSampleRate: Number.isFinite(sampleRate) ? sampleRate : 0,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
  },
  integrations: [
    // Our pino logs become Sentry Logs (they never contain email content). 5xx errors are
    // captured by the default Express integration, so pino errors aren't turned into events.
    Sentry.pinoIntegration({ log: { levels: ['info', 'warn', 'error', 'fatal'] } }),
  ],
  beforeSendLog(log) {
    // pino-http logs every request: tracing already covers requests, and its `req`/`res`
    // objects carry the URL (with the query string) and headers.
    if (log.message === 'request completed') return null;
    const attributes = log.attributes;
    if (attributes) {
      for (const key of Object.keys(attributes)) {
        if (/^(req|res)(\.|$)/.test(key)) delete attributes[key];
      }
    }
    return log;
  },
});
