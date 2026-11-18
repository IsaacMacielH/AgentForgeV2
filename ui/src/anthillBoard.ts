// El tablero de un hormiguero en la interfaz (AH-11): mezclar, filtrar, agrupar y trocear sus mensajes.
// Lógica pura, sin React: la usan la reducción del estado (`store.ts`) y el panel con su pestaña Tablero.
import type { PostTablero } from "./generated/PostTablero";

/** Cuánto dura seguido un grupo de mensajes del mismo autor (01-referencia, apartado 8). */
export const GROUP_MS = 10 * 60_000;

/**
 * Si un carácter puede formar parte de un nombre. Igual que `is_name_char` del núcleo (fase 3):
 * letras ASCII, cifras, `-` y `_`.
 */
export function isNameChar(c: string): boolean {
  return /[a-z0-9_-]/i.test(c);
}

/** Dos textos que se parecen: sin mayúsculas ni acentos. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Mezcla dos tandas de mensajes: sin repetir `seq` y ordenadas por él. La copia que ya estaba gana. */
export function mergePosts(have: PostTablero[], more: PostTablero[]): PostTablero[] {
  const bySeq = new Map<number, PostTablero>();
  for (const post of have) bySeq.set(post.seq, post);
  for (const post of more) {
    if (!bySeq.has(post.seq)) bySeq.set(post.seq, post);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** Si falta algún `seq` entre el primero y el último. */
export function hasGap(posts: PostTablero[]): boolean {
  for (let i = 1; i < posts.length; i++) {
    if (posts[i].seq !== posts[i - 1].seq + 1) return true;
  }
  return false;
}

/** A quién va un mensaje: todos, o los que nombra. */
export function recipients(post: PostTablero): string[] {
  return post.todos ? ["all"] : post.menciones;
}

/**
 * A quién se dirige un mensaje en el tablero. Los encargos nacen sin menciones (el plan publica el
 * encargo antes de dar de alta al worker): su destinatario es quien nombra su propio texto.
 */
export function addressedTo(post: PostTablero, names: string[]): string[] {
  const direct = recipients(post);
  if (direct.length > 0 || post.tipo !== "encargo") return direct;
  const out: string[] = [];
  for (const piece of pieces(post.texto, names, 0)) {
    if (piece.kind === "mention" && !out.includes(piece.name)) out.push(piece.name);
  }
  return out;
}

/** Un grupo: mensajes seguidos del mismo autor, a menos de diez minutos el uno del otro. */
export type Group = { autor: string; posts: PostTablero[] };

/** Agrupa los mensajes por autor: seguidos en el tiempo, o grupo nuevo. */
export function groupPosts(posts: PostTablero[]): Group[] {
  const groups: Group[] = [];
  for (const post of posts) {
    const last = groups.at(-1);
    const latest = last?.posts.at(-1);
    if (last && latest && last.autor === post.autor && post.ms - latest.ms <= GROUP_MS) {
      last.posts.push(post);
    } else {
      groups.push({ autor: post.autor, posts: [post] });
    }
  }
  return groups;
}

/** Qué se está buscando y qué no se quiere ver. */
export type Filter = { query: string; from: string | null; to: string | null; hidden: string[] };

/**
 * Los mensajes que se ven. `query` busca en el texto y en el autor, sin mayúsculas ni acentos; `to`
 * casa si el mensaje nombra a ese miembro o a todos; `hidden` son autores que no se muestran.
 */
export function filterPosts(posts: PostTablero[], filter: Filter): PostTablero[] {
  const query = normalize(filter.query.trim());
  return posts.filter((post) => {
    if (filter.from !== null && post.autor !== filter.from) return false;
    if (filter.to !== null && !post.todos && !post.menciones.includes(filter.to)) return false;
    if (filter.hidden.includes(post.autor)) return false;
    if (query !== "" && !normalize(post.texto).includes(query) && !normalize(post.autor).includes(query)) {
      return false;
    }
    return true;
  });
}

/** El canal de un mensaje: `main` si no tiene. */
export function canalOf(post: PostTablero): string {
  return post.canal ?? "main";
}

/** Los mensajes de un canal: `null` es «todo», `main` los de `main`. */
export function postsOfCanal(posts: PostTablero[], canal: string | null): PostTablero[] {
  if (canal === null) return posts;
  return posts.filter((post) => canalOf(post) === canal);
}

/** Un trozo de texto: prosa, un `#seq` de este tablero, o una mención. */
export type Piece = { kind: "text"; text: string } | { kind: "seq"; seq: number } | { kind: "mention"; name: string };

/** Si `name` es `candidato-<número>`: un miembro de un grupo numerado. */
function isGroupMember(name: string, candidate: string): boolean {
  const rest = name.toLowerCase().slice(candidate.length);
  if (!rest.startsWith("-")) return false;
  const digits = rest.slice(1);
  return digits !== "" && /^\d+$/.test(digits);
}

/** A quién nombra un candidato: igual que `mentions` del núcleo; un nombre exacto gana al grupo. */
function namedBy(candidate: string, names: string[]): string[] {
  if (candidate === "all") return ["all"];
  const exact = names.find((name) => name.toLowerCase() === candidate);
  if (exact !== undefined) return [exact];
  return names.filter((name) => isGroupMember(name, candidate));
}

/**
 * Trocea un texto en lo que se pinta: prosa, `#seq` (solo si está en este tablero y va al principio de
 * una palabra) y menciones con la misma regla que `board::mentions` del núcleo (fase 3), `@all`
 * incluido. Las menciones de un grupo numerado van seguidas y comparten la misma «@base» del texto.
 */
export function pieces(text: string, names: string[], head: number): Piece[] {
  const out: Piece[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer !== "") {
      out.push({ kind: "text", text: buffer });
      buffer = "";
    }
  };
  const wordStart = (i: number) => i === 0 || !isNameChar(text[i - 1]);
  for (let i = 0; i < text.length; ) {
    if (text[i] === "@" && wordStart(i)) {
      let end = i + 1;
      while (end < text.length && isNameChar(text[end])) end += 1;
      if (end > i + 1) {
        const named = namedBy(text.slice(i + 1, end).toLowerCase(), names);
        if (named.length > 0) {
          flush();
          for (const name of named) out.push({ kind: "mention", name });
          i = end;
          continue;
        }
      }
    }
    if (text[i] === "#" && wordStart(i)) {
      let end = i + 1;
      while (end < text.length && text[end] >= "0" && text[end] <= "9") end += 1;
      const seq = Number(text.slice(i + 1, end));
      if (end > i + 1 && seq >= 1 && seq <= head) {
        flush();
        out.push({ kind: "seq", seq });
        i = end;
        continue;
      }
    }
    buffer += text[i];
    i += 1;
  }
  flush();
  return out;
}

/** El primer mensaje sin leer: el `seq` del primero posterior a `leidoHasta` cuyo autor no es `me`. */
export function firstUnread(posts: PostTablero[], leidoHasta: number, me: string): number | null {
  for (const post of posts) {
    if (post.seq > leidoHasta && post.autor !== me) return post.seq;
  }
  return null;
}

/** Cuántos mensajes publicó cada autor. */
export function postCounts(posts: PostTablero[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const post of posts) counts[post.autor] = (counts[post.autor] ?? 0) + 1;
  return counts;
}
