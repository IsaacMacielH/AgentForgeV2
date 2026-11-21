//! El enjambre se mueve solo: el timbre, aparcar y la guardia (fase 7).
//!
//! Tres reglas, y ninguna gasta nada mientras no haya que moverse:
//!
//! 1. **Timbre.** Un mensaje que atañe a un miembro aparcado le pide un turno con el aviso T7b.
//! 2. **Aparcar.** Al terminar un turno sin nada sin leer que le ataña, el miembro duerme hasta que
//!    alguien lo nombre.
//! 3. **Guardia.** Si termina con mensajes que lo nombran sin leer, se le pide un turno más con el aviso
//!    T7c, una sola vez por cada cabeza: un miembro que vuelve a terminar sin leer se deja dormir.

use af_core::model::{
    ConversacionId, Despertar, HormigueroId, Miembro, PapelMiembro, Parte, PostTablero,
};

use crate::Actor;
use crate::anthill::{READ_LIMIT_MAX, board, texts};

impl Actor {
    /// Despierta a los miembros aparcados a los que atañe el mensaje.
    pub(crate) fn anthill_ring(&mut self, id: &HormigueroId, post: &PostTablero) {
        let Some(anthill) = self.anthills.get(id) else {
            return;
        };
        let cabeza = anthill.cabeza;
        let miembros: Vec<Miembro> = anthill.miembros.clone();
        let mut change = false;
        for miembro in miembros {
            let Some(conversacion) = miembro.conversacion.clone() else {
                continue;
            };
            if miembro.eliminado
                || miembro.nombre == post.autor
                || !board::concerns(post, &miembro, miembro.despertar)
                || miembro.avisado_hasta >= post.seq
                // Si está en un turno o en cola (AH-26), lo recogerá la guardia al terminarlo.
                || self.conversation_busy(&conversacion)
                || self.tui_of(&conversacion).is_some()
            {
                continue;
            }
            if let Some(anthill) = self.anthills.get_mut(id)
                && let Some(miembro) = anthill
                    .miembros
                    .iter_mut()
                    .find(|miembro| miembro.conversacion.as_ref() == Some(&conversacion))
            {
                miembro.avisado_hasta = post.seq;
            }
            change = true;
            let prompt = self.with_quota_line(
                &miembro,
                texts::wake_prompt(post.seq, cabeza, miembro.leido_hasta),
            );
            let parts = vec![Parte::Notice {
                texto: format!("Tablero: mensaje nuevo #{}", post.seq),
            }];
            let _ = self.request_turn(conversacion, parts, prompt);
        }
        if change {
            self.save_anthill(id);
        }
    }

    /// Empieza un turno de un miembro: deja de esperar, se anuncia (para que se le vea «trabajando») y
    /// deja de estar detenido por el último arranque.
    pub(crate) fn anthill_turn_started(&mut self, conv: &ConversacionId) {
        self.anthill_stopped.remove(conv);
        let Some(id) = self.anthill_of(conv).map(|anthill| anthill.id.clone()) else {
            return;
        };
        self.anthill_waited.remove(conv);
        self.save_anthill(&id);
    }

    /// Termina un turno de un miembro: guardia si le quedan mensajes que lo nombran, o aparcarlo.
    pub(crate) fn anthill_after_turn(&mut self, conv: &ConversacionId) {
        let Some(anthill) = self.anthill_of(conv) else {
            return;
        };
        let Some(miembro) = anthill
            .miembros
            .iter()
            .find(|miembro| miembro.conversacion.as_ref() == Some(conv))
        else {
            return;
        };
        if miembro.eliminado {
            return;
        }
        let id = anthill.id.clone();
        let cabeza = anthill.cabeza;
        let miembro_visto = miembro.clone();
        let nombre = miembro.nombre.clone();
        let leido_hasta = miembro.leido_hasta;
        let guardia_hasta = miembro.guardia_hasta;
        let despertar = miembro.despertar;
        let papel = miembro.papel;
        let waited = self.anthill_waited.contains(conv);
        // Lo que ha pedido `anthill_wait` vale hasta que empieza el siguiente turno; lo demás,
        // menciones. El narrador siempre con `Cualquiera`: despierta con cualquier mensaje del
        // tablero, y sin este caso el aparcar de siempre lo dejaría en `Menciones` (AH-20).
        let wake = match papel {
            PapelMiembro::Narrador => Despertar::Cualquiera,
            _ if waited && despertar == Despertar::Cualquiera => Despertar::Cualquiera,
            _ => Despertar::Menciones,
        };
        let limit = u32::try_from(READ_LIMIT_MAX).unwrap_or(u32::MAX);
        let pendiente = match self.storage.posts_since(&id, leido_hasta, limit) {
            Ok(posts) => posts
                .iter()
                .any(|post| board::concerns(post, &miembro_visto, wake)),
            Err(error) => {
                tracing::error!(%error, "no se pudo leer el tablero al terminar un turno");
                return;
            }
        };
        if pendiente && guardia_hasta < cabeza {
            if let Some(anthill) = self.anthills.get_mut(&id)
                && let Some(miembro) = anthill
                    .miembros
                    .iter_mut()
                    .find(|miembro| miembro.nombre == nombre)
            {
                miembro.guardia_hasta = cabeza;
                miembro.avisado_hasta = cabeza;
            }
            self.save_anthill(&id);
            let parts = vec![Parte::Notice {
                texto: "Tablero: hay mensajes sin leer que te nombran".to_owned(),
            }];
            let prompt =
                self.with_quota_line(&miembro_visto, texts::guard_prompt(cabeza, leido_hasta));
            let _ = self.request_turn(conv.clone(), parts, prompt);
            return;
        }
        if !waited
            && let Some(anthill) = self.anthills.get_mut(&id)
            && let Some(miembro) = anthill
                .miembros
                .iter_mut()
                .find(|miembro| miembro.nombre == nombre)
        {
            // El narrador se aparca con `Cualquiera`: no se le toca, y `espera_desde` como el de
            // todos (AH-20).
            if papel != PapelMiembro::Narrador {
                miembro.despertar = Despertar::Menciones;
            }
            miembro.espera_desde = leido_hasta;
        }
        self.save_anthill(&id);
    }
}
