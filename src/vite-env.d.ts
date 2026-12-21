/// <reference types="vite/client" />

// Opis zmiennych środowiskowych dostępnych we frontendzie.
// Vite wstawia do kodu strony tylko zmienne z przedrostkiem VITE_.
interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
