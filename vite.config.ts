import { defineConfig } from 'vite';
// Three pages: the draft organizer (index.html) the draft prep sheet (prep.html) and the draft tracker (drafts.html).
export default defineConfig({
  base: './',
  build: {
    rollupOptions: { input: { main: 'index.html', prep: 'prep.html', drafts: 'drafts.html' } },
    // The Excel export chunk (ExcelJS, ~950 kB) is loaded only when Export is clicked.
    chunkSizeWarningLimit: 1000,
  },
});
