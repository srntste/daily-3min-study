import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages（https://<ユーザー名>.github.io/daily-3min-study/）で公開するためのパス
export default defineConfig({
  base: process.env.BASE_PATH || '/daily-3min-study/',
  plugins: [react()],
});
