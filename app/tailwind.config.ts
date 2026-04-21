import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './renderer/index.html',
    './renderer/src/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
      },
      colors: {
        // Design-system accent colors
        brand: {
          DEFAULT: '#3b82f6', // blue-500
          hover: '#2563eb',   // blue-600
        },
        priority: {
          high: '#ef4444',   // red-500
          medium: '#eab308', // yellow-500
          low: '#6b7280',    // gray-500
          skip: '#374151',   // gray-700
        },
      },
    },
  },
  plugins: [],
}

export default config
