import { defineConfig } from 'vitest/config';

// Unit tests only (no database): pure modules such as the email parser.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
