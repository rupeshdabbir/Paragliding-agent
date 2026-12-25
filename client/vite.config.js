import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'fs';

const packageJson = JSON.parse(fs.readFileSync('./package.json', 'utf-8'));

export default defineConfig({
    define: {
        __APP_VERSION__: JSON.stringify(packageJson.version),
    },
    plugins: [
        react(),
        VitePWA({
            registerType: 'prompt',
            injectRegister: 'auto',
            workbox: {
                cleanupOutdatedCaches: true,
                clientsClaim: true,
                // Exclude multi-megabyte WebLLM runtime/worker chunks from initial PWA precache
                // so first-visit downloads stay lean (<1 MB) while WebLLM caches lazily when enabled.
                globIgnores: ['**/webLlmWorker*.js', '**/web-llm*.js'],
                maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
            },
            devOptions: {
                enabled: true,
            },
            manifest: {
                name: 'SkyPilot',
                short_name: 'SkyPilot',
                description: 'Flyability forecasts and AI assistant for paragliding sites',
                theme_color: '#0088cc',
                background_color: '#0a0a0a',
                display: 'standalone',
                icons: [
                    {
                        src: 'pwa-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                    },
                    {
                        src: 'pwa-512x512.png',
                        sizes: '512x512',
                        type: 'image/png',
                    },
                ],
            },
        }),
    ],
    server: {
        port: 5173,
        proxy: {
            '/api': {
                target: 'http://localhost:3001',
                changeOrigin: true,
            },
        },
    },
    build: {
        outDir: 'dist',
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes('@mlc-ai/web-llm')) return 'web-llm';
                    if (id.includes('node_modules/leaflet') || id.includes('node_modules/react-leaflet')) return 'leaflet-vendor';
                    if (id.includes('node_modules/react-dom') || id.includes('node_modules/react-router')) return 'react-vendor';
                },
            },
        },
    },
});
