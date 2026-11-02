//! Lo que se sabe de cada proveedor, sus presets y sus favoritos. Lo último leído se guarda: la lista
//! aparece al instante y se actualiza en segundo plano, sin gastar tokens.

use std::collections::HashMap;
use std::sync::Arc;

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode, ModoInfo, ProviderInfo};
use af_core::model::{EstadoProveedor, LimiteUso, ModeloInfo, OrigenModelos, Preset, PresetId};
use af_providers::Manifest;
use af_providers::discover::{self, Probe};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

use crate::{Actor, Message, internal, now_ms};

const PROVIDERS_KEY: &str = "proveedores";
const PRESETS_KEY: &str = "presets";
const FAVORITES_KEY: &str = "favoritos";
const LAST_CHOICE_KEY: &str = "ultima_eleccion";
/// Abrir una TUI para leer modelos pesa: una vez al día, salvo que se pida.
const MODELS_MAX_AGE_MS: u64 = 24 * 60 * 60 * 1000;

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
        }
    }
}

/// Lo que elegiste la última vez: lo siguiente empieza ahí.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Choice {
    pub agent: String,
    pub model: Option<String>,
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
}

fn info_of(manifest: &Manifest, known: Option<&Known>, fresh: bool) -> ProviderInfo {
    let fallback: Vec<ModeloInfo> = manifest
        .modelos
        .iter()
        .map(|model| ModeloInfo {
            id: model.id.clone(),
            nombre: model.nombre.clone(),
        })
        .collect();
    let read = known.filter(|known| known.leidos && !known.modelos.is_empty());
    let (modelos, origen) = match read {
        Some(known) if fresh => (known.modelos.clone(), OrigenModelos::Cli),
        Some(known) => (known.modelos.clone(), OrigenModelos::Ultima),
        None => (fallback, OrigenModelos::Manifiesto),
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
        origen_modelos: origen,
        modos: manifest
            .modos
            .iter()
            .map(|entry| ModoInfo {
                modo: entry.modo,
                cobertura: entry.cobertura.clone(),
                descripcion: entry.descripcion.clone(),
                barrera: entry.barrera,
            })
            .collect(),
        limites: known.map_or_else(Vec::new, |known| known.limites.clone()),
        limites_ms: known.and_then(|known| known.limites_ms),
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
    }

    fn save_known(&self) {
        if let Err(error) = self.write_setting(PROVIDERS_KEY, &self.providers.known) {
            tracing::error!(%error, "no se pudo guardar lo leído de los proveedores");
        }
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
                )
            })
            .collect()
    }

    fn emit_providers(&mut self) {
        let providers = self.provider_infos();
        self.emit(CoreEvent::ProvidersChanged { providers });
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
        tokio::spawn(async move {
            for manifest in registry.all() {
                let recent = recent.contains(&manifest.id);
                let probe = discover::probe(manifest, &base.join(&manifest.id), recent).await;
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
        // Un turno ya demostró que funciona: un sondeo que no sabe no lo borra.
        if probe.estado != EstadoProveedor::SinComprobar
            || known.estado == EstadoProveedor::SinInstalar
        {
            known.estado = probe.estado;
        }
        known.detalle = probe.detalle;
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
    pub(crate) fn remember_choice(&mut self, agent: &str, model: Option<&str>) {
        let choice = Choice {
            agent: agent.to_owned(),
            model: model.map(str::to_owned),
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
    fn the_models_say_where_they_came_from() {
        let registry = Registry::load(None);
        let claude = registry.get("claude").unwrap();
        let empty = info_of(claude, None, false);
        assert_eq!(empty.origen_modelos, OrigenModelos::Manifiesto);
        assert!(!empty.modelos.is_empty());
        assert_eq!(empty.estado, EstadoProveedor::SinComprobar);

        let known = Known {
            modelos: vec![ModeloInfo {
                id: "x".into(),
                nombre: "X".into(),
            }],
            leidos: true,
            ..Known::default()
        };
        assert_eq!(
            info_of(claude, Some(&known), false).origen_modelos,
            OrigenModelos::Ultima
        );
        assert_eq!(
            info_of(claude, Some(&known), true).origen_modelos,
            OrigenModelos::Cli
        );
    }

    #[test]
    fn each_mode_shows_what_its_manifest_says() {
        let registry = Registry::load(None);
        let agy = info_of(registry.get("agy").unwrap(), None, false);
        assert!(agy.aviso.is_some());
        assert!(!agy.tarjetas);
        assert!(agy.modos.iter().all(|mode| !mode.barrera));
        let opencode = info_of(registry.get("opencode").unwrap(), None, false);
        assert!(
            !opencode
                .modos
                .iter()
                .any(|mode| mode.modo == af_core::model::ModoPermisos::Automatico)
        );
    }
}
