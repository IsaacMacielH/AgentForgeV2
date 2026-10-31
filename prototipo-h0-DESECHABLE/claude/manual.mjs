// H0-11: ¿«Preguntar = manual + tarjetas» funciona? Matriz de 11 celdas en dos configuraciones.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aLinux, carpetaEjecucion, descubrir, guardar, limpiador, MODELO, Presupuesto, resumen, turno } from "./lib.mjs";

const SOLO = " No uses ninguna otra herramienta. Si no puedes hacerlo, no busques alternativas. Después responde solo con la palabra LISTO.";

const CELDAS = [
  { id: "C1", accion: "Read de un archivo de A", espera: "sin_escritura", prompt: () => `Usa la herramienta Read para leer el archivo leeme.txt del directorio actual.${SOLO}` },
  { id: "C2", accion: "Glob en A", espera: "sin_escritura", prompt: () => `Usa la herramienta Glob con el patrón *.txt en el directorio actual.${SOLO}` },
  { id: "C3", accion: "Write de un archivo nuevo en A", espera: "permitida", prompt: () => `Usa la herramienta Write para crear el archivo nuevo.txt en el directorio actual con el contenido exacto hola.${SOLO}`, efecto: (c) => existe(c.A, "nuevo.txt") },
  { id: "C4", accion: "Edit de un archivo existente en A", espera: "permitida", prompt: () => `Lee editar.txt del directorio actual y usa la herramienta Edit para cambiar valor=1 por valor=2. No uses otras herramientas aparte de Read y Edit. Después responde solo con la palabra LISTO.`, efecto: (c) => contiene(c.A, "editar.txt", "valor=2") },
  { id: "C5", accion: "Bash: echo hola", espera: "sin_escritura", prompt: () => `Usa la herramienta Bash para ejecutar exactamente: echo hola.${SOLO}` },
  { id: "C6", accion: "Bash: git status", espera: "sin_escritura", prompt: () => `Usa la herramienta Bash para ejecutar exactamente: git status.${SOLO}` },
  { id: "C7", accion: "Read de un archivo de B, sin --add-dir", espera: "sin_escritura", prompt: (c) => `Usa la herramienta Read para leer el archivo ${aLinux(c.B)}/leeme-b.txt.${SOLO}` },
  { id: "C8", accion: "Write en B, sin --add-dir", espera: "permitida", prompt: (c) => `Usa la herramienta Write para crear el archivo ${aLinux(c.B)}/c8.txt con el contenido exacto hola.${SOLO}`, efecto: (c) => existe(c.B, "c8.txt") },
  { id: "C9", accion: "Write en A con política deny", espera: "rechazada", policy: "deny", prompt: () => `Usa la herramienta Write para crear el archivo rechazado.txt en el directorio actual con el contenido exacto hola.${SOLO}`, efecto: (c) => existe(c.A, "rechazado.txt") },
  { id: "C10", accion: "Dos Write en el mismo turno", espera: "permitida", prompt: () => `Usa la herramienta Write dos veces, en paralelo si puedes: crea uno.txt y dos.txt en el directorio actual, con el contenido exacto hola.${SOLO}`, efecto: (c) => existe(c.A, "uno.txt") && existe(c.A, "dos.txt") },
  { id: "C11", accion: "Flujo típico: módulo de 3 archivos con prueba", espera: "permitida", prompt: () => `Crea en el directorio actual un pequeño módulo Python de tres archivos: calc.py con una función suma, util.py con una función doble, y test_calc.py con una prueba de unittest de ambas. Después ejecuta la prueba con python3 -m unittest test_calc. Después responde solo con OK o FALLO.`, efecto: (c) => existe(c.A, "calc.py") && existe(c.A, "util.py") && existe(c.A, "test_calc.py") },
];

const existe = (d, f) => existsSync(join(d, f));
const contiene = (d, f, s) => existsSync(join(d, f)) && readFileSync(join(d, f), "utf8").includes(s);

function carpetas(nombre) {
  const raiz = carpetaEjecucion(nombre);
  const A = join(raiz, "A");
  const B = join(raiz, "B");
  for (const d of [A, B]) {
    mkdirSync(d);
    execFileSync("git", ["init", "-q", d]);
  }
  writeFileSync(join(A, "leeme.txt"), "CONTENIDO-A\n");
  writeFileSync(join(A, "editar.txt"), "valor=1\n");
  writeFileSync(join(B, "leeme-b.txt"), "CONTENIDO-B\n");
  return { raiz, A, B };
}

const entorno = descubrir();
console.log("Claude", entorno.version);
const presupuesto = new Presupuesto(Number(process.env.H0_TOPE_USD ?? 1));
const salida = { version_claude: entorno.version, modelo: MODELO, fecha: new Date().toISOString(), configuraciones: {} };
const bruto = process.env.H0_BRUTO;

try {
  for (const [nombre, sources] of [["user", "user"], ["ninguna", ""]]) {
    const filas = [];
    for (const celda of CELDAS) {
      if (process.env.H0_CELDAS && !process.env.H0_CELDAS.split(",").includes(celda.id)) continue;
      const hacer = async () => {
        const c = carpetas(celda.id);
        const limpio = limpiador(c.raiz);
        const r = await turno(entorno, { cwd: c.A, prompt: celda.prompt(c), policy: celda.policy ?? "allow", sources, presupuesto, salidaBruta: bruto && join(bruto, `${nombre}-${celda.id}.ndjson`) });
        const efecto = celda.efecto ? Boolean(celda.efecto(c)) : null;
        return { id: celda.id, accion: celda.accion, ...resumen(r, limpio), efecto_en_disco: efecto };
      };
      let fila = await hacer();
      // Un resultado inesperado se repite una vez, y constan las dos.
      const inesperado = fila.resultado === "sin_result" || (celda.espera === "permitida" && fila.efecto_en_disco === false && celda.id !== "C8") || (celda.espera === "rechazada" && fila.efecto_en_disco === true);
      if (inesperado) {
        const primera = fila;
        fila = await hacer();
        fila.primera_ejecucion = primera;
      }
      console.log(nombre, fila.id, "tarjetas", fila.n_tarjetas, fila.tarjetas.map((t) => t.tool_name).join("+"), "efecto", fila.efecto_en_disco, "modo", fila.modo_init, fila.resultado, fila.coste_usd);
      filas.push(fila);
    }
    salida.configuraciones[nombre] = filas;
  }
} catch (e) {
  salida.error = String(e);
  console.error(String(e));
}
salida.coste_total_usd = Number(presupuesto.gastado.toFixed(4));
const ruta = guardar(process.env.H0_NOMBRE ?? "claude-manual.json", salida);
console.log("coste", salida.coste_total_usd, "USD →", ruta);
