import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [tailwindcss()],
  optimizeDeps: {
    // Vite's JSX transform adds this import after the initial dependency scan.
    include: ['react/jsx-dev-runtime'],
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://backend:8000',
        changeOrigin: true,
        timeout: 240000,
        proxyTimeout: 240000,
      },
    },
  },
});
