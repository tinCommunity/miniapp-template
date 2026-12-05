import { defineConfig } from 'vite';

export default defineConfig({
    base: './', // works from any sub-path, e.g. https://<user>.github.io/<repo>/
    build: {
        target: 'es2022', // top-level await in main.ts
        // TON Connect (~550 KB) is a separate chunk loaded only outside tin.bar
        chunkSizeWarningLimit: 600,
    },
});
