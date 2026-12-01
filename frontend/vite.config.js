import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:5000', '/socket.io': { target: 'http://localhost:5000', ws: true } } },
  build: { rollupOptions: { output: { manualChunks: { charts: ['chart.js', 'react-chartjs-2'], vendor: ['react', 'react-dom', 'react-router-dom', 'axios'] } } } },
  test: { environment: 'jsdom', globals: true, include: ['src/__tests__/**/*.test.jsx'] },
});
