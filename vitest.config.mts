import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The audio tests synthesise seconds of guitar; slow CI runners need the headroom.
    testTimeout: 30_000,
  },
});
