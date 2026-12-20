import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function copyStaticAssetsPlugin(): Plugin {
  return {
    name: 'copy-static-assets',
    writeBundle() {
      const srcDir = resolve(process.cwd(), 'assets');
      const outDir = resolve(process.cwd(), 'dist', 'assets');
      if (existsSync(srcDir)) {
        cpSync(srcDir, outDir, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    copyStaticAssetsPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
      ],
      manifest: {
        id: './',
        name: "90's Something — Neon Arcade Trivia",
        short_name: "90's Trivia",
        description:
          '12 timed rounds of 1990s nostalgia trivia plus a 10-second Lightning Round inside a retro neon CRT arcade cabinet.',
        theme_color: '#090314',
        background_color: '#090314',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,ttf,woff,woff2,mp3}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  server: {
    port: 3000,
    host: '0.0.0.0',
    hmr: false,
    allowedHosts: true,
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
  },
});
