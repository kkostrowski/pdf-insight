import type { ReactNode } from 'react';
import { FeatureIcon, LockIcon } from './icons';
import { UploadZone } from './UploadZone';

interface Props {
  onFile: (file: File) => void;
  /** Lista ostatnich analiz, pokazywana pod strefą wgrywania, gdy użytkownik ją otworzy. */
  history: ReactNode;
}

/**
 * Ekran początkowy (F-06, stan "pusty"): krótkie wyjaśnienie, strefa wgrywania
 * i uczciwa informacja, dokąd trafia treść dokumentu.
 */
export function Home({ onFile, history }: Props) {
  return (
    <main className="home">
      <div className="home-wrap">
        <div className="intro">
          <p className="kicker">Analiza dokumentów PDF</p>
          <h1>
            Zrozum dokument. <strong>Sprawdź źródła.</strong>
          </h1>
          <p className="lead">
            Otrzymaj krótkie podsumowanie, sprawdź kwoty i daty w oryginale, a dane pobierz jako
            JSON.
          </p>
          <ul className="features">
            <li>
              <FeatureIcon kind="summary" />
              Podsumowanie
            </li>
            <li>
              <FeatureIcon kind="links" />
              Powiązane dane
            </li>
            <li>
              <FeatureIcon kind="json" />
              Eksport JSON
            </li>
          </ul>
        </div>
        <section aria-labelledby="upload-title">
          <UploadZone onFile={onFile} />
          {history}
        </section>
      </div>
      <p className="privacy" role="note">
        <LockIcon />
        <span>
          Zanim wgrasz plik: obrazy stron i tekst dokumentu zostaną wysłane do usługi AI DeepSeek
          (rozpoznawanie obrazu i model językowy) za pośrednictwem serwera tej aplikacji. Serwer nie
          zapisuje treści dokumentu. Historia analiz jest przechowywana wyłącznie w tej przeglądarce
          i można ją wyczyścić. Nie wgrywaj dokumentów, których nie wolno Ci udostępniać.
        </span>
      </p>
    </main>
  );
}
