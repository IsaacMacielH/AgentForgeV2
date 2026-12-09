//! Qué se sabe de una CLI sin gastar tokens: si está, si tiene sesión, sus modelos y sus límites.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use af_core::ipc::{AgenteSesionInfo, ModoInfo};
use af_core::model::{ComandoProveedor, EstadoProveedor, LimiteUso, ModeloInfo, ModoPermisos};
use af_process::{EnvSpec, Executable, ProcessEvent, ProcessSpec, StdinMode, TargetOs};
use serde_json::{Value, json};

use crate::claude::{ClaudeInit, InitError};
use crate::driver::{acp_config, base_env};
use crate::limits;
use crate::locate::locate;
use crate::manifest::{Familia, Manifest};

const PROBE_TIMEOUT: Duration = Duration::from_secs(30);
/// Un método opcional no debe impedir leer el estado y los modelos en una CLI que no lo conoce.
const OPTIONAL_RPC_TIMEOUT: Duration = Duration::from_secs(2);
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
    /// Los agentes primarios de sesión, si el protocolo los anunció.
    pub agentes_sesion: Option<Vec<AgenteSesionInfo>>,
    /// Los perfiles de permisos dinámicos, si la CLI los anunció.
    pub perfiles_permisos: Option<Vec<ModoInfo>>,
    /// Dónde se encontró, como «Windows» o «WSL · Ubuntu». Sin valor, no se encontró.
    pub ejecuta_en: Option<String>,
    /// La versión que la CLI dice ser, si la dijo sin gastar tokens.
    pub version_cli: Option<String>,
    /// Los comandos y skills que anunció, ya clasificados (`PP-04`). El catálogo de «/» los usa.
    pub comandos: Option<Vec<ComandoProveedor>>,
    /// Si anunció que admite inyectar un mensaje en el turno en curso (`PP-10`, ACP). Sin valor, no lo dijo.
    pub admite_steer: Option<bool>,
}

impl Probe {
    const fn state(estado: EstadoProveedor) -> Self {
        Self {
            estado,
            detalle: None,
            modelos: None,
            limites: None,
            agentes_sesion: None,
            perfiles_permisos: None,
            ejecuta_en: None,
            version_cli: None,
            comandos: None,
            admite_steer: None,
        }
    }
}

/// Averigua lo que pueda. `work` es una carpeta propia para sondear. Con `models_recent`, no se vuelve a
/// abrir una TUI solo para leer los modelos. `api_key` es la clave guardada de un proveedor de API.
pub async fn probe(
    manifest: &Manifest,
    donde: &af_core::model::DondeEjecutar,
    work: &Path,
    models_recent: bool,
    api_key: Option<&str>,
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
    if let Some(missing) = missing_key(manifest, api_key) {
        return Probe {
            ejecuta_en: Some(place),
            ..missing
        };
    }
    let probe = match manifest.familia {
        Familia::ClaudeStreamJson => probe_claude(manifest, executable, work, models_recent).await,
        Familia::CodexAppServer => probe_codex(manifest, executable, work).await,
        Familia::Acp => probe_acp(manifest, executable, work, api_key).await,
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
    if estado != EstadoProveedor::Disponible {
        return Probe::state(estado);
    }
    // Sin tokens y en ~1 s: versión, modelos con sus niveles y comandos, en una sola petición.
    let init = crate::claude::read_init(
        executable.clone(),
        &fresh_folder(work, "init-probe"),
        base_env(manifest),
        false,
        false,
    )
    .await;
    let mut probe = Probe::state(estado);
    if let Ok(init) = &init {
        probe.version_cli = init.version.clone();
        probe.comandos = Some(crate::commands::claude_commands(&init.commands));
        if !init.models.is_empty() {
            probe.modelos = Some(init.models.clone());
        }
    }
    if falls_back_to_pty(models_recent, &init) {
        let folder = probe_folder(work, "model-probe");
        probe.modelos = crate::claude::read_models(executable, &folder, base_env(manifest)).await;
    }
    probe
}

/// El respaldo por PTY cubre una CLI antigua que no conoce `initialize`: nunca un plazo vencido —que se
/// sumaría a los 60 s del raspado— ni un catálogo que se leyó hace menos de un día.
fn falls_back_to_pty(models_recent: bool, init: &Result<ClaudeInit, InitError>) -> bool {
    !models_recent && matches!(init, Err(InitError::Unsupported(_)))
}

/// Una carpeta de sondeo, creada si falta. La del PTY se llama `model-probe`: solo ahí se acepta la
/// confianza de la carpeta.
fn probe_folder(work: &Path, name: &str) -> PathBuf {
    let folder = work.join(name);
    let _ = std::fs::create_dir_all(&folder);
    folder
}

/// Una carpeta de sondeo vacía: nada de una ejecución anterior puede cambiar lo que contesta la CLI.
fn fresh_folder(work: &Path, name: &str) -> PathBuf {
    let folder = work.join(name);
    let _ = std::fs::remove_dir_all(&folder);
    let _ = std::fs::create_dir_all(&folder);
    folder
}

/// Un proveedor de API sin su clave no tiene sesión, y el detalle dice dónde ponerla. No se lanza nada.
fn missing_key(manifest: &Manifest, api_key: Option<&str>) -> Option<Probe> {
    manifest.clave.as_ref()?;
    if api_key.is_some_and(|key| !key.trim().is_empty()) {
        return None;
    }
    Some(Probe {
        detalle: Some(format!(
            "Falta tu clave de API de {}: ponla en Ajustes → Proveedores.",
            manifest.nombre
        )),
        ..Probe::state(EstadoProveedor::SinSesion)
    })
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
        Rpc::optional_call("permissionProfile/list", json!({})),
        Rpc::optional_call("skills/list", json!({"cwds": [work.to_string_lossy()]})),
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
        agentes_sesion: None,
        perfiles_permisos: answers.get(&6).and_then(codex_permission_profiles),
        ejecuta_en: None,
        version_cli: answers
            .get(&1)
            .and_then(|answer| answer.get("userAgent"))
            .and_then(Value::as_str)
            .and_then(crate::commands::codex_version),
        // Solo las skills del usuario: el sondeo corre en una carpeta vacía (`Q23`).
        comandos: answers.get(&7).map(|answer| {
            crate::commands::codex_commands(&crate::commands::codex_skills_of(answer))
        }),
        // El manifiesto ya declara el steer de Codex (turn/steer): el sondeo no lo rebaja.
        admite_steer: None,
    }
}

/// Los perfiles adicionales de Codex. Sin una respuesta `data`, no se pisa lo que ya se sabía.
fn codex_permission_profiles(list: &Value) -> Option<Vec<ModoInfo>> {
    let profiles = list.get("data")?.as_array()?;
    Some(
        profiles
            .iter()
            .filter_map(|profile| {
                let id = profile.get("id")?.as_str()?;
                if matches!(id, ":read-only" | ":workspace" | ":danger-full-access") {
                    return None;
                }
                Some(ModoInfo {
                    id: format!("profile:{id}"),
                    etiqueta: id.to_owned(),
                    modo: ModoPermisos::Preguntar,
                    cobertura: "permissionProfile/list".to_owned(),
                    descripcion: profile
                        .get("description")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned(),
                    barrera: false,
                    pide_confirmacion: true,
                })
            })
            .collect(),
    )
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
                esfuerzos_leidos: true,
            })
        })
        .collect()
}

async fn probe_acp(
    manifest: &Manifest,
    executable: Executable,
    work: &Path,
    api_key: Option<&str>,
) -> Probe {
    let cwd = work.to_string_lossy().into_owned();
    // La sesión de este sondeo no debe aparecer entre las del usuario.
    let mut extra = Vec::new();
    if let (Some(clave), Some(key)) = (&manifest.clave, api_key) {
        extra.push((clave.variable.clone(), key.to_owned()));
    }
    if let Some(name) = &manifest.acp.estado_env {
        extra.push((
            name.clone(),
            work.join("estado").to_string_lossy().into_owned(),
        ));
    }
    for (name, value) in &manifest.acp.sin_config_repo {
        extra.push((name.clone(), value.clone()));
    }
    // Su proveedor y sus modelos, si el manifiesto los trae: sin ellos, el sondeo no los vería.
    if let (Some(name), Some(config)) = (&manifest.acp.config_env, acp_config(manifest, None)) {
        extra.push((name.clone(), config));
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
    let mut comandos: Vec<ComandoProveedor> = Vec::new();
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
        &mut comandos,
    )
    .await
    else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    if initialized.get("protocolVersion").and_then(Value::as_u64) != Some(1) {
        return Probe::state(EstadoProveedor::SinComprobar);
    }
    let version_cli = crate::commands::acp_version(&initialized);
    // PP-10: OpenCode 2.3.0 anuncia _meta.steering.supported = true en el initialize; af-agent, false.
    // Lo que anunció manda sobre el manifiesto al mostrar el botón de enviar ahora.
    let admite_steer = Some(acp_steering_supported(&initialized));
    let Some(session) = acp_ask(
        &stdin,
        &mut events,
        2,
        "session/new",
        json!({"cwd": cwd, "mcpServers": []}),
        &mut comandos,
    )
    .await
    else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    if session.get("__error_code") == Some(&json!(-32000)) {
        stdin.close().await;
        handle.cancel(Duration::from_millis(200));
        // Un proveedor de API dice qué pasa con la clave; una CLI tiene su comando de sesión.
        let detalle = manifest
            .clave
            .as_ref()
            .and_then(|_| session.get("__error_message"))
            .and_then(Value::as_str)
            .map(str::to_owned);
        return Probe {
            detalle,
            ..Probe::state(EstadoProveedor::SinSesion)
        };
    }
    let Some(session_id) = session.get("sessionId").and_then(Value::as_str) else {
        return Probe::state(EstadoProveedor::SinComprobar);
    };
    let session_id = session_id.to_owned();
    let agentes_sesion = acp_session_agents(&session);
    let mut modelos = acp_models(&session);
    // Los niveles de esfuerzo dependen del modelo: se fija cada uno en la misma sesión y se leen los
    // que ofrece. Solo se hace si el agente los anuncia; los turnos no gastan tokens.
    if let Some(models) = modelos.as_mut()
        && acp_offers_effort(&session)
    {
        let mut efforts = HashMap::new();
        let mut next_id = 3;
        for model in models.iter() {
            // OpenCode 2.3.0 a veces responde con el modelo anterior y sus niveles (2 de 300 cambios,
            // medido el 2026-11-19): la respuesta lo delata y se vuelve a pedir. Mejor sin niveles que
            // con los de otro modelo.
            for _ in 0..PROBE_ATTEMPTS {
                let answer = acp_ask(
                    &stdin,
                    &mut events,
                    next_id,
                    "session/set_config_option",
                    json!({"sessionId": session_id, "configId": "model", "value": model.id}),
                    &mut comandos,
                )
                .await;
                next_id += 1;
                let Some(answer) = answer.filter(|answer| answer.get("__error_code").is_none())
                else {
                    break;
                };
                if answer_is_for(&answer, &model.id) {
                    efforts.insert(model.id.clone(), acp_efforts(&answer));
                    break;
                }
            }
        }
        for model in models.iter_mut() {
            model.esfuerzos = efforts.get(&model.id).cloned().unwrap_or_default();
        }
    }
    // Lo que OpenCode anuncia tras `session/new` puede no haber pasado entre dos respuestas.
    acp_drain_commands(&mut events, &mut comandos).await;
    stdin.close().await;
    handle.cancel(Duration::from_millis(200));
    Probe {
        modelos,
        agentes_sesion,
        version_cli,
        comandos: (!comandos.is_empty()).then_some(comandos),
        admite_steer,
        ..Probe::state(EstadoProveedor::Disponible)
    }
}

/// Si el resultado del `initialize` ACP anuncia que admite un segundo `session/prompt` en caliente dentro del turno (`PP-10`).
pub(crate) fn acp_steering_supported(initialize_result: &Value) -> bool {
    initialize_result
        .pointer("/_meta/steering/supported")
        .and_then(Value::as_bool)
        == Some(true)
}

/// Recoge un `available_commands_update` si la línea es uno: el último anuncio entero sustituye
/// al anterior, como el evento de un turno.
fn collect_acp_commands(value: &Value, destino: &mut Vec<ComandoProveedor>) {
    let Some(update) = value.pointer("/params/update") else {
        return;
    };
    if update.get("sessionUpdate").and_then(Value::as_str) != Some("available_commands_update") {
        return;
    }
    let anunciados = crate::commands::acp_commands(update);
    if !anunciados.is_empty() {
        *destino = anunciados;
    }
}

/// Espera un momento breve a que llegue el anuncio de comandos tras `session/new`.
async fn acp_drain_commands(
    events: &mut tokio::sync::mpsc::Receiver<ProcessEvent>,
    destino: &mut Vec<ComandoProveedor>,
) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    loop {
        let Some(left) = deadline.checked_duration_since(tokio::time::Instant::now()) else {
            return;
        };
        let espera = left.min(Duration::from_millis(400));
        match tokio::time::timeout(espera, events.recv()).await {
            Ok(Some(ProcessEvent::Stdout(line))) => {
                if let Ok(value) = serde_json::from_slice::<Value>(line.as_bytes())
                    && value.get("id").is_none()
                {
                    collect_acp_commands(&value, destino);
                }
            }
            Ok(Some(ProcessEvent::Exited(_))) | Ok(None) => return,
            Ok(Some(_)) => {}
            Err(_) => return,
        }
    }
}

/// Los agentes primarios que ACP anuncia como la opción `mode` de la sesión.
fn acp_session_agents(session: &Value) -> Option<Vec<AgenteSesionInfo>> {
    let option = session
        .get("configOptions")?
        .as_array()?
        .iter()
        .find(|option| option.get("id").and_then(Value::as_str) == Some("mode"))?;
    Some(
        option
            .get("options")?
            .as_array()?
            .iter()
            .filter_map(|entry| {
                let id = entry.get("value")?.as_str()?.to_owned();
                let nombre = entry
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or(&id)
                    .to_owned();
                let descripcion = entry
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                Some(AgenteSesionInfo {
                    id,
                    nombre,
                    descripcion,
                })
            })
            .collect(),
    )
}

/// Una petición ACP y su respuesta. Las notificaciones que llegan entre medias se guardan si
/// anuncian comandos (`available_commands_update`); el resto se ignora.
async fn acp_ask(
    stdin: &af_process::StdinSender,
    events: &mut tokio::sync::mpsc::Receiver<ProcessEvent>,
    id: u64,
    method: &str,
    params: Value,
    comandos: &mut Vec<ComandoProveedor>,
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
                    if value.get("id").is_none() {
                        collect_acp_commands(&value, comandos);
                    }
                    continue;
                }
                return Some(match value.get("error") {
                    Some(error) => json!({
                        "__error_code": error.get("code"),
                        "__error_message": error.get("message"),
                    }),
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

/// Las veces que se fija un modelo hasta que la respuesta sea la suya.
const PROBE_ATTEMPTS: usize = 3;

/// Si una respuesta de `session/set_config_option` es la del modelo que se fijó. Sin decir su modelo,
/// se cree.
fn answer_is_for(answer: &Value, model: &str) -> bool {
    crate::acp::current_model(answer).is_none_or(|current| current == model)
}

/// Los niveles conocidos, de menos a más.
const EFFORT_ORDER: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/// Los niveles de esfuerzo de una respuesta de `session/set_config_option`. `default` no es un nivel:
/// es lo que AgentForge llama «Auto». Los conocidos van de menos a más: los de un proveedor del
/// manifiesto llegan por orden alfabético, porque su configuración JSON ordena las claves. Los demás
/// quedan detrás, en el orden en que llegaron.
fn acp_efforts(answer: &Value) -> Vec<String> {
    let mut levels: Vec<String> = answer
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
        .unwrap_or_default();
    levels.sort_by_key(|level| {
        EFFORT_ORDER
            .iter()
            .position(|known| known == level)
            .unwrap_or(EFFORT_ORDER.len())
    });
    levels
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
                esfuerzos_leidos: false,
            })
        })
        .collect();
    (!models.is_empty()).then_some(models)
}

/// Los comandos/skills que la primera raíz aporta, sin gastar tokens (`PP-04`, `Q23`).
///
/// Solo debe llamarse cuando la raíz está aceptada (`SinConfiguracion` o `Cargada`; eso lo
/// decide el motor). `probe_work` es una carpeta propia para el saludo RPC de Codex: el
/// proceso de Codex no trabaja en el proyecto, solo pide `skills/list` con esa raíz.
/// Claude sí corre en la raíz, con las banderas de aislamiento que digan los dos booleanos.
/// OpenCode no se lanza: sus skills locales se leen de disco. `agy` no se toca nunca (`Q11`).
pub async fn probe_project_commands(
    manifest: &Manifest,
    donde: &af_core::model::DondeEjecutar,
    probe_work: &Path,
    project: &Path,
    repo_settings: bool,
    repo_mcp: bool,
) -> Vec<ComandoProveedor> {
    if manifest.id == "opencode" {
        return crate::commands::local_project_skills(project);
    }
    let executable = match locate(manifest, donde).await {
        Ok(executable) => executable,
        Err(_) => return Vec::new(),
    };
    match manifest.familia {
        Familia::ClaudeStreamJson => {
            match crate::claude::read_init(
                executable,
                project,
                base_env(manifest),
                repo_settings,
                repo_mcp,
            )
            .await
            {
                Ok(init) => crate::commands::claude_commands(&init.commands)
                    .into_iter()
                    .filter(|command| !command.integrado)
                    .collect(),
                Err(_) => Vec::new(),
            }
        }
        Familia::CodexAppServer => {
            let _ = std::fs::create_dir_all(probe_work);
            let requests = [
                Rpc::call(
                    "initialize",
                    json!({"clientInfo": {"name": "agentforge", "version": env!("CARGO_PKG_VERSION")}}),
                ),
                Rpc::note("initialized"),
                Rpc::optional_call("skills/list", json!({"cwds": [project.to_string_lossy()]})),
            ];
            let answers = run_rpc(manifest, executable, probe_work, &requests, Vec::new()).await;
            answers.get(&3).map_or_else(Vec::new, |answer| {
                crate::commands::codex_commands(&crate::commands::codex_skills_of(answer))
                    .into_iter()
                    .filter(|command| !command.integrado)
                    .collect()
            })
        }
        // ACP anuncia sus comandos en la sesión: el global ya los trae. `agy`, ni eso (`Q11`).
        Familia::Acp | Familia::HeadlessNdjson => Vec::new(),
    }
}

async fn probe_ndjson(manifest: &Manifest, executable: Executable, work: &Path) -> Probe {
    // Agy no tiene comando de estado: la sesión se sabe al primer turno (Q11). `PP-04` no
    // lanza ningún comando nuevo contra `agy`: su catálogo queda vacío.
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
            esfuerzos_leidos: false,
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
    optional: bool,
}

impl Rpc {
    const fn call(method: &'static str, params: Value) -> Self {
        Self {
            method,
            params,
            expects_answer: true,
            optional: false,
        }
    }

    const fn optional_call(method: &'static str, params: Value) -> Self {
        Self {
            method,
            params,
            expects_answer: true,
            optional: true,
        }
    }

    const fn note(method: &'static str) -> Self {
        Self {
            method,
            params: Value::Null,
            expects_answer: false,
            optional: false,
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
        let optional = waiting.is_some_and(|id| {
            requests
                .get((id - 1) as usize)
                .is_some_and(|request| request.optional)
        });
        let event = if optional {
            match tokio::time::timeout(OPTIONAL_RPC_TIMEOUT, events.recv()).await {
                Ok(event) => event,
                Err(_) => {
                    stdin.close().await;
                    handle.cancel(Duration::from_millis(200));
                    return answers;
                }
            }
        } else {
            events.recv().await
        };
        let Some(event) = event else {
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
                        Some(error) => json!({
                            "__error_code": error.get("code"),
                            "__error_message": error.get("message"),
                        }),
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
    fn without_its_key_an_api_provider_has_no_session_and_says_where_to_put_it() {
        let registry = crate::manifest::Registry::load(None);
        let manifest = registry.get("openference").unwrap();
        let probe = missing_key(manifest, None).unwrap();
        assert_eq!(probe.estado, EstadoProveedor::SinSesion);
        let detalle = probe.detalle.unwrap();
        assert!(detalle.contains("Ajustes"), "{detalle}");
        assert!(detalle.contains("Openference"), "{detalle}");
        assert!(missing_key(manifest, Some("  ")).is_some());
        assert!(missing_key(manifest, Some("sk-x")).is_none());
        // Las CLIs no piden clave.
        assert!(missing_key(registry.get("opencode").unwrap(), None).is_none());
    }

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
    fn codex_only_turns_extra_permission_profiles_into_dynamic_modes() {
        let profiles = codex_permission_profiles(&json!({"data": [
            {"id": ":read-only", "allowed": true},
            {"id": ":workspace", "allowed": true},
            {"id": ":danger-full-access", "allowed": true},
            {"id": "equipo-custom", "description": "Permisos del equipo.", "allowed": true},
            {"id": "sin-descripcion", "allowed": false},
        ], "nextCursor": null}))
        .unwrap();
        assert_eq!(
            profiles,
            [
                af_core::ipc::ModoInfo {
                    id: "profile:equipo-custom".into(),
                    etiqueta: "equipo-custom".into(),
                    modo: af_core::model::ModoPermisos::Preguntar,
                    cobertura: "permissionProfile/list".into(),
                    descripcion: "Permisos del equipo.".into(),
                    barrera: false,
                    pide_confirmacion: true,
                },
                af_core::ipc::ModoInfo {
                    id: "profile:sin-descripcion".into(),
                    etiqueta: "sin-descripcion".into(),
                    modo: af_core::model::ModoPermisos::Preguntar,
                    cobertura: "permissionProfile/list".into(),
                    descripcion: String::new(),
                    barrera: false,
                    pide_confirmacion: true,
                },
            ]
        );
        assert!(codex_permission_profiles(&json!({})).is_none());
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
    fn acp_reads_session_agents_from_mode_options() {
        let agents = acp_session_agents(&json!({"configOptions": [
            {"id": "model", "options": [{"value": "o/x"}]},
            {"id": "mode", "options": [
                {"value": "build", "name": "Build"},
                {"value": "revisor", "name": "Reviewer", "description": "Revisa cambios."},
            ]},
        ]}))
        .unwrap();
        assert_eq!(
            agents,
            [
                af_core::ipc::AgenteSesionInfo {
                    id: "build".into(),
                    nombre: "Build".into(),
                    descripcion: String::new(),
                },
                af_core::ipc::AgenteSesionInfo {
                    id: "revisor".into(),
                    nombre: "Reviewer".into(),
                    descripcion: "Revisa cambios.".into(),
                },
            ]
        );
        assert!(acp_session_agents(&json!({"configOptions": []})).is_none());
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
        let sorted = json!({"configOptions": [{"id": "effort", "options": [
            {"value": "high"}, {"value": "low"}, {"value": "max"}, {"value": "turbo"}, {"value": "medium"},
        ]}]});
        assert_eq!(
            acp_efforts(&sorted),
            ["low", "medium", "high", "max", "turbo"]
        );
        assert!(acp_efforts(&json!({})).is_empty());
        assert!(acp_efforts(&json!({"configOptions": [{"id": "model"}]})).is_empty());
    }

    #[test]
    fn an_answer_for_another_model_is_not_believed() {
        let answer = |current: &str| json!({"configOptions": [{"id": "model", "currentValue": current, "options": []}]});
        assert!(answer_is_for(&answer("o/x"), "o/x"));
        assert!(!answer_is_for(&answer("o/anterior"), "o/x"));
        assert!(answer_is_for(&json!({"configOptions": []}), "o/x"));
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

    #[test]
    fn only_an_unsupported_init_falls_back_to_the_pty() {
        let unsupported = Err(InitError::Unsupported("unsupported".into()));
        assert!(falls_back_to_pty(false, &unsupported));
        assert!(!falls_back_to_pty(true, &unsupported));
        assert!(!falls_back_to_pty(false, &Err(InitError::Timeout)));
        assert!(!falls_back_to_pty(
            false,
            &Err(InitError::Failed("failed".into()))
        ));
        assert!(!falls_back_to_pty(false, &Ok(ClaudeInit::default())));
    }

    /// `fake-agent`, junto al ejecutable del test o compilado si falta.
    fn fake_agent() -> &'static Path {
        static PATH: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
        PATH.get_or_init(|| {
            let exe = std::env::current_exe()
                .unwrap()
                .parent()
                .unwrap()
                .parent()
                .unwrap()
                .join("fake-agent.exe");
            if !exe.is_file() {
                let status = std::process::Command::new(env!("CARGO"))
                    .args(["build", "--quiet", "--package", "fake-agent"])
                    .status()
                    .unwrap();
                assert!(status.success());
            }
            exe
        })
    }

    /// El manifiesto real de Claude, con el registro y el interruptor de inicialización del agente falso.
    fn claude_manifest(record: &Path, no_init: bool) -> Manifest {
        let mut manifest = Manifest::parse(include_str!("../manifests/claude.toml")).unwrap();
        manifest.entorno.fijar.insert(
            "FAKE_AGENT_RECORD".into(),
            record.to_string_lossy().into_owned(),
        );
        if no_init {
            manifest
                .entorno
                .fijar
                .insert("AF_FAKE_CLAUDE_NO_INIT".into(), "1".into());
        }
        manifest
    }

    /// Los argv que el agente falso recibió, uno por ejecución. Un registro ausente todavía está vacío.
    fn recorded(path: &Path) -> Vec<Vec<String>> {
        std::fs::read_to_string(path)
            .unwrap_or_default()
            .lines()
            .filter_map(|line| {
                let record = serde_json::from_str::<Value>(line).ok()?;
                Some(
                    record
                        .get("argv")?
                        .as_array()?
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect(),
                )
            })
            .collect()
    }

    /// Solo el raspado de `/model` lanza el agente con `--permission-mode` en un PTY.
    fn launched_pty(record: &Path) -> bool {
        recorded(record)
            .iter()
            .any(|argv| argv.iter().any(|arg| arg == "--permission-mode"))
    }

    #[tokio::test]
    async fn probe_claude_reads_models_and_efforts_from_initialize_without_pty() {
        let work = tempfile::tempdir().unwrap();
        let record = work.path().join("record.jsonl");
        let manifest = claude_manifest(&record, false);
        let executable = Executable::resolve(fake_agent()).unwrap();

        let started = std::time::Instant::now();
        let probe = probe_claude(&manifest, executable, work.path(), false).await;
        let elapsed = started.elapsed();

        assert_eq!(probe.estado, EstadoProveedor::Disponible);
        let models = probe.modelos.as_ref().unwrap();
        let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["sonnet", "opus", "haiku"]);
        let haiku = models.iter().find(|model| model.id == "haiku").unwrap();
        assert_eq!(haiku.esfuerzos, ["low", "medium", "high"]);
        assert!(haiku.esfuerzos_leidos);
        assert_eq!(probe.version_cli.as_deref(), Some("2.1.323-fake"));
        let commands = probe.comandos.as_ref().unwrap();
        let code_review = commands
            .iter()
            .find(|command| command.nombre == "code-review")
            .unwrap();
        assert!(code_review.integrado);
        let skill = commands
            .iter()
            .find(|command| command.nombre == "mi-skill")
            .unwrap();
        assert!(!skill.integrado);
        assert!(
            elapsed < Duration::from_secs(2),
            "El sondeo tardó {elapsed:?}"
        );
        // El registro demuestra estructuralmente que no se raspó ninguna TUI.
        assert!(!launched_pty(&record));
    }

    #[tokio::test]
    async fn probe_claude_falls_back_to_pty_only_on_unsupported_init() {
        let work = tempfile::tempdir().unwrap();
        let record = work.path().join("record.jsonl");
        let manifest = claude_manifest(&record, true);
        let executable = Executable::resolve(fake_agent()).unwrap();

        let probe = probe_claude(&manifest, executable.clone(), work.path(), false).await;
        assert!(probe.modelos.is_none());
        assert!(launched_pty(&record));

        std::fs::remove_file(&record).unwrap();
        let probe = probe_claude(&manifest, executable, work.path(), true).await;
        assert!(probe.modelos.is_none());
        // Con el catálogo leído hace poco, ni siquiera una CLI antigua vuelve a abrir el PTY.
        assert!(!launched_pty(&record));
    }
}
