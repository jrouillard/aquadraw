import { defineConfig } from 'vite';

// host: true exposes the dev server on your local network so you can open it on a phone.
export default defineConfig({
  server: { host: true },
  preview: { host: true },
});
