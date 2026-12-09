import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths so the built site works under any sub-path, like
  // https://<user>.github.io/aquadraw/ on GitHub Pages.
  base: './',
  // host: true exposes the dev server on your local network so you can open it on a phone.
  server: { host: true },
  preview: { host: true },
});
