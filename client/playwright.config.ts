import { defineConfig } from '@playwright/test';

// End-to-end tests drive the built Electron app (npm run build) against the
// dev server stack: docker compose -f server/docker-compose.dev.yml up -d
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
  },
});
