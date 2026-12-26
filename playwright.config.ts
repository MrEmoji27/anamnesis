import { defineConfig } from '@playwright/test';

// v0.7.0 smoke suite. Runs against the web build —
// covers the editor/persistence/UI paths that don't need Tauri APIs.
// Run locally: npx playwright install chromium && npm run test:e2e
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: { baseURL: 'http://localhost:5173' },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
