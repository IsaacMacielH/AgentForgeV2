//! De eventos del agente a partes de un mensaje. Puro.

use af_core::agent::AgentEvent;
use af_core::model::{Aprobacion, Mensaje, Parte, RaizId};

/// Lo que se guarda de la salida de una herramienta. El resto se recorta.
const MAX_TOOL_OUTPUT_BYTES: usize = 32 * 1024;
const CUT_NOTICE: &str = "\n… [salida recortada]";

/// Qué cambió en el mensaje.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    /// Nada que mostrar.
    None,
    /// Se añadió texto a una parte.
    Delta {
        /// El índice de la parte.
        part: u32,
        /// El texto.
        text: String,
    },
    /// Cambió el mensaje: se envía entero.
    Message,
}

/// Añade `text` a la última parte si sigue abierta y es del mismo tipo, o crea una.
fn append(
    message: &mut Mensaje,
    open: bool,
    text: String,
    extend: fn(&mut Parte) -> Option<&mut String>,
    new: fn(String) -> Parte,
) -> Change {
    if open
        && let Some(last) = message.partes.last_mut()
        && let Some(existing) = extend(last)
    {
        existing.push_str(&text);
        return Change::Delta {
            part: (message.partes.len() - 1) as u32,
            text,
        };
    }
    message.partes.push(new(text));
    Change::Message
}

fn text_part(part: &mut Parte) -> Option<&mut String> {
    match part {
        Parte::Text { texto } => Some(texto),
        _ => None,
    }
}

fn thinking_part(part: &mut Parte) -> Option<&mut String> {
    match part {
        Parte::Thinking { texto } => Some(texto),
        _ => None,
    }
}

fn find_tool<'a>(message: &'a mut Mensaje, call_id: &str) -> Option<&'a mut Parte> {
    message
        .partes
        .iter_mut()
        .find(|part| matches!(part, Parte::ToolCall { id, .. } if id == call_id))
}

/// Recorta una salida en un límite de carácter.
fn push_limited(salida: &mut String, chunk: &str) {
    if salida.len() >= MAX_TOOL_OUTPUT_BYTES {
        return;
    }
    let room = MAX_TOOL_OUTPUT_BYTES - salida.len();
    if chunk.len() <= room {
        salida.push_str(chunk);
        return;
    }
    let mut end = room;
    while !chunk.is_char_boundary(end) {
        end -= 1;
    }
    salida.push_str(&chunk[..end]);
    salida.push_str(CUT_NOTICE);
}

/// Aplica un evento al mensaje del agente. `open` dice si el último texto admite más trozos: cada
/// mensaje de Claude es su propia parte, y así un turno largo se puede virtualizar.
pub fn apply(message: &mut Mensaje, root: &RaizId, open: &mut bool, event: AgentEvent) -> Change {
    match event {
        AgentEvent::TextDelta { text } => {
            let change = append(message, *open, text, text_part, |texto| Parte::Text {
                texto,
            });
            *open = true;
            change
        }
        AgentEvent::TextEnd => {
            *open = false;
            Change::None
        }
        AgentEvent::Message { text } => {
            *open = false;
            message.partes.push(Parte::Text { texto: text });
            Change::Message
        }
        AgentEvent::Reasoning { text } => append(message, true, text, thinking_part, |texto| {
            Parte::Thinking { texto }
        }),
        AgentEvent::ToolStarted {
            call_id,
            title,
            input,
        } => {
            let herramienta = title.split(':').next().unwrap_or(&title).to_owned();
            message.partes.push(Parte::ToolCall {
                id: call_id,
                herramienta,
                titulo: title,
                entrada: input,
                salida: None,
                aprobacion: Aprobacion::NoRequerida,
                ok: None,
            });
            Change::Message
        }
        AgentEvent::ToolOutput { call_id, chunk } => {
            if let Some(Parte::ToolCall { salida, .. }) = find_tool(message, &call_id) {
                push_limited(salida.get_or_insert_with(String::new), &chunk);
                Change::Message
            } else {
                Change::None
            }
        }
        AgentEvent::ToolFinished { call_id, ok, .. } => {
            if let Some(Parte::ToolCall { ok: state, .. }) = find_tool(message, &call_id) {
                *state = Some(ok);
                Change::Message
            } else {
                Change::None
            }
        }
        AgentEvent::FileTouched { path } => {
            message.partes.push(Parte::FileChange {
                raiz: root.clone(),
                ruta: path,
            });
            Change::Message
        }
        AgentEvent::PermissionDenied { call_id, tool, .. } => {
            if let Some(id) = call_id
                && let Some(Parte::ToolCall { aprobacion, ok, .. }) = find_tool(message, &id)
            {
                *aprobacion = Aprobacion::Rechazada;
                *ok = Some(false);
            } else {
                message.partes.push(Parte::Notice {
                    texto: format!("Se denegó {tool}."),
                });
            }
            Change::Message
        }
        AgentEvent::ProviderError { message: texto, .. } | AgentEvent::Error { message: texto } => {
            message.partes.push(Parte::Error { texto });
            Change::Message
        }
        AgentEvent::Plan { pasos } => {
            // Como mucho un plan por mensaje: el nuevo sustituye al anterior en su sitio. El texto
            // abierto sigue abierto.
            if let Some(Parte::Plan { pasos: actuales }) = message
                .partes
                .iter_mut()
                .find(|part| matches!(part, Parte::Plan { .. }))
            {
                *actuales = pasos;
            } else {
                message.partes.push(Parte::Plan { pasos });
            }
            Change::Message
        }
        AgentEvent::SessionStarted { .. }
        | AgentEvent::Limits { .. }
        | AgentEvent::Usage { .. }
        | AgentEvent::AvailableCommands { .. }
        | AgentEvent::TurnCompleted { .. }
        | AgentEvent::Unrecognized { .. } => Change::None,
    }
}

#[cfg(test)]
mod tests {
    use af_core::model::{Autor, EstadoPaso, MensajeId, PasoPlan};

    use super::*;

    fn message() -> Mensaje {
        Mensaje {
            id: MensajeId("m".into()),
            parent_id: None,
            autor: Autor::Agente {
                proveedor: "claude".into(),
                modelo: String::new(),
            },
            partes: vec![],
            creado_ms: 1,
            uso: None,
        }
    }

    fn root() -> RaizId {
        RaizId("r".into())
    }

    fn delta(text: &str) -> AgentEvent {
        AgentEvent::TextDelta { text: text.into() }
    }

    fn tool(id: &str) -> AgentEvent {
        AgentEvent::ToolStarted {
            call_id: id.into(),
            title: "Read: a.md".into(),
            input: "{}".into(),
        }
    }

    #[test]
    fn deltas_grow_the_last_text_and_a_tool_starts_a_new_one() {
        let mut m = message();
        assert_eq!(
            apply(&mut m, &root(), &mut true, delta("Ho")),
            Change::Message
        );
        assert_eq!(
            apply(&mut m, &root(), &mut true, delta("la")),
            Change::Delta {
                part: 0,
                text: "la".into()
            }
        );
        assert_eq!(
            m.partes[0],
            Parte::Text {
                texto: "Hola".into()
            }
        );
        apply(&mut m, &root(), &mut true, tool("t"));
        assert_eq!(
            apply(&mut m, &root(), &mut true, delta("x")),
            Change::Message
        );
        assert_eq!(m.partes.len(), 3);
    }

    #[test]
    fn the_end_of_a_text_makes_the_next_delta_a_new_part() {
        let mut m = message();
        let mut open = false;
        assert_eq!(
            apply(&mut m, &root(), &mut open, delta("a")),
            Change::Message
        );
        assert!(matches!(
            apply(&mut m, &root(), &mut open, delta("b")),
            Change::Delta { .. }
        ));
        assert_eq!(
            apply(&mut m, &root(), &mut open, AgentEvent::TextEnd),
            Change::None
        );
        assert_eq!(
            apply(&mut m, &root(), &mut open, delta("c")),
            Change::Message
        );
        assert_eq!(m.partes.len(), 2);
    }

    #[test]
    fn a_tool_goes_from_started_to_finished_with_its_output() {
        let mut m = message();
        apply(&mut m, &root(), &mut true, tool("t"));
        apply(
            &mut m,
            &root(),
            &mut true,
            AgentEvent::ToolOutput {
                call_id: "t".into(),
                chunk: "salida".into(),
            },
        );
        apply(
            &mut m,
            &root(),
            &mut true,
            AgentEvent::ToolFinished {
                call_id: "t".into(),
                ok: true,
                exit_code: None,
            },
        );
        let Parte::ToolCall {
            herramienta,
            salida,
            ok,
            ..
        } = &m.partes[0]
        else {
            panic!("{:?}", m.partes);
        };
        assert_eq!(herramienta, "Read");
        assert_eq!(salida.as_deref(), Some("salida"));
        assert_eq!(*ok, Some(true));
    }

    #[test]
    fn a_huge_output_is_cut_on_a_character_boundary() {
        let mut m = message();
        apply(&mut m, &root(), &mut true, tool("t"));
        for _ in 0..2 {
            apply(
                &mut m,
                &root(),
                &mut true,
                AgentEvent::ToolOutput {
                    call_id: "t".into(),
                    chunk: "á".repeat(MAX_TOOL_OUTPUT_BYTES),
                },
            );
        }
        let Parte::ToolCall { salida, .. } = &m.partes[0] else {
            panic!();
        };
        let salida = salida.as_deref().unwrap();
        assert!(salida.ends_with(CUT_NOTICE));
        assert!(salida.len() <= MAX_TOOL_OUTPUT_BYTES + CUT_NOTICE.len());
    }

    #[test]
    fn a_denial_marks_its_tool_or_leaves_a_notice() {
        let mut m = message();
        apply(&mut m, &root(), &mut true, tool("t"));
        apply(
            &mut m,
            &root(),
            &mut true,
            AgentEvent::PermissionDenied {
                call_id: Some("t".into()),
                tool: "Write".into(),
                detail: None,
            },
        );
        assert!(matches!(
            m.partes[0],
            Parte::ToolCall {
                aprobacion: Aprobacion::Rechazada,
                ok: Some(false),
                ..
            }
        ));
        apply(
            &mut m,
            &root(),
            &mut true,
            AgentEvent::PermissionDenied {
                call_id: None,
                tool: "Write".into(),
                detail: None,
            },
        );
        assert_eq!(
            m.partes[1],
            Parte::Notice {
                texto: "Se denegó Write.".into()
            }
        );
    }

    #[test]
    fn an_output_for_an_unknown_tool_changes_nothing() {
        let mut m = message();
        let change = apply(
            &mut m,
            &root(),
            &mut true,
            AgentEvent::ToolOutput {
                call_id: "no".into(),
                chunk: "x".into(),
            },
        );
        assert_eq!(change, Change::None);
        assert!(m.partes.is_empty());
    }

    fn plan(estados: &[EstadoPaso]) -> AgentEvent {
        AgentEvent::Plan {
            pasos: estados
                .iter()
                .enumerate()
                .map(|(i, estado)| PasoPlan {
                    texto: format!("paso {i}"),
                    estado: *estado,
                })
                .collect(),
        }
    }

    #[test]
    fn a_plan_is_added_as_a_part_and_keeps_the_text_open() {
        let mut m = message();
        let mut open = false;
        apply(&mut m, &root(), &mut open, delta("Voy"));
        assert_eq!(
            apply(&mut m, &root(), &mut open, plan(&[EstadoPaso::EnCurso])),
            Change::Message
        );
        assert!(open);
        assert_eq!(
            m.partes[1],
            Parte::Plan {
                pasos: vec![PasoPlan {
                    texto: "paso 0".into(),
                    estado: EstadoPaso::EnCurso,
                }]
            }
        );
    }

    #[test]
    fn a_second_plan_replaces_the_first_in_its_place() {
        let mut m = message();
        apply(&mut m, &root(), &mut true, tool("t1"));
        apply(
            &mut m,
            &root(),
            &mut true,
            plan(&[EstadoPaso::EnCurso, EstadoPaso::Pendiente]),
        );
        apply(&mut m, &root(), &mut true, tool("t2"));
        assert_eq!(
            apply(
                &mut m,
                &root(),
                &mut true,
                plan(&[EstadoPaso::Hecho, EstadoPaso::EnCurso]),
            ),
            Change::Message
        );
        assert_eq!(m.partes.len(), 3);
        assert_eq!(
            m.partes
                .iter()
                .filter(|part| matches!(part, Parte::Plan { .. }))
                .count(),
            1
        );
        let Parte::Plan { pasos } = &m.partes[1] else {
            panic!("{:?}", m.partes);
        };
        assert_eq!(
            pasos.iter().map(|paso| paso.estado).collect::<Vec<_>>(),
            [EstadoPaso::Hecho, EstadoPaso::EnCurso]
        );
    }
}
