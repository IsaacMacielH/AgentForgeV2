// Iconos SVG en línea de 14 px (trazo `currentColor`) para las conversaciones y su chat.

const SVG = {
  width: 14,
  height: 14,
  viewBox: "0 0 14 14",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.4,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

export function IconArchive() {
  return (
    <svg {...SVG}>
      <rect x={1.5} y={2} width={11} height={3} rx={0.6} />
      <path d="M2.5 5v6a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5" />
      <line x1={5.5} y1={8} x2={8.5} y2={8} />
    </svg>
  );
}

export function IconPin() {
  return (
    <svg {...SVG}>
      <path d="M8.8 1.8 12.2 5.2 10.9 6.5 9.8 6.9 8.2 8.5 8.4 9.7 7.6 10.5 3.5 6.4 4.3 5.6 5.5 5.8 7.1 4.2 7.5 3.1z" />
      <line x1={5.6} y1={8.4} x2={2} y2={12} />
    </svg>
  );
}

export function IconPinOff() {
  return (
    <svg {...SVG}>
      <path d="M8.8 1.8 12.2 5.2 10.9 6.5 9.8 6.9 8.2 8.5 8.4 9.7 7.6 10.5 3.5 6.4 4.3 5.6 5.5 5.8 7.1 4.2 7.5 3.1z" />
      <line x1={5.6} y1={8.4} x2={2} y2={12} />
      <line x1={1.5} y1={1.5} x2={12.5} y2={12.5} />
    </svg>
  );
}

export function IconMore() {
  return (
    <svg {...SVG} fill="currentColor" stroke="none">
      <circle cx={7} cy={2.8} r={1.15} />
      <circle cx={7} cy={7} r={1.15} />
      <circle cx={7} cy={11.2} r={1.15} />
    </svg>
  );
}

export function IconEdit() {
  return (
    <svg {...SVG}>
      <path d="M2 12l.7-3L9.5 2.2a1 1 0 0 1 1.4 0l.9.9a1 1 0 0 1 0 1.4L5 11.3z" />
      <line x1={8.2} y1={3.5} x2={10.5} y2={5.8} />
    </svg>
  );
}

/** Un globo con un punto: «marcar como no leída». */
export function IconMarkUnread() {
  return (
    <svg {...SVG}>
      <path d="M7.8 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5H4.4V12l2.4-1.5h3.7A1.5 1.5 0 0 0 12 9V6.4" />
      <circle cx={11} cy={3} r={1.5} fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Un globo con una marca: «marcar como leída». */
export function IconMarkRead() {
  return (
    <svg {...SVG}>
      <path d="M12 6.5V3.5A1.5 1.5 0 0 0 10.5 2h-7A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5H4.4V12l2.4-1.5h3.7A1.5 1.5 0 0 0 12 9V8.4" />
      <polyline points="5,6 6.8,7.6 9.6,4.6" />
    </svg>
  );
}

export function IconCopy() {
  return (
    <svg {...SVG}>
      <rect x={4.5} y={4.5} width={7.5} height={7.5} rx={1.2} />
      <path d="M9.5 4.5V3.2A1.2 1.2 0 0 0 8.3 2H3.2A1.2 1.2 0 0 0 2 3.2v5.1a1.2 1.2 0 0 0 1.2 1.2h1.3" />
    </svg>
  );
}

export function IconSplit() {
  return (
    <svg {...SVG}>
      <rect x={1.8} y={2.2} width={10.4} height={9.6} rx={1.2} />
      <line x1={7} y1={2.2} x2={7} y2={11.8} />
    </svg>
  );
}

export function IconTrash() {
  return (
    <svg {...SVG}>
      <line x1={2} y1={3.8} x2={12} y2={3.8} />
      <path d="M5.2 3.8V2.4a.7.7 0 0 1 .7-.7h2.2a.7.7 0 0 1 .7.7v1.4" />
      <path d="M3.4 3.8l.6 7.6a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-7.6" />
    </svg>
  );
}

export function IconRestore() {
  return (
    <svg {...SVG}>
      <path d="M3.2 6.2H8.5a2.8 2.8 0 0 1 0 5.6H5.5" />
      <polyline points="5.4,3.4 2.6,6.2 5.4,9" />
    </svg>
  );
}

// Los del chat aceptan una clase: el chevron gira al desplegar.
type IconProps = { className?: string };

export function IconChevron({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <polyline points="5.5,3.5 9,7 5.5,10.5" />
    </svg>
  );
}

export function IconShield({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <path d="M7 1.8 11.5 3.5V7c0 2.6-1.9 4.6-4.5 5.3C4.4 11.6 2.5 9.6 2.5 7V3.5z" />
    </svg>
  );
}

export function IconFile({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <path d="M8 1.8H4a1 1 0 0 0-1 1v8.4a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.8z" />
      <polyline points="8,1.8 8,4.8 11,4.8" />
    </svg>
  );
}

export function IconFolder({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <path d="M1.8 4a1 1 0 0 1 1-1h2.6l1.2 1.4h4.6a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z" />
    </svg>
  );
}

export function IconArrowDown({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <line x1={7} y1={2.5} x2={7} y2={11.5} />
      <polyline points="3.5,8 7,11.5 10.5,8" />
    </svg>
  );
}

export function IconArrowUp({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <line x1={7} y1={11.5} x2={7} y2={2.5} />
      <polyline points="3.5,6 7,2.5 10.5,6" />
    </svg>
  );
}

export function IconCheck({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <polyline points="2.8,7.4 5.6,10 11.2,4" />
    </svg>
  );
}

export function IconPlus({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <line x1={7} y1={2.5} x2={7} y2={11.5} />
      <line x1={2.5} y1={7} x2={11.5} y2={7} />
    </svg>
  );
}

export function IconPaperclip({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <path d="M11.6 6.6 7 11.2a2.9 2.9 0 0 1-4.1-4.1l4.8-4.8a1.9 1.9 0 0 1 2.7 2.7L5.6 9.8a.9.9 0 0 1-1.3-1.3L8.6 4.2" />
    </svg>
  );
}

export function IconLock({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <rect x={3} y={6.2} width={8} height={5.8} rx={1.2} />
      <path d="M4.8 6.2V4.6a2.2 2.2 0 0 1 4.4 0v1.6" />
    </svg>
  );
}

export function IconDiff({ className }: IconProps) {
  return (
    <svg {...SVG} className={className}>
      <rect x={2.2} y={1.8} width={9.6} height={10.4} rx={1.2} />
      <line x1={7} y1={3.8} x2={7} y2={7.4} />
      <line x1={5.2} y1={5.6} x2={8.8} y2={5.6} />
      <line x1={5.2} y1={9.6} x2={8.8} y2={9.6} />
    </svg>
  );
}
