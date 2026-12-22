import type { Analysis } from '../../shared/schema';

interface Props {
  items: Analysis[];
  onOpen: (analysis: Analysis) => void;
  onClear: () => void;
}

/** Data i godzina analizy w polskim zapisie. */
function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

/**
 * Lista ostatnich analiz zapisanych w tej przeglądarce (F-09) z możliwością wyczyszczenia.
 * Zapisany jest sam wynik, bez pliku PDF, dlatego wynik z historii otwiera się bez podglądu
 * dokumentu.
 */
export function HistoryPanel({ items, onOpen, onClear }: Props) {
  return (
    <section className="history" aria-labelledby="history-title">
      <h2 id="history-title">Ostatnie analizy</h2>
      {items.length === 0 ? (
        <p className="muted">
          Historia jest pusta. Wyniki analiz zapisują się tylko w tej przeglądarce.
        </p>
      ) : (
        <>
          <ul>
            {items.map((item) => (
              <li key={item.meta.analyzedAt}>
                <button type="button" className="history-item" onClick={() => onOpen(item)}>
                  <b>{item.document.fileName}</b>
                  <span>
                    {item.document.type} · {formatWhen(item.meta.analyzedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="textlink" onClick={onClear}>
            Wyczyść historię
          </button>
        </>
      )}
    </section>
  );
}
