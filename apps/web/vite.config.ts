import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    {
      name: 'cache-control-headers',
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          // Hashed assets are content-addressed — safe to cache forever.
          if (req.url?.startsWith('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
          } else {
            // sw.js, index.html, manifest: no-store so browsers always fetch
            // fresh after a deploy and never run a stale service worker.
            res.setHeader('Cache-Control', 'no-store')
          }
          next()
        })
      },
    },
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html}', '**/*-latin-*.woff2', 'icon-192.png'],
        // Pages almost nobody opens load when they're needed
        globIgnores: ['**/sw-dev.js', '**/DeveloperPage-*', '**/UpdatesPage-*'],
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
      manifest: {
        name: 'GEM — Group Event Manager',
        short_name: 'GEM',
        description: 'Plan events and chat with your friend group',
        theme_color: '#030712',
        background_color: '#030712',
        display: 'standalone',
        id: '/',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'My groups', url: '/groups' },
          { name: 'Notifications', url: '/notifications' },
        ],
      },
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: ['.ngrok-free.dev', '.ngrok-free.app', '.ngrok.io', '.ngrok.app', '.ngrok.dev', 'localhost', '127.0.0.1', 'gem.alenahan.net', 'gem-dev.alenahan.net', 'gem.aidanlenahan.com', 'gem-dev.aidanlenahan.com'],
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    // P3: 'hidden' generates source maps for Sentry error tracking but does not
    // reference them in the bundle, so they are not publicly accessible via DevTools.
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('@sentry')) return 'vendor-sentry'
          if (id.includes('@tanstack')) return 'vendor-query'
          if (id.includes('socket.io-client') || id.includes('engine.io-client') || id.includes('socket.io-parser')) return 'vendor-socket'
          if (id.includes('react') || id.includes('react-dom') || id.includes('react-router') || id.includes('scheduler')) return 'vendor-react'
          return 'vendor'
        },
      },
    },
  },
})
