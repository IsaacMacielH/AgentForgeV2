// Los miembros de un hormiguero en la interfaz (AH-12): si el enjambre espera al usuario, en qué
// sección va cada uno, su etiqueta de estado y el buscador. Lógica pura, sin React: la pinta la
// pestaña Miembros del panel de Anthill (AnthillMiembros.tsx). Desde AH-17, cada worker lleva a sus
// ayudantes debajo, sangrados.
import type { Hormiguero } from "./generated/Hormiguero";
import type { Miembro } from "./generated/Miembro";
import type { PostTablero } from "./generated/PostTablero";
import type { Thread } from "./store";

/** Si el hormiguero espera al usuario: no terminó, el coordinador leyó todo y nadie trabaja. */
export function needsYou(h: Hormiguero): boolean {
  if (h.terminado) return false;
  const coordinador = h.miembros.find((miembro) => miembro.papel === "coordinador");
  if (!coordinador || coordinador.estado !== "esperando") return false;
  if (coordinador.leido_hasta !== h.cabeza) return false;
  // Un worker en cola (AH-26) va a empezar solo: cuenta como uno que trabaja.
  return !h.miembros.some(
    (miembro) =>
      miembro.papel === "worker" && (miembro.estado === "trabajando" || miembro.estado === "en_cola"),
  );
}

/** Una fila de sección: un worker y, debajo, sus ayudantes (AH-17). */
export type MemberEntry = { miembro: Miembro; ayudantes: Miembro[] };

/** Las secciones de la pestaña: el coordinador aparte y los workers repartidos en cuatro listas. */
export type Sections = {
  coordinator: Miembro;
  active: MemberEntry[];
  standingBy: MemberEntry[];
  team: MemberEntry[];
  retired: Miembro[];
};

/** El coordinador: un hormiguero siempre nace con él, el primero en darse de alta. */
function coordinatorOf(h: Hormiguero): Miembro {
  return h.miembros.find((miembro) => miembro.papel === "coordinador") ?? h.miembros[0];
}

/** De la A a la Z: dentro de cada sección, por orden alfabético. */
function byName(a: Miembro, b: Miembro): number {
  return a.nombre.localeCompare(b.nombre, "es");
}

/**
 * Cada miembro en su sitio. El monitor no sale en ninguna; los eliminados van a `retired`; terminado
 * el hormiguero, los vivos descansan juntos en `team`; si no, los `trabajando` y, debajo, los
 * `en_cola` (AH-26) en `active` y los `esperando` y `detenido` en `standingBy`. Los ayudantes (AH-17) van siempre bajo su worker,
 * sangrados, aunque su estado sea otro: de quién son importa más que en qué estado están, y su
 * punto y su etiqueta siguen contando lo suyo. Solo si su worker se retiró quedan sueltos, en la
 * sección de su propio estado, para que nadie vivo se esconda en la lista plegada.
 */
export function sections(h: Hormiguero): Sections {
  const workers = h.miembros.filter((miembro) => miembro.papel === "worker");
  const retired = workers.filter((miembro) => miembro.eliminado).sort(byName);
  const vivos = workers.filter((miembro) => !miembro.eliminado);
  // Fila propia: quien lo añadió el coordinador y quien quedó sin su worker.
  const vaArriba = (m: Miembro): boolean =>
    m.anadido_por === "coordinator" || !vivos.some((v) => v.nombre === m.anadido_por);
  const arriba = vivos.filter(vaArriba).sort(byName);
  const colgados = vivos.filter((m) => !vaArriba(m));
  const entry = (m: Miembro): MemberEntry => ({
    miembro: m,
    ayudantes: colgados.filter((a) => a.anadido_por === m.nombre).sort(byName),
  });
  if (h.terminado) {
    return {
      coordinator: coordinatorOf(h),
      active: [],
      standingBy: [],
      team: arriba.map(entry),
      retired,
    };
  }
  return {
    coordinator: coordinatorOf(h),
    active: [
      ...arriba.filter((m) => m.estado === "trabajando"),
      ...arriba.filter((m) => m.estado === "en_cola"),
    ].map(entry),
    standingBy: arriba
      .filter((m) => m.estado === "esperando" || m.estado === "detenido")
      .map(entry),
    team: [],
    retired,
  };
}

/** Cuántos hay en unas entradas: cada worker y sus ayudantes. */
export function entryCount(list: MemberEntry[]): number {
  return list.reduce((total, entry) => total + 1 + entry.ayudantes.length, 0);
}

/** Qué dice de cada estado, con su forma de despertar si está esperando. */
export function stateLabel(m: Miembro): string {
  switch (m.estado) {
    case "trabajando":
      return "Trabajando";
    case "en_cola":
      return "En cola: espera a que se libere su carpeta";
    case "esperando":
      return m.despertar === "menciones" ? "Espera a que lo nombren" : "Espera cualquier mensaje";
    case "detenido":
      return "Detenido: un mensaje que lo nombre lo reanuda";
    case "eliminado":
      return "Retirado";
  }
}

/** Los canales de un miembro, como se pintan: `#ui · #core`, o null si no tiene. */
export function channelsLabel(m: Miembro): string | null {
  if (m.canales.length === 0) return null;
  return m.canales.map((canal) => `#${canal}`).join(" · ");
}

/** Los miembros vivos que no son el monitor ni el narrador: el número de la pestaña. */
export function liveCount(h: Hormiguero): number {
  return h.miembros.filter(
    (miembro) => !miembro.eliminado && miembro.papel !== "monitor" && miembro.papel !== "narrador",
  ).length;
}

/** Dos textos que se parecen: sin mayúsculas ni acentos. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Los miembros cuyo nombre casa con lo buscado, sin mayúsculas ni acentos. */
export function searchMembers(list: Miembro[], query: string): Miembro[] {
  const buscado = normalize(query.trim());
  if (buscado === "") return list;
  return list.filter((miembro) => normalize(miembro.nombre).includes(buscado));
}

/**
 * Las entradas cuyo worker o alguno de sus ayudantes casa con lo buscado: el grupo se pinta entero,
 * para no enseñar a un ayudante sin su worker (AH-17).
 */
export function searchEntries(list: MemberEntry[], query: string): MemberEntry[] {
  return list.filter(
    (entry) => searchMembers([entry.miembro, ...entry.ayudantes], query).length > 0,
  );
}

/** El último mensaje de ese autor, o nada si no publicó o el tablero no está cargado. */
export function lastPostOf(posts: PostTablero[], autor: string): PostTablero | null {
  return posts.findLast((post) => post.autor === autor) ?? null;
}

/** El encargo de un miembro: su mensaje del tablero sin el «@nombre » inicial. Sin él, nada. */
export function briefOf(posts: PostTablero[], m: Miembro): string | null {
  if (m.encargo === null) return null;
  const post = posts.find((candidate) => candidate.seq === m.encargo);
  if (!post) return null;
  const marca = `@${m.nombre} `;
  return post.texto.startsWith(marca) ? post.texto.slice(marca.length) : post.texto;
}

/** Lo que hace ahora un miembro en marcha: su última llamada a herramienta sin acabar. */
export function doingNow(thread: Thread | undefined): string | null {
  if (!thread) return null;
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const partes = thread.messages[i].partes;
    for (let j = partes.length - 1; j >= 0; j--) {
      const part = partes[j];
      if (part.tipo === "tool_call" && part.ok === null) return part.titulo;
    }
  }
  return null;
}
