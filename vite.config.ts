import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Konfiguracja Vite (narzędzie budujące stronę) i Vitest (testy).
export default defineConfig({
  // GitHub Pages serwuje projekt pod adresem /<nazwa-repo>/, więc wszystkie ścieżki
  // do plików muszą zaczynać się od tej nazwy. Bez tego strona ładuje się pusta.
  base: '/pdf-insight/',
  plugins: [react()],
  test: {
    include: ['shared/**/*.test.ts', 'src/**/*.test.ts', 'server/src/**/*.test.ts'],
  },
});
