import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'static',
  site: process.env.SITE_URL || 'https://xake.app',
  trailingSlash: 'never',
  build: {
    format: 'directory',
  },
  vite: {
    server: {
      allowedHosts: ['.ts.net'],
    },
  },
});
