import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'core',
    environment: 'node',
    // whole-building layouts (duplex, variant comparison) run several seconds, on CI runners
    // under coverage 15–25 s (same tests locally ~8–10 s, on main as on this branch)
    testTimeout: 60000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 },
    },
  },
});
