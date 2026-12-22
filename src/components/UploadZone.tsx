import { useRef, useState, type DragEvent } from 'react';
import { DocumentArt, UploadIcon } from './icons';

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
    <div
      className={dragging ? 'drop is-dragging' : 'drop'}
      onDragOver={(event) => {
        event.preventDefault(); // bez tego przeglądarka otworzyłaby plik zamiast go przekazać
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <DocumentArt />
      <h2 id="upload-title">Przeciągnij tutaj plik PDF</h2>
      <p className="limit">Jeden dokument · tylko PDF · do 10 MB</p>
      <button type="button" className="primary" onClick={() => input.current?.click()}>
        <UploadIcon />
        Wybierz plik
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
    </div>
  );
}
