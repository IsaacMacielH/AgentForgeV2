// AH-27: el análisis de la prueba de paridad, en funciones puras que se prueban con datos inventados
// (paridad-analisis.test.mjs). No arrancan nada ni gastan nada.

/** Las líneas que deben quedar en counter.txt: ant 1..10 y bee 1..10. */
export const ESPERADAS = [
  ...Array.from({ length: 10 }, (_, i) => `ant ${i + 1}`),
  ...Array.from({ length: 10 }, (_, i) => `bee ${i + 1}`),
];

/**
 * Los tramos de cada estado de una conversación a partir de muestras `{ ms, estado }` ordenadas.
 * Un tramo empieza en la primera muestra con ese estado y acaba en la primera muestra distinta (o
 * en la última, si el estado dura hasta el final). Solo se devuelven los de `running` y `queued`.
 */
export function tramos(muestras) {
  const salida = [];
  let actual = null;
  for (const m of muestras) {
    if (actual && actual.estado === m.estado) {
      actual.fin_ms = m.ms;
      continue;
    }
    if (actual) actual.fin_ms = m.ms;
    actual = null;
    if (m.estado === "running" || m.estado === "queued") {
      actual = { estado: m.estado, inicio_ms: m.ms, fin_ms: m.ms };
      salida.push(actual);
    }
  }
  return salida;
}

/** Los milisegundos en que se solapan dos listas de tramos (solo los `running`). */
export function solape(a, b) {
  let total = 0;
  for (const x of a.filter((t) => t.estado === "running")) {
    for (const y of b.filter((t) => t.estado === "running")) {
      total += Math.max(0, Math.min(x.fin_ms, y.fin_ms) - Math.max(x.inicio_ms, y.inicio_ms));
    }
  }
  return total;
}

/** Si alguna muestra de la conversación estuvo en cola. */
export const pasoPorCola = (muestras) => muestras.some((m) => m.estado === "queued");

/**
 * Qué líneas de counter.txt faltan, cuáles sobran y cuáles se repiten, respecto de las 20 esperadas.
 * Las líneas que no son de ant ni de bee (la inicial) no cuentan como sobra.
 */
export function analizaContador(texto) {
  const lineas = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  const cuenta = new Map();
  for (const l of lineas) cuenta.set(l, (cuenta.get(l) ?? 0) + 1);
  const faltan = ESPERADAS.filter((l) => !cuenta.has(l));
  const repetidas = [...cuenta].filter(([l, n]) => n > 1 && ESPERADAS.includes(l)).map(([l]) => l);
  const otras = lineas.filter((l) => !ESPERADAS.includes(l));
  const presentes = ESPERADAS.filter((l) => cuenta.has(l)).length;
  return { total_lineas: lineas.length, presentes, faltan, repetidas, otras, completo: faltan.length === 0 };
}

/**
 * Las llamadas `anthill add` de las herramientas del coordinador: nombre y workspace. Primero se
 * intenta leer la entrada como JSON; si va envuelta (por ejemplo en un `execute`), se busca cada
 * nombre con una ventana de texto alrededor. `herramientas` es la lista de `{ entrada }`.
 */
export function analizaAdds(herramientas, nombres = ["ant", "bee", "wasp", "moth"]) {
  const adds = {};
  const entradas = herramientas.map((h) => String(h.entrada ?? ""));
  for (const entrada of entradas) {
    try {
      const obj = JSON.parse(entrada);
      const args = obj.arguments ?? obj;
      if (args?.action === "add" && typeof args.name === "string") {
        adds[args.name] = { workspace: args.workspace ?? null, fuente: "json" };
      }
    } catch {
      // No es JSON: se busca por texto abajo.
    }
  }
  for (const nombre of nombres) {
    if (adds[nombre]) continue;
    for (const entrada of entradas) {
      const m = new RegExp(`name["']?\\s*[:=]\\s*["']${nombre}["']`).exec(entrada);
      if (!m) continue;
      // El objeto que rodea al nombre: de la llave anterior a la siguiente, sin pasar a otra llamada.
      const ini = entrada.lastIndexOf("{", m.index);
      const fin = entrada.indexOf("}", m.index);
      const ventana = entrada.slice(Math.max(0, ini), fin < 0 ? undefined : fin + 1);
      const ws = /workspace["']?\s*[:=]\s*["'](\w+)["']/.exec(ventana);
      adds[nombre] = { workspace: ws ? ws[1] : null, fuente: "texto", ventana };
      break;
    }
  }
  return adds;
}

/** Lo que cuelga de `git log --format=%H|%P|%an|%s` en commits: hash, padres, autor y asunto. */
export function parseLog(salida) {
  return salida
    .split(/\r?\n/)
    .filter((l) => l.includes("|"))
    .map((l) => {
      const [hash, padres, autor, ...resto] = l.split("|");
      return { hash, padres: padres.split(" ").filter(Boolean), autor, asunto: resto.join("|") };
    });
}

/** Las rutas de `git worktree list --porcelain`: `{ ruta, rama }` (rama sin `refs/heads/`). */
export function parseWorktrees(salida) {
  const lista = [];
  for (const bloque of salida.split(/\r?\n\r?\n/)) {
    const ruta = /^worktree (.+)$/m.exec(bloque)?.[1];
    if (!ruta) continue;
    lista.push({ ruta, rama: /^branch refs\/heads\/(.+)$/m.exec(bloque)?.[1] ?? null });
  }
  return lista;
}
