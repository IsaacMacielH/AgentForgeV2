# Fase 76. Skills: catálogo desde Git

| | |
|---|---|
| Tarea del tracker | `OC-76` |
| Función | Fila 40 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-76-skills-catalogo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-76` |
| Depende de | OC-75 (Skills: Ajustes) |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Traer skills hechas por otros sin copiarlas a mano: se pega la dirección de un repositorio, se clona superficialmente en una carpeta temporal, se listan las carpetas que tienen un `SKILL.md` y el usuario elige cuáles copiar a su biblioteca global. Antes de instalar se avisa de lo que es: texto ajeno que el agente obedecerá.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-75` (Skills: Ajustes, `docs/plan/openchamber/fase-75-skills-ajustes.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/git.rs` | `Git::new`, `command`, `run`, `raw` y `GitError`: la neutralización que hay que conservar |
| `crates/af-engine/src/skills.rs` | `valid_skill_name`, `parse_skill`, `skills_root` y `list_skills` (OC-73) |
| `crates/af-engine/src/lib.rs` | `Actor`, `handle` y `self.config.data_dir` |
| `ui/src/SkillsSettings.tsx` | La sección donde vive el catálogo (OC-75) |
| `crates/af-core/src/ipc.rs` | Una orden con respuesta nueva |
| `crates/af-core-host/tests/host.rs` | `Core`, `client.call` y una carpeta temporal con un repositorio |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/skills-catalog/` | Clonar, listar `SKILL.md` e instalar los elegidos |
| `packages/ui/src/components/sections/skills/` | El aviso de confianza y la elección |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3, R6, R7, R10, R11, R12.

**`crates/af-workspace/src/git.rs`:**

```rust
impl Git {
    /// Clona `url` en esta carpeta, que debe existir y estar vacía. Historia superficial, sin etiquetas
    /// y sin ramas remotas de más.
    pub async fn clone_shallow(&self, url: &str) -> Result<()>;
}
```

Reglas: rechaza `url` vacía, de más de 500 caracteres, con espacios o que empiece por `-`; ejecuta `clone -q --depth 1 --no-tags --single-branch -- <url> .` con `self.command()` (entorno permitido, `GIT_TERMINAL_PROMPT=0`, hooks vacíos, sin configuración del repositorio) y un plazo de `self.timeout`. Si Git falla, `GitError::Failed` con su stderr recortado a 2 000 caracteres.

**`crates/af-core/src/ipc.rs`**, dos órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Clona un repositorio en una carpeta temporal y lista sus skills.
PreviewSkillCatalog { url: String },
/// Copia a la biblioteca global las skills elegidas de un catálogo ya clonado.
InstallSkills { carpeta: String, nombres: Vec<String>, sobrescribir: bool },
```

Respuesta nueva: `CommandResult::SkillCatalog { skills: Vec<SkillCatalogItem> }`, con:

```rust
/// Una skill que se puede instalar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SkillCatalogItem {
    /// El nombre que tendrá.
    pub nombre: String,
    /// Su descripción.
    pub descripcion: String,
    /// Su carpeta dentro del catálogo, relativa: `skills/revision`.
    pub carpeta: String,
}
```

**Módulo `crates/af-engine/src/skills.rs`:**

```rust
const MAX_CATALOG_FILES: usize = 100;
const MAX_CATALOG_BYTES: u64 = 5 * 1024 * 1024;
const MAX_CATALOG_SKILLS: usize = 200;
const CATALOG_MAX_AGE_SECS: u64 = 3600;

impl Actor {
    /// Clona y lista. Deja el clon en `<datos>/skills-catalogo/<id>`.
    pub(crate) async fn preview_skill_catalog(&mut self, url: &str) -> CommandResult;
    /// Copia las elegidas desde ese clon a `<datos>/skills`.
    pub(crate) fn install_skills(&mut self, carpeta: &str, nombres: &[String], sobrescribir: bool) -> CommandResult;
}
```

**Reglas del catálogo:**

1. `preview`: nombre nuevo `next_id("cat")`; carpeta `<datos>/skills-catalogo/<id>`; `create_dir_all`; `Git::new(carpeta, &self.config.data_dir)` y `clone_shallow(url)` **fuera del actor** (R6); al volver, se recorre el clon.
2. Recorrido: como mucho 4 niveles; se saltan `.git`, `node_modules` y las carpetas ocultas; se recogen las carpetas que contienen `SKILL.md`; se leen con `parse_skill`; las inválidas se saltan. Como mucho `MAX_CATALOG_SKILLS`. `nombre` es el de la cabecera si es válido; si no, el de la carpeta; si ninguno vale, se salta. `carpeta` es la ruta relativa con `/`.
3. Limpieza: antes de clonar, se borran las carpetas de `skills-catalogo` con más de una hora (por `modified`) y, si quedan más de 3, las más viejas.
4. `install`: `carpeta` debe ser un nombre simple (sin `/`, `\` ni `..`) y existir dentro de `skills-catalogo`; los `nombres` se buscan en el catálogo ya clonado (se vuelve a recorrer, no se guarda estado entre órdenes). Si alguno no está, `BadRequest`. Para cada uno: valida el nombre, comprueba que la carpeta destino no existe (si existe y `sobrescribir` es falso, `BadRequest` con la lista de las que ya están); copia los archivos de su carpeta (como mucho `MAX_CATALOG_FILES` y `MAX_CATALOG_BYTES` en total, sin enlaces simbólicos) a `<datos>/skills/<nombre>/`. Devuelve `Done`.
5. El texto instalado es ajeno: la interfaz enseña el aviso de confianza antes de instalar y el registro anota la URL y los nombres (sin el contenido).

**Interfaz. `ui/src/SkillsSettings.tsx`:**

1. Un `Group title="Instalar desde un repositorio"` al final de la sección.
2. `Field` «Dirección del repositorio» con `TextInput` (`data-testid="catalog-url"`, placeholder `https://github.com/usuario/skills`) y `Button` «Buscar skills» (`data-testid="catalog-preview"`); deshabilitado con la dirección vacía o mientras busca.
3. Mientras busca: «Clonando y leyendo…» con el shimmer.
4. Resultado: `data-testid="catalog-list"`, una fila por `SkillCatalogItem` con una casilla (`catalog-pick`, marcada por omisión), el nombre en `font-mono` y la descripción. Arriba, un aviso `data-testid="catalog-warning"`: «Son instrucciones de otra persona: el agente las obedecerá. Revísalas antes de usarlas.»
5. Botón «Instalar las elegidas» (`catalog-install`); si el núcleo responde que ya existen, un `Dialog` «Ya tienes una skill con ese nombre. ¿Reemplazarla?» y, al aceptar, se repite con `sobrescribir: true`.
6. Al terminar, «Instaladas N skills.» con `useToast`, `version++` y se vacía el resultado. Si no hay skills, «Ese repositorio no tiene ninguna carpeta con SKILL.md.»
7. Las direcciones se recuerdan en `localStorage` (`af.skills.catalogo`, las últimas 5) dentro de `try`/`catch`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-76 -b task/OC-76-skills-catalogo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-76
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-76` en `en_curso`, con `"rama": "task/OC-76-skills-catalogo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-76: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. El clon superficial

- **Archivos:** `crates/af-workspace/src/git.rs`.
- **Pasos:** `clone_shallow` y sus tests sobre repositorios temporales: clona uno local con un archivo y lo deja; una URL vacía o con espacios da `Failed`; un destino con algo dentro falla; el clon no trae más de la última historia (`git log --count` = 1).
- **Aceptación:** `cargo test -p af-workspace clone` pasa.
- **Verificación:** `cargo test -p af-workspace clone` y `cargo clippy -p af-workspace --all-targets -- -D warnings`

### Tarea 2. El catálogo en el núcleo

- **Archivos:** `crates/af-core/src/model.rs` (si el tipo va ahí), `crates/af-core/src/ipc.rs`, `crates/af-engine/src/skills.rs`, `crates/af-engine/src/lib.rs`, `crates/af-engine/Cargo.toml` (si hace falta `tokio` con `fs`).
- **Pasos:** las dos órdenes, la respuesta y las reglas 1 a 5. `Preview` se atiende en `Actor::run` con un `oneshot` (como `GenerateWalkthrough`), porque espera a Git.
- **Aceptación:** compila sin avisos; el round-trip pasa.
- **Verificación:** `cargo test -p af-core` y `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. Los tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `a_catalog_lists_the_skills_of_a_repository`: crea un repositorio temporal con `skills/uno/SKILL.md` y `skills/dos/SKILL.md`, con sus cabeceras; `PreviewSkillCatalog { url: <ruta> }` devuelve dos, con sus nombres y descripciones.
  2. `installing_copies_the_files_and_refuses_to_overwrite_without_asking`: `InstallSkills` con `uno`; existe `<datos>/skills/uno/SKILL.md`; `ListSkills` la trae; instalar otra vez sin `sobrescribir` da `BadRequest`; con `true`, `Done`.
  3. `a_catalog_without_skills_or_a_bad_folder_is_refused`: un repositorio vacío devuelve una lista vacía; `carpeta: "../fuera"` da `BadRequest`; un nombre que no está, `BadRequest`.
- **Aceptación:** los tres pasan.
- **Verificación:** `cargo test -p af-core-host --test host catalog`

### Tarea 4. La pantalla y su prueba

- **Archivos:** `ui/src/SkillsSettings.tsx`, `e2e/tests/skills.spec.js`.
- **Pasos:** los siete puntos de la interfaz y un test de la ventana: crea un repositorio local en `entorno.dir/catalogo` con `git init`, un `SKILL.md` y un commit; abre Ajustes → Skills, pega la ruta en `catalog-url`, «Buscar skills», comprueba la fila y el aviso, «Instalar las elegidas» y comprueba que la skill aparece en la lista.
- **Aceptación:** el test pasa; la sección se ve bien y no rompe el resto de Ajustes.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests/skills.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-76` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-76` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Catálogos que no sean de Git (un ZIP, una URL suelta, una carpeta del disco).
- Actualizar una skill instalada desde su repositorio.
- Instalar en un proyecto: el catálogo instala en la biblioteca global.
- Ejecutar el contenido de una skill al instalarla.
- Clonar con submodules, LFS o ramas que no sean la predeterminada.
- Buscar en un marketplace: la dirección la pone el usuario.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `clone_shallow` falla con «destino no vacío» | `Git::new` exige una carpeta existente; el clon va a `.`. La carpeta debe estar recién creada y vacía |
| Git pide credenciales y se queda colgado | Falta `GIT_TERMINAL_PROMPT=0`; `self.command()` ya lo pone, no lances `git` por otra vía |
| El clon tarda y bloquea el actor | `clone_shallow` se llamó dentro del actor; va en `tokio::spawn` y vuelve por `Message` |
| El catálogo encuentra `node_modules` | El recorrido no salta esa carpeta. Añádela a las que se ignoran |
| Instalar copia medio repositorio | Se copió la carpeta del catálogo entera en vez de la carpeta de esa skill: copia solo los archivos de `<carpeta>/SKILL.md` y sus hermanos |
| La prueba de la ventana no ve el catálogo | La URL es una ruta de Windows con `\`; el motor la pasa tal cual a Git, que la acepta. Si falla, usa la ruta con `/` |
| Quedan clones para siempre | La limpieza por edad corre en cada `Preview`; si no se vuelve a previsualizar, se quedan. Es aceptable: están en la carpeta de datos y se borran solos en la siguiente |

## Definición de hecho

- Se pega una dirección, se clona superficialmente en una carpeta temporal y se listan las skills con su nombre y descripción.
- El aviso de confianza se ve antes de instalar.
- Instalar copia solo las elegidas, con sus límites, y no sobrescribe sin preguntar.
- Una dirección mala, un catálogo sin skills o una carpeta inventada fallan con un mensaje claro.
- Los tests de `af-workspace`, los tres de `host.rs` y el de la ventana pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-76` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-76: las skills de un repositorio se pueden ver antes de instalarlas y se copian a la biblioteca con un aviso de confianza`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-76` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-76: las skills de un repositorio se pueden ver antes de instalarlas y se copian a la biblioteca con un aviso de confianza`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-76 de AgentForge V2: «Skills: catálogo desde Git».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-76-skills-catalogo.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-75. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-76-skills-catalogo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-76: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-76 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
