//! Gestión de tareas programadas (guardar, borrar, cargar y ejecutar según horario).

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{
    ConversacionId, EjecucionProgramada, ModoPermisos, ProgramadaId, TareaProgramada,
};
use af_core::schedule::Horario;

use crate::{Actor, internal, now_ms};

const MAX_SCHEDULED: usize = 100;
const MAX_NAME_CHARS: usize = 80;
const MAX_TEXT_CHARS: usize = 20_000;

fn bad_request(message: impl Into<String>) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message: message.into(),
    }
}

fn not_found(message: impl Into<String>) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::NotFound,
        message: message.into(),
    }
}

/// Validación pura de una tarea programada.
pub(crate) fn validate(tarea: &TareaProgramada) -> Result<(), String> {
    let nombre = tarea.nombre.trim();
    if nombre.is_empty() || nombre.chars().count() > MAX_NAME_CHARS {
        return Err("el nombre no puede estar vacío ni superar los 80 caracteres".to_owned());
    }
    let texto = tarea.texto.trim();
    if texto.is_empty() || texto.chars().count() > MAX_TEXT_CHARS {
        return Err("el encargo no puede estar vacío ni superar los 20000 caracteres".to_owned());
    }
    if tarea.modo == ModoPermisos::AccesoTotal {
        return Err("Una tarea programada no puede usar Acceso total.".to_owned());
    }
    af_core::schedule::validate(&tarea.horario)?;
    Ok(())
}

impl Actor {
    pub(crate) fn load_scheduled(&mut self) {
        let Ok(tareas) = self.storage.scheduled() else {
            return;
        };
        let now = now_ms();
        let offset = (self.config.local_offset_min)();
        let mut list = Vec::with_capacity(tareas.len());
        for mut tarea in tareas {
            if tarea.activa {
                if let Horario::Una { cuando_ms } = tarea.horario {
                    if cuando_ms <= now {
                        tarea.activa = false;
                        tarea.proxima_ms = None;
                        if tarea.ultima.is_none() {
                            tarea.ultima = Some(EjecucionProgramada {
                                cuando_ms,
                                conversacion: None,
                                error: Some("No se ejecutó: AgentForge estaba cerrado.".to_owned()),
                            });
                        }
                        let _ = self.storage.save_scheduled(&tarea);
                    } else {
                        tarea.proxima_ms = Some(cuando_ms);
                        let _ = self.storage.save_scheduled(&tarea);
                    }
                } else {
                    tarea.proxima_ms = af_core::schedule::next_run(&tarea.horario, now, offset);
                    let _ = self.storage.save_scheduled(&tarea);
                }
            } else {
                tarea.proxima_ms = None;
            }
            list.push(tarea);
        }
        self.scheduled = list;
    }

    pub(crate) fn save_scheduled_task(&mut self, mut tarea: TareaProgramada) -> CommandResult {
        if let Err(message) = validate(&tarea) {
            return bad_request(message);
        }
        let espacios = match self.storage.espacios() {
            Ok(list) => list,
            Err(error) => return internal(&error.to_string()),
        };
        let Some(espacio) = espacios.into_iter().find(|e| e.id == tarea.espacio) else {
            return bad_request("ese proyecto no existe");
        };
        if espacio.carpeta_identidad.as_deref().unwrap_or("").is_empty() {
            return bad_request("ese proyecto no tiene carpeta");
        }
        if self.registry.get(&tarea.agente).is_none() {
            return bad_request(format!("la CLI {} no está registrada", tarea.agente));
        }

        let now = now_ms();
        let offset = (self.config.local_offset_min)();

        if tarea.id.0.is_empty() {
            if self.scheduled.len() >= MAX_SCHEDULED {
                return bad_request(format!("no se pueden programar más de {MAX_SCHEDULED} tareas"));
            }
            tarea.id = ProgramadaId(self.next_id("p"));
            tarea.ultima = None;
            tarea.proxima_ms = if tarea.activa {
                af_core::schedule::next_run(&tarea.horario, now, offset)
            } else {
                None
            };
            if let Err(error) = self.storage.save_scheduled(&tarea) {
                return internal(&error.to_string());
            }
            self.scheduled.push(tarea);
        } else {
            let Some(existing) = self.scheduled.iter_mut().find(|t| t.id == tarea.id) else {
                return not_found("esa tarea programada no existe");
            };
            tarea.ultima = existing.ultima.clone();
            tarea.proxima_ms = if tarea.activa {
                af_core::schedule::next_run(&tarea.horario, now, offset)
            } else {
                None
            };
            if let Err(error) = self.storage.save_scheduled(&tarea) {
                return internal(&error.to_string());
            }
            *existing = tarea;
        }

        self.emit_scheduled();
        CommandResult::Done
    }

    pub(crate) fn remove_scheduled_task(&mut self, id: &ProgramadaId) -> CommandResult {
        let Some(pos) = self.scheduled.iter().position(|t| t.id == *id) else {
            return not_found("esa tarea programada no existe");
        };
        self.scheduled.remove(pos);
        if let Err(error) = self.storage.remove_scheduled(id) {
            return internal(&error.to_string());
        }
        self.emit_scheduled();
        CommandResult::Done
    }

    #[cfg_attr(not(test), expect(dead_code, reason = "lo usa Tarea 4"))]
    pub(crate) fn has_schedules(&self) -> bool {
        self.scheduled.iter().any(|t| t.activa && t.proxima_ms.is_some())
    }

    pub(crate) async fn run_scheduled_task(&mut self, _id: &ProgramadaId) -> CommandResult {
        CommandResult::Done
    }

    /// Lanza las que ya tocan.
    #[cfg_attr(not(test), expect(dead_code, reason = "lo usa Tarea 4"))]
    pub(crate) async fn check_schedules(&mut self) {}

    /// Abre la conversación y envía el encargo. Devuelve la conversación o el motivo del fallo.
    #[cfg_attr(not(test), expect(dead_code, reason = "lo usa Tarea 4"))]
    async fn fire(&mut self, _tarea: &TareaProgramada) -> Result<ConversacionId, String> {
        Err("no implementado".into())
    }

    fn emit_scheduled(&mut self) {
        self.emit(CoreEvent::ScheduledTasksChanged {
            tareas: self.scheduled.clone(),
        });
    }
}

#[cfg(test)]
mod tests {
    use af_core::model::EspacioId;
    use af_core::schedule::HoraDia;

    use super::*;

    fn tarea_valida() -> TareaProgramada {
        TareaProgramada {
            id: ProgramadaId(String::new()),
            nombre: "Revisar logs".into(),
            espacio: EspacioId("e1".into()),
            texto: "echo logs".into(),
            agente: "claude".into(),
            modelo: None,
            modo: ModoPermisos::Preguntar,
            horario: Horario::Diario {
                horas: vec![HoraDia { hora: 9, minuto: 0 }],
            },
            activa: true,
            proxima_ms: None,
            ultima: None,
        }
    }

    #[test]
    fn validate_accepts_valid_task() {
        assert!(validate(&tarea_valida()).is_ok());
    }

    #[test]
    fn validate_rejects_full_access() {
        let mut t = tarea_valida();
        t.modo = ModoPermisos::AccesoTotal;
        let err = validate(&t).unwrap_err();
        assert_eq!(err, "Una tarea programada no puede usar Acceso total.");
    }

    #[test]
    fn validate_rejects_empty_or_too_long_name() {
        let mut t = tarea_valida();
        t.nombre = "   ".into();
        assert!(validate(&t).is_err());

        t.nombre = "a".repeat(81);
        assert!(validate(&t).is_err());

        t.nombre = "a".repeat(80);
        assert!(validate(&t).is_ok());
    }

    #[test]
    fn validate_rejects_empty_or_too_long_text() {
        let mut t = tarea_valida();
        t.texto = "   ".into();
        assert!(validate(&t).is_err());

        t.texto = "a".repeat(20_001);
        assert!(validate(&t).is_err());

        t.texto = "a".repeat(20_000);
        assert!(validate(&t).is_ok());
    }

    #[test]
    fn validate_rejects_invalid_schedule() {
        let mut t = tarea_valida();
        t.horario = Horario::Una { cuando_ms: 0 };
        assert!(validate(&t).is_err());

        t.horario = Horario::Cron {
            expresion: "1 2 3 4".into(),
        };
        assert!(validate(&t).is_err());

        t.horario = Horario::Diario { horas: vec![] };
        assert!(validate(&t).is_err());
    }
}
