//! Qué se sabe de una CLI sin gastar tokens: si está, si tiene sesión, sus modelos y sus límites.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::Path;
use std::time::Duration;

use af_core::model::{EstadoProveedor, LimiteUso, ModeloInfo};
use af_process::{EnvSpec, Executable, ProcessEvent, ProcessSpec, StdinMode, TargetOs};
use serde_json::{Value, json};

use crate::driver::base_env;
use crate::limits;
use crate::locate::locate;
use crate::manifest::{Familia, Manifest};

const PROBE_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_MODELS: usize = 500;

/// Lo que se averiguó. Lo que falta no cambia lo guardado.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Probe {
    /// El estado.
    pub estado: EstadoProveedor,
    /// Lo que no se puede decir con el estado.
    pub detalle: Option<String>,
    /// Los modelos, si se pudieron leer.
    pub modelos: Option<Vec<ModeloInfo>>,
    /// Los límites, si se pudieron leer.
    pub limites: Option<Vec<LimiteUso>>,
    /// Dónde se encontró, como «Windows» o «WSL · Ubuntu». Sin valor, no se encontró.
    pub ejecuta_en: Option<String>,
}

impl Probe {
    const fn state(estado: EstadoProveedor) -> Self {
        Self {
            estado,
            detalle: None,
            modelos: None,
            limites: None,
            ejecuta_en: None,
        }
    }
}

/// Averigua lo que pueda. `work` es una carpeta propia para sondear. Con `models_recent`, no se vuelve a
/// abrir una TUI solo para leer los modelos.
pub async fn probe(
    manifest: &Manifest,
    donde: &af_core::model::DondeEjecutar,
    work: &Path,
    models_recent: bool,
) -> Probe {
    let executable = match locate(manifest, donde).await {
        Ok(executable) => executable,
        Err(error) => {
            return Probe {
                detalle: Some(error.to_string()),
                ..Probe::state(EstadoProveedor::SinInstalar)
            };
        }
    };
    let _ = std::fs::create_dir_all(work);
    let place = crate::locate::place_of(&executable);
    let probe = match manifest.familia {
        Familia::ClaudeStreamJson => probe_claude(manifest, executable, work, models_recent).await,
        Familia::CodexAppServer => probe_codex(manifest, executable, work).await,
        Familia::Acp => probe_acp(manifest, executable, work).await,
        Familia::HeadlessNdjson => probe_ndjson(manifest, executable, work).await,
    };
    Probe {
        ejecuta_en: Some(place),
        ..probe
    }
}

async fn probe_claude(
    manifest: &Manifest,
    executable: Executable,
    work: &Path,
    models_recent: bool,
) -> Probe {
    let output = run_once(
        manifest,
        executable.clone(),
        work,
        &["auth", "status", "--json"],
        Vec::new(),
    )
    .await;
    let estado = claude_state(output.as_deref());
    let modelos = if estado == EstadoProveedor::Disponible && !models_recent {
        let folder = work.join("model-probe");
        let _ = std::fs::create_dir_all(&folder);
        crate::claude::read_models(executable, &folder, base_env(manifest)).await
    } else {
        None
    };
    Probe {
        modelos,
        ..Probe::state(estado)
    }
}

/// Sin una respuesta clara no se afirma nada.
fn claude_state(output: Option<&str>) -> EstadoProveedor {
    let logged = output
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .and_then(|value| value.get("loggedIn")?.as_bool());
    match logged {
        Some(true) => EstadoProveedor::Disponible,
        Some(false) => EstadoProveedor::SinSesion,
        None => EstadoProveedor::SinComprobar,
    }
}

async fn probe_codex(manifest: &Manifest, executable: Executable, work: &Path) -> Probe {
    let requests = [
        Rpc::call(
            "initialize",
            json!({"clientInfo": {"name": "agentforge", "version": env!("CARGO_PKG_VERSION")}}),
        ),
        Rpc::note("initialized"),
        Rpc::call("account/read", json!({})),
        Rpc::call("model/list", json!({})),
        Rpc::call("account/rateLimits/read", Value::Null),
    ];
    let answers = run_rpc(manifest, executable, work, &requests, Vec::new()).await;
    let Some(account) = answers.get(&3) else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    Probe {
        estado: codex_state(account),
        detalle: None,
        modelos: answers.get(&4).map(codex_models),
        limites: answers
            .get(&5)
            .and_then(|limits| limits.get("rateLimits"))
            .map(limits::codex),
        ejecuta_en: None,
    }
}

fn codex_state(account: &Value) -> EstadoProveedor {
    let has_account = account.get("account").is_some_and(|value| !value.is_null());
    let required = account.get("requiresOpenaiAuth").and_then(Value::as_bool) == Some(true);
    if !has_account && required {
        EstadoProveedor::SinSesion
    } else {
        EstadoProveedor::Disponible
    }
}

fn codex_models(list: &Value) -> Vec<ModeloInfo> {
    let mut models: Vec<&Value> = list
        .get("data")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|model| model.get("hidden").and_then(Value::as_bool) != Some(true))
        .collect();
    // El predeterminado va primero.
    models.sort_by_key(|model| model.get("isDefault").and_then(Value::as_bool) != Some(true));
    models
        .iter()
        .take(MAX_MODELS)
        .filter_map(|model| {
            let id = model.get("id")?.as_str()?.to_owned();
            let nombre = model
                .get("displayName")
                .and_then(Value::as_str)
                .unwrap_or(&id)
                .to_owned();
            let esfuerzos = model
                .get("supportedReasoningEfforts")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice)
                .iter()
                .filter_map(|level| level.get("reasoningEffort")?.as_str())
                .map(str::to_owned)
                .collect();
            let esfuerzo_predeterminado = model
                .get("defaultReasoningEffort")
                .and_then(Value::as_str)
                .map(str::to_owned);
            Some(ModeloInfo {
                id,
                nombre,
                esfuerzos,
                esfuerzo_predeterminado,
            })
        })
        .collect()
}

async fn probe_acp(manifest: &Manifest, executable: Executable, work: &Path) -> Probe {
    let cwd = work.to_string_lossy().into_owned();
    // La sesión de este sondeo no debe aparecer entre las del usuario.
    let mut extra = Vec::new();
    if let Some(name) = &manifest.acp.estado_env {
        extra.push((
            name.clone(),
            work.join("estado").to_string_lossy().into_owned(),
        ));
    }
    for (name, value) in &manifest.acp.sin_config_repo {
        extra.push((name.clone(), value.clone()));
    }
    let args = manifest.argumentos.iter().map(OsString::from).collect();
    let Ok(mut handle) = af_process::spawn(spec_for(manifest, executable, work, args, extra)).await
    else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    let Some(stdin) = handle.stdin() else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    let mut events = handle.events();
    let Some(initialized) = acp_ask(
        &stdin,
        &mut events,
        1,
        "initialize",
        json!({
            "protocolVersion": 1,
            "clientCapabilities": {},
            "clientInfo": {"name": "agentforge", "version": env!("CARGO_PKG_VERSION")},
        }),
    )
    .await
    else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    if initialized.get("protocolVersion").and_then(Value::as_u64) != Some(1) {
        return Probe::state(EstadoProveedor::SinComprobar);
    }
    let Some(session) = acp_ask(
        &stdin,
        &mut events,
        2,
        "session/new",
        json!({"cwd": cwd, "mcpServers": []}),
    )
    .await
    else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    if session.get("__error_code") == Some(&json!(-32000)) {
        stdin.close().await;
        handle.cancel(Duration::from_millis(200));
        return Probe::state(EstadoProveedor::SinSesion);
    }
    let Some(session_id) = session.get("sessionId").and_then(Value::as_str) else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    let session_id = session_id.to_owned();
    let mut modelos = acp_models(&session);
    // Los niveles de esfuerzo dependen del modelo: se fija cada uno en la misma sesión y se leen los
    // que ofrece. Solo se hace si el agente los anuncia; los turnos no gastan tokens.
    if let Some(models) = modelos.as_mut()
        && acp_offers_effort(&session)
    {
        let mut efforts = HashMap::new();
        for (index, model) in models.iter().enumerate() {
            let answer = acp_ask(
                &stdin,
                &mut events,
                3 + index as u64,
                "session/set_config_option",
                json!({"sessionId": session_id, "configId": "model", "value": model.id}),
            )
            .await;
            if let Some(answer) = answer
                && answer.get("__error_code").is_none()
            {
                efforts.insert(model.id.clone(), acp_efforts(&answer));
            }
        }
        for model in models.iter_mut() {
            model.esfuerzos = efforts.get(&model.id).cloned().unwrap_or_default();
        }
    }
    stdin.close().await;
    handle.cancel(Duration::from_millis(200));
    Probe {
        modelos,
        ..Probe::state(EstadoProveedor::Disponible)
    }
}

/// Una petición ACP y su respuesta. Las notificaciones que llegan entre medias se ignoran.
async fn acp_ask(
    stdin: &af_process::StdinSender,
    events: &mut tokio::sync::mpsc::Receiver<ProcessEvent>,
    id: u64,
    method: &str,
    params: Value,
) -> Option<Value> {
    let mut message = json!({"jsonrpc": "2.0", "id": id, "method": method});
    if !params.is_null() {
        message["params"] = params;
    }
    let mut bytes = message.to_string().into_bytes();
    bytes.push(b'\n');
    stdin.write(bytes).await.ok()?;
    loop {
        match events.recv().await? {
            ProcessEvent::Stdout(line) => {
                let Ok(value) = serde_json::from_slice::<Value>(line.as_bytes()) else {
                    continue;
                };
                if value.get("id").and_then(Value::as_u64) != Some(id) {
                    continue;
                }
                return Some(match value.get("error") {
                    Some(error) => json!({"__error_code": error.get("code")}),
                    None => value.get("result").cloned().unwrap_or(Value::Null),
                });
            }
            ProcessEvent::Exited(_) => return None,
            _ => {}
        }
    }
}

/// Si la sesión anuncia la opción `effort`.
fn acp_offers_effort(session: &Value) -> bool {
    session
        .get("configOptions")
        .and_then(Value::as_array)
        .is_some_and(|options| {
            options
                .iter()
                .any(|option| option.get("id").and_then(Value::as_str) == Some("effort"))
        })
}

/// Los niveles de esfuerzo de una respuesta de `session/set_config_option`. `default` no es un nivel:
/// es lo que AgentForge llama «Auto».
fn acp_efforts(answer: &Value) -> Vec<String> {
    answer
        .get("configOptions")
        .and_then(Value::as_array)
        .and_then(|options| {
            options
                .iter()
                .find(|option| option.get("id").and_then(Value::as_str) == Some("effort"))
        })
        .and_then(|option| option.get("options"))
        .and_then(Value::as_array)
        .map(|levels| {
            levels
                .iter()
                .filter_map(|level| level.get("value")?.as_str())
                .filter(|value| *value != "default")
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn acp_models(session: &Value) -> Option<Vec<ModeloInfo>> {
    let option = session
        .get("configOptions")?
        .as_array()?
        .iter()
        .find(|option| option.get("id").and_then(Value::as_str) == Some("model"))?;
    let models: Vec<ModeloInfo> = option
        .get("options")?
        .as_array()?
        .iter()
        .take(MAX_MODELS)
        .filter_map(|entry| {
            let id = entry.get("value")?.as_str()?.to_owned();
            let nombre = entry
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or(&id)
                .to_owned();
            Some(ModeloInfo {
                id,
                nombre,
                esfuerzos: Vec::new(),
                esfuerzo_predeterminado: None,
            })
        })
        .collect();
    (!models.is_empty()).then_some(models)
}

async fn probe_ndjson(manifest: &Manifest, executable: Executable, work: &Path) -> Probe {
    // Agy no tiene comando de estado: la sesión se sabe al primer turno (Q11).
    let output = run_once(manifest, executable, work, &["models"], Vec::new()).await;
    Probe {
        modelos: output.as_deref().and_then(tabbed_models),
        ..Probe::state(EstadoProveedor::SinComprobar)
    }
}

/// `id<TAB>nombre`, una línea por modelo.
fn tabbed_models(text: &str) -> Option<Vec<ModeloInfo>> {
    let models: Vec<ModeloInfo> = text
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .take(MAX_MODELS)
        .map(|(id, nombre)| ModeloInfo {
            id: id.trim().to_owned(),
            nombre: nombre.trim().to_owned(),
            esfuerzos: Vec::new(),
            esfuerzo_predeterminado: None,
        })
        .filter(|model| !model.id.is_empty())
        .collect();
    (!models.is_empty()).then_some(models)
}

fn spec_for(
    manifest: &Manifest,
    executable: Executable,
    work: &Path,
    args: Vec<OsString>,
    extra: Vec<(String, String)>,
) -> ProcessSpec {
    let mut env = base_env(manifest);
    for (name, value) in extra {
        env = env.set(name, value);
    }
    let mut spec = ProcessSpec::new(executable, work).args(args);
    spec.env = EnvSpec::allowlist(TargetOs::current()).plus(env).build();
    spec.stdin = StdinMode::Piped;
    spec.limits.wall_timeout = Some(PROBE_TIMEOUT);
    spec.limits.max_line_bytes = 4 * 1024 * 1024;
    spec
}

/// Lanza un comando y devuelve su stdout, si terminó bien o dijo algo.
async fn run_once(
    manifest: &Manifest,
    executable: Executable,
    work: &Path,
    args: &[&str],
    extra: Vec<(String, String)>,
) -> Option<String> {
    let args = args.iter().map(OsString::from).collect();
    let mut handle = af_process::spawn(spec_for(manifest, executable, work, args, extra))
        .await
        .ok()?;
    if let Some(stdin) = handle.stdin() {
        stdin.close().await;
    }
    let mut events = handle.events();
    let mut output = String::new();
    while let Some(event) = events.recv().await {
        match event {
            ProcessEvent::Stdout(line) => {
                output.push_str(&line.to_string_lossy());
                output.push('\n');
            }
            ProcessEvent::Exited(_) => break,
            _ => {}
        }
    }
    (!output.trim().is_empty()).then_some(output)
}

/// Una línea de un sondeo JSON-RPC.
struct Rpc {
    method: &'static str,
    params: Value,
    expects_answer: bool,
}

impl Rpc {
    const fn call(method: &'static str, params: Value) -> Self {
        Self {
            method,
            params,
            expects_answer: true,
        }
    }

    const fn note(method: &'static str) -> Self {
        Self {
            method,
            params: Value::Null,
            expects_answer: false,
        }
    }
}

/// Envía las peticiones en orden, cada una tras la respuesta a la anterior. Devuelve la respuesta de cada
/// una por su posición, desde 1. Un error se guarda como `{"__error_code": código}`.
async fn run_rpc(
    manifest: &Manifest,
    executable: Executable,
    work: &Path,
    requests: &[Rpc],
    extra: Vec<(String, String)>,
) -> HashMap<u64, Value> {
    let args = manifest.argumentos.iter().map(OsString::from).collect();
    let spec = spec_for(manifest, executable, work, args, extra);
    let mut answers = HashMap::new();
    let Ok(mut handle) = af_process::spawn(spec).await else {
        return answers;
    };
    let Some(stdin) = handle.stdin() else {
        return answers;
    };
    let mut events = handle.events();
    let mut next = 0;
    let mut waiting = None;
    let write_next = |next: &mut usize| -> Option<(u64, Vec<u8>)> {
        let index = *next;
        let request = requests.get(index)?;
        *next += 1;
        let id = (index + 1) as u64;
        let mut message = json!({"jsonrpc": "2.0", "method": request.method});
        if request.expects_answer {
            message["id"] = json!(id);
        }
        if !request.params.is_null() {
            message["params"] = request.params.clone();
        }
        let mut bytes = message.to_string().into_bytes();
        bytes.push(b'\n');
        Some((if request.expects_answer { id } else { 0 }, bytes))
    };
    loop {
        // Las notificaciones no esperan respuesta.
        while waiting.is_none() {
            let Some((id, bytes)) = write_next(&mut next) else {
                stdin.close().await;
                handle.cancel(Duration::from_millis(200));
                return answers;
            };
            if stdin.write(bytes).await.is_err() {
                return answers;
            }
            if id != 0 {
                waiting = Some(id);
            }
        }
        let Some(event) = events.recv().await else {
            return answers;
        };
        match event {
            ProcessEvent::Stdout(line) => {
                let Ok(value) = serde_json::from_slice::<Value>(line.as_bytes()) else {
                    continue;
                };
                // Una petición del agente no es la respuesta que se espera.
                if value.get("method").is_some() {
                    continue;
                }
                let Some(id) = value.get("id").and_then(Value::as_u64) else {
                    continue;
                };
                if Some(id) == waiting {
                    let answer = match value.get("error") {
                        Some(error) => json!({"__error_code": error.get("code")}),
                        None => value.get("result").cloned().unwrap_or(Value::Null),
                    };
                    answers.insert(id, answer);
                    waiting = None;
                }
            }
            ProcessEvent::Exited(_) => return answers,
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_says_only_what_it_answered() {
        assert_eq!(
            claude_state(Some(r#"{"loggedIn": true}"#)),
            EstadoProveedor::Disponible
        );
        assert_eq!(
            claude_state(Some(r#"{"loggedIn": false}"#)),
            EstadoProveedor::SinSesion
        );
        assert_eq!(
            claude_state(Some("no es JSON")),
            EstadoProveedor::SinComprobar
        );
        assert_eq!(claude_state(None), EstadoProveedor::SinComprobar);
    }

    #[test]
    fn codex_without_an_account_has_no_session() {
        assert_eq!(
            codex_state(&json!({"account": null, "requiresOpenaiAuth": true})),
            EstadoProveedor::SinSesion
        );
        assert_eq!(
            codex_state(&json!({"account": {"type": "chatgpt"}, "requiresOpenaiAuth": true})),
            EstadoProveedor::Disponible
        );
    }

    #[test]
    fn codex_lists_its_models_with_the_default_first_and_without_the_hidden() {
        let models = codex_models(&json!({"data": [
            {"id": "b", "displayName": "B"},
            {"id": "oculto", "hidden": true},
            {"id": "a", "displayName": "A", "isDefault": true},
        ]}));
        let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["a", "b"]);
    }

    #[test]
    fn codex_says_the_effort_levels_of_each_model() {
        let models = codex_models(&json!({"data": [
            {"id": "a", "supportedReasoningEfforts": [
                {"reasoningEffort": "low", "description": "Rápido"},
                {"reasoningEffort": "xhigh", "description": "Más"},
            ], "defaultReasoningEffort": "low"},
            {"id": "b"},
        ]}));
        assert_eq!(models[0].esfuerzos, ["low", "xhigh"]);
        assert_eq!(models[0].esfuerzo_predeterminado.as_deref(), Some("low"));
        assert!(models[1].esfuerzos.is_empty());
        assert_eq!(models[1].esfuerzo_predeterminado, None);
    }

    #[test]
    fn acp_reads_the_options_of_its_session() {
        let models = acp_models(&json!({"configOptions": [
            {"id": "mode", "options": [{"value": "build"}]},
            {"id": "model", "options": [{"value": "o/x", "name": "o/X"}]},
        ]}))
        .unwrap();
        assert_eq!(models[0].id, "o/x");
        assert_eq!(models[0].nombre, "o/X");
        assert_eq!(acp_models(&json!({"configOptions": []})), None);
    }

    #[test]
    fn acp_says_the_effort_levels_of_the_model_it_just_chose() {
        let answer = json!({"configOptions": [
            {"id": "model", "options": [{"value": "o/x"}]},
            {"id": "effort", "category": "thought_level", "options": [
                {"value": "low", "name": "Low"},
                {"value": "high", "name": "High"},
                {"value": "default", "name": "Default"},
            ]},
        ]});
        assert_eq!(acp_efforts(&answer), ["low", "high"]);
        assert!(acp_efforts(&json!({})).is_empty());
        assert!(acp_efforts(&json!({"configOptions": [{"id": "model"}]})).is_empty());
    }

    #[test]
    fn acp_only_probes_efforts_when_its_session_announces_them() {
        assert!(acp_offers_effort(&json!({"configOptions": [
            {"id": "model"},
            {"id": "effort", "options": []},
        ]})));
        assert!(!acp_offers_effort(
            &json!({"configOptions": [{"id": "model"}]})
        ));
        assert!(!acp_offers_effort(&json!({})));
    }

    #[test]
    fn the_real_agy_list_is_read() {
        let models =
            tabbed_models("gemini-3.8-flash-high\tGemini 3.8 Flash (High)\nruido\n").unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].nombre, "Gemini 3.8 Flash (High)");
        assert_eq!(tabbed_models("nada útil"), None);
    }
}
