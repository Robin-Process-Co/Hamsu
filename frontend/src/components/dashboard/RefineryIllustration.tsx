/**
 * Original decorative refinery skyline for the welcome banner: flat outline shapes in the
 * Hamsu teal range, no raster assets. Hidden from assistive technology.
 */
export function RefineryIllustration({ className }: { className?: string }) {
  const rings = (x: number, y: number, w: number, n: number, gap: number) =>
    Array.from({ length: n }, (_, i) => <path key={i} d={`M${x - 3} ${y + i * gap}h${w + 6}`} />);
  return (
    <svg className={className} viewBox="0 0 420 150" aria-hidden="true" focusable="false" preserveAspectRatio="xMaxYMax meet">
      <circle cx="318" cy="46" r="20" fill="#f3c97a" opacity="0.55" />
      <path d="M0 122 L60 112 L118 118 L176 104 L240 114 L300 100 L360 110 L420 104 V150 H0 Z" fill="#165a69" opacity="0.55" />
      <g fill="#1f6f7c">
        <rect x="150" y="38" width="20" height="96" rx="10" />
        <rect x="186" y="58" width="16" height="76" rx="8" />
        <rect x="262" y="24" width="12" height="110" />
        <rect x="282" y="44" width="10" height="90" />
      </g>
      <g stroke="#7cc4bd" strokeWidth="2" strokeLinecap="round" fill="none">
        {rings(150, 54, 20, 5, 15)}
        {rings(186, 72, 16, 4, 15)}
        <path d="M160 38v-12M194 58v-10M268 24v-8" />
      </g>
      <g fill="#c9794f">
        <rect x="262" y="34" width="12" height="6" />
        <rect x="282" y="54" width="10" height="5" />
      </g>
      <g fill="#2b8a8c">
        <path d="M24 104a34 8 0 0 1 68 0v30H24Z" />
        <path d="M96 112a26 6 0 0 1 52 0v22H96Z" />
        <path d="M306 108a30 7 0 0 1 60 0v26h-60Z" />
        <path d="M370 116a22 5 0 0 1 44 0v18h-44Z" />
      </g>
      <g stroke="#a7dcd5" strokeWidth="1.5" fill="none" opacity="0.8">
        <path d="M24 116h68M96 122h52M306 120h60M370 126h44" />
      </g>
      <g stroke="#0b3a48" strokeWidth="3" fill="none" strokeLinejoin="round">
        <path d="M0 128h150M170 128h16M202 128h60M292 128h128" />
        <path d="M58 104V90h102M216 128V96h46" />
      </g>
      <rect x="0" y="134" width="420" height="16" fill="#0b3a48" />
    </svg>
  );
}
