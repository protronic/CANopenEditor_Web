import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // jsdom provides DOMParser, which the XDD codec uses to parse XML in tests
    environment: 'jsdom',
  },
});
