import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Krój pisma jest dołączony do aplikacji: strona nie pobiera niczego z obcych serwerów.
import '@fontsource-variable/manrope';
import App from './App';
import './index.css';

// Punkt startowy aplikacji: wstawia komponent App do elementu <div id="root"> z index.html.
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
