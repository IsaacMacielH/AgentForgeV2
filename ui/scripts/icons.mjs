// Genera ui/src/icons/index.tsx con los SVG oficiales de Material Symbols (Apache 2.0).
// Variante: Rounded, peso 300, tamaño óptico 24 (docs/antigravity-reference/icons.md). Se toman de
// google/material-design-icons en un commit fijo, así que el resultado no cambia entre ejecuciones.
// Uso: node ui/scripts/icons.mjs   (necesita red; el resultado se confirma en el repositorio)
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const COMMIT = "10ecc14790612ca8fd164e3f4ffe9c16fc50d5b7";
const VARIANT = { style: "materialsymbolsrounded", file: "wght300_24px" };
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../src/icons");

/**
 * Componente → símbolo. Los chevrones son de 14 px; el resto, de 16 (tokens.md, 9). Un tercer valor
 * `true` pide la variante rellena (marca de favorito, parar).
 */
const ICONS = {
  Plus: "add",
  Archive: "archive",
  Restore: "unarchive",
  Pin: "keep",
  PinOff: "keep_off",
  More: "more_horiz",
  MoreVert: "more_vert",
  Edit: "edit",
  MarkUnread: "mark_chat_unread",
  MarkRead: "mark_chat_read",
  Copy: "content_copy",
  Split: "splitscreen_right",
  Trash: "delete",
  Chevron: ["chevron_right", 14],
  ChevronDown: ["keyboard_arrow_down", 14],
  Shield: "shield",
  File: "draft",
  Folder: "folder",
  FolderOpen: "folder_open",
  FolderPlus: "create_new_folder",
  ArrowDown: "arrow_downward",
  ArrowUp: "arrow_upward",
  ArrowBack: "arrow_back",
  ArrowForward: "arrow_forward",
  Check: "check",
  Paperclip: "attach_file",
  Lock: "lock",
  Diff: "difference",
  SideNavigation: "side_navigation",
  Search: "search",
  Filter: "filter_list",
  Settings: "settings",
  Terminal: "terminal",
  Language: "language",
  OpenInNew: "open_in_new",
  Command: "keyboard_command_key",
  Close: "close",
  Inbox: "inbox",
  ChevronUp: ["keyboard_arrow_up", 14],
  Mic: "mic",
  Computer: "computer",
  Visibility: "visibility",
  LockOpen: "lock_open",
  EditNote: "edit_note",
  Stop: ["stop", 16, true],
  Star: "star",
  StarFilled: ["star", 16, true],
  Refresh: "refresh",
  Sync: "sync",
  Remove: "remove",
  Phone: "smartphone",
  Undo: "undo",
  Group: "group",
  Hub: "hub",
  Palette: "palette",
  Tune: "tune",
  Notifications: "notifications",
  Info: "info",
  Warning: "warning",
  Person: "person",
  Keyboard: "keyboard",
  Fullscreen: "fullscreen",
  Download: "download",
  Screenshot: "screenshot_region",
  Description: "description",
  Code: "code",
  Badge: "badge",
  Bolt: "bolt",
  Target: "target",
  Notes: "sticky_note_2",
  Branch: "account_tree",
  AdsClick: "ads_click",
  Schedule: "schedule",
  Commit: "commit",
  ForkRight: "fork_right",
  VolumeUp: "volume_up",
  Route: "route",
  School: "school",
  Anthill: "hive",
  Play: "play_arrow",
  Pause: "pause",
  SkipPrevious: "skip_previous",
  ChevronLeft: ["chevron_left", 14],
};

const base = `https://raw.githubusercontent.com/google/material-design-icons/${COMMIT}`;
const lines = [];
for (const [name, entry] of Object.entries(ICONS)) {
  const [symbol, size, filled] = Array.isArray(entry) ? entry : [entry, 16, false];
  const file = filled ? VARIANT.file.replace("_24px", "fill1_24px") : VARIANT.file;
  const url = `${base}/symbols/web/${symbol}/${VARIANT.style}/${symbol}_${file}.svg`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${symbol}: ${response.status} ${url}`);
  const svg = await response.text();
  if (!svg.includes('viewBox="0 -960 960 960"')) throw new Error(`${symbol}: rejilla inesperada`);
  const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
  if (paths.length !== 1) throw new Error(`${symbol}: ${paths.length} trazados`);
  lines.push(`/** \`${symbol}\`${filled ? ", relleno" : ""} */\nexport const Icon${name} = icon("${paths[0]}"${size === 16 ? "" : `, ${size}`});`);
}

const license = await fetch(`${base}/LICENSE`);
if (!license.ok) throw new Error("sin LICENSE");
writeFileSync(join(OUT, "LICENSE"), await license.text());

writeFileSync(
  join(OUT, "index.tsx"),
  `// Generado por ui/scripts/icons.mjs: no se edita a mano.
// Material Symbols Rounded, peso 300, tamaño óptico 24, de google/material-design-icons@${COMMIT.slice(0, 7)}.
// Licencia Apache 2.0 (LICENSE en esta carpeta).
import type { SVGProps } from "react";

export type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function icon(d: string, base = 16) {
  return function Icon({ size = base, ...props }: IconProps) {
    return (
      <svg width={size} height={size} viewBox="0 -960 960 960" fill="currentColor" aria-hidden {...props}>
        <path d={d} />
      </svg>
    );
  };
}

${lines.join("\n\n")}
`,
);
console.log(`${lines.length} iconos`);
