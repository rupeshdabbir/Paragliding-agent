import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'fs';

const packageJson = JSON.parse(fs.readFileSync('./package.json', 'utf-8'));

export default defineConfig({
    envDir: '..',
    define: {
        __APP_VERSION__: JSON.stringify(packageJson.version),
    },
    plugins: [
        react(),
        tailwindcss(),
        VitePWA({
            registerType: 'prompt',
            injectRegister: 'auto',
            includeAssets: [
                'favicon.svg',
                'apple-touch-icon.png',
                'paraglider.svg',
                'skypilot-loading.gif',
            ],
            workbox: {
                cleanupOutdatedCaches: true,
                clientsClaim: true,
                // Keep lazy-loaded Gemini Live WebRTC SDK out of initial PWA precache
                globIgnores: ['**/genai-live*.js'],
                maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
            },
            devOptions: {
                enabled: true,
            },
            manifest: {
                name: 'SkyPilot',
                short_name: 'SkyPilot',
                description: 'Flyability forecasts and AI assistant for paragliding sites',
                theme_color: '#070b16',
                background_color: '#070b16',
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
                    if (id.includes('@google/genai')) return 'genai-live';
                    if (
                        id.includes('node_modules/leaflet')
                        || id.includes('node_modules/react-leaflet')
                        || id.includes('node_modules/@react-leaflet')
                    ) return 'leaflet-vendor';
                    if (
                        id.includes('node_modules/motion')
                        || id.includes('node_modules/framer-motion')
                    ) return 'motion-vendor';
                    if (
                        id.includes('node_modules/react/')
                        || id.includes('node_modules/react-dom/')
                        || id.includes('node_modules/react-router')
                        || id.includes('node_modules/scheduler/')
                    ) return 'react-vendor';
                },
            },
        },
    },
});
