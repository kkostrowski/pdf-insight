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

/** Lista ostatnich analiz zapisanych w tej przeglądarce (F-09) z możliwością wyczyszczenia. */
export function HistoryPanel({ items, onOpen, onClear }: Props) {
  return (
    <section className="card" aria-labelledby="history-title">
      <h2 id="history-title">Ostatnie analizy</h2>
      {items.length === 0 ? (
        <p className="muted">
          Historia jest pusta. Wyniki analiz zapisują się tylko w tej przeglądarce.
        </p>
      ) : (
        <>
          <ul className="history">
            {items.map((item) => (
              <li key={item.meta.analyzedAt}>
                <button type="button" className="history-item" onClick={() => onOpen(item)}>
                  <span className="file-name">{item.document.fileName}</span>
                  <span className="muted small">
                    {item.document.type} · {formatWhen(item.meta.analyzedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="button ghost" onClick={onClear}>
            Wyczyść historię
          </button>
        </>
      )}
    </section>
  );
}
