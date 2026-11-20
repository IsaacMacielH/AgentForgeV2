//! Los manifiestos: qué es cada proveedor. Viajan con la app y no se descargan de la red.
//!
//! `AF_PROVIDERS_DIR` añade otros desde una carpeta. Sin esa variable no se lee ninguna. Si un proveedor
//! habla una familia que ya existe, basta con su manifiesto.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use af_core::model::ModoPermisos;
use serde::Deserialize;
use serde_json::Value;

const BUILT_IN: &[(&str, &str)] = &[
    ("claude", include_str!("../manifests/claude.toml")),
    ("codex", include_str!("../manifests/codex.toml")),
    ("opencode", include_str!("../manifests/opencode.toml")),
    ("agy", include_str!("../manifests/agy.toml")),
    ("openference", include_str!("../manifests/openference.toml")),
];

/// Cómo se habla con la CLI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Familia {
    /// `claude -p --output-format stream-json`.
    ClaudeStreamJson,
    /// `codex app-server`.
    CodexAppServer,
    /// Agent Client Protocol.
    Acp,
    /// Un prompt NDJSON por stdin y eventos NDJSON, como `agy -p=`.
    HeadlessNdjson,
}

/// Dónde se busca el ejecutable.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Localizar {
    /// La variable que lo sustituye. Si está y no vale, es un error: no se busca otro.
    pub env: Option<String>,
    /// Los nombres que se buscan en el `PATH`, por orden.
    #[serde(default)]
    pub programas: Vec<String>,
    /// Rutas relativas a `%LOCALAPPDATA%`.
    #[serde(default)]
    pub local_app_data: Vec<String>,
    /// Rutas relativas a `%APPDATA%`.
    #[serde(default)]
    pub app_data: Vec<String>,
    /// El comando en Linux, si se puede ejecutar en WSL. Sin valor, solo en Windows.
    pub wsl: Option<String>,
    /// Nombres que se buscan junto al ejecutable del núcleo, antes que nada: lo que instala AgentForge.
    #[serde(default)]
    pub junto: Vec<String>,
}

/// Lo que recibe la CLI además de la lista blanca base.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entorno {
    /// Variables que hereda, por nombre.
    #[serde(default)]
    pub heredar: Vec<String>,
    /// Variables que hereda, por prefijo.
    #[serde(default)]
    pub prefijos: Vec<String>,
    /// Variables con un valor fijo.
    #[serde(default)]
    pub fijar: BTreeMap<String, String>,
}

/// La clave de API de un proveedor de API (H10-24). El usuario la escribe en Ajustes y el núcleo la guarda
/// cifrada: solo la recibe el proceso del turno o del sondeo, en `variable`.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClaveManifiesto {
    /// La variable de entorno con la que la recibe.
    pub variable: String,
    /// Qué es y dónde se consigue. Se muestra en Ajustes.
    pub ayuda: String,
}

/// Un modelo que el manifiesto conoce.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Modelo {
    /// Lo que se pasa a la CLI.
    pub id: String,
    /// Lo que se muestra.
    pub nombre: String,
}

/// Los niveles de esfuerzo de una CLI que no los da por modelo.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Esfuerzo {
    /// Los niveles, de menos a más, como los recibe la CLI.
    pub niveles: Vec<String>,
    /// Los modelos que no lo admiten: basta con que su id contenga uno de estos textos.
    #[serde(default)]
    pub sin_esfuerzo: Vec<String>,
}

/// Un modo de permisos en esta CLI. El que no aparece no se ofrece.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModoCli {
    /// El modo.
    pub modo: ModoPermisos,
    /// Qué lo implementa, en pocas palabras. Se muestra en Ajustes.
    pub cobertura: String,
    /// Lo que hace de verdad, en una frase. Se muestra en el selector.
    pub descripcion: String,
    /// Si esta CLI hace cumplir el modo. Nada se presenta como barrera si no lo es.
    pub barrera: bool,
    /// Argumentos del modo (`headless-ndjson`).
    #[serde(default)]
    pub argumentos: Vec<String>,
    /// El `sandbox` de `thread/start` (`codex-app-server`).
    pub sandbox: Option<String>,
    /// El `approvalPolicy` de `thread/start` (`codex-app-server`).
    pub aprobacion: Option<String>,
    /// La opción `mode` de la sesión (`acp`).
    pub modo_sesion: Option<String>,
    /// La sección `permission` de su configuración (`acp`).
    pub permisos: Option<Value>,
    /// Lo que se le pide en el prompt, donde el modo no es una barrera (`headless-ndjson`).
    pub prompt: Option<String>,
}

/// Los ajustes de la familia ACP que dependen de cada agente.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AjustesAcp {
    /// La variable con la configuración en JSON. Sin ella, los permisos los decide el agente.
    pub config_env: Option<String>,
    /// Configuración fija que va en esa variable junto con los permisos: en el turno, en el sondeo y en
    /// la TUI. Así un proveedor de API se monta sobre la CLI sin tocar la configuración del usuario.
    pub config: Option<Value>,
    /// La clave de `permission` que recibe un patrón por raíz añadida.
    pub raices_en: Option<String>,
    /// La clave de `permission` de su herramienta de subagentes: al orquestar va en `deny`.
    pub subagentes_en: Option<String>,
    /// La variable con la carpeta de su estado: una por conversación.
    pub estado_env: Option<String>,
    /// Variables que apagan la configuración del repositorio hasta que se acepte (Q23).
    #[serde(default)]
    pub sin_config_repo: BTreeMap<String, String>,
}

/// Los ajustes de la familia `headless-ndjson`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AjustesHeadless {
    /// Si cada conversación lleva su propio perfil: ahí vive su historial.
    #[serde(default)]
    pub perfil_privado: bool,
    /// La opción que reanuda.
    pub sesion: Option<String>,
    /// La opción que elige el modelo.
    pub modelo: Option<String>,
    /// Dónde lee sus servidores MCP, dentro del perfil privado.
    pub mcp: Option<McpPerfil>,
}

/// La configuración MCP de una CLI que solo la lee de su perfil.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct McpPerfil {
    /// El archivo con `mcpServers`, relativo al perfil.
    pub config: String,
    /// La clave del plazo de cada llamada, en segundos.
    pub plazo: Option<String>,
}

/// Cómo se abre su TUI.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AjustesTui {
    /// Sin sesión.
    #[serde(default)]
    pub nuevo: Vec<String>,
    /// Con sesión: `{id}` es su identificador.
    pub reanudar: Vec<String>,
}

/// Lo que dice un manifiesto.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    /// Identificador. Es lo que se guarda en las conversaciones.
    pub id: String,
    /// Nombre visible.
    pub nombre: String,
    /// La letra de su icono.
    pub letra: String,
    /// El color de su icono.
    pub color: String,
    /// Cómo se habla con ella.
    pub familia: Familia,
    /// Dónde está.
    #[serde(default)]
    pub localizar: Localizar,
    /// Argumentos fijos.
    #[serde(default)]
    pub argumentos: Vec<String>,
    /// Su entorno.
    #[serde(default)]
    pub entorno: Entorno,
    /// El comando con el que se inicia sesión. La app nunca lo lanza.
    pub login: Option<String>,
    /// Cómo se instala.
    pub instalar: Option<String>,
    /// Un aviso que se muestra siempre.
    pub aviso: Option<String>,
    /// Si puede preguntar antes de actuar.
    pub tarjetas: bool,
    /// Si sus turnos informan de los límites de uso.
    #[serde(default)]
    pub limites: bool,
    /// Modelos de respaldo.
    #[serde(default)]
    pub modelos: Vec<Modelo>,
    /// Sus niveles de esfuerzo, si no los da por modelo.
    pub esfuerzo: Option<Esfuerzo>,
    /// Ajustes de ACP.
    #[serde(default)]
    pub acp: AjustesAcp,
    /// Ajustes de `headless-ndjson`.
    #[serde(default)]
    pub headless: AjustesHeadless,
    /// Su TUI, si tiene.
    pub tui: Option<AjustesTui>,
    /// Su clave de API, si es un proveedor de API.
    pub clave: Option<ClaveManifiesto>,
    /// Sus modos.
    pub modos: Vec<ModoCli>,
}

impl Manifest {
    /// Este modo en esta CLI, si lo tiene.
    #[must_use]
    pub fn mode(&self, mode: ModoPermisos) -> Option<&ModoCli> {
        self.modos.iter().find(|entry| entry.modo == mode)
    }

    /// Los niveles de esfuerzo que declara para un modelo. Sin modelo, los del predeterminado.
    #[must_use]
    pub fn efforts_of(&self, model: Option<&str>) -> Vec<String> {
        let Some(esfuerzo) = &self.esfuerzo else {
            return Vec::new();
        };
        let excluded = model.is_some_and(|model| {
            esfuerzo
                .sin_esfuerzo
                .iter()
                .any(|text| model.contains(text.as_str()))
        });
        if excluded {
            Vec::new()
        } else {
            esfuerzo.niveles.clone()
        }
    }

    /// Lee un manifiesto.
    ///
    /// # Errors
    ///
    /// El motivo si no es válido.
    pub fn parse(text: &str) -> Result<Self, String> {
        let manifest: Self = toml::from_str(text).map_err(|error| error.to_string())?;
        let valid = !manifest.id.is_empty()
            && manifest
                .id
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
        if !valid {
            return Err(format!("identificador no válido: `{}`", manifest.id));
        }
        if manifest.modos.is_empty() {
            return Err("no tiene modos".to_owned());
        }
        if manifest.mode(ModoPermisos::Preguntar).is_none() {
            return Err("no tiene el modo preguntar, que es el predeterminado".to_owned());
        }
        Ok(manifest)
    }
}

/// Los proveedores conocidos.
#[derive(Debug, Clone)]
pub struct Registry {
    manifests: Vec<Manifest>,
}

impl Registry {
    /// Los incluidos y, si se indica, los de una carpeta. Un manifiesto roto no impide arrancar: se
    /// ignora con un aviso. Uno repetido también: manda el primero.
    ///
    /// # Panics
    ///
    /// Si uno de los incluidos no es válido: lo comprueba un test.
    #[must_use]
    pub fn load(extra: Option<&Path>) -> Self {
        let mut manifests: Vec<Manifest> = BUILT_IN
            .iter()
            .map(|(name, text)| {
                Manifest::parse(text).unwrap_or_else(|error| panic!("manifiesto {name}: {error}"))
            })
            .collect();
        let entries = extra
            .and_then(|dir| fs::read_dir(dir).ok())
            .into_iter()
            .flatten()
            .flatten();
        let mut paths: Vec<_> = entries
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|ext| ext == "toml"))
            .collect();
        paths.sort();
        for path in paths {
            let read = fs::read_to_string(&path)
                .map_err(|error| error.to_string())
                .and_then(|text| Manifest::parse(&text));
            match read {
                Ok(manifest) if manifests.iter().any(|known| known.id == manifest.id) => {
                    tracing::warn!(id = %manifest.id, "manifiesto repetido, se ignora");
                }
                Ok(manifest) => manifests.push(manifest),
                Err(error) => {
                    tracing::warn!(path = %path.display(), %error, "manifiesto no válido, se ignora");
                }
            }
        }
        Self { manifests }
    }

    /// Un proveedor por su identificador.
    #[must_use]
    pub fn get(&self, id: &str) -> Option<&Manifest> {
        self.manifests.iter().find(|manifest| manifest.id == id)
    }

    /// Todos, por orden.
    #[must_use]
    pub fn all(&self) -> &[Manifest] {
        &self.manifests
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINIMAL: &str = r##"
        id = "prueba"
        nombre = "Prueba"
        letra = "P"
        color = "#123456"
        familia = "acp"
        tarjetas = true
        [[modos]]
        modo = "preguntar"
        cobertura = "ask"
        descripcion = "Pregunta."
        barrera = true
    "##;

    fn dir() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn every_built_in_manifest_is_valid() {
        let registry = Registry::load(None);
        assert_eq!(registry.all().len(), BUILT_IN.len());
        for (name, _) in BUILT_IN {
            assert!(registry.get(name).is_some(), "{name}");
        }
    }

    #[test]
    fn openference_is_an_api_provider_on_af_agent() {
        let registry = Registry::load(None);
        let manifest = registry.get("openference").unwrap();
        assert_eq!(manifest.familia, Familia::Acp);
        assert_eq!(manifest.localizar.junto, ["af-agent.exe"]);
        assert!(manifest.localizar.wsl.is_none());
        assert!(manifest.tui.is_none());
        let clave = manifest.clave.as_ref().unwrap();
        assert_eq!(clave.variable, "AF_AGENT_KEY");
        // La clave llega del almacén cifrado, nunca del entorno de AgentForge.
        assert!(
            !manifest
                .entorno
                .heredar
                .iter()
                .any(|name| name == &clave.variable)
        );
        assert_eq!(manifest.acp.config_env.as_deref(), Some("AF_AGENT_CONFIG"));
        let config = manifest.acp.config.as_ref().unwrap();
        assert_eq!(config["base_url"], "https://api.openference.com/v1");
        assert_eq!(config["proveedor"], "Openference");
        assert!(manifest.mode(ModoPermisos::SoloLectura).is_some());
        assert!(manifest.mode(ModoPermisos::Automatico).is_none());
    }

    #[test]
    fn a_folder_adds_a_provider_and_a_broken_one_is_ignored() {
        let dir = dir();
        fs::write(dir.path().join("prueba.toml"), MINIMAL).unwrap();
        fs::write(dir.path().join("roto.toml"), "id = ").unwrap();
        fs::write(dir.path().join("nota.txt"), "no es un manifiesto").unwrap();
        let registry = Registry::load(Some(dir.path()));
        assert_eq!(registry.all().len(), BUILT_IN.len() + 1);
        assert_eq!(registry.get("prueba").unwrap().familia, Familia::Acp);
    }

    #[test]
    fn a_repeated_id_keeps_the_first() {
        let dir = dir();
        let text = MINIMAL
            .replace("\"prueba\"", "\"claude\"")
            .replace("\"Prueba\"", "\"Otra\"");
        fs::write(dir.path().join("otra.toml"), text).unwrap();
        let registry = Registry::load(Some(dir.path()));
        assert_eq!(registry.get("claude").unwrap().nombre, "Claude");
        assert_eq!(registry.all().len(), BUILT_IN.len());
    }

    #[test]
    fn what_cannot_work_is_rejected() {
        for (text, needle) in [
            (MINIMAL.replace("\"acp\"", "\"otra\""), "unknown variant"),
            (
                MINIMAL.replace("\"prueba\"", "\"Con Espacio\""),
                "identificador",
            ),
            (
                MINIMAL.replace("\"preguntar\"", "\"solo_lectura\""),
                "preguntar",
            ),
            (format!("campo_raro = 1\n{MINIMAL}"), "unknown field"),
        ] {
            let error = Manifest::parse(&text).unwrap_err();
            assert!(error.contains(needle), "{error}");
        }
    }

    #[test]
    fn claude_declares_its_effort_levels_but_not_for_haiku() {
        let registry = Registry::load(None);
        let claude = registry.get("claude").unwrap();
        let levels = ["low", "medium", "high", "xhigh", "max"];
        assert_eq!(claude.efforts_of(None), levels);
        assert_eq!(claude.efforts_of(Some("claude-opus-5-5")), levels);
        assert!(claude.efforts_of(Some("haiku")).is_empty());
        assert!(claude.efforts_of(Some("claude-haiku-5-5")).is_empty());
        assert!(registry.get("codex").unwrap().efforts_of(None).is_empty());
    }

    #[test]
    fn claude_has_the_modes_of_q16() {
        let registry = Registry::load(None);
        let claude = registry.get("claude").unwrap();
        for mode in [
            ModoPermisos::SoloLectura,
            ModoPermisos::Preguntar,
            ModoPermisos::AceptarEdiciones,
            ModoPermisos::Automatico,
            ModoPermisos::AccesoTotal,
        ] {
            assert!(claude.mode(mode).is_some(), "{mode:?}");
        }
    }
}
