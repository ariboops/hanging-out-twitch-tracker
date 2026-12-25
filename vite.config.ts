import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Only allow extra hosts that are explicitly listed for this run (for example the cloud preview host).
const extraHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS || '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

export default defineConfig({
  plugins: [react()],
  server: {
    allowedHosts: extraHosts.length > 0 ? extraHosts : undefined,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
