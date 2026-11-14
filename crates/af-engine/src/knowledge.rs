//! Las notas, todos y planes de cada proyecto (OC-32). Son del proyecto, no de una conversación: las
//! comparten todas las suyas. Se guardan en la tabla `conocimiento`.

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{Conocimiento, ConocimientoId, EspacioId, TipoConocimiento};

use crate::{Actor, now_ms};

/// Las herramientas que reciben los agentes (OC-33), en el grupo `conocimiento` de `af-mcp`.
pub(crate) const TOOLS: [&str; 4] = [
    "knowledge_list",
    "knowledge_read",
    "knowledge_write",
    "knowledge_set_done",
];

/// Si los agentes reciben las herramientas. Sin guardar, sí.
const TOOL_KEY: &str = "herramienta_conocimiento";

const MAX_ENTRIES: usize = 500;
const MAX_TITLE_CHARS: usize = 200;
const MAX_TEXT_CHARS: usize = 200_000;

/// Lo que se responde cuando otro cambió la entrada mientras se editaba.
const STALE_EDIT: &str = "La entrada cambió mientras la editabas: vuelve a leerla.";

fn bad_request(message: impl Into<String>) -> (ErrorCode, String) {
    (ErrorCode::BadRequest, message.into())
}

fn internal(error: &impl ToString) -> (ErrorCode, String) {
    (ErrorCode::Internal, error.to_string())
}

/// En qué lugar sale cada tipo: notas, todos y planes.
const fn rank(tipo: TipoConocimiento) -> u8 {
    match tipo {
        TipoConocimiento::Nota => 0,
        TipoConocimiento::Todo => 1,
        TipoConocimiento::Plan => 2,
    }
}

/// Ordena por tipo y, dentro, las notas y los planes del cambio más reciente al más antiguo y los
/// todos del más antiguo al más reciente.
fn sort_entries(entradas: &mut [Conocimiento]) {
    entradas.sort_by(|a, b| {
        rank(a.tipo).cmp(&rank(b.tipo)).then_with(|| match a.tipo {
            TipoConocimiento::Todo => a.creado_ms.cmp(&b.creado_ms),
            TipoConocimiento::Nota | TipoConocimiento::Plan => {
                b.actualizado_ms.cmp(&a.actualizado_ms)
            }
        })
    });
}

/// Comprueba el título y el texto de una entrada que se va a guardar.
fn check_fields(entrada: &Conocimiento) -> Result<(), (ErrorCode, String)> {
    let titulo = entrada.titulo.trim();
    if titulo.is_empty() {
        return Err(bad_request("el título está vacío"));
    }
    if titulo.chars().count() > MAX_TITLE_CHARS {
        return Err(bad_request(format!(
            "el título pasa de {MAX_TITLE_CHARS} caracteres"
        )));
    }
    if entrada.texto.chars().count() > MAX_TEXT_CHARS {
        return Err(bad_request(format!(
            "el texto pasa de {MAX_TEXT_CHARS} caracteres"
        )));
    }
    Ok(())
}

impl Actor {
    /// Si los agentes reciben las herramientas de las notas. Encendido mientras no se apague.
    pub(crate) fn knowledge_tool_on(&self) -> bool {
        self.read_json(TOOL_KEY).unwrap_or(true)
    }

    /// Enciende o apaga las herramientas de las notas para los turnos que empiecen después.
    pub(crate) fn set_knowledge_tool(&mut self, activa: bool) -> CommandResult {
        if let Err(error) = self.write_json(TOOL_KEY, &activa) {
            return crate::internal(&error);
        }
        self.emit(CoreEvent::KnowledgeToolChanged { activa });
        CommandResult::Done
    }

    fn espacio_exists(&self, espacio: &EspacioId) -> Result<bool, (ErrorCode, String)> {
        self.storage
            .espacios()
            .map(|list| list.iter().any(|known| known.id == *espacio))
            .map_err(|error| internal(&error))
    }

    /// Las notas, todos y planes de un proyecto: notas, todos y planes, en ese orden.
    pub(crate) fn list_knowledge(&self, espacio: &EspacioId) -> CommandResult {
        match self.espacio_exists(espacio) {
            Ok(true) => {}
            Ok(false) => {
                return CommandResult::Error {
                    code: ErrorCode::NotFound,
                    message: "ese proyecto no existe".to_owned(),
                };
            }
            Err((code, message)) => return CommandResult::Error { code, message },
        }
        match self.storage.knowledge(espacio) {
            Ok(mut entradas) => {
                sort_entries(&mut entradas);
                CommandResult::Knowledge { entradas }
            }
            Err(error) => CommandResult::Error {
                code: ErrorCode::Internal,
                message: error.to_string(),
            },
        }
    }

    /// Crea una entrada, con el id vacío, o cambia la que tiene ese id. Con `esperado_ms`, falla si
    /// la guardada se cambió después.
    ///
    /// `agente` es quien escribe: `None` para el usuario.
    pub(crate) fn save_knowledge(
        &mut self,
        mut entrada: Conocimiento,
        esperado_ms: Option<u64>,
        agente: Option<&str>,
    ) -> Result<Conocimiento, (ErrorCode, String)> {
        if entrada.id.0.is_empty() {
            if !self.espacio_exists(&entrada.espacio)? {
                return Err(bad_request("ese proyecto no existe"));
            }
            check_fields(&entrada)?;
            let count = self
                .storage
                .knowledge(&entrada.espacio)
                .map_err(|error| internal(&error))?
                .len();
            if count >= MAX_ENTRIES {
                return Err(bad_request(format!(
                    "el proyecto no admite más de {MAX_ENTRIES} notas, todos y planes"
                )));
            }
            let now = now_ms();
            entrada.id = ConocimientoId(self.next_id("k"));
            entrada.creado_ms = now;
            entrada.actualizado_ms = now;
            entrada.agente = agente.map(str::to_owned);
        } else {
            let Some(saved) = self
                .storage
                .knowledge_by_id(&entrada.id)
                .map_err(|error| internal(&error))?
            else {
                return Err((
                    ErrorCode::NotFound,
                    "esa nota, todo o plan no existe".to_owned(),
                ));
            };
            if esperado_ms.is_some_and(|esperado| esperado != saved.actualizado_ms) {
                return Err(bad_request(STALE_EDIT));
            }
            check_fields(&entrada)?;
            entrada.espacio = saved.espacio;
            entrada.tipo = saved.tipo;
            entrada.creado_ms = saved.creado_ms;
            entrada.agente = saved.agente;
            // Dos cambios en el mismo milisegundo deben tener fechas distintas.
            entrada.actualizado_ms = now_ms().max(saved.actualizado_ms + 1);
        }
        match entrada.tipo {
            TipoConocimiento::Todo => entrada.texto.clear(),
            TipoConocimiento::Nota | TipoConocimiento::Plan => entrada.hecho = false,
        }
        self.storage
            .save_knowledge(&entrada)
            .map_err(|error| internal(&error))?;
        self.emit(CoreEvent::KnowledgeChanged {
            espacio: entrada.espacio.clone(),
        });
        Ok(entrada)
    }

    /// Borra una entrada. Devuelve su proyecto.
    pub(crate) fn remove_knowledge(
        &mut self,
        id: &ConocimientoId,
    ) -> Result<EspacioId, (ErrorCode, String)> {
        let Some(saved) = self
            .storage
            .knowledge_by_id(id)
            .map_err(|error| internal(&error))?
        else {
            return Err((
                ErrorCode::NotFound,
                "esa nota, todo o plan no existe".to_owned(),
            ));
        };
        self.storage
            .remove_knowledge(id)
            .map_err(|error| internal(&error))?;
        self.emit(CoreEvent::KnowledgeChanged {
            espacio: saved.espacio.clone(),
        });
        Ok(saved.espacio)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entrada(
        id: &str,
        tipo: TipoConocimiento,
        creado_ms: u64,
        actualizado_ms: u64,
    ) -> Conocimiento {
        Conocimiento {
            id: ConocimientoId(id.into()),
            espacio: EspacioId("e".into()),
            tipo,
            titulo: id.into(),
            texto: String::new(),
            hecho: false,
            agente: None,
            creado_ms,
            actualizado_ms,
        }
    }

    #[test]
    fn entries_are_sorted_by_kind_then_by_their_dates() {
        let mut entradas = vec![
            entrada("plan-viejo", TipoConocimiento::Plan, 1, 2),
            entrada("todo-nuevo", TipoConocimiento::Todo, 9, 9),
            entrada("nota-vieja", TipoConocimiento::Nota, 1, 3),
            entrada("plan-nuevo", TipoConocimiento::Plan, 1, 8),
            entrada("todo-viejo", TipoConocimiento::Todo, 2, 20),
            entrada("nota-nueva", TipoConocimiento::Nota, 5, 7),
        ];
        sort_entries(&mut entradas);
        let ids: Vec<&str> = entradas.iter().map(|e| e.id.0.as_str()).collect();
        assert_eq!(
            ids,
            [
                "nota-nueva",
                "nota-vieja",
                "todo-viejo",
                "todo-nuevo",
                "plan-nuevo",
                "plan-viejo",
            ]
        );
    }

    #[test]
    fn a_title_must_have_text_and_fit() {
        let mut nota = entrada("k", TipoConocimiento::Nota, 1, 1);
        assert!(check_fields(&nota).is_ok());
        nota.titulo = "   ".into();
        assert_eq!(check_fields(&nota).unwrap_err().0, ErrorCode::BadRequest);
        nota.titulo = "a".repeat(MAX_TITLE_CHARS + 1);
        assert_eq!(check_fields(&nota).unwrap_err().0, ErrorCode::BadRequest);
        nota.titulo = "a".repeat(MAX_TITLE_CHARS);
        nota.texto = "b".repeat(MAX_TEXT_CHARS + 1);
        assert_eq!(check_fields(&nota).unwrap_err().0, ErrorCode::BadRequest);
    }
}
