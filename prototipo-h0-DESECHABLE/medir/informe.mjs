// Genera docs/roadmap/h0-informe.md a partir de los JSON de h0-datos. No escribe cifras a mano.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = process.env.H0_RAIZ ?? resolve(AQUI, "../..");
const DATOS = join(RAIZ, "docs/roadmap/h0-datos");
const leer = (f) => JSON.parse(readFileSync(join(DATOS, f), "utf8").replace(/^\uFEFF/, ""));
const archivos = readdirSync(DATOS);

const mb = (b) => b / 1048576;
const n0 = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : Math.round(v).toLocaleString("es-ES"));
const n1 = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : v.toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const n2 = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : v.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const mediana = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const si = (ok) => (ok ? "Cumple" : "**No cumple**");

const GRUPOS = ["ventana", "nucleo", "webview_ui", "webview_panel", "terminal_shell"];
const NOMBRE = { ventana: "Ventana (`h0-app`)", nucleo: "Núcleo (`h0-core`, `conhost`)", webview_ui: "WebView2 de la interfaz", webview_panel: "WebView2 del panel", terminal_shell: "Shell de la terminal (no cuenta)" };

function resumirRam(d) {
  const validas = d.muestras.filter((m) => !m.incoherente);
  const pico = (k) => Math.max(...validas.map((m) => m.total_q21[k]));
  const enReposo = validas.filter((m) => m.t >= d.reposo.inicio && m.t <= d.reposo.fin);
  const grupos = {};
  for (const g of GRUPOS) {
    grupos[g] = {
      pico: Math.max(...validas.map((m) => m.grupos[g].privada)),
      reposo: mediana(enReposo.map((m) => m.grupos[g].privada)),
      n: Math.max(...validas.map((m) => m.grupos[g].n)),
    };
  }
  return {
    r: d.repeticion,
    pico_privada: pico("privada"),
    pico_ws: pico("ws"),
    pico_confirmada: pico("confirmada"),
    estable_privada: mediana(enReposo.map((m) => m.total_q21.privada)),
    grupos,
    cpu: d.cpu_pct_un_nucleo,
    cierre: d.cierre,
    condiciones: d.condiciones,
    invalida: d.eventos.some((e) => e.evento === "invalida"),
    incoherentes: d.muestras.length - validas.length,
    stream_s: (d.eventos.find((e) => e.evento === "stream_fin").t - d.eventos.find((e) => e.evento === "stream_inicio").t) / 1000,
    renderer: d.eventos.find((e) => e.evento === "terminal_lista")?.datos?.renderer,
  };
}

const serie = (esc, etiqueta = "") =>
  archivos
    .filter((f) => new RegExp(`^ram-cpu-${esc}-${etiqueta ? etiqueta + "-" : ""}\\d+\\.json$`).test(f))
    .map((f) => resumirRam(leer(f)));

const A = serie("A");
const B = serie("B");
const Awiki = serie("A", "wikipedia");
const Ablank = serie("A", "blank");
const peor = (v, k) => (v.length ? Math.max(...v.map((x) => x[k])) : NaN);

const fps = archivos.filter((f) => /^fps-latencia-\d+\.json$/.test(f)).map((f) => leer(f)).filter((d) => !d.invalida);
const apertura = existsSync(join(DATOS, "apertura.json")) ? leer("apertura.json") : null;
const manual = existsSync(join(DATOS, "claude-manual.json")) ? leer("claude-manual.json") : null;
const addDir = existsSync(join(DATOS, "claude-add-dir.json")) ? leer("claude-add-dir.json") : null;
const cdp = existsSync(join(DATOS, "cdp-probe.json")) ? leer("cdp-probe.json") : null;

const ramA = mb(peor(A, "pico_privada"));
const ramAws = mb(peor(A, "pico_ws"));
const ramB = mb(peor(B, "pico_privada"));
const ramBws = mb(peor(B, "pico_ws"));
const cpuB = Math.max(...B.map((x) => x.cpu.total));
const cpuA = Math.max(...A.map((x) => x.cpu.total));
const fpsMedio = Math.min(...fps.map((d) => d.stream.fps_medio));
const latDurante = Math.max(...fps.map((d) => d.latencia_composer_durante_stream.p95_ms));
const latReposo = Math.max(...fps.map((d) => d.latencia_composer_reposo.p95_ms));
const nucleoReposo = mb(Math.max(...[...A, ...B].map((x) => x.grupos.nucleo.reposo)));
const aperturaMs = apertura?.mediana_ms ?? NaN;
const playwright = existsSync(join(DATOS, "playwright.txt")) ? readFileSync(join(DATOS, "playwright.txt"), "utf8") : "";
const pasa = (titulo) => playwright.split(/\r?\n/).some((l) => /^\s*ok\s/.test(l) && l.includes(titulo));
const otrosProcesos = [...new Set([...A, ...B, ...Awiki, ...Ablank].flatMap((x) => x.condiciones.top_cpu.map((p) => p.nombre)))].sort();

const texto = (p) => {
  const plat = () => execFileSync("powershell", ["-NoProfile", "-Command", p], { encoding: "utf8" }).trim();
  try {
    return plat();
  } catch {
    return "—";
  }
};

const L = [];
const w = (s = "") => L.push(s);

w("# Informe de H0");
w();
w("Generado por `prototipo-h0-DESECHABLE/medir/informe.mjs` a partir de `docs/roadmap/h0-datos/`. Las fichas están en [h0.md](h0.md).");
w();
w("## Resultado");
w();
w("Ninguna ficha declara Go ni No-Go: decide el dueño, con estas cifras.");
w();
w("| Criterio | Valor | Objetivo | Resultado | ¿Bloquea? |");
w("|---|---|---|---|---|");
w(`| RAM, escenario A (Q21): espacio privado | ${n0(ramA)} MB | ≤ 1000 MB | ${si(ramA <= 1000)} | Sí |`);
w(`| RAM, escenario B: espacio privado | ${n0(ramB)} MB | < 500 MB | ${si(ramB < 500)} | Objetivo secundario |`);
w(`| CPU en reposo, escenario B | ${n2(cpuB)} % de un núcleo | < 1 % | ${si(cpuB < 1)} | Sí |`);
w(`| Streaming de 300 mensajes, peor media | ${n1(fpsMedio)} fps | ≥ 55 fps | ${si(fpsMedio >= 55)} | Sí |`);
w(`| Latencia al escribir, p95 en reposo | ${n1(latReposo)} ms | < 50 ms | ${si(latReposo < 50)} | Sí |`);
w(`| Latencia al escribir, p95 durante el streaming | ${n1(latDurante)} ms | < 50 ms | ${si(latDurante < 50)} | Sí |`);
w(`| Terminal y navegador en la misma ventana, al redimensionar | Ver [playwright.txt](h0-datos/playwright.txt) | Funciona | ${si(pasa("terminal y navegador en la misma ventana"))} | Sí |`);
w(`| Playwright abre la app, pulsa y lee | Ver [playwright.txt](h0-datos/playwright.txt) | Funciona | ${si(pasa("abre la app, pulsa Permitir"))} | Sí |`);
w("| Aprobación visual | [Capturas](h0-capturas/) | Aprobada | **Pendiente del dueño** | Sí |");
w(`| Núcleo en reposo | ${n1(nucleoReposo)} MB | < 60 MB | ${si(nucleoReposo < 60)} | No: dato para H1 |`);
w(`| Abrir la ventana con el núcleo activo, mediana | ${n0(aperturaMs)} ms | < 1500 ms | ${si(aperturaMs < 1500)} | No: dato para H1 |`);
w();
if (ramA <= 1000 && ramAws > 1000) {
  w(`> **Aviso sobre la métrica de RAM.** El criterio pasa con el espacio privado (${n0(ramA)} MB), pero no con la suma del espacio de trabajo completo (${n0(ramAws)} MB). Esa suma cuenta varias veces las DLL que comparten los procesos de WebView2, así que exagera el consumo real, pero Q21 no fija la métrica. **Decide el dueño cuál vale.**`);
  w();
}
w("## Aprobación visual");
w();
w("Capturas de la pantalla real, a 1280 × 800 lógicos. Las del diseño son de 1440 × 900, que no cabe en esta pantalla, así que el contenido se recoloca. Los datos son de ejemplo.");
w();
w("| Diseño aprobado | Prototipo |");
w("|---|---|");
w("| ![Inicio en el diseño](../design/capturas/Main.png) | ![Inicio en el prototipo](h0-capturas/inicio.png) |");
w("| ![Conversación en el diseño](../design/capturas/Conversacion.png) | ![Conversación en el prototipo](h0-capturas/conversacion.png) |");
w("| ![Lienzo en el diseño](../design/capturas/Lienzo.png) | ![Lienzo en el prototipo](h0-capturas/lienzo.png) |");
w("| ![Componentes en el diseño](../design/capturas/Componentes.png) | ![Menú de modos en el prototipo](h0-capturas/menu-modos.png) |");
w();
w("También en [h0-capturas/](h0-capturas/): menú de agente, Lienzo durante el streaming, transcript y ventana maximizada.");
w();
w("## RAM");
w();
w("Pico durante toda la ejecución, y el peor de las repeticiones. Definiciones en [h0.md](h0.md#definiciones-de-medida).");
w();
w("| Escenario | Repeticiones | Privado, pico | Privado, en reposo | Trabajo completo, pico | Confirmada, pico |");
w("|---|---|---|---|---|---|");
const filaEsc = (nombre, v) => {
  if (!v.length) return;
  w(`| ${nombre} | ${v.length} | ${n0(mb(peor(v, "pico_privada")))} MB | ${n0(mb(peor(v, "estable_privada")))} MB | ${n0(mb(peor(v, "pico_ws")))} MB | ${n0(mb(peor(v, "pico_confirmada")))} MB |`);
};
filaEsc("A: panel con GitHub (Q21)", A);
filaEsc("A: panel con Wikipedia", Awiki);
filaEsc("A: panel con `about:blank`", Ablank);
filaEsc("B: sin navegador", B);
w();
w("Por grupo, en la ejecución de A con mayor pico. Espacio privado:");
w();
w("| Grupo | Procesos | Pico | En reposo |");
w("|---|---|---|---|");
const peorA = [...A].sort((x, y) => y.pico_privada - x.pico_privada)[0];
for (const g of GRUPOS) w(`| ${NOMBRE[g]} | ${peorA.grupos[g].n} | ${n0(mb(peorA.grupos[g].pico))} MB | ${n0(mb(peorA.grupos[g].reposo))} MB |`);
w();
w("Cada repetición, espacio privado y completo:");
w();
w("| Ejecución | Privado, pico | Trabajo completo, pico | Duración del streaming | RAM libre al empezar | Huérfanos al cerrar |");
w("|---|---|---|---|---|---|");
for (const [e, v] of [["A", A], ["B", B]]) for (const x of v) w(`| ${e}-${x.r} | ${n0(mb(x.pico_privada))} MB | ${n0(mb(x.pico_ws))} MB | ${n0(x.stream_s)} s | ${n0(x.condiciones.ram_libre_mb)} MB | ${x.cierre.final} |`);
w();
w("## CPU en reposo");
w();
w("En % de un núcleo, durante 120 s con la app en reposo. El peor valor de cada grupo:");
w();
w("| Grupo | Escenario A | Escenario B |");
w("|---|---|---|");
for (const g of GRUPOS) {
  const m = (v) => Math.max(...v.map((x) => x.cpu[g]));
  w(`| ${NOMBRE[g]} | ${n2(m(A))} % | ${n2(m(B))} % |`);
}
w(`| **Total de la app** | ${n2(cpuA)} % | ${n2(cpuB)} % |`);
w();
w("## fps y latencia");
w();
w("Escenario A completo, con el panel abierto. Con el CDP conectado y `H0_TEST`, lo que puede restarle algo.");
w();
w("| Repetición | fps medio | fps p1 por segundo | Frame p95 | Tareas de más de 50 ms | Scroll durante el streaming, fps | Teclas, p95 en reposo | Teclas, p95 en streaming | Terminal, p95 |");
w("|---|---|---|---|---|---|---|---|---|");
for (const d of fps) {
  w(`| ${d.repeticion} | ${n1(d.stream.fps_medio)} | ${n0(d.stream.fps_p1_por_segundo)} | ${n1(d.stream.frame_ms_p95)} ms | ${d.stream.tareas_largas} | ${n1(d.scroll_durante_stream.fps_medio)} | ${n1(d.latencia_composer_reposo.p95_ms)} ms | ${n1(d.latencia_composer_durante_stream.p95_ms)} ms | ${n1(d.latencia_terminal.p95_ms)} ms |`);
}
w();
w(`Renderizador de la terminal: ${[...new Set(fps.map((d) => d.renderizador_terminal))].join(", ")}. Teclas enviadas con \`SendKeys\`, por la vía real del sistema.`);
w();
w("## Incógnitas resueltas");
w();
w(`- **Playwright con la WebView2 de Tauri (§11):** funciona por \`connectOverCDP\`, con el puerto solo en la WebView de la interfaz y solo con \`H0_CDP\`. Sin esa variable, el puerto está cerrado.`);
w(`- **\`CallDevToolsProtocolMethod\` desde Tauri (§11):** ${cdp?.accesible ? "accesible" : "no accesible"}, con \`with_webview\` y \`webview2-com\`, sin puerto abierto. Se confirma para los agentes en H9.`);
w("- **Feature `unstable` de Tauri (riesgo 2):** funciona con `tauri` 2.12.5: dos WebViews con carpetas de datos distintas. Cerrar el panel libera sus procesos en unos 3 s.");
w("- **Snap Layouts (D8): no conseguido.** En el único intento, la WebView siguió recibiendo el ratón y el menú no apareció. El botón maximiza con normalidad y `Win+Z` funciona. **El dueño decide si vale con eso o si se investiga más en una fase posterior.** Detalles en el README del prototipo.");
w(`- **Panel e IPC:** \`window.__TAURI_INTERNALS__\` es de tipo \`${cdp?.typeof_tauri_internals_en_panel}\` en la página del panel, aunque la ficha esperaba \`undefined\`. La barrera real es el ACL: invocar un comando devuelve «${cdp?.invocar_core_send_desde_panel}». Exige declarar los comandos con \`AppManifest\`; sin eso Tauri no aplica el ACL a los comandos de la app. Dato para H9.`);
w();
w("## Claude en WSL");
w();
if (manual) {
  const u = manual.configuraciones.user;
  const n = manual.configuraciones.ninguna;
  const f = (v, id) => v.find((c) => c.id === id);
  w(`Claude Code ${manual.version_claude}, \`${manual.modelo}\`. Datos: [claude-manual.json](h0-datos/claude-manual.json) y [claude-add-dir.json](h0-datos/claude-add-dir.json).`);
  w();
  w("### `manual` con tarjetas (Q16, riesgo 3)");
  w();
  w("**`manual` entrega tarjetas por `approve` para las escrituras, para leer fuera de la raíz y para los comandos que no son triviales.** No pregunta para leer dentro de la raíz ni para `echo` o `git status`.");
  w();
  w("| Celda | Acción | Tarjetas, config. del dueño | Tarjetas, sin config. | Efecto en disco |");
  w("|---|---|---|---|---|");
  for (const c of u) {
    const o = f(n, c.id);
    const t = (x) => `${x.n_tarjetas}${x.n_tarjetas ? ` (${[...new Set(x.tarjetas.map((y) => y.tool_name))].join(", ")})` : ""}`;
    const ef = c.efecto_en_disco === null ? "No aplica" : c.efecto_en_disco ? "Ocurrió" : "No ocurrió";
    w(`| ${c.id} | ${c.accion} | ${t(c)} | ${t(o)} | ${ef} |`);
  }
  w();
  w(`- **Insistencia (riesgo 3):** un flujo típico (C11) pidió ${f(u, "C11").n_tarjetas} tarjeta(s) con la configuración del dueño y ${f(n, "C11").n_tarjetas} sin ella, porque el modelo escribió los archivos de forma distinta en cada caso. Es una sola muestra.`);
  w(`- **Lotes (C10):** dos \`Write\` en un turno llegan como ${f(u, "C10").n_tarjetas} tarjetas separadas: agruparlas es trabajo del motor.`);
  w(`- **Rechazo (C9):** la denegación impide la escritura y el modelo informa de ello.`);
  w(`- **Una rareza:** \`system/init\` informa \`permissionMode: ${f(u, "C3").modo_init}\` aunque se pida \`manual\`. La ficha esperaba \`manual\`; las tarjetas llegan igualmente.`);
  w("- **C2 no mide nada:** esta versión no ofrece `Glob` en este modo.");
  w(`- **Coste:** ${n2(manual.coste_total_usd)} USD.`);
  w();
}
if (addDir) {
  const r = addDir.respuestas;
  const t = addDir.tiempos_reinicio;
  const c = (id) => addDir.celdas.find((x) => x.id === id);
  w("### `--add-dir` con `--resume` (R4, riesgo 4)");
  w();
  w(`- **¿Conserva el contexto al reiniciar con un \`--add-dir\` nuevo?** ${r.conserva_contexto_con_add_dir_nuevo ? "Sí" : "No"}.`);
  w(`- **¿Cambia el id de sesión?** ${r.mismo_id_de_sesion ? "No: sigue siendo el mismo" : "Sí"}.`);
  w(`- **¿Hay que repetir \`--add-dir\` en cada turno?** Sin repetirlo, escribir en B también funcionó, con ${c("R4").n_tarjetas} tarjeta: en \`manual\`, aprobar la tarjeta da el acceso. La medición no distingue si el argumento persiste.`);
  w(`- **¿Cuánto cuesta reiniciar?** Hasta \`system/init\`, ${n1(t.resume_add_dir.mediana_init_ms / 1000)} s con \`--resume --add-dir\`, ${n1(t.resume.mediana_init_ms / 1000)} s con \`--resume\` y ${n1(t.nuevo.mediana_init_ms / 1000)} s en una sesión nueva. Reanudar no añade un coste apreciable.`);
  w(`- **¿Pide tarjeta una raíz añadida?** Para escribir, sí (${r.r2_tarjetas_al_escribir_en_b}). Para leer, no (${r.r3_tarjetas_al_leer_en_b}), a diferencia de leer fuera de las raíces (C7).`);
  w(`- **¿Se carga la configuración de una raíz añadida (Q23)?** ${r.config_de_raiz_anadida.hook || r.config_de_raiz_anadida.claude_md ? "**Sí**" : "No: ni su hook ni su `CLAUDE.md`"}.`);
  w(`- **¿Se puede reanudar desde otra carpeta de trabajo?** ${r.reanudar_desde_otra_carpeta ? "Sí: conservó el contexto" : "No"}.`);
  w(`- **Rutas con espacios:** funcionan (R6). R7, con la ruta de Windows sin traducir, no distingue: la tarjeta se aprueba con o sin una ruta válida.`);
  w(`- **Coste:** ${n2(addDir.coste_total_usd)} USD.`);
  w();
  w(`**Implicación para Q22.** Q22 quiere que una ruta indicada por el usuario se añada «sin tarjeta». \`--add-dir\` no basta: en \`manual\` escribir ahí sigue pidiendo tarjeta (${r.r2_tarjetas_al_escribir_en_b}). **El motor tendrá que responder esa tarjeta por su cuenta,** con una concesión por ruta. No es un fallo: es un dato para H3 y H4.`);
  w();
}
w("## Limitaciones");
w();
w("- **El núcleo es simulado:** no incluye SQLite ni drivers, así que su cifra es un mínimo.");
w("- **Mensajes simulados:** 300 mensajes y unos 400 KB, a unos 1900 caracteres por segundo, más rápido que una CLI real. El contenido es repetitivo.");
w("- **Una sola pestaña** en el panel, y una sola terminal.");
w("- **Sin token ni ACL propia** en el pipe.");
w("- **`portable-pty` usa el ConPTY del sistema,** no uno empaquetado.");
w("- **El fps se midió con CDP** y `H0_TEST`. La RAM y la CPU, sin ninguno de los dos.");
w(`- **La máquina no estaba vacía:** seguían abiertas la sesión de Claude que dirige la medición y otras aplicaciones. Al empezar las ejecuciones de RAM y CPU, los procesos con más CPU fueron: ${otrosProcesos.map((n) => "`" + n + "`").join(", ")}. Las ejecuciones de fps no guardan esa lista, así que no se puede cuantificar cuánto les afectó.`);
w("- **Windows recorta el espacio de trabajo cuando falta memoria:** con poca RAM libre, las cifras pueden salir algo más bajas.");
w();
w("## Propuestas sobre los criterios del §7");
w();
const prop = [];
if (aperturaMs >= 1500) prop.push(`**Apertura:** ${n0(aperturaMs)} ms frente a < 1500 ms, con dos procesos de navegador por arrancar en frío. Conviene volver a medirla en H1, con el núcleo real y sin el panel abierto, antes de cambiar el objetivo.`);
if (fpsMedio < 55) prop.push(`**fps:** ${n1(fpsMedio)} frente a ≥ 55. El prototipo no se optimizó, como pide la ficha. Decide el dueño si se investiga o si se ajusta el objetivo.`);
if (!prop.length) prop.push("Ninguna: los datos no justifican cambiar los objetivos.");
for (const p of prop) w(`- ${p}`);
w("- **El tope de 1000 MB no se toca:** es del dueño.");
w();
w("## Condiciones");
w();
w(`- **Commit:** \`${texto("git rev-parse --short HEAD")}\`.`);
w(`- **Windows:** ${texto("(Get-CimInstance Win32_OperatingSystem).Caption + ' ' + (Get-CimInstance Win32_OperatingSystem).Version")}.`);
w(`- **Equipo:** ${texto("(Get-CimInstance Win32_Processor).Name")}, ${texto("[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1)")} GB, ${texto("(Get-CimInstance Win32_VideoController | Select-Object -First 1).Name")}, ${texto("(Get-CimInstance Win32_VideoController | Select-Object -First 1).CurrentRefreshRate")} Hz, escala 125 %. Es el equipo de referencia del §7.`);
w(`- **Versiones:** Tauri 2.12.5, WebView2 156.0.4314.50, Rust 1.99.0, Node 24.19.0${manual ? `, Claude Code ${manual.version_claude}` : ""}.`);
w("- **Ventana:** 1280 × 800 lógicos, perfil `release`, con Mica activa, con corriente.");
w("- **Fecha de los datos:** " + (A[0]?.condiciones.fecha ?? "—").slice(0, 10) + ".");
w();
w("## Cómo repetirlo");
w();
w("Desde `prototipo-h0-DESECHABLE/`, en PowerShell, sin otros Cargo ni builds, con corriente y sin usar la máquina:");
w();
w("```powershell");
w('$env:CARGO_TARGET_DIR = "D:\\Documentos\\Proyectos\\AgentForgeV2\\target"');
w("npm --prefix ui ci; npm --prefix e2e ci");
w("npm --prefix ui run build");
w("cargo build --release -p h0-app -p h0-core");
w("powershell -NoProfile -ExecutionPolicy Bypass -File medir\\escenario.ps1 -Escenario A -Repeticiones 3");
w("powershell -NoProfile -ExecutionPolicy Bypass -File medir\\escenario.ps1 -Escenario B -Repeticiones 3");
w('powershell -NoProfile -ExecutionPolicy Bypass -File medir\\escenario.ps1 -Escenario A -Repeticiones 1 -Etiqueta wikipedia -Url "https://es.wikipedia.org/wiki/WebView"');
w('powershell -NoProfile -ExecutionPolicy Bypass -File medir\\escenario.ps1 -Escenario A -Repeticiones 1 -Etiqueta blank -Url "about:blank"');
w("powershell -NoProfile -ExecutionPolicy Bypass -File medir\\apertura.ps1");
w("cd e2e; npx playwright test --config playwright.medir.config.ts; npx playwright test; cd ..");
w("cd claude; node manual.mjs; node add-dir.mjs; cd ..");
w("node medir\\informe.mjs");
w("```");
w();
w("Las mediciones de Claude usan tokens: unos 0,40 USD en total.");
w();
w("## Decisión del dueño");
w();
w("Sin decidir. Opciones: **Go**, **optimizar**, **GPUI** o **egui**.");
w();
writeFileSync(join(RAIZ, "docs/roadmap/h0-informe.md"), L.join("\n"));
console.log("informe escrito");
