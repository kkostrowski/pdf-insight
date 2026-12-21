import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

// Konfiguracja Vite (narzędzie budujące stronę) i Vitest (testy).
export default defineConfig(({ command, mode }) => {
  // Strona zbudowana bez adresu backendu wyglądałaby poprawnie, ale każda analiza kończyłaby
  // się błędem. Dlatego budowanie przerywamy od razu, z jasnym komunikatem.
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  if (command === 'build' && !env.VITE_API_URL) {
    throw new Error('Brak VITE_API_URL: ustaw adres backendu przed budowaniem strony.');
  }

  return {
    // GitHub Pages serwuje projekt pod adresem /<nazwa-repo>/, więc wszystkie ścieżki
    // do plików muszą zaczynać się od tej nazwy. Bez tego strona ładuje się pusta.
    base: '/pdf-insight/',
    plugins: [react()],
    test: {
      include: ['shared/**/*.test.ts', 'src/**/*.test.ts', 'server/src/**/*.test.ts'],
    },
  };
});
