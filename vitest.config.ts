import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@loadable-vite/component': path.resolve(rootDir, 'packages/component/src/index.ts'),
      '@loadable-vite/server': path.resolve(rootDir, 'packages/server/src/index.ts'),
      '@loadable-vite/plugin': path.resolve(rootDir, 'packages/plugin/src/index.ts'),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'component',
          environment: 'jsdom',
          include: ['packages/component/src/**/*.test.{ts,tsx}'],
        },
      },
      {
        extends: true,
        test: {
          name: 'server',
          environment: 'node',
          include: ['packages/server/src/**/*.test.{ts,tsx}'],
        },
      },
      {
        extends: true,
        test: {
          name: 'plugin',
          environment: 'node',
          include: ['packages/plugin/src/**/*.test.{ts,tsx}'],
        },
      },
    ],
  },
})
