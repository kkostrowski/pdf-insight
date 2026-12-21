import type { Step } from '../lib/pipeline';

interface Props {
  fileName: string;
  step: Step;
  detail?: string;
  onCancel: () => void;
}

/** Etapy w kolejności wykonywania, z opisem dla użytkownika. */
const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'read', label: 'Odczyt tekstu i stron dokumentu' },
  { id: 'ocr', label: 'Rozpoznawanie obrazu stron (OCR)' },
  { id: 'ai', label: 'Analiza AI: podsumowanie i dane' },
  { id: 'verify', label: 'Kontrola wyniku z treścią dokumentu' },
];

/**
 * Ekran postępu (F-06, stan "ładowanie"). Pokazuje prawdziwy etap pracy, a nie udawany
 * pasek procentów. Etap bieżący jest ogłaszany czytnikom ekranu (aria-live).
 */
export function Progress({ fileName, step, detail, onCancel }: Props) {
  const currentIndex = STEPS.findIndex((item) => item.id === step);
  return (
    <section className="card" aria-labelledby="progress-title">
      <h2 id="progress-title">Analizuję dokument</h2>
      <p className="muted file-name">{fileName}</p>
      <ol className="steps">
        {STEPS.map((item, index) => {
          const state = index < currentIndex ? 'done' : index === currentIndex ? 'active' : 'todo';
          return (
            <li key={item.id} className={`step is-${state}`}>
              <span className="step-mark" aria-hidden="true">
                {state === 'done' ? '✓' : index + 1}
              </span>
              <span>
                {item.label}
                {state === 'active' && detail ? ` (${detail})` : ''}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="visually-hidden" role="status" aria-live="polite">
        {STEPS[currentIndex]?.label}
      </p>
      <button type="button" className="button ghost" onClick={onCancel}>
        Anuluj
      </button>
    </section>
  );
}
