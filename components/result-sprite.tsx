import type { MatchResultData } from "./result-screen";

const ink = "#081013";

const sprites = {
  win: (
    <>
      {/* Open handles, stepped bowl, stem and plinth share one silhouette. */}
      <path fill={ink} fillRule="evenodd" d="M5 3h22v3h4v10h-2v2h-5v2h-3v2h-3v3h3v1h3v5H8v-5h3v-1h3v-3h-3v-2H8v-2H3v-2H1V6h4z M4 9v5h2V9z M26 9v5h2V9z" />
      <path fill="#46bf8d" fillRule="evenodd" d="M3 8h5v8H3z M4 9v5h2V9z M24 8h5v8h-5z M26 9v5h2V9z" />
      <path fill="#67efb1" d="M7 5h18v10h-2v2h-2v2h-3v2h-1v5h3v1h2v2H10v-2h3v-1h2v-5h-1v-2h-3v-2H9v-2H7z" />
      <path fill="#afffd4" d="M7 5h18v1H9v6H7z M3 8h3v1H4v4H3z M10 27h3v1h-3z" />
      <path fill="#4bd698" d="M23 6h2v9h-2v2h-2v2h-3v2h-1v-3h3v-2h2v-2h1z M10 28h12v1H10z" />
      <path fill={ink} d="M15 9h2v2h3v1h-1v1h-1v2h1v2h-1v-1h-1v-1h-2v1h-1v1h-1v-2h1v-2h-1v-1h-1v-1h3z" />
    </>
  ),
  draw: (
    <>
      <path fill={ink} d="M4 2h24v6h-2v4h-2v2h-2v2h-3v1h3v2h2v2h2v4h2v6H4v-6h2v-4h2v-2h2v-2h3v-1h-3v-2H8v-2H6V8H4z" />
      <path fill="#ffba48" d="M6 4h20v3H6z M6 26h20v3H6z M11 11h10v2h-2v1h-2v2h-2v-2h-2v-1h-2z M16 18h1v2h-1z M15 21h2v1h1v2h2v1h2v1H10v-1h2v-1h2v-2h1z" />
      <path fill="#ffe6a4" d="M8 7h2v4H8z M10 11h2v2h-2z M12 13h2v2h-2z M14 15h1v2h-1z M17 15h1v2h-1z M18 13h2v2h-2z M20 11h2v2h-2z M22 7h2v4h-2z M12 18h2v2h-2z M10 20h2v2h-2z M8 22h2v4H8z M18 18h2v2h-2z M20 20h2v2h-2z M22 22h2v4h-2z" />
      <path fill="#ffd079" d="M6 4h12v1H6z M6 26h10v1H6z" />
      <path fill="#d99534" d="M6 6h20v1H6z M6 28h20v1H6z" />
    </>
  ),
  loss: (
    <>
      <path fill={ink} d="M4 2h24v13h-1v4h-2v3h-2v2h-2v2h-2v2h-2v2h-2v-2h-2v-2h-2v-2H9v-2H7v-3H5v-4H4z" />
      <path fill="#ff8187" d="M6 4h20v11h-1v4h-2v2h-2v2h-2v2h-2v2h-2v-2h-2v-2h-2v-2H9v-2H7v-4H6z" />
      <path fill="#cc5362" d="M24 5h2v10h-1v4h-2v2h-2v2h-2v2h-2v2h-2v-5h2v-2h2v-2h2v-3h2v-4h1z" />
      <path fill="#ffc0b7" d="M6 4h19v1H8v9H7v-3H6z" />
      <path fill={ink} d="M17 2h2v4h-2v3h-2v2h3v4h-2v3h-2v2h-1v-4h1v-3h2v-1h-3V8h2V5h2z" />
    </>
  ),
  cancelled: (
    <>
      <path fill={ink} d="M7 5h8v22H7z M17 5h8v22h-8z" />
      <path fill="#9aabbb" d="M9 7h4v18H9z M19 7h4v18h-4z" />
    </>
  ),
};

export function ResultSprite({ outcome }: { outcome: MatchResultData["outcome"] }) {
  return (
    <svg width="128" height="128" viewBox="0 0 32 32" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      {sprites[outcome]}
    </svg>
  );
}
