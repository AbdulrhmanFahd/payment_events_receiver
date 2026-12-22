import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // On Windows, a working directory with a lower-case drive letter (c:\ rather than C:\, as some
    // editors start processes) makes the default pool load two copies of Vitest, and every test
    // file fails with "Cannot read properties of undefined (reading 'config')". The VM pool loads
    // modules itself and is not affected.
    pool: /^[a-z]:\\/.test(process.cwd()) ? 'vmForks' : 'forks',
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/main.ts'],
    },
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: ['src/**/*.spec.ts'] },
      },
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['test/**/*.e2e-spec.ts'],
          // Pulling and starting the PostgreSQL container can take a while on a cold machine.
          hookTimeout: 180_000,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
