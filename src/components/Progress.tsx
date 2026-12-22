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
  { id: 'ai', label: 'Analiza AI: podsumowanie, dane i powiązania' },
  { id: 'verify', label: 'Kontrola wyniku z treścią dokumentu' },
];

/**
 * Ekran postępu (F-06, stan "ładowanie"). Pokazuje prawdziwy etap pracy: pasek przesuwa się
 * o jedną część po zakończeniu każdego etapu, nie udaje procentów. Etap bieżący jest
 * ogłaszany czytnikom ekranu (aria-live).
 */
export function Progress({ fileName, step, detail, onCancel }: Props) {
  const currentIndex = STEPS.findIndex((item) => item.id === step);
  return (
    <main className="stage">
      <section className="panel" aria-labelledby="progress-title">
        <p className="mono">
          Etap {currentIndex + 1} z {STEPS.length}
        </p>
        <h1 id="progress-title">Analizuję dokument</h1>
        <p className="file">{fileName}</p>
        <div className="bar-track" aria-hidden="true">
          <div
            className="bar-fill"
            style={{ width: `${((currentIndex + 0.5) / STEPS.length) * 100}%` }}
          />
        </div>
        <ol className="steps">
          {STEPS.map((item, index) => {
            const state =
              index < currentIndex ? 'done' : index === currentIndex ? 'active' : 'todo';
            return (
              <li key={item.id} className={`step is-${state}`}>
                <b aria-hidden="true">{state === 'done' ? '✓' : index + 1}</b>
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
        <button type="button" className="textlink" onClick={onCancel}>
          Przerwij
        </button>
      </section>
    </main>
  );
}
