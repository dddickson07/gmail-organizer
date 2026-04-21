import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/__tests__/**/*.test.ts'],
    alias: {
      '@': resolve(__dirname, 'src'),
      'electron': resolve(__dirname, 'src/__mocks__/electron.ts'),
      'electron-store': resolve(__dirname, 'src/__mocks__/electron-store.ts')
    }
  }
})
