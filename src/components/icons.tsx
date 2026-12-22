// Ikony i rysunek ekranu początkowego jako SVG w kodzie: nie trzeba pobierać żadnych plików.
// Wszystkie są ozdobą (aria-hidden), znaczenie niesie zawsze tekst obok.

const stroke = { fill: 'none', stroke: 'currentColor', strokeLinejoin: 'round' } as const;

/** Znak aplikacji: kartka z linią skanowania. */
export function LogoIcon() {
  return (
    <svg viewBox="0 0 32 32" strokeWidth="2.1" aria-hidden="true" {...stroke}>
      <path d="M5 13V4h15l6 6v3m0 7v8H5v-8M19 4v7h7M1 16.5h30M10 22h10" />
    </svg>
  );
}

/** Zegar ze strzałką: historia analiz. */
export function HistoryIcon() {
  return (
    <svg viewBox="0 0 24 24" strokeWidth="1.7" aria-hidden="true" {...stroke}>
      <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 6v6l4 2" />
    </svg>
  );
}

/** Strzałka w górę z tacką: wgrywanie pliku. */
export function UploadIcon() {
  return (
    <svg viewBox="0 0 24 24" strokeWidth="1.8" aria-hidden="true" {...stroke}>
      <path d="M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5" />
    </svg>
  );
}

/** Kłódka przy informacji o prywatności. */
export function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" strokeWidth="1.8" aria-hidden="true" {...stroke}>
      <path d="M6 10V7a6 6 0 0 1 12 0v3M4 10h16v11H4zM12 14v4" />
    </svg>
  );
}

/** Trzy małe ikony przy cechach aplikacji na ekranie początkowym. */
export function FeatureIcon({ kind }: { kind: 'summary' | 'links' | 'json' }) {
  const paths = {
    summary: 'M3 5h18M3 12h15M3 19h10',
    links: 'M3 4h6v6H3zM15 14h6v6h-6zM9 7h8v7M6 10v7h9',
    json: 'M8 3H5v7l-2 2 2 2v7h3m8-18h3v7l2 2-2 2v7h-3',
  };
  return (
    <svg viewBox="0 0 24 24" strokeWidth="1.8" aria-hidden="true" {...stroke}>
      <path d={paths[kind]} />
    </svg>
  );
}

/** Rysunek w strefie wgrywania: dokument z zaznaczonym wierszem i znakiem potwierdzenia. */
export function DocumentArt() {
  return (
    <svg className="art" viewBox="0 0 170 135" fill="none" aria-hidden="true">
      <ellipse cx="85" cy="122" rx="60" ry="7" fill="#e7f2f4" />
      <g transform="rotate(-13 84 78)">
        <rect x="38" y="12" width="79" height="103" rx="6" fill="#a2e8d2" stroke="#52bca5" />
      </g>
      <g transform="rotate(10 86 82)">
        <rect x="51" y="12" width="83" height="102" rx="6" fill="#c7d9ee" stroke="#648db2" />
      </g>
      <path
        d="M56 6H103L124 27V111Q124 117 118 117H56Q50 117 50 111V12Q50 6 56 6Z"
        fill="#fff"
        stroke="#204663"
        strokeWidth="2"
      />
      <path d="M103 6V27H124" stroke="#204663" strokeWidth="2" fill="#ecf1f8" />
      <rect x="62" y="23" width="31" height="6" rx="2" fill="#112e4c" />
      <path
        d="M62 43H111M62 52H100M62 83H109M62 92H90"
        stroke="#90a5ba"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <rect x="61" y="59" width="47" height="13" fill="#8ce2c4" />
      <path d="M27 67H144" stroke="#039374" strokeWidth="2" />
      <circle cx="27" cy="67" r="3" fill="#039374" />
      <circle cx="144" cy="67" r="3" fill="#039374" />
      <circle cx="126" cy="101" r="18" fill="#133655" stroke="white" strokeWidth="4" />
      <path
        d="M118 102l6 5 10-12"
        stroke="#74e4c0"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
