import { useRef, useState, type DragEvent } from 'react';

interface Props {
  onFile: (file: File) => void;
}

/**
 * Strefa wgrywania pliku (F-01): przeciągnij i upuść albo przycisk wyboru pliku.
 * Przycisk jest zwykłym <button>, więc działa z klawiatury (Tab, Enter, spacja)
 * i jest poprawnie czytany przez czytniki ekranu.
 */
export function UploadZone({ onFile }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  /** Obsługa upuszczenia pliku na strefę. */
  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) onFile(file);
  }

  return (
    <section aria-labelledby="upload-title">
      <div
        className={dragging ? 'dropzone is-dragging' : 'dropzone'}
        onDragOver={(event) => {
          event.preventDefault(); // bez tego przeglądarka otworzyłaby plik zamiast go przekazać
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <h2 id="upload-title">Przeciągnij dokument PDF</h2>
        <p className="muted">albo</p>
        <button type="button" className="button primary" onClick={() => input.current?.click()}>
          Wybierz PDF
        </button>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = ''; // pozwala wybrać ten sam plik ponownie
            if (file) onFile(file);
          }}
        />
        <p className="muted small">Tylko PDF, maksymalnie 10 MB.</p>
      </div>

      <div className="notice" role="note">
        <strong>Zanim wgrasz plik:</strong> obrazy stron i tekst dokumentu zostaną wysłane do usługi
        AI DeepSeek (rozpoznawanie obrazu i model językowy) za pośrednictwem serwera tej aplikacji.
        Serwer nie zapisuje treści dokumentu. Historia analiz jest przechowywana wyłącznie w tej
        przeglądarce i można ją wyczyścić. Nie wgrywaj dokumentów, których nie wolno Ci udostępniać.
      </div>
    </section>
  );
}
