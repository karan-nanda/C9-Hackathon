import { defineConfig } from 'vite';
// Two pages: the draft organizer (index.html) and the draft prep sheet (prep.html).
export default defineConfig({
  base: './',
  build: {
    rollupOptions: { input: { main: 'index.html', prep: 'prep.html' } },
    // The Excel export chunk (ExcelJS, ~950 kB) is loaded only when Export is clicked.
    chunkSizeWarningLimit: 1000,
  },
});
