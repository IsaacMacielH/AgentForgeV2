//! Resolución pura de preajustes nativos y descensos de permisos.

use af_core::ipc::ModoInfo;
use af_core::model::ModoPermisos;
use af_providers::Manifest;

/// Convierte los preajustes de un manifiesto al contrato que consume el motor.
pub(crate) fn manifest_modes(manifest: &Manifest) -> Vec<ModoInfo> {
    manifest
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
        .collect()
}

/// El orden de permisos, de menor a mayor.
const fn rank(mode: ModoPermisos) -> u8 {
    match mode {
        ModoPermisos::SoloLectura => 0,
        ModoPermisos::Preguntar => 1,
        ModoPermisos::AceptarEdiciones => 2,
        ModoPermisos::Automatico => 3,
        ModoPermisos::AccesoTotal => 4,
    }
}

/// Elige un preajuste sin elevar permisos ni trasladar confirmaciones a otra CLI.
#[must_use]
pub(crate) fn resolve_preset(
    modes: &[ModoInfo],
    requested_cat: ModoPermisos,
    requested_id: Option<&str>,
    target_confirmed: bool,
) -> ModoInfo {
    let direct = requested_id.and_then(|id| modes.iter().find(|entry| entry.id == id));
    if let Some(entry) = direct {
        let confirmation_ok = target_confirmed || !entry.pide_confirmacion;
        let full_access_ok = target_confirmed
            || requested_cat != ModoPermisos::AccesoTotal
            || entry.modo != ModoPermisos::AccesoTotal;
        let monotonic_ok = rank(entry.modo) <= rank(requested_cat);
        if confirmation_ok && full_access_ok && monotonic_ok {
            return entry.clone();
        }
    }

    let mut category = if requested_cat == ModoPermisos::AccesoTotal && !target_confirmed {
        ModoPermisos::AceptarEdiciones
    } else {
        requested_cat
    };
    // Un identificador que ya no existe no conserva su categoría: vuelve al modo seguro conocido.
    if requested_id.is_some() && direct.is_none() {
        category = ModoPermisos::Preguntar;
    }

    let categories: &[ModoPermisos] = match category {
        ModoPermisos::AccesoTotal => &[
            ModoPermisos::AccesoTotal,
            ModoPermisos::AceptarEdiciones,
            ModoPermisos::Preguntar,
            ModoPermisos::SoloLectura,
        ],
        ModoPermisos::Automatico => &[
            ModoPermisos::Automatico,
            ModoPermisos::AceptarEdiciones,
            ModoPermisos::Preguntar,
            ModoPermisos::SoloLectura,
        ],
        ModoPermisos::AceptarEdiciones => &[
            ModoPermisos::AceptarEdiciones,
            ModoPermisos::Preguntar,
            ModoPermisos::SoloLectura,
        ],
        ModoPermisos::Preguntar => &[ModoPermisos::Preguntar, ModoPermisos::SoloLectura],
        ModoPermisos::SoloLectura => &[ModoPermisos::SoloLectura, ModoPermisos::Preguntar],
    };
    categories
        .iter()
        .find_map(|category| {
            modes.iter().find(|entry| {
                entry.modo == *category && (target_confirmed || !entry.pide_confirmacion)
            })
        })
        .or_else(|| {
            modes
                .iter()
                .find(|entry| target_confirmed || !entry.pide_confirmacion)
        })
        .cloned()
        .expect("el proveedor debe tener un preajuste disponible sin confirmación")
}

#[cfg(test)]
mod tests {
    use super::resolve_preset;
    use af_core::ipc::ModoInfo;
    use af_core::model::ModoPermisos;

    fn mode(id: &str, category: ModoPermisos, needs_confirmation: bool) -> ModoInfo {
        ModoInfo {
            id: id.to_owned(),
            etiqueta: id.to_owned(),
            modo: category,
            cobertura: String::new(),
            descripcion: String::new(),
            barrera: true,
            pide_confirmacion: needs_confirmation,
        }
    }

    fn opencode_modes() -> Vec<ModoInfo> {
        vec![
            mode("plan", ModoPermisos::SoloLectura, false),
            mode("ask", ModoPermisos::Preguntar, false),
            mode("allow_edits", ModoPermisos::AceptarEdiciones, false),
            mode("allow_all", ModoPermisos::AccesoTotal, true),
        ]
    }

    #[test]
    fn automatico_steps_down_to_accept_edits_on_provider_without_auto() {
        let chosen = resolve_preset(&opencode_modes(), ModoPermisos::Automatico, None, false);

        assert_eq!(chosen.id, "allow_edits");
        assert_eq!(chosen.modo, ModoPermisos::AceptarEdiciones);
        assert!(!chosen.pide_confirmacion);
    }

    #[test]
    fn unconfirmed_full_access_never_transfers_across_clis() {
        let with_edits = opencode_modes();
        for requested_id in [None, Some("allow_all")] {
            let chosen =
                resolve_preset(&with_edits, ModoPermisos::AccesoTotal, requested_id, false);

            assert_eq!(chosen.id, "allow_edits", "preset: {requested_id:?}");
            assert_eq!(chosen.modo, ModoPermisos::AceptarEdiciones);
            assert!(!chosen.pide_confirmacion);
        }

        let without_edits = vec![
            mode("allow_all", ModoPermisos::AccesoTotal, true),
            mode("ask", ModoPermisos::Preguntar, false),
            mode("plan", ModoPermisos::SoloLectura, false),
        ];
        let chosen = resolve_preset(&without_edits, ModoPermisos::AccesoTotal, None, false);
        assert_eq!(chosen.id, "ask");
        assert!(!chosen.pide_confirmacion);

        let confirmed = resolve_preset(
            &with_edits,
            ModoPermisos::AccesoTotal,
            Some("allow_all"),
            true,
        );
        assert_eq!(confirmed.id, "allow_all");
        assert_eq!(confirmed.modo, ModoPermisos::AccesoTotal);
    }

    #[test]
    fn unknown_dynamic_profile_requires_confirmation_but_evaluates_as_ask() {
        let modes = vec![
            mode("profile:equipo", ModoPermisos::Preguntar, true),
            mode("ask", ModoPermisos::Preguntar, false),
            mode("plan", ModoPermisos::SoloLectura, false),
        ];

        let confirmed = resolve_preset(
            &modes,
            ModoPermisos::Preguntar,
            Some("profile:equipo"),
            true,
        );
        assert_eq!(confirmed.id, "profile:equipo");
        assert_eq!(confirmed.modo, ModoPermisos::Preguntar);

        let unconfirmed = resolve_preset(
            &modes,
            ModoPermisos::Preguntar,
            Some("profile:equipo"),
            false,
        );
        assert_eq!(unconfirmed.id, "ask");
        assert_eq!(unconfirmed.modo, ModoPermisos::Preguntar);
        assert!(!unconfirmed.pide_confirmacion);
    }

    #[test]
    fn role_cap_wins_even_when_full_access_was_confirmed() {
        let modes = vec![
            mode("ask", ModoPermisos::Preguntar, false),
            mode("auto", ModoPermisos::Automatico, false),
            mode("full", ModoPermisos::AccesoTotal, true),
        ];

        let chosen = resolve_preset(&modes, ModoPermisos::Automatico, Some("full"), true);

        assert_eq!(chosen.id, "auto");
        assert_eq!(chosen.modo, ModoPermisos::Automatico);
    }

    #[test]
    fn mismatched_preset_never_raises_the_requested_category() {
        let modes = vec![
            mode("allow_all", ModoPermisos::AccesoTotal, true),
            mode("ask", ModoPermisos::Preguntar, false),
            mode("plan", ModoPermisos::SoloLectura, false),
        ];

        let chosen = resolve_preset(&modes, ModoPermisos::Preguntar, Some("allow_all"), true);

        assert_eq!(chosen.id, "ask");
        assert_eq!(chosen.modo, ModoPermisos::Preguntar);
    }

    #[test]
    fn removed_saved_preset_falls_back_to_ask() {
        for confirmed in [false, true] {
            let chosen = resolve_preset(
                &opencode_modes(),
                ModoPermisos::Automatico,
                Some("profile:removed"),
                confirmed,
            );

            assert_eq!(chosen.id, "ask", "confirmed: {confirmed}");
            assert_eq!(chosen.modo, ModoPermisos::Preguntar);
            assert!(!chosen.pide_confirmacion);
        }
    }
}
