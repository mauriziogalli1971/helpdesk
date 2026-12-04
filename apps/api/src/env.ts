import { z } from 'zod';

/** An optional variable; an empty value (`KEY=` in .env) counts as unset. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    WEB_ORIGIN: z.url().default('http://localhost:5173'),
    // More origins Better Auth trusts besides WEB_ORIGIN, comma-separated (e.g. an ngrok URL).
    EXTRA_TRUSTED_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.url())),
    // Basic-auth credentials Postmark sends to the inbound webhook (set in the webhook URL).
    POSTMARK_WEBHOOK_USER: z.string().min(1),
    POSTMARK_WEBHOOK_PASSWORD: z.string().min(16),
    // Outbound email (agent replies). Without a server token, replies are stored but only
    // logged, not sent — fine for development and E2E; required in production.
    POSTMARK_SERVER_TOKEN: optional(z.string().trim().min(1)),
    POSTMARK_MESSAGE_STREAM: z.string().min(1).default('outbound'),
    // From address of replies (a confirmed Postmark sender signature) and Message-ID domain.
    SUPPORT_EMAIL: optional(z.email()),
    // OpenAI via the AI SDK: reply polishing, ticket summaries and background classification.
    // Without a key, polish/summary → 503 and classification jobs are skipped (tickets stay unclassified).
    OPENAI_API_KEY: optional(z.string().trim().min(1)),
    OPENAI_MODEL: z.string().trim().min(1).default('gpt-6-luna'),
    // Sentry (read by instrument.ts, loaded with --import before the app). No DSN → Sentry is off.
    SENTRY_DSN: optional(z.url()),
    SENTRY_ENVIRONMENT: optional(z.string().trim().min(1)),
    SENTRY_RELEASE: optional(z.string().trim().min(1)),
    // Share of requests traced; defaults to 1 outside production, 0.1 in production.
    SENTRY_TRACES_SAMPLE_RATE: optional(z.coerce.number().min(0).max(1)),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    // Better Auth sets Secure cookies only when BETTER_AUTH_URL is https.
    for (const key of ['POSTMARK_SERVER_TOKEN', 'SUPPORT_EMAIL'] as const) {
      if (!env[key]) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'Required in production' });
      }
    }
    for (const key of ['BETTER_AUTH_URL', 'WEB_ORIGIN'] as const) {
      if (!env[key].startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'Must use https:// in production',
          input: env[key],
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:', z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = {
  ...parsed.data,
  SUPPORT_EMAIL: parsed.data.SUPPORT_EMAIL ?? 'support@example.com',
};
export const isProduction = env.NODE_ENV === 'production';
