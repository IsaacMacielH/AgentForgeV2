//! Lo que se sabe de cada proveedor, sus presets y sus favoritos. Lo último leído se guarda: la lista
//! aparece al instante y se actualiza en segundo plano, sin gastar tokens.

use std::collections::HashMap;
use std::sync::Arc;

use af_core::ipc::{
    AgenteSesionInfo, ClaveApi, CommandResult, CoreEvent, ErrorCode, ModoInfo, NovedadProveedor,
    ProviderInfo, Secreto,
};
use af_core::model::{
    ArgumentosProveedor, ComandoProveedor, DondeEjecutar, EspacioId, EstadoProveedor, LimiteUso,
    ModeloInfo, OrigenModelos, Preset, PresetId,
};
use af_providers::Manifest;
use af_providers::discover::{self, Probe};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

use crate::{Actor, Message, internal, now_ms};

const PROVIDERS_KEY: &str = "proveedores";
const PROVIDER_ARGS_KEY: &str = "argumentos_proveedor";
const PRESETS_KEY: &str = "presets";
const FAVORITES_KEY: &str = "favoritos";
const LAST_CHOICE_KEY: &str = "ultima_eleccion";
const PLACES_KEY: &str = "donde_se_ejecuta";
/// La clave de API de un proveedor, cifrada y en hexadecimal: `clave_api.<proveedor>`.
const API_KEY_PREFIX: &str = "clave_api.";
/// Una clave más larga no es una clave.
const MAX_API_KEY: usize = 4096;
/// Abrir una TUI para leer modelos pesa: una vez al día, salvo que se pida.
const MODELS_MAX_AGE_MS: u64 = 24 * 60 * 60 * 1000;
/// Nombres como mucho en cada lista de una novedad de versión (`PP-09`).
const MAX_NOVEDAD: usize = 20;

/// Lo que se recuerda de un proveedor.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Known {
    estado: EstadoProveedor,
    detalle: Option<String>,
    modelos: Vec<ModeloInfo>,
    /// Si esos modelos los dijo la CLI.
    leidos: bool,
    /// Cuándo se leyeron.
    #[serde(default)]
    modelos_ms: Option<u64>,
    limites: Vec<LimiteUso>,
    limites_ms: Option<u64>,
    /// Los agentes primarios que anunció la CLI. Vacío si aún no los leyó.
    #[serde(default)]
    agentes_sesion: Vec<AgenteSesionInfo>,
    /// Los perfiles dinámicos de Codex; no son modos activables por el protocolo actual.
    #[serde(default)]
    perfiles_permisos: Vec<ModoInfo>,
    /// Dónde se encontró la última vez.
    #[serde(default)]
    ejecuta_en: Option<String>,
    /// La versión que dijo la CLI, si la dijo sin gastar tokens (`PP-04`).
    #[serde(default)]
    version_cli: Option<String>,
    /// El catálogo global de comandos «/» (`PP-04`): sobrevive en SQLite a reinicios sin red.
    /// La ruta de cada skill de Codex (`ruta_skill`) se guarda con el resto: `PP-06` la necesita.
    #[serde(default)]
    comandos: Vec<ComandoProveedor>,
    /// Lo nuevo de la última actualización de la CLI, hasta que se descarte (`PP-09`).
    #[serde(default)]
    novedad: Option<NovedadProveedor>,
    /// Lo que anunció la CLI sobre inyectar mensajes en el turno en curso (`PP-10`). Sin valor, manda el manifiesto.
    #[serde(default)]
    admite_steer: Option<bool>,
}

impl Default for Known {
    fn default() -> Self {
        Self {
            estado: EstadoProveedor::SinComprobar,
            detalle: None,
            modelos: Vec::new(),
            leidos: false,
            modelos_ms: None,
            limites: Vec::new(),
            limites_ms: None,
            agentes_sesion: Vec::new(),
            perfiles_permisos: Vec::new(),
            ejecuta_en: None,
            version_cli: None,
            comandos: Vec::new(),
            novedad: None,
            admite_steer: None,
        }
    }
}

/// Lo que elegiste la última vez: lo siguiente empieza ahí.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Choice {
    pub agent: String,
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

/// El estado de los proveedores en el actor.
#[derive(Debug, Default)]
pub(crate) struct Providers {
    known: HashMap<String, Known>,
    pub presets: Vec<Preset>,
    pub favorites: Vec<String>,
    pub last_choice: Option<Choice>,
    /// Hay un sondeo en marcha.
    probing: bool,
    /// Lo leído en esta ejecución: el resto viene de la última lectura guardada.
    fresh: Vec<String>,
    /// Dónde eligió el usuario que se ejecute cada CLI. Sin entrada, «Automático» (H10-10).
    pub places: HashMap<String, DondeEjecutar>,
    /// Las distros de WSL que hay.
    pub distros: Vec<String>,
    /// Los argumentos extra locales por proveedor (`PP-12`): globales y de proyecto, guardados en SQLite.
    pub provider_args: Vec<ArgumentosProveedor>,
}

/// Una ventana que ya se reinició no dice nada del presente: se deja de mostrar hasta que la CLI vuelva a
/// hablar de ella.
fn vigentes(limites: &[LimiteUso], ahora_ms: u64) -> Vec<LimiteUso> {
    limites
        .iter()
        .filter(|limite| {
            limite
                .reinicia_ms
                .is_none_or(|reinicia| reinicia > ahora_ms)
        })
        .cloned()
        .collect()
}

/// Lo medido en un sitio no vale en otro: al cambiar de sitio, se olvida hasta que hable la CLI nueva.
fn forget_limits(known: &mut Known) {
    known.limites.clear();
    known.limites_ms = None;
}

/// Solo una lectura presente sustituye lo guardado; un sondeo parcial no borra el resto.
fn merge_discovered(
    known: &mut Known,
    agentes_sesion: Option<Vec<AgenteSesionInfo>>,
    perfiles_permisos: Option<Vec<ModoInfo>>,
    version_cli: Option<String>,
    comandos: Option<Vec<ComandoProveedor>>,
    admite_steer: Option<bool>,
) {
    if let Some(agentes) = agentes_sesion {
        known.agentes_sesion = agentes;
    }
    if let Some(perfiles) = perfiles_permisos {
        known.perfiles_permisos = perfiles;
    }
    if let Some(version) = version_cli {
        known.version_cli = Some(version);
    }
    if let Some(comandos) = comandos {
        known.comandos = comandos
            .into_iter()
            .take(af_providers::commands::MAX_COMMANDS)
            .collect();
    }
    if let Some(admite) = admite_steer {
        known.admite_steer = Some(admite);
    }
}

/// Lo que manda sobre inyectar en caliente: lo que la CLI anunció al sondear, y si no lo dijo, su manifiesto.
fn effective_steer(manifest: &Manifest, known: Option<&Known>) -> bool {
    known
        .and_then(|known| known.admite_steer)
        .unwrap_or(manifest.admite_steer)
}

/// Nombres nuevos de una lista, en su orden y sin repetir, recortados a `MAX_NOVEDAD`.
fn new_names<'a>(candidates: impl Iterator<Item = &'a str>, previous: &[&str]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in candidates {
        if names.len() >= MAX_NOVEDAD {
            break;
        }
        if !previous.contains(&name) && !names.iter().any(|known| known == name) {
            names.push(name.to_owned());
        }
    }
    names
}

/// Lo que una versión nueva de una CLI trae de nuevo, o nada si no hay aviso que dar (`PP-09`).
///
/// La primera lectura de una CLI fija su línea base en silencio: sin versión anterior conocida no
/// hay «antes» con el que comparar. `agy` nunca produce novedades (Q11).
pub(crate) fn diff_provider_catalog(
    provider_id: &str,
    old_version: Option<&str>,
    new_version: Option<&str>,
    old_commands: &[ComandoProveedor],
    new_commands: &[ComandoProveedor],
    old_modes: &[String],
    new_modes: &[String],
) -> Option<NovedadProveedor> {
    if provider_id == "agy" {
        return None;
    }
    let (old_version, new_version) = (old_version?, new_version?);
    if old_version == new_version {
        return None;
    }
    let old_command_names: Vec<&str> = old_commands
        .iter()
        .map(|command| command.nombre.as_str())
        .collect();
    // Solo lo integrado avisa: una skill que el usuario acaba de crear no es una novedad de la CLI.
    let comandos_nuevos = new_names(
        new_commands
            .iter()
            .filter(|command| command.integrado)
            .map(|command| command.nombre.as_str()),
        &old_command_names,
    );
    let old_mode_names: Vec<&str> = old_modes.iter().map(String::as_str).collect();
    let modos_nuevos = new_names(new_modes.iter().map(String::as_str), &old_mode_names);
    if comandos_nuevos.is_empty() && modos_nuevos.is_empty() {
        return None;
    }
    Some(NovedadProveedor {
        version_anterior: old_version.to_owned(),
        version_nueva: new_version.to_owned(),
        comandos_nuevos,
        modos_nuevos,
    })
}

/// Une una novedad recién detectada con la que ya esperaba «Entendido» (`PP-09`, precisión 1):
/// se conserva la versión anterior original, manda la versión nueva más reciente y las listas se
/// unen sin repetir. Sin novedad nueva, la pendiente queda tal cual.
fn update_pending_novedad(pending: &mut Option<NovedadProveedor>, fresh: Option<NovedadProveedor>) {
    let Some(fresh) = fresh else {
        return;
    };
    match pending {
        None => *pending = Some(fresh),
        Some(kept) => {
            kept.version_nueva = fresh.version_nueva;
            for name in fresh.comandos_nuevos {
                if kept.comandos_nuevos.len() >= MAX_NOVEDAD {
                    break;
                }
                if !kept.comandos_nuevos.contains(&name) {
                    kept.comandos_nuevos.push(name);
                }
            }
            for name in fresh.modos_nuevos {
                if kept.modos_nuevos.len() >= MAX_NOVEDAD {
                    break;
                }
                if !kept.modos_nuevos.contains(&name) {
                    kept.modos_nuevos.push(name);
                }
            }
        }
    }
}

/// Los modos que ya se conocían: agentes de sesión y perfiles dinámicos, por su identificador.
fn known_mode_names(known: &Known) -> Vec<String> {
    known
        .agentes_sesion
        .iter()
        .map(|agent| agent.id.clone())
        .chain(
            known
                .perfiles_permisos
                .iter()
                .map(|perfil| perfil.id.clone()),
        )
        .collect()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(text.get(index..index + 2)?, 16).ok())
        .collect()
}

/// Una clave que se puede guardar: sin espacios alrededor, sin saltos ni controles, y no enorme.
fn clean_key(text: &str) -> Result<&str, &'static str> {
    let key = text.trim();
    if key.is_empty() {
        return Err("la clave está vacía");
    }
    if key.len() > MAX_API_KEY {
        return Err("la clave es demasiado larga");
    }
    if key.chars().any(char::is_control) {
        return Err("la clave no puede llevar saltos de línea ni caracteres de control");
    }
    Ok(key)
}

fn info_of(
    manifest: &Manifest,
    known: Option<&Known>,
    fresh: bool,
    donde: &DondeEjecutar,
    key_saved: bool,
) -> ProviderInfo {
    let fallback: Vec<ModeloInfo> = manifest
        .modelos
        .iter()
        .map(|model| ModeloInfo {
            id: model.id.clone(),
            nombre: model.nombre.clone(),
            esfuerzos: Vec::new(),
            esfuerzo_predeterminado: None,
            esfuerzos_leidos: false,
        })
        .collect();
    let read = known.filter(|known| known.leidos && !known.modelos.is_empty());
    let (mut modelos, origen) = match read {
        Some(known) if fresh => (known.modelos.clone(), OrigenModelos::Cli),
        Some(known) => (known.modelos.clone(), OrigenModelos::Ultima),
        None => (fallback, OrigenModelos::Manifiesto),
    };
    // El manifiesto solo completa lo que la CLI no leyó: un vacío ya leído significa que el
    // modelo no admite esfuerzo, no un dato que falte.
    for model in modelos
        .iter_mut()
        .filter(|model| model.esfuerzos.is_empty() && !model.esfuerzos_leidos)
    {
        model.esfuerzos = manifest.efforts_of(Some(&model.id));
    }
    // Sin modelo, Codex usa el que `model/list` marca como predeterminado, que va primero.
    let esfuerzos_predeterminado = if manifest.esfuerzo.is_some() {
        manifest.efforts_of(None)
    } else if origen == OrigenModelos::Manifiesto {
        Vec::new()
    } else {
        modelos
            .first()
            .map(|model| model.esfuerzos.clone())
            .unwrap_or_default()
    };
    ProviderInfo {
        id: manifest.id.clone(),
        nombre: manifest.nombre.clone(),
        letra: manifest.letra.clone(),
        color: manifest.color.clone(),
        estado: known.map_or(EstadoProveedor::SinComprobar, |known| known.estado),
        detalle: known.and_then(|known| known.detalle.clone()),
        login: manifest.login.clone(),
        aviso: manifest.aviso.clone(),
        tarjetas: manifest.tarjetas,
        informa_limites: manifest.limites,
        modelos,
        esfuerzos_predeterminado,
        origen_modelos: origen,
        modos: manifest
            .modos
            .iter()
            .map(|entry| ModoInfo {
                id: entry.id.clone(),
                etiqueta: entry.etiqueta.clone(),
                modo: entry.modo,
                cobertura: entry.cobertura.clone(),
                descripcion: entry.descripcion.clone(),
                barrera: entry.barrera,
                pide_confirmacion: entry.pide_confirmacion,
            })
            .collect(),
        agentes_sesion: known
            .filter(|known| !known.agentes_sesion.is_empty())
            .map_or_else(
                || manifest.agentes_sesion.clone(),
                |known| known.agentes_sesion.clone(),
            ),
        limites: known.map_or_else(Vec::new, |known| vigentes(&known.limites, now_ms())),
        limites_ms: known.and_then(|known| known.limites_ms),
        donde: donde.clone(),
        ejecuta_en: known.and_then(|known| known.ejecuta_en.clone()),
        admite_wsl: manifest.localizar.wsl.is_some(),
        admite_steer: effective_steer(manifest, known),
        clave: manifest.clave.as_ref().map(|clave| ClaveApi {
            ayuda: clave.ayuda.clone(),
            guardada: key_saved,
        }),
        version_cli: known.and_then(|known| known.version_cli.clone()),
        comandos: known.map_or_else(Vec::new, |known| known.comandos.clone()),
        novedad: known.and_then(|known| known.novedad.clone()),
    }
}

/// `proveedor/modelo`: la clave de un favorito.
fn favorite_key(provider: &str, model: &str) -> String {
    format!("{provider}/{model}")
}

impl Actor {
    fn read_setting<T: for<'de> Deserialize<'de>>(&self, key: &str) -> Option<T> {
        let text = self.storage.setting(key).ok()??;
        serde_json::from_str(&text).ok()
    }

    fn write_setting<T: Serialize>(&self, key: &str, value: &T) -> Result<(), String> {
        let text = serde_json::to_string(value).map_err(|error| error.to_string())?;
        self.storage
            .set_setting(key, Some(&text))
            .map_err(|error| error.to_string())
    }

    /// Lee lo guardado.
    pub(crate) fn load_providers(&mut self) {
        self.providers.known = self.read_setting(PROVIDERS_KEY).unwrap_or_default();
        self.providers.presets = self.read_setting(PRESETS_KEY).unwrap_or_default();
        self.providers.favorites = self.read_setting(FAVORITES_KEY).unwrap_or_default();
        self.providers.last_choice = self.read_setting(LAST_CHOICE_KEY);
        self.providers.places = self.read_setting(PLACES_KEY).unwrap_or_default();
        self.providers.provider_args = self.read_setting(PROVIDER_ARGS_KEY).unwrap_or_default();
        self.repair_legacy_models();
    }

    /// Una versión anterior leyó «Opus» como el modelo `claude-opus`, que no existe. Esa lista se descarta para que
    /// se lea otra vez al arrancar, y lo último que se eligió vuelve al alias que sí vale.
    fn repair_legacy_models(&mut self) {
        let mut repaired = false;
        if let Some(known) = self.providers.known.get_mut("claude")
            && known
                .modelos
                .iter()
                .any(|model| af_providers::claude::legacy_alias(&model.id).is_some())
        {
            known.modelos.clear();
            known.leidos = false;
            known.modelos_ms = None;
            repaired = true;
        }
        if let Some(choice) = self.providers.last_choice.as_mut()
            && choice.agent == "claude"
            && let Some(alias) = choice
                .model
                .as_deref()
                .and_then(af_providers::claude::legacy_alias)
        {
            choice.model = Some(alias.to_owned());
            repaired = true;
        }
        if repaired {
            self.save_known();
            if let Some(choice) = self.providers.last_choice.clone()
                && let Err(error) = self.write_setting(LAST_CHOICE_KEY, &choice)
            {
                tracing::error!(%error, "no se pudo guardar la última elección");
            }
        }
    }

    /// Dónde se ejecuta una CLI.
    pub(crate) fn place_of(&self, id: &str) -> DondeEjecutar {
        self.providers.places.get(id).cloned().unwrap_or_default()
    }

    fn save_known(&self) {
        if let Err(error) = self.write_setting(PROVIDERS_KEY, &self.providers.known) {
            tracing::error!(%error, "no se pudo guardar lo leído de los proveedores");
        }
    }

    /// Los niveles de esfuerzo de un modelo, sin modelo los del predeterminado. Vacío si no se elige.
    pub(crate) fn effort_levels(&self, agent: &str, model: Option<&str>) -> Vec<String> {
        let Some(info) = self
            .provider_infos()
            .into_iter()
            .find(|info| info.id == agent)
        else {
            return Vec::new();
        };
        match model {
            None => info.esfuerzos_predeterminado,
            // Un modelo que no está en la lista: el manifiesto, si lo declara.
            Some(model) => info
                .modelos
                .into_iter()
                .find(|known| known.id == model)
                .map_or_else(
                    || {
                        self.registry
                            .get(agent)
                            .map(|manifest| manifest.efforts_of(Some(model)))
                            .unwrap_or_default()
                    },
                    |known| known.esfuerzos,
                ),
        }
    }

    /// Los límites de uso vigentes de una CLI: los que ya se reiniciaron no cuentan.
    pub(crate) fn limits_of(&self, agent: &str) -> Vec<LimiteUso> {
        self.providers
            .known
            .get(agent)
            .map_or_else(Vec::new, |known| vigentes(&known.limites, now_ms()))
    }

    /// Los perfiles dinámicos descubiertos de una CLI. No forman parte de `ProviderInfo.modos`.
    pub(crate) fn discovered_profiles(&self, agent: &str) -> Vec<ModoInfo> {
        self.providers
            .known
            .get(agent)
            .map_or_else(Vec::new, |known| known.perfiles_permisos.clone())
    }

    /// Lo que se muestra de cada proveedor.
    pub(crate) fn provider_infos(&self) -> Vec<ProviderInfo> {
        self.registry
            .all()
            .iter()
            .map(|manifest| {
                info_of(
                    manifest,
                    self.providers.known.get(&manifest.id),
                    self.providers.fresh.contains(&manifest.id),
                    &self.place_of(&manifest.id),
                    self.has_api_key(&manifest.id),
                )
            })
            .collect()
    }

    /// Si el proveedor de una conversación admite inyectar en caliente (`PP-10`): manda lo sondeado.
    pub(crate) fn admite_steer_of(&self, manifest: &Manifest) -> bool {
        effective_steer(manifest, self.providers.known.get(&manifest.id))
    }

    fn emit_providers(&mut self) {
        let providers = self.provider_infos();
        let distros_wsl = self.providers.distros.clone();
        self.emit(CoreEvent::ProvidersChanged {
            providers,
            distros_wsl,
        });
    }

    pub(crate) fn on_distros(&mut self, distros: Vec<String>) {
        if self.providers.distros != distros {
            self.providers.distros = distros;
            self.emit_providers();
        }
    }

    /// Elige dónde se ejecuta una CLI y la vuelve a comprobar ahí. Lo que ya localizó no se reutiliza.
    pub(crate) fn set_place(&mut self, provider: &str, donde: DondeEjecutar) -> CommandResult {
        let Some(manifest) = self.registry.get(provider) else {
            return CommandResult::Error {
                code: ErrorCode::ProviderMissing,
                message: format!("el proveedor {provider} no existe"),
            };
        };
        match &donde {
            DondeEjecutar::Wsl { .. } if manifest.localizar.wsl.is_none() => {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message: format!("{} solo se puede ejecutar en Windows", manifest.nombre),
                };
            }
            DondeEjecutar::Wsl { distro } if distro.trim().is_empty() => {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message: "falta la distro de WSL".to_owned(),
                };
            }
            _ => {}
        }
        if donde == DondeEjecutar::Automatico {
            self.providers.places.remove(provider);
        } else {
            self.providers.places.insert(provider.to_owned(), donde);
        }
        if let Err(error) = self.write_setting(PLACES_KEY, &self.providers.places) {
            return internal(&error);
        }
        self.located.remove(provider);
        let known = self.providers.known.entry(provider.to_owned()).or_default();
        known.ejecuta_en = None;
        known.estado = EstadoProveedor::SinComprobar;
        known.detalle = None;
        forget_limits(known);
        self.save_known();
        self.emit_providers();
        self.probe_one(provider);
        CommandResult::Done
    }

    /// Si hay una clave de API guardada para este proveedor. No hace falta descifrarla.
    fn has_api_key(&self, provider: &str) -> bool {
        self.storage
            .setting(&format!("{API_KEY_PREFIX}{provider}"))
            .ok()
            .flatten()
            .is_some()
    }

    /// La clave de API guardada, descifrada. Solo para el entorno del proceso que la usa.
    pub(crate) fn api_key(&self, provider: &str) -> Option<String> {
        let stored = self
            .storage
            .setting(&format!("{API_KEY_PREFIX}{provider}"))
            .ok()??;
        let Some(sealed) = unhex(&stored) else {
            tracing::warn!(provider, "la clave guardada está dañada");
            return None;
        };
        match (self.config.secretos.descifrar)(&sealed) {
            Ok(plain) => String::from_utf8(plain).ok(),
            Err(error) => {
                // Por ejemplo, la base de datos de otro usuario de Windows: hay que volver a ponerla.
                tracing::warn!(provider, %error, "no se pudo descifrar la clave guardada");
                None
            }
        }
    }

    /// Guarda cifrada la clave de API de un proveedor, o la quita, y lo vuelve a comprobar.
    pub(crate) fn set_key(&mut self, provider: &str, clave: Option<Secreto>) -> CommandResult {
        let Some(manifest) = self.registry.get(provider) else {
            return CommandResult::Error {
                code: ErrorCode::ProviderMissing,
                message: format!("el proveedor {provider} no existe"),
            };
        };
        if manifest.clave.is_none() {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: format!("{} no usa clave de API", manifest.nombre),
            };
        }
        let setting = format!("{API_KEY_PREFIX}{provider}");
        let stored = match &clave {
            Some(Secreto(text)) => {
                let key = match clean_key(text) {
                    Ok(key) => key,
                    Err(message) => {
                        return CommandResult::Error {
                            code: ErrorCode::BadRequest,
                            message: message.to_owned(),
                        };
                    }
                };
                match (self.config.secretos.cifrar)(key.as_bytes()) {
                    Ok(sealed) => Some(hex(&sealed)),
                    Err(error) => {
                        return internal(&format!("no se pudo cifrar la clave: {error}"));
                    }
                }
            }
            None => None,
        };
        if let Err(error) = self.storage.set_setting(&setting, stored.as_deref()) {
            return internal(&error.to_string());
        }
        let known = self.providers.known.entry(provider.to_owned()).or_default();
        known.estado = EstadoProveedor::SinComprobar;
        known.detalle = None;
        self.save_known();
        self.emit_providers();
        self.probe_one(provider);
        CommandResult::Done
    }

    /// Comprueba una sola CLI, donde se eligió.
    fn probe_one(&self, provider: &str) {
        if !self.config.discover {
            return;
        }
        let registry = Arc::clone(&self.registry);
        let messages: mpsc::Sender<Message> = self.messages.clone();
        let base = self.config.data_dir.join("sondeos");
        let id = provider.to_owned();
        let donde = self.place_of(provider);
        let key = self.api_key(provider);
        tokio::spawn(async move {
            let Some(manifest) = registry.get(&id) else {
                return;
            };
            let probe =
                discover::probe(manifest, &donde, &base.join(&id), true, key.as_deref()).await;
            let _ = messages.send(Message::ProviderProbed { id, probe }).await;
        });
    }

    /// Sondea en segundo plano, de uno en uno: lanzar cuatro CLIs a la vez pesa demasiado.
    pub(crate) fn start_discovery(&mut self, force: bool) {
        if self.providers.probing || !self.config.discover {
            return;
        }
        self.providers.probing = true;
        let now = now_ms();
        let recent: Vec<String> = self
            .providers
            .known
            .iter()
            .filter(|(_, known)| {
                !force
                    && known
                        .modelos_ms
                        .is_some_and(|read| now.saturating_sub(read) < MODELS_MAX_AGE_MS)
            })
            .map(|(id, _)| id.clone())
            .collect();
        let registry = Arc::clone(&self.registry);
        let messages: mpsc::Sender<Message> = self.messages.clone();
        let base = self.config.data_dir.join("sondeos");
        let places = self.providers.places.clone();
        let keys: HashMap<String, String> = self
            .registry
            .all()
            .iter()
            .filter(|manifest| manifest.clave.is_some())
            .filter_map(|manifest| Some((manifest.id.clone(), self.api_key(&manifest.id)?)))
            .collect();
        tokio::spawn(async move {
            let distros = af_providers::wsl::distros().await;
            if messages.send(Message::WslDistros(distros)).await.is_err() {
                return;
            }
            for manifest in registry.all() {
                let recent = recent.contains(&manifest.id);
                let donde = places.get(&manifest.id).cloned().unwrap_or_default();
                let key = keys.get(&manifest.id).map(String::as_str);
                let probe =
                    discover::probe(manifest, &donde, &base.join(&manifest.id), recent, key).await;
                let message = Message::ProviderProbed {
                    id: manifest.id.clone(),
                    probe,
                };
                if messages.send(message).await.is_err() {
                    return;
                }
            }
            let _ = messages.send(Message::DiscoveryDone).await;
        });
    }

    pub(crate) fn discovery_done(&mut self) {
        self.providers.probing = false;
    }

    /// Lo que se averiguó. Lo que no se pudo leer conserva lo anterior.
    pub(crate) fn on_probed(&mut self, id: &str, probe: Probe) {
        let known = self.providers.known.entry(id.to_owned()).or_default();
        // El vigilante de versión (`PP-09`) compara lo leído con la línea base guardada antes de
        // pisarla: lo que este sondeo no leyó vale lo anterior, para no inventar novedades.
        let old_modes = known_mode_names(known);
        let agentes = probe
            .agentes_sesion
            .clone()
            .unwrap_or_else(|| known.agentes_sesion.clone());
        let perfiles = probe
            .perfiles_permisos
            .clone()
            .unwrap_or_else(|| known.perfiles_permisos.clone());
        let new_modes: Vec<String> = agentes
            .iter()
            .map(|agent| agent.id.clone())
            .chain(perfiles.iter().map(|perfil| perfil.id.clone()))
            .collect();
        let new_commands = probe
            .comandos
            .clone()
            .unwrap_or_else(|| known.comandos.clone());
        let new_version = probe
            .version_cli
            .clone()
            .or_else(|| known.version_cli.clone());
        let diff = diff_provider_catalog(
            id,
            known.version_cli.as_deref(),
            new_version.as_deref(),
            &known.comandos,
            &new_commands,
            &old_modes,
            &new_modes,
        );
        update_pending_novedad(&mut known.novedad, diff);
        merge_discovered(
            known,
            probe.agentes_sesion,
            probe.perfiles_permisos,
            probe.version_cli,
            probe.comandos,
            probe.admite_steer,
        );
        // Un turno ya demostró que funciona: un sondeo que no sabe no lo borra.
        if probe.estado != EstadoProveedor::SinComprobar
            || known.estado == EstadoProveedor::SinInstalar
        {
            known.estado = probe.estado;
        }
        known.detalle = probe.detalle;
        known.ejecuta_en = probe.ejecuta_en;
        if let Some(modelos) = probe.modelos {
            known.modelos = modelos;
            known.leidos = true;
            known.modelos_ms = Some(now_ms());
            self.providers.fresh.push(id.to_owned());
        }
        if let Some(limites) = probe.limites {
            known.limites = limites;
            known.limites_ms = Some(now_ms());
        }
        self.save_known();
        self.emit_providers();
    }

    /// Un turno también informa.
    pub(crate) fn note_state(
        &mut self,
        id: &str,
        estado: EstadoProveedor,
        detalle: Option<String>,
    ) {
        let known = self.providers.known.entry(id.to_owned()).or_default();
        if known.estado == estado && known.detalle == detalle {
            return;
        }
        known.estado = estado;
        known.detalle = detalle;
        self.save_known();
        self.emit_providers();
    }

    /// Descarta el aviso de novedades de una CLI: queda limpio aunque ya no hubiera nada.
    pub(crate) fn dismiss_provider_news(&mut self, provider: &str) -> CommandResult {
        if self.registry.get(provider).is_none() {
            return CommandResult::Error {
                code: ErrorCode::ProviderMissing,
                message: format!("el proveedor {provider} no existe"),
            };
        }
        let cleared = match self.providers.known.get_mut(provider) {
            Some(known) if known.novedad.is_some() => {
                known.novedad = None;
                true
            }
            _ => false,
        };
        if cleared {
            self.save_known();
            self.emit_providers();
        }
        CommandResult::Done
    }

    /// Los argumentos extra efectivos de un proveedor en un proyecto: los globales seguidos de los del
    /// proyecto, vueltos a validar (`PP-12`). Si algo guardado ya no vale (el manifiesto cambió, la
    /// lista se tocó a mano en SQLite), el error dice por qué y el turno no llega a lanzarse.
    pub(crate) fn extra_args_for(
        &self,
        manifest: &Manifest,
        espacio: &EspacioId,
    ) -> Result<Vec<String>, String> {
        self.combined_extra_args(manifest, Some(espacio))
    }

    /// Los argumentos extra globales de un proveedor, vueltos a validar (PP-12): los turnos
    /// auxiliares no tienen proyecto, así que les aplican solo los globales.
    pub(crate) fn global_extra_args(&self, manifest: &Manifest) -> Result<Vec<String>, String> {
        self.combined_extra_args(manifest, None)
    }

    /// Global seguido de proyecto (o solo global si `espacio` es `None`), revalidado.
    fn combined_extra_args(
        &self,
        manifest: &Manifest,
        espacio: Option<&EspacioId>,
    ) -> Result<Vec<String>, String> {
        let mut ambitos: Vec<Option<EspacioId>> = vec![None];
        if let Some(espacio) = espacio {
            ambitos.push(Some(espacio.clone()));
        }
        let mut combinados = Vec::new();
        for ambito in ambitos {
            for entrada in &self.providers.provider_args {
                if entrada.proveedor == manifest.id && entrada.espacio == ambito {
                    combinados.extend(entrada.argumentos.iter().cloned());
                }
            }
        }
        af_providers::extra_args::validate_extra_args(manifest, &combinados)
    }

    /// Guarda (o borra con la lista vacía) los argumentos extra locales de un proveedor, globales o de
    /// un proyecto. La validación es la de `validate_extra_args`, y la suma global + proyecto se
    /// comprueba aquí para cada proyecto afectado: el error sale al guardar, no al lanzar un turno.
    pub(crate) fn set_provider_args(
        &mut self,
        proveedor: &str,
        espacio: Option<EspacioId>,
        argumentos: Vec<String>,
    ) -> CommandResult {
        let Some(manifest) = self.registry.get(proveedor).cloned() else {
            return CommandResult::Error {
                code: ErrorCode::ProviderMissing,
                message: format!("el proveedor {proveedor} no existe"),
            };
        };
        if let Some(espacio_id) = &espacio {
            match self.storage.espacios() {
                Ok(list) if list.iter().any(|known| &known.id == espacio_id) => {}
                Ok(_) => {
                    return CommandResult::Error {
                        code: ErrorCode::BadRequest,
                        message: "ese proyecto no existe".to_owned(),
                    };
                }
                Err(error) => return internal(&error.to_string()),
            }
        }
        if let Err(message) = af_providers::extra_args::validate_extra_args(&manifest, &argumentos)
        {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message,
            };
        }
        let mut candidato: Vec<ArgumentosProveedor> = self
            .providers
            .provider_args
            .iter()
            .filter(|entrada| !(entrada.proveedor == proveedor && entrada.espacio == espacio))
            .cloned()
            .collect();
        if !argumentos.is_empty() {
            candidato.push(ArgumentosProveedor {
                proveedor: proveedor.to_owned(),
                espacio: espacio.clone(),
                argumentos,
            });
        }
        // La suma de cada ámbito afectado tiene que seguir valiendo por sí misma.
        let mut ambitos: Vec<Option<EspacioId>> = vec![espacio.clone()];
        if espacio.is_none() {
            for entrada in &candidato {
                if entrada.proveedor == proveedor && !ambitos.contains(&entrada.espacio) {
                    ambitos.push(entrada.espacio.clone());
                }
            }
        }
        for ambito in ambitos {
            let mut combinados = Vec::new();
            // El ámbito global entra una sola vez en la suma: si el ámbito a comprobar es el
            // global, interior y ámbito serían el mismo `None` contado dos veces.
            let mut interiores: Vec<Option<EspacioId>> = vec![None];
            if ambito.is_some() {
                interiores.push(ambito.clone());
            }
            for interior in interiores {
                for entrada in &candidato {
                    if entrada.proveedor == proveedor && entrada.espacio == interior {
                        combinados.extend(entrada.argumentos.iter().cloned());
                    }
                }
            }
            if combinados.len() > af_providers::extra_args::MAX_EXTRA_ARGS {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message: format!(
                        "entre los argumentos globales y los del proyecto hay {} (máximo {})",
                        combinados.len(),
                        af_providers::extra_args::MAX_EXTRA_ARGS
                    ),
                };
            }
            if let Err(message) =
                af_providers::extra_args::validate_extra_args(&manifest, &combinados)
            {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message,
                };
            }
        }
        self.providers.provider_args = candidato;
        if let Err(error) = self.write_setting(PROVIDER_ARGS_KEY, &self.providers.provider_args) {
            return internal(&error);
        }
        let argumentos = self.providers.provider_args.clone();
        self.emit(CoreEvent::ProviderArgsChanged { argumentos });
        CommandResult::Done
    }

    /// El catálogo global de comandos de un proveedor, tal como quedó guardado.
    pub(crate) fn known_commands(&self, agent: &str) -> Vec<ComandoProveedor> {
        self.providers
            .known
            .get(agent)
            .map_or_else(Vec::new, |known| known.comandos.clone())
    }

    /// El catálogo que un turno anunció (`available_commands_update` de ACP, `PP-04`).
    pub(crate) fn note_commands(&mut self, id: &str, comandos: Vec<ComandoProveedor>) {
        if comandos.is_empty() {
            return;
        }
        let known = self.providers.known.entry(id.to_owned()).or_default();
        if known.comandos == comandos {
            return;
        }
        known.comandos = comandos
            .into_iter()
            .take(af_providers::commands::MAX_COMMANDS)
            .collect();
        self.save_known();
        self.emit_providers();
    }

    /// Los límites que dijo un turno.
    pub(crate) fn note_limits(&mut self, id: &str, limites: Vec<LimiteUso>) {
        if limites.is_empty() {
            return;
        }
        let known = self.providers.known.entry(id.to_owned()).or_default();
        known.limites = limites;
        known.limites_ms = Some(now_ms());
        self.save_known();
        self.emit_providers();
    }

    /// Lo que elegiste queda como punto de partida de lo siguiente.
    pub(crate) fn remember_choice(
        &mut self,
        agent: &str,
        model: Option<&str>,
        effort: Option<&str>,
    ) {
        let choice = Choice {
            agent: agent.to_owned(),
            model: model.map(str::to_owned),
            effort: effort.map(str::to_owned),
        };
        if let Err(error) = self.write_setting(LAST_CHOICE_KEY, &choice) {
            tracing::error!(%error, "no se pudo guardar la elección");
        }
        self.providers.last_choice = Some(choice);
    }

    fn emit_choices(&mut self) {
        let presets = self.providers.presets.clone();
        let favorites = self.providers.favorites.clone();
        self.emit(CoreEvent::ChoicesChanged { presets, favorites });
    }

    pub(crate) fn save_preset(
        &mut self,
        nombre: String,
        proveedor: String,
        modelo: Option<String>,
    ) -> CommandResult {
        let nombre = nombre.trim().to_owned();
        if nombre.is_empty() {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "un preset necesita un nombre".to_owned(),
            };
        }
        if self.registry.get(&proveedor).is_none() {
            return CommandResult::Error {
                code: ErrorCode::ProviderMissing,
                message: format!("el proveedor {proveedor} no existe"),
            };
        }
        // El mismo nombre sustituye al anterior.
        self.providers
            .presets
            .retain(|preset| preset.nombre != nombre);
        let id = PresetId(self.next_id("p"));
        self.providers.presets.push(Preset {
            id,
            nombre,
            proveedor,
            modelo,
        });
        if let Err(error) = self.write_setting(PRESETS_KEY, &self.providers.presets) {
            return internal(&error);
        }
        self.emit_choices();
        CommandResult::Done
    }

    pub(crate) fn remove_preset(&mut self, id: &PresetId) -> CommandResult {
        self.providers.presets.retain(|preset| preset.id != *id);
        if let Err(error) = self.write_setting(PRESETS_KEY, &self.providers.presets) {
            return internal(&error);
        }
        self.emit_choices();
        CommandResult::Done
    }

    pub(crate) fn set_favorite(
        &mut self,
        proveedor: &str,
        modelo: &str,
        favorito: bool,
    ) -> CommandResult {
        let key = favorite_key(proveedor, modelo);
        self.providers.favorites.retain(|known| *known != key);
        if favorito {
            self.providers.favorites.push(key);
        }
        if let Err(error) = self.write_setting(FAVORITES_KEY, &self.providers.favorites) {
            return internal(&error);
        }
        self.emit_choices();
        CommandResult::Done
    }
}

#[cfg(test)]
mod tests {
    use af_providers::Registry;

    use super::*;

    #[test]
    fn keys_are_stored_as_hex_and_checked_before_saving() {
        assert_eq!(unhex(&hex(&[0, 15, 255])), Some(vec![0, 15, 255]));
        assert_eq!(unhex("abc"), None);
        assert_eq!(unhex("zz"), None);
        assert_eq!(clean_key("  sk-1  "), Ok("sk-1"));
        assert!(clean_key("   ").is_err());
        assert!(clean_key("sk\n1").is_err());
        assert!(clean_key(&"x".repeat(MAX_API_KEY + 1)).is_err());
    }

    #[test]
    fn the_models_say_where_they_came_from() {
        let registry = Registry::load(None);
        let claude = registry.get("claude").unwrap();
        let auto = DondeEjecutar::Automatico;
        let empty = info_of(claude, None, false, &auto, false);
        assert_eq!(empty.origen_modelos, OrigenModelos::Manifiesto);
        assert!(!empty.modelos.is_empty());
        assert_eq!(empty.estado, EstadoProveedor::SinComprobar);

        let known = Known {
            modelos: vec![ModeloInfo {
                id: "x".into(),
                nombre: "X".into(),
                esfuerzos: Vec::new(),
                esfuerzo_predeterminado: None,
                esfuerzos_leidos: false,
            }],
            leidos: true,
            ..Known::default()
        };
        assert_eq!(
            info_of(claude, Some(&known), false, &auto, false).origen_modelos,
            OrigenModelos::Ultima
        );
        assert_eq!(
            info_of(claude, Some(&known), true, &auto, false).origen_modelos,
            OrigenModelos::Cli
        );
    }

    #[test]
    fn each_model_says_its_effort_levels() {
        let registry = Registry::load(None);
        let auto = DondeEjecutar::Automatico;
        let claude = info_of(registry.get("claude").unwrap(), None, false, &auto, false);
        let levels = |id: &str| {
            claude
                .modelos
                .iter()
                .find(|model| model.id == id)
                .unwrap()
                .esfuerzos
                .clone()
        };
        assert_eq!(levels("opus"), ["low", "medium", "high", "xhigh", "max"]);
        assert!(levels("haiku").is_empty());
        assert_eq!(claude.esfuerzos_predeterminado.len(), 5);

        // Codex los dice por modelo; sin modelo, los del primero, que es su predeterminado.
        let codex = registry.get("codex").unwrap();
        let read = |esfuerzos: Vec<String>| ModeloInfo {
            id: "m".into(),
            nombre: "M".into(),
            esfuerzos,
            esfuerzo_predeterminado: None,
            esfuerzos_leidos: false,
        };
        let known = Known {
            modelos: vec![read(vec!["low".into(), "high".into()]), read(Vec::new())],
            leidos: true,
            ..Known::default()
        };
        let info = info_of(codex, Some(&known), true, &auto, false);
        assert_eq!(info.esfuerzos_predeterminado, ["low", "high"]);
        assert!(info.modelos[1].esfuerzos.is_empty());
        assert!(
            info_of(codex, None, false, &auto, false)
                .esfuerzos_predeterminado
                .is_empty()
        );
    }

    #[test]
    fn a_claude_model_without_effort_support_gets_no_effort_levels() {
        let registry = Registry::load(None);
        let claude = registry.get("claude").unwrap();
        let auto = DondeEjecutar::Automatico;
        let known = Known {
            modelos: vec![ModeloInfo {
                // `opus` sí lleva niveles en el manifiesto: si el vacío de la CLI no mandara, se verían.
                id: "opus".into(),
                nombre: "Opus".into(),
                esfuerzos: Vec::new(),
                esfuerzo_predeterminado: None,
                esfuerzos_leidos: true,
            }],
            leidos: true,
            ..Known::default()
        };

        // `initialize` respondió que ese modelo no admite esfuerzo: ese vacío es un dato y no debe
        // rellenarse con los cinco niveles que el manifiesto tiene para `opus`.
        let info = info_of(claude, Some(&known), true, &auto, false);
        assert!(info.modelos[0].esfuerzos.is_empty());
    }

    fn limite(etiqueta: &str, reinicia_ms: Option<u64>, alcanzado: bool) -> LimiteUso {
        LimiteUso {
            etiqueta: etiqueta.to_owned(),
            usado_pct: Some(100),
            reinicia_ms,
            alcanzado,
            ventana_ms: None,
        }
    }

    #[test]
    fn a_window_that_already_reset_is_no_longer_shown() {
        let limites = [
            limite("5 horas", Some(1_000), true),
            limite("7 días", Some(3_000), false),
            limite("sin reinicio", None, true),
        ];
        let vivos = vigentes(&limites, 2_000);
        let etiquetas: Vec<&str> = vivos
            .iter()
            .map(|limite| limite.etiqueta.as_str())
            .collect();
        assert_eq!(etiquetas, ["7 días", "sin reinicio"]);
    }

    #[test]
    fn changing_place_forgets_the_limits_of_the_old_one() {
        let mut known = Known {
            limites: vec![limite("5 horas", Some(9_999), true)],
            limites_ms: Some(1_000),
            ..Known::default()
        };
        forget_limits(&mut known);
        assert!(known.limites.is_empty());
        assert_eq!(known.limites_ms, None);
    }

    #[test]
    fn probed_session_agents_replace_the_manifest_fallback() {
        let registry = Registry::load(None);
        let opencode = registry.get("opencode").unwrap();
        let auto = DondeEjecutar::Automatico;
        let fallback = info_of(opencode, Some(&Known::default()), false, &auto, false);
        assert_eq!(fallback.agentes_sesion, opencode.agentes_sesion);
        assert!(
            fallback
                .agentes_sesion
                .iter()
                .all(|agent| !agent.descripcion.is_empty())
        );

        let probed = vec![af_core::ipc::AgenteSesionInfo {
            id: "revisor".into(),
            nombre: "Reviewer".into(),
            descripcion: String::new(),
        }];
        let known = Known {
            agentes_sesion: probed.clone(),
            ..Known::default()
        };
        assert_eq!(
            info_of(opencode, Some(&known), false, &auto, false).agentes_sesion,
            probed
        );
    }

    #[test]
    fn discovered_vectors_merge_without_erasing_what_a_probe_did_not_read() {
        let old_agent = af_core::ipc::AgenteSesionInfo {
            id: "build".into(),
            nombre: "Build".into(),
            descripcion: String::new(),
        };
        let old_profile = ModoInfo {
            id: "profile:old".into(),
            etiqueta: "old".into(),
            modo: af_core::model::ModoPermisos::Preguntar,
            cobertura: "permissionProfile/list".into(),
            descripcion: String::new(),
            barrera: false,
            pide_confirmacion: true,
        };
        let mut known = Known {
            agentes_sesion: vec![old_agent.clone()],
            perfiles_permisos: vec![old_profile.clone()],
            ..Known::default()
        };
        merge_discovered(&mut known, None, None, None, None, None);
        assert_eq!(known.agentes_sesion.len(), 1);
        assert_eq!(known.agentes_sesion[0], old_agent);
        assert_eq!(known.perfiles_permisos.len(), 1);
        assert_eq!(known.perfiles_permisos[0], old_profile);

        let new_profile = ModoInfo {
            id: "profile:new".into(),
            etiqueta: "new".into(),
            ..old_profile
        };
        merge_discovered(
            &mut known,
            Some(Vec::new()),
            Some(vec![new_profile.clone()]),
            None,
            None,
            None,
        );
        assert!(known.agentes_sesion.is_empty());
        assert_eq!(known.perfiles_permisos, [new_profile]);

        // La versión y el catálogo siguen la misma regla: solo una lectura presente sustituye.
        let comando = ComandoProveedor {
            nombre: "compact".to_owned(),
            descripcion: String::new(),
            pista_argumentos: String::new(),
            integrado: true,
            accion: af_core::model::AccionComando::EnviarTexto,
            ruta_skill: None,
        };
        merge_discovered(
            &mut known,
            None,
            None,
            Some("2.1.323".to_owned()),
            Some(vec![comando]),
            None,
        );
        assert_eq!(known.version_cli.as_deref(), Some("2.1.323"));
        assert_eq!(known.comandos.len(), 1);
        merge_discovered(&mut known, None, None, None, None, None);
        assert_eq!(known.version_cli.as_deref(), Some("2.1.323"));
        assert_eq!(
            known.comandos.len(),
            1,
            "un sondeo sin catálogo no lo borra"
        );
    }

    #[test]
    fn codex_profiles_survive_serde_but_stay_out_of_provider_modes() {
        let profile = ModoInfo {
            id: "profile:equipo-custom".into(),
            etiqueta: "equipo-custom".into(),
            modo: af_core::model::ModoPermisos::Preguntar,
            cobertura: "permissionProfile/list".into(),
            descripcion: "Permisos del equipo.".into(),
            barrera: false,
            pide_confirmacion: true,
        };
        let known = Known {
            perfiles_permisos: vec![profile],
            ..Known::default()
        };
        let saved = serde_json::to_string(&known).unwrap();
        let restored: Known = serde_json::from_str(&saved).unwrap();
        assert_eq!(restored.perfiles_permisos, known.perfiles_permisos);

        let registry = Registry::load(None);
        let info = info_of(
            registry.get("codex").unwrap(),
            Some(&restored),
            false,
            &DondeEjecutar::Automatico,
            false,
        );
        assert!(
            !info
                .modos
                .iter()
                .any(|mode| mode.id.starts_with("profile:"))
        );
    }

    fn comando(nombre: &str, integrado: bool) -> ComandoProveedor {
        ComandoProveedor {
            nombre: nombre.to_owned(),
            descripcion: String::new(),
            pista_argumentos: String::new(),
            integrado,
            accion: af_core::model::AccionComando::EnviarTexto,
            ruta_skill: None,
        }
    }

    #[test]
    fn first_probe_sets_baseline_without_news() {
        let nuevos = [comando("compact", true), comando("estreno", true)];
        assert_eq!(
            diff_provider_catalog(
                "claude",
                None,
                Some("2.1.323"),
                &[],
                &nuevos,
                &[],
                &["build".into()]
            ),
            None,
            "sin versión anterior se guarda la línea base sin avisar"
        );
        assert_eq!(
            diff_provider_catalog("claude", Some("2.1.323"), None, &nuevos, &nuevos, &[], &[]),
            None,
            "sin versión nueva tampoco hay comparación"
        );
    }

    #[test]
    fn version_bump_reports_only_new_builtin_commands_and_modes() {
        let old_commands = [comando("compact", true), comando("mi-skill", false)];
        let new_commands = [
            comando("compact", true),
            comando("estreno", true),
            comando("mi-skill", false),
            comando("skill-nueva", false),
        ];
        let news = diff_provider_catalog(
            "claude",
            Some("2.1.320"),
            Some("2.1.323"),
            &old_commands,
            &new_commands,
            &["build".to_owned()],
            &["build".to_owned(), "plan".to_owned(), "revisor".to_owned()],
        )
        .unwrap();
        assert_eq!(news.version_anterior, "2.1.320");
        assert_eq!(news.version_nueva, "2.1.323");
        assert_eq!(
            news.comandos_nuevos,
            ["estreno"],
            "las skills del usuario no avisan"
        );
        assert_eq!(news.modos_nuevos, ["plan", "revisor"]);

        // Misma versión, o versión nueva sin nada nuevo: no hay aviso.
        assert_eq!(
            diff_provider_catalog(
                "claude",
                Some("2.1.323"),
                Some("2.1.323"),
                &old_commands,
                &new_commands,
                &[],
                &[]
            ),
            None
        );
        assert_eq!(
            diff_provider_catalog(
                "claude",
                Some("2.1.320"),
                Some("2.1.323"),
                &old_commands,
                &old_commands,
                &["build".into()],
                &["build".into()]
            ),
            None
        );

        // Cada lista se recorta a veinte nombres.
        let muchos: Vec<ComandoProveedor> = (0..25)
            .map(|index| comando(&format!("nueva-{index}"), true))
            .collect();
        let recortada =
            diff_provider_catalog("claude", Some("1"), Some("2"), &[], &muchos, &[], &[]).unwrap();
        assert_eq!(recortada.comandos_nuevos.len(), MAX_NOVEDAD);
        assert_eq!(recortada.comandos_nuevos[0], "nueva-0");
        assert_eq!(recortada.comandos_nuevos[MAX_NOVEDAD - 1], "nueva-19");
    }

    #[test]
    fn agy_never_produces_version_news_under_q11() {
        assert_eq!(
            diff_provider_catalog(
                "agy",
                Some("1.0"),
                Some("2.0"),
                &[comando("compact", true)],
                &[comando("compact", true), comando("estreno", true)],
                &[],
                &["turbo".to_owned()],
            ),
            None
        );
    }

    #[test]
    fn pending_news_survive_a_second_update_without_changes() {
        let mut pending = Some(NovedadProveedor {
            version_anterior: "2.1.320".to_owned(),
            version_nueva: "2.1.323".to_owned(),
            comandos_nuevos: vec!["estreno".to_owned()],
            modos_nuevos: vec!["plan".to_owned()],
        });
        // Una segunda actualización sin cambios no borra el aviso pendiente.
        update_pending_novedad(&mut pending, None);
        let kept = pending.as_ref().unwrap();
        assert_eq!(kept.version_anterior, "2.1.320");
        assert_eq!(kept.version_nueva, "2.1.323");
        assert_eq!(kept.comandos_nuevos, ["estreno"]);

        // Otra novedad antes de «Entendido»: se une, manda su versión y no repite nombres.
        update_pending_novedad(
            &mut pending,
            Some(NovedadProveedor {
                version_anterior: "2.1.323".to_owned(),
                version_nueva: "2.1.324".to_owned(),
                comandos_nuevos: vec!["estreno".to_owned(), "otra".to_owned()],
                modos_nuevos: vec!["revisor".to_owned()],
            }),
        );
        let merged = pending.as_ref().unwrap();
        assert_eq!(merged.version_anterior, "2.1.320");
        assert_eq!(merged.version_nueva, "2.1.324");
        assert_eq!(merged.comandos_nuevos, ["estreno", "otra"]);
        assert_eq!(merged.modos_nuevos, ["plan", "revisor"]);

        // Y la novedad guardada sobrevive a guardarse y leerse otra vez.
        let known = Known {
            novedad: pending,
            ..Known::default()
        };
        let saved = serde_json::to_string(&known).unwrap();
        let restored: Known = serde_json::from_str(&saved).unwrap();
        assert_eq!(restored.novedad, known.novedad);
    }

    #[test]
    fn each_mode_shows_what_its_manifest_says() {
        let registry = Registry::load(None);
        let auto = DondeEjecutar::Automatico;
        let agy = info_of(registry.get("agy").unwrap(), None, false, &auto, false);
        assert!(!agy.admite_wsl, "Agy solo en Windows (Q11)");
        assert!(agy.aviso.is_some());
        assert!(!agy.tarjetas);
        assert!(agy.modos.iter().all(|mode| !mode.barrera));
        let opencode = info_of(registry.get("opencode").unwrap(), None, false, &auto, false);
        assert!(opencode.admite_wsl);
        assert!(
            !opencode
                .modos
                .iter()
                .any(|mode| mode.modo == af_core::model::ModoPermisos::Automatico)
        );
    }
}
