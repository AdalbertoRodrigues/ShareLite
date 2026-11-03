import { defineConfig } from 'vitest/config';

// Unit tests for the pure parts (links, zoom) and static checks. The React
// Native screens are exercised on a device by client/e2e/android.spec.ts.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
