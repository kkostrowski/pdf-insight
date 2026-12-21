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
    <section className="card error" role="alert" aria-labelledby="error-title">
      <h2 id="error-title">Nie udało się przeanalizować dokumentu</h2>
      <p>{message}</p>
      <div className="actions">
        {onRetry && (
          <button type="button" className="button primary" onClick={onRetry}>
            Spróbuj ponownie
          </button>
        )}
        <button type="button" className="button ghost" onClick={onReset}>
          Wybierz inny plik
        </button>
      </div>
    </section>
  );
}
