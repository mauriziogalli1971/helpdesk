/// <reference types="vitest/config" />
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 5173,
    // ngrok tunnel to the dev server (any *.ngrok-free.dev subdomain).
    allowedHosts: ['.ngrok-free.dev'],
    proxy: {
      // Overridden by Playwright to point at the E2E API server.
      '/api': process.env.API_PROXY_TARGET ?? 'http://localhost:3000',
    },
  },
  // Component tests (Vitest + React Testing Library). E2E lives in /e2e.
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
});
