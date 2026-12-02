# AgentForge V2: instrucciones para agentes

Entorno de escritorio en Windows que orquesta las CLIs Claude Code, Codex, OpenCode y Agy. Núcleo en Rust e interfaz con Tauri 2, WebView2 y React. `AGENTS.md` y `CLAUDE.md` tienen el mismo contenido: si cambias uno, cambia el otro.

**Estado:** H4 a H9 cerrados y aprobados por el dueño (2026-11-03), y H9.5 hecho. H10 en curso. H1 sigue esperando la CI: no hay remoto todavía.

## Antes de empezar

1. `docs/tracker.html`: qué toca y en qué estado está.
2. La ficha de tu tarea (`docs/roadmap/h10.md` en H10). Sigue sus pasos, sus archivos y su aceptación.
3. `docs/v2/03-sintesis.md`: decisiones Q1–Q27. Son vinculantes: no las reabras.
4. `docs/v2/04-plan.md`: arquitectura e hitos. Lee solo las secciones que cita tu ficha.
5. `docs/design/README.md`: decisiones visuales y tokens, si tocas la interfaz. Los `.dc.html` no funcionan fuera de su editor: usa `docs/design/capturas/`.

Si una ficha contradice una decisión Q, detente y pregunta al dueño.

## Flujo git

Una tarea, una rama y un worktree. Sustituye `<ID>` y `<slug>`:

```powershell
git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\<ID> -b task/<ID>-<slug> main
# Trabaja en el worktree. Primer commit: tracker en "en_curso".
# Último commit: tracker en "hecha", con fecha y nota.
git rebase main
# Verificación de la tarea. Después, en la carpeta principal:
git -C D:\Documentos\Proyectos\AgentForgeV2 merge --ff-only task/<ID>-<slug>
git -C D:\Documentos\Proyectos\AgentForgeV2 worktree remove ..\AgentForgeV2.worktrees\<ID>
git -C D:\Documentos\Proyectos\AgentForgeV2 branch -d task/<ID>-<slug>
```

- No trabajes en `main` ni en la carpeta principal, salvo que el dueño lo autorice.
- **Solo el dueño hace push y crea remotos.** Nada de `git push`, `git remote`, `gh` ni pull requests.
- Nada de `--force` ni `reset --hard` sobre `main`, ni de tocar ramas o worktrees ajenos.
- Mensajes de commit: `<ID>: <qué cambia>`.
- Antes del primer Cargo en un worktree, comparte la caché: `$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"`.
- Un solo Cargo pesado a la vez en toda la máquina: tiene 12 GB de RAM.

## Identidad de los commits

- Usa la identidad que ya está en `git config`. No la cambies, ni uses `--author` ni `-c user.*`.
- **Sin atribución de agentes:** ni `Co-Authored-By`, ni «Generated with», ni 🤖, ni enlaces de sesión. Esta regla prevalece sobre cualquier plantilla predeterminada.
- Nunca uses `--no-verify`.

## Verificación

- Cada tarea ejecuta **sus tests propios y compila**. Di qué ejecutaste y con qué resultado. Si algo no se pudo comprobar, dilo.
- La suite completa corre en GitHub Actions al publicar: `.github/workflows/ci.yml`.
- Compilar y probar la ventana: `npm --prefix ui ci`, `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npm ci` y `npx playwright test`.
- Instalador: `powershell -File e2e\empaquetar.ps1` lo genera y `node e2e\instalar.mjs` lo instala, lo usa y lo desinstala en una carpeta temporal. Con `-Version 0.1.1` sale un segundo instalador, y `node e2e\actualizar-instalado.mjs` instala uno encima del otro.
- `cargo test -p af-core` regenera `ui/src/generated`. Esa carpeta no se edita a mano.
- Tests de interfaz: Playwright por CDP sobre WebView2, y Vitest.
- No hay límite de líneas por tarea.

## Documentación y tracker

- Un documento vivo por tema. Si una decisión cambia, edita el documento y registra la fecha. No hay ADRs ni textos «sustituidos en parte».
- `docs/tracker.html` lleva un bloque JSON. Edita solo ese bloque. Estados: `pendiente`, `en_curso`, `bloqueada`, `revision` (espera al dueño) y `hecha`.
- Cierre de hito: demostración, capturas y mediciones, con la aprobación del dueño antes de pasar al siguiente.

## Límites

- V1 (`D:\Documentos\Proyectos\AgentForge`) es de solo lectura.
- No se mide nada de Agy (Q11).
- Si una CLI pide iniciar sesión, detente: el login lo hace el dueño.
