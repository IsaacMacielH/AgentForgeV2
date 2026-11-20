//! El catálogo de modelos de la clave y las sesiones guardadas.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

use crate::api::{Api, ApiError, CatalogModel};

/// Lo que vale una lista de modelos guardada: cada turno es un proceso nuevo y no la pide otra vez.
const CATALOG_TTL: Duration = Duration::from_secs(10 * 60);

/// Un modelo con el id que ve el núcleo, que no admite espacios.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Model {
    /// `kimi-k3` para `Kimi K3`.
    pub slug: String,
    pub api: CatalogModel,
}

/// El id seguro de un modelo: minúsculas, cifras, `.`, `_` y `-`.
pub fn slug(id: &str) -> String {
    let mut out = String::new();
    for c in id.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_matches('-').to_owned()
}

/// Los modelos con su id seguro, sin repetir.
pub fn with_slugs(models: Vec<CatalogModel>) -> Vec<Model> {
    let mut out: Vec<Model> = Vec::new();
    for api in models {
        let base = slug(&api.id);
        if base.is_empty() {
            continue;
        }
        let mut candidate = base.clone();
        let mut n = 2;
        while out.iter().any(|model| model.slug == candidate) {
            candidate = format!("{base}-{n}");
            n += 1;
        }
        out.push(Model {
            slug: candidate,
            api,
        });
    }
    out
}

/// Un número que identifica la clave sin guardarla: FNV-1a.
fn fingerprint(text: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

fn catalog_cache(base: &str, key: &str) -> PathBuf {
    std::env::temp_dir().join("af-agent").join(format!(
        "modelos-{:016x}.json",
        fingerprint(&format!("{base}\n{key}"))
    ))
}

/// Los modelos de esta clave: de la caché si es reciente y, si no, de la API.
///
/// # Errors
///
/// Si la API no responde bien.
pub fn catalog(api: &Api, base: &str, key: &str) -> Result<Vec<Model>, ApiError> {
    let cache = catalog_cache(base, key);
    let fresh = fs::metadata(&cache)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|modified| modified.elapsed().ok())
        .is_some_and(|age| age < CATALOG_TTL);
    if fresh
        && let Some(models) = fs::read_to_string(&cache)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .map(|value| crate::api::parse_models(&value))
            .filter(|models| !models.is_empty())
    {
        return Ok(with_slugs(models));
    }
    let models = api.models()?;
    let stored: Vec<Value> = models
        .iter()
        .map(|model| {
            json!({"id": model.id, "context_length": model.context,
                   "reasoning": {"supported_efforts": model.efforts}})
        })
        .collect();
    if let Some(parent) = cache.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(&cache, json!({"data": stored}).to_string());
    Ok(with_slugs(models))
}

/// Una conversación del agente.
#[derive(Debug, Clone, PartialEq)]
pub struct Session {
    pub id: String,
    pub cwd: String,
    /// El id del modelo en la API.
    pub model: String,
    pub effort: Option<String>,
    /// `build` o `plan`.
    pub mode: String,
    /// Los mensajes, sin el de sistema, en el formato de la API.
    pub messages: Vec<Value>,
}

impl Session {
    /// Un id seguro para el núcleo: letras, cifras, `.`, `_`, `:` y `-`.
    pub fn new_id() -> String {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        format!(
            "ses-{}-{}-{}",
            now.as_millis(),
            std::process::id(),
            now.subsec_nanos() % 1000
        )
    }

    fn path(dir: &Path, id: &str) -> Option<PathBuf> {
        let safe = !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'));
        safe.then(|| {
            dir.join("sesiones")
                .join(format!("{}.json", id.replace(':', "_")))
        })
    }

    /// Guarda la sesión. Un fallo se dice, pero no corta el turno.
    pub fn save(&self, dir: &Path) -> Result<(), String> {
        let path = Self::path(dir, &self.id).ok_or("id de sesión no válido")?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let value = json!({
            "id": self.id, "cwd": self.cwd, "model": self.model, "effort": self.effort,
            "mode": self.mode, "messages": self.messages,
        });
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, value.to_string()).map_err(|error| error.to_string())?;
        fs::rename(&tmp, &path).map_err(|error| error.to_string())
    }

    /// Apunta en `<id>.pasos.jsonl`, junto a la sesión, cómo acabó cada respuesta de la API: motivo,
    /// tokens y tamaño de las llamadas. No va al modelo; sirve para diagnosticar cortes. Un fallo se calla.
    pub fn log_step(&self, dir: &Path, entry: &Value) {
        self.append(dir, "pasos.jsonl", entry);
    }

    /// Apunta en `<id>.crudo.jsonl` las líneas del stream de una respuesta con llamadas rotas, tal como
    /// llegaron. La clave no viaja en el stream. Un fallo se calla.
    pub fn log_raw(&self, dir: &Path, step: usize, lines: &[String]) {
        self.append(dir, "crudo.jsonl", &json!({"paso": step, "lineas": lines}));
    }

    fn append(&self, dir: &Path, extension: &str, entry: &Value) {
        let Some(path) = Self::path(dir, &self.id) else {
            return;
        };
        let mut entry = entry.clone();
        entry["ms"] = json!(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
        );
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(mut file) = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path.with_extension(extension))
        {
            let _ = writeln!(file, "{entry}");
        }
    }

    /// Una sesión guardada, si existe.
    pub fn load(dir: &Path, id: &str) -> Option<Self> {
        let text = fs::read_to_string(Self::path(dir, id)?).ok()?;
        let value: Value = serde_json::from_str(&text).ok()?;
        let text_of = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        Some(Self {
            id: id.to_owned(),
            cwd: text_of("cwd").unwrap_or_default(),
            model: text_of("model").unwrap_or_default(),
            effort: text_of("effort"),
            mode: text_of("mode").unwrap_or_else(|| "build".to_owned()),
            messages: value
                .get("messages")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
        })
    }
}

/// Las opciones de la sesión, como las da OpenCode: modo, modelo y esfuerzo del modelo elegido.
///
/// La opción `effort` va siempre, aunque el modelo no tenga niveles: el núcleo solo los sondea si la ve.
pub fn config_options(models: &[Model], session: &Session) -> Value {
    let current = models.iter().find(|model| model.api.id == session.model);
    let model_options: Vec<Value> = models
        .iter()
        .map(|model| json!({"value": model.slug, "name": model.api.id}))
        .collect();
    let mut efforts: Vec<Value> = current
        .map_or(&[][..], |model| model.api.efforts.as_slice())
        .iter()
        .map(|level| json!({"value": level, "name": level}))
        .collect();
    efforts.push(json!({"value": "default", "name": "Default"}));
    json!([
        {"id": "mode", "name": "Mode", "category": "mode", "type": "select",
         "currentValue": session.mode, "options": [
            {"value": "build", "name": "Build"},
            {"value": "plan", "name": "Plan"},
        ]},
        {"id": "model", "name": "Model", "category": "model", "type": "select",
         "currentValue": current.map_or("", |model| model.slug.as_str()), "options": model_options},
        {"id": "effort", "name": "Effort", "category": "thought_level", "type": "select",
         "currentValue": session.effort.as_deref().unwrap_or("default"), "options": efforts},
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model(id: &str, efforts: &[&str]) -> CatalogModel {
        CatalogModel {
            id: id.to_owned(),
            context: Some(1000),
            efforts: efforts.iter().map(ToString::to_string).collect(),
        }
    }

    #[test]
    fn slugs_have_no_spaces_and_do_not_repeat() {
        assert_eq!(slug("Kimi K3"), "kimi-k3");
        assert_eq!(slug("Qwen3.8 Max 0902"), "qwen3.8-max-0902");
        assert_eq!(slug("DeepSeek-V4.1-Flash"), "deepseek-v4.1-flash");
        let models = with_slugs(vec![model("A B", &[]), model("a-b", &[]), model("  ", &[])]);
        let slugs: Vec<&str> = models.iter().map(|model| model.slug.as_str()).collect();
        assert_eq!(slugs, ["a-b", "a-b-2"]);
    }

    #[test]
    fn a_session_survives_saving_and_loading() {
        let dir = tempfile::tempdir().expect("carpeta");
        let session = Session {
            id: Session::new_id(),
            cwd: r"D:\p".to_owned(),
            model: "Kimi K3".to_owned(),
            effort: Some("high".to_owned()),
            mode: "plan".to_owned(),
            messages: vec![json!({"role": "user", "content": "hola"})],
        };
        session.save(dir.path()).expect("guarda");
        assert_eq!(Session::load(dir.path(), &session.id), Some(session));
        assert_eq!(Session::load(dir.path(), "no-existe"), None);
        assert_eq!(Session::load(dir.path(), "../fuera"), None);
    }

    #[test]
    fn the_options_follow_the_chosen_model() {
        let models = with_slugs(vec![
            model("GLM-5.2", &["low", "high"]),
            model("MiniMax M3", &[]),
        ]);
        let mut session = Session {
            id: "s".to_owned(),
            cwd: String::new(),
            model: "GLM-5.2".to_owned(),
            effort: None,
            mode: "build".to_owned(),
            messages: Vec::new(),
        };
        let options = config_options(&models, &session);
        assert_eq!(options[1]["currentValue"], "glm-5.2");
        assert_eq!(
            options[1]["options"][1],
            json!({"value": "minimax-m3", "name": "MiniMax M3"})
        );
        assert_eq!(options[2]["options"].as_array().map(Vec::len), Some(3));
        session.model = "MiniMax M3".to_owned();
        let options = config_options(&models, &session);
        assert_eq!(
            options[2]["options"],
            json!([{"value": "default", "name": "Default"}])
        );
    }
}
