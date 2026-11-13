//! Turnos auxiliares: una sola vuelta de una CLI, sin conversación, sin herramientas y en una carpeta
//! vacía, para que un modelo barato escriba un texto corto. Sin modelo auxiliar elegido no se lanza
//! ninguno.

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::ModeloAuxiliar;
use af_providers::Familia;

use crate::{Actor, internal};

const AUX_KEY: &str = "modelo_auxiliar";

/// El estado de los turnos auxiliares.
#[derive(Default)]
pub(crate) struct Auxiliary {
    pub modelo: Option<ModeloAuxiliar>,
}

impl Actor {
    /// Lee el modelo auxiliar guardado.
    pub(crate) fn load_auxiliary(&mut self) {
        self.auxiliary.modelo = self.read_json(AUX_KEY);
    }

    /// Elige con qué se hacen los turnos auxiliares. Sin valor, se borra la elección.
    pub(crate) fn set_auxiliary_model(&mut self, auxiliar: Option<ModeloAuxiliar>) -> CommandResult {
        let auxiliar = match auxiliar {
            Some(mut modelo) => {
                let Some(manifest) = self.registry.get(&modelo.agente) else {
                    return CommandResult::Error {
                        code: ErrorCode::BadRequest,
                        message: format!("No existe la CLI {}.", modelo.agente),
                    };
                };
                if manifest.familia == Familia::HeadlessNdjson {
                    return CommandResult::Error {
                        code: ErrorCode::BadRequest,
                        message: "Agy no puede ser el modelo auxiliar".to_owned(),
                    };
                }
                modelo.modelo = modelo.modelo.filter(|nombre| !nombre.is_empty());
                if let Err(error) = self.write_json(AUX_KEY, &modelo) {
                    return internal(&error);
                }
                Some(modelo)
            }
            None => {
                if let Err(error) = self.storage.set_setting(AUX_KEY, None) {
                    return internal(&error.to_string());
                }
                None
            }
        };
        self.auxiliary.modelo.clone_from(&auxiliar);
        self.emit(CoreEvent::AuxiliaryChanged { auxiliar });
        CommandResult::Done
    }
}
