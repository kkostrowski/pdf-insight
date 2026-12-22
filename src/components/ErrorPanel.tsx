interface Props {
  message: string;
  /** Funkcja ponowienia albo null, gdy ponawianie nie ma sensu (np. zły typ pliku). */
  onRetry: (() => void) | null;
  onReset: () => void;
}

/**
 * Ekran błędu (F-06): komunikat po polsku i przycisk ponowienia.
 * role="alert" sprawia, że czytnik ekranu odczyta komunikat od razu.
 */
export function ErrorPanel({ message, onRetry, onReset }: Props) {
  return (
    <main className="stage">
      <section className="panel error" role="alert" aria-labelledby="error-title">
        <p className="mono">Analiza przerwana</p>
        <h1 id="error-title">Nie udało się przeanalizować dokumentu</h1>
        <p>{message}</p>
        <div className="row-actions">
          {onRetry && (
            <button type="button" className="primary" onClick={onRetry}>
              Spróbuj ponownie
            </button>
          )}
          <button type="button" className="textlink" onClick={onReset}>
            Wybierz inny plik
          </button>
        </div>
      </section>
    </main>
  );
}
