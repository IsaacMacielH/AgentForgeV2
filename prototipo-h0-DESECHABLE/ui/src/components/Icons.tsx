// Iconos copiados de los tableros de docs/design.
type P = { size?: number };

const svg = (size: number, box: number, sw: number, body: React.ReactNode) => (
  <svg width={size} height={size} viewBox={`0 0 ${box} ${box}`} fill="none" stroke="currentColor" strokeWidth={sw} aria-hidden="true">
    {body}
  </svg>
);

export const Plus = ({ size = 14 }: P) => svg(size, 14, 1.6, <path d="M7 2v10M2 7h10" />);
export const Search = ({ size = 14 }: P) => svg(size, 14, 1.4, <><circle cx="6" cy="6" r="4" /><path d="M9.2 9.2 12 12" /></>);
export const Folder = ({ size = 14 }: P) => svg(size, 14, 1.4, <path d="M1.5 3.5h4l1.2 1.5h5.8v6.5h-11z" />);
export const Sliders = ({ size = 14 }: P) => svg(size, 14, 1.4, <><path d="M2 4h6M11 4h1M2 10h1M6 10h6" /><circle cx="9.5" cy="4" r="1.5" /><circle cx="4.5" cy="10" r="1.5" /></>);
export const SidebarIcon = ({ size = 16 }: P) => svg(size, 16, 1.4, <><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M6 3v10" /></>);
export const Chevron = ({ size = 10 }: P) => svg(size, 10, 1.4, <path d="m2 3.5 3 3 3-3" />);
export const Shield = ({ size = 13 }: P) => svg(size, 14, 1.4, <path d="M7 1.5 12 3.5v3.8c0 2.8-2.1 4.4-5 5.2-2.9-.8-5-2.4-5-5.2V3.5z" />);
export const ArrowUp = ({ size = 14 }: P) => svg(size, 14, 1.7, <path d="M7 12V2M3 6l4-4 4 4" />);
export const Branch = ({ size = 12 }: P) => svg(size, 14, 1.4, <><circle cx="4" cy="3" r="1.5" /><circle cx="4" cy="11" r="1.5" /><circle cx="10.5" cy="5" r="1.5" /><path d="M4 4.5v5M10.5 6.5c0 2-2 2.5-6.5 3" /></>);
export const TerminalIcon = ({ size = 15 }: P) => svg(size, 16, 1.4, <path d="m3 4 4 4-4 4M8.5 12H13" />);
export const Globe = ({ size = 15 }: P) => svg(size, 16, 1.4, <><circle cx="8" cy="8" r="6" /><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" /></>);
export const DiffIcon = ({ size = 15 }: P) => svg(size, 16, 1.4, <><rect x="2.5" y="2.5" width="11" height="11" rx="2" /><path d="M8 5v4M6 7h4M6 11h4" /></>);
export const SessionIcon = ({ size = 15 }: P) => svg(size, 16, 1.4, <><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M10 3v10" /></>);
export const Minimize = () => svg(11, 11, 1, <path d="M1 5.5h9" />);
export const Maximize = () => svg(11, 11, 1, <rect x="1.5" y="1.5" width="8" height="8" />);
export const Close = ({ size = 11 }: P) => svg(size, 11, 1, <path d="m1.5 1.5 8 8M9.5 1.5l-8 8" />);
export const Back = () => svg(13, 14, 1.5, <path d="M11 7H3M7 3 3 7l4 4" />);
export const Reload = () => svg(13, 14, 1.4, <path d="M11.5 7a4.5 4.5 0 1 1-1.3-3.2M11.5 1.5v2.8H8.7" />);
export const Expand = () => svg(12, 14, 1.4, <path d="M2 5V2h3M12 9v3H9M9 2h3v3M5 12H2V9" />);
export const Check = () => svg(12, 14, 1.6, <path d="m3 7.5 2.8 2.8L11 4.5" />);

export function ProviderMark({ letter, color }: { letter: string; color: string }) {
  return (
    <span aria-hidden="true" className="flex size-4 flex-none items-center justify-center rounded text-[10px] font-semibold text-canvas" style={{ background: color }}>
      {letter}
    </span>
  );
}
