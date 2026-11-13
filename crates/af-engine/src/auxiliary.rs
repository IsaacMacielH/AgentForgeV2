//! Turnos auxiliares: una sola vuelta de una CLI, sin conversación, sin herramientas y en una carpeta
//! vacía, para que un modelo barato escriba un texto corto. Sin modelo auxiliar elegido no se lanza
//! ninguno.

use af_core::model::ModeloAuxiliar;

/// El estado de los turnos auxiliares.
#[derive(Default)]
pub(crate) struct Auxiliary {
    pub modelo: Option<ModeloAuxiliar>,
}
