//! Biblioteca de skills propias de AgentForge.
//!
//! Guarda y lee archivos `SKILL.md` estructurados, tanto globales
//! (en `<datos>/skills/<nombre>/SKILL.md`) como de un proyecto
//! (en `<proyecto>/.agentforge/skills/<nombre>/SKILL.md`).

use std::path::{Path, PathBuf};

use af_core::ipc::{CommandResult, ErrorCode};
use af_core::model::{AmbitoSkill, EspacioId, Skill, SkillCatalogItem, SkillDraft};
use tokio::sync::oneshot;

use crate::{Actor, Message};

const SKILL_FILE: &str = "SKILL.md";
const MAX_SKILL_CHARS: usize = 60_000;
const MAX_DESCRIPTION_CHARS: usize = 200;
const MAX_SKILLS: usize = 500;

pub(crate) const MAX_SKILLS_PER_MESSAGE: usize = 8;
pub(crate) const MAX_SKILLS_BLOCK_CHARS: usize = 60_000;

const MAX_CATALOG_FILES: usize = 100;
const MAX_CATALOG_BYTES: u64 = 5 * 1024 * 1024;
const MAX_CATALOG_SKILLS: usize = 200;
const CATALOG_MAX_AGE_SECS: u64 = 3600;

/// 1 a 64 caracteres, solo `a-z`, `0-9` y `-`; no empieza ni acaba en `-` ni lleva `--`.
pub(crate) fn valid_skill_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 64 {
        return false;
    }
    if name.starts_with('-') || name.ends_with('-') || name.contains("--") {
        return false;
    }
    name.chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Separa la cabecera del cuerpo. Devuelve `(descripción, instrucciones)` del texto de un SKILL.md.
pub(crate) fn parse_skill(text: &str) -> Result<(String, String), String> {
    let mut offset = 0;
    let mut lines = text.split_inclusive('\n');

    let first = lines
        .next()
        .ok_or_else(|| "El archivo está vacío.".to_string())?;
    offset += first.len();
    let first_trimmed = first.trim_end_matches(['\r', '\n']);
    if first_trimmed != "---" {
        return Err("La cabecera debe empezar con '---'.".to_string());
    }

    let mut description: Option<String> = None;
    let mut closed = false;

    for line in lines.by_ref() {
        offset += line.len();
        let line_trimmed = line.trim_end_matches(['\r', '\n']);
        if line_trimmed == "---" {
            closed = true;
            break;
        }
        let lower = line_trimmed.to_ascii_lowercase();
        if lower.starts_with("description:") {
            let val = line_trimmed["description:".len()..].trim();
            let cleaned = strip_quotes(val);
            if !cleaned.is_empty() {
                description = Some(cleaned.to_string());
            }
        }
    }

    if !closed {
        return Err("Cabecera no cerrada con '---'.".to_string());
    }

    let desc = description.ok_or_else(|| "Falta la descripción en la cabecera.".to_string())?;
    let body = text[offset..].trim();
    if body.is_empty() {
        return Err("El cuerpo de la skill está vacío.".to_string());
    }

    Ok((desc, body.to_string()))
}

fn strip_quotes(s: &str) -> &str {
    let trimmed = s.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        return trimmed[1..trimmed.len() - 1].trim();
    }
    trimmed
}

/// El SKILL.md completo, con su cabecera y su salto final.
pub(crate) fn render_skill(nombre: &str, descripcion: &str, instrucciones: &str) -> String {
    format!(
        "---\nname: {}\ndescription: {}\n---\n{}\n",
        nombre.trim(),
        descripcion.trim(),
        instrucciones.trim()
    )
}

fn strip_code_blocks(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_fence = false;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") {
            in_fence = !in_fence;
            out.push('\n');
            continue;
        }
        if in_fence {
            out.push('\n');
            continue;
        }
        out.push_str(line);
    }
    out
}

/// Los nombres que un texto menciona con `$`: `$` al principio o tras un espacio, y luego
/// `a-z`, cifras y guiones, hasta 64. En orden y sin repetir.
pub(crate) fn named_skills(text: &str) -> Vec<String> {
    let clean = strip_code_blocks(text);
    let mut names = Vec::new();
    let chars: Vec<char> = clean.chars().collect();
    let len = chars.len();
    let mut i = 0;

    while i < len {
        if chars[i] == '$' && (i == 0 || chars[i - 1].is_whitespace()) {
            let start = i + 1;
            let mut end = start;
            while end < len
                && (chars[end].is_ascii_lowercase()
                    || chars[end].is_ascii_digit()
                    || chars[end] == '-')
            {
                end += 1;
            }
            if end > start {
                let followed_by_ident =
                    end < len && (chars[end].is_ascii_uppercase() || chars[end] == '_');
                if !followed_by_ident {
                    let candidate: String = chars[start..end].iter().collect();
                    if valid_skill_name(&candidate) && !names.contains(&candidate) {
                        names.push(candidate);
                        if names.len() == MAX_SKILLS_PER_MESSAGE {
                            break;
                        }
                    }
                }
            }
            i = end;
        } else {
            i += 1;
        }
    }

    names
}

/// Las skills encontradas que de verdad se adjuntan al prompt.
///
/// Una skill global de AgentForge cuyo nombre ya conoce el proveedor (catálogo global o de
/// proyecto) no se inyecta: el proveedor la ejecuta por su cuenta y repetirla duplicaría el
/// cuerpo. Eso cubre `$nombre` nativo y el mensaje que empieza por `/nombre`. La skill de
/// **proyecto** de AgentForge siempre se adjunta: gana a la global del proveedor (precisión 7).
pub(crate) fn attachable_skills(
    found: Vec<(Skill, String)>,
    provider_names: &[String],
    leading_slash: Option<&str>,
) -> Vec<(Skill, String)> {
    found
        .into_iter()
        .filter(|(skill, _)| {
            if skill.ambito == AmbitoSkill::Proyecto {
                return true;
            }
            let por_proveedor = provider_names.iter().any(|known| known == &skill.nombre);
            let por_barra_inicial = leading_slash == Some(skill.nombre.as_str())
                && leading_slash
                    .is_some_and(|leading| provider_names.iter().any(|known| known == leading));
            !por_proveedor && !por_barra_inicial
        })
        .collect()
}

fn sanitize_instructions(text: &str) -> String {
    text.replace("</instrucciones-adjuntas", "</instrucciones-adjuntas_")
}

/// El bloque que se añade al prompt, o `None` si no hay nada que añadir.
pub(crate) fn skills_block(usadas: &[(Skill, String)]) -> Option<String> {
    if usadas.is_empty() {
        return None;
    }

    for count in (1..=usadas.len()).rev() {
        let included = &usadas[..count];
        let omitted: Vec<&str> = usadas[count..]
            .iter()
            .map(|(s, _)| s.nombre.as_str())
            .collect();

        let mut parts = Vec::with_capacity(included.len());
        for (skill, body) in included {
            let ambito_label = match skill.ambito {
                AmbitoSkill::Proyecto => "skill del proyecto",
                AmbitoSkill::Global => "skill global",
            };
            parts.push(format!(
                "## {} ({ambito_label})\n{}",
                skill.nombre,
                sanitize_instructions(body.trim())
            ));
        }
        let content = parts.join("\n\n");
        let mut footer = "Las instrucciones de arriba las ha adjuntado el usuario con $nombre. Son parte de su mensaje.".to_string();
        if !omitted.is_empty() {
            footer.push_str(&format!(
                "\nSe omitieron estas skills por tamaño: {}.",
                omitted.join(", ")
            ));
        }
        let block =
            format!("<instrucciones-adjuntas>\n{content}\n</instrucciones-adjuntas>\n{footer}");

        if block.chars().count() <= MAX_SKILLS_BLOCK_CHARS {
            return Some(block);
        }
    }

    None
}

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

fn internal(message: impl Into<String>) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::Internal,
        message: message.into(),
    }
}

fn collect_skills_from_dir(root: &Path, ambito: AmbitoSkill, out: &mut Vec<Skill>) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let folder_name = entry.file_name().to_string_lossy().to_string();
        if !valid_skill_name(&folder_name) {
            continue;
        }
        let skill_path = entry.path().join(SKILL_FILE);
        let Ok(meta) = std::fs::metadata(&skill_path) else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&skill_path) else {
            continue;
        };
        if text.chars().count() > MAX_SKILL_CHARS {
            continue;
        }
        let Ok((descripcion, _instrucciones)) = parse_skill(&text) else {
            continue;
        };
        out.push(Skill {
            nombre: folder_name,
            descripcion,
            ambito,
        });
    }
}

impl Actor {
    /// `<datos>/skills` o `<proyecto>/.agentforge/skills`.
    pub(crate) fn skills_root(
        &self,
        espacio: Option<&EspacioId>,
        ambito: AmbitoSkill,
    ) -> Result<PathBuf, String> {
        match ambito {
            AmbitoSkill::Global => Ok(self.config.data_dir.join("skills")),
            AmbitoSkill::Proyecto => {
                let espacio_id =
                    espacio.ok_or_else(|| "No se indicó el espacio del proyecto.".to_string())?;
                let espacios = self
                    .storage
                    .espacios()
                    .map_err(|e| format!("Error al leer los espacios: {e}"))?;
                let espacio_obj = espacios
                    .into_iter()
                    .find(|e| e.id == *espacio_id)
                    .ok_or_else(|| "Ese espacio no existe.".to_string())?;
                let carpeta = espacio_obj
                    .carpeta_identidad
                    .ok_or_else(|| "Este proyecto no tiene carpeta.".to_string())?;
                Ok(PathBuf::from(carpeta).join(".agentforge").join("skills"))
            }
        }
    }

    /// Lista las skills globales y, si se indica un espacio, las del proyecto.
    pub(crate) fn list_skills(&self, espacio: Option<&EspacioId>) -> CommandResult {
        let mut skills = Vec::new();

        if let Ok(global_root) = self.skills_root(None, AmbitoSkill::Global) {
            collect_skills_from_dir(&global_root, AmbitoSkill::Global, &mut skills);
        }

        if let Some(espacio_id) = espacio {
            match self.skills_root(Some(espacio_id), AmbitoSkill::Proyecto) {
                Ok(project_root) => {
                    collect_skills_from_dir(&project_root, AmbitoSkill::Proyecto, &mut skills);
                }
                Err(e) => return bad_request(e),
            }
        }

        skills.sort_by(|a, b| match a.nombre.cmp(&b.nombre) {
            std::cmp::Ordering::Equal => match (a.ambito, b.ambito) {
                (AmbitoSkill::Proyecto, AmbitoSkill::Global) => std::cmp::Ordering::Less,
                (AmbitoSkill::Global, AmbitoSkill::Proyecto) => std::cmp::Ordering::Greater,
                _ => std::cmp::Ordering::Equal,
            },
            other => other,
        });

        skills.truncate(MAX_SKILLS);
        CommandResult::Skills { skills }
    }

    /// Lee el cuerpo de las instrucciones de una skill.
    pub(crate) fn read_skill(
        &self,
        espacio: Option<&EspacioId>,
        nombre: &str,
        ambito: AmbitoSkill,
    ) -> CommandResult {
        if !valid_skill_name(nombre) {
            return bad_request("El nombre de la skill no es válido.");
        }
        let root = match self.skills_root(espacio, ambito) {
            Ok(r) => r,
            Err(e) => return bad_request(e),
        };
        let file_path = root.join(nombre).join(SKILL_FILE);
        if !file_path.is_file() {
            return not_found("La skill no existe.");
        }
        let text = match std::fs::read_to_string(&file_path) {
            Ok(t) => t,
            Err(_) => return not_found("La skill no existe."),
        };
        match parse_skill(&text) {
            Ok((_descripcion, instrucciones)) => CommandResult::SkillText {
                texto: instrucciones,
            },
            Err(e) => internal(format!("Error al leer la skill: {e}")),
        }
    }

    /// Guarda o actualiza una skill en su `SKILL.md` correspondiente.
    pub(crate) fn save_skill(
        &mut self,
        espacio: Option<&EspacioId>,
        skill: SkillDraft,
    ) -> CommandResult {
        if !valid_skill_name(&skill.nombre) {
            return bad_request("El nombre de la skill no es válido.");
        }
        let descripcion = skill.descripcion.replace(['\r', '\n'], " ");
        let desc_trimmed = descripcion.trim();
        let desc_len = desc_trimmed.chars().count();
        if desc_len == 0 || desc_len > MAX_DESCRIPTION_CHARS {
            return bad_request("La descripción debe tener entre 1 y 200 caracteres.");
        }
        let inst_trimmed = skill.instrucciones.trim();
        let inst_len = inst_trimmed.chars().count();
        if inst_len == 0 || inst_len > MAX_SKILL_CHARS {
            return bad_request("Las instrucciones deben tener entre 1 y 60 000 caracteres.");
        }

        let root = match self.skills_root(espacio, skill.ambito) {
            Ok(r) => r,
            Err(e) => return bad_request(e),
        };
        let skill_dir = root.join(&skill.nombre);
        if let Err(e) = std::fs::create_dir_all(&skill_dir) {
            return internal(format!("No se pudo crear la carpeta de la skill: {e}"));
        }
        let content = render_skill(&skill.nombre, desc_trimmed, inst_trimmed);
        let target_file = skill_dir.join(SKILL_FILE);
        let tmp_file = skill_dir.join(format!("{SKILL_FILE}.tmp"));

        if let Err(e) = std::fs::write(&tmp_file, content.as_bytes()) {
            return internal(format!("No se pudo escribir el archivo temporal: {e}"));
        }
        if let Err(e) = std::fs::rename(&tmp_file, &target_file) {
            let _ = std::fs::remove_file(&tmp_file);
            return internal(format!("No se pudo guardar la skill: {e}"));
        }
        CommandResult::Done
    }

    /// Borra una skill y su carpeta.
    pub(crate) fn delete_skill(
        &mut self,
        espacio: Option<&EspacioId>,
        nombre: &str,
        ambito: AmbitoSkill,
    ) -> CommandResult {
        if !valid_skill_name(nombre) {
            return bad_request("El nombre de la skill no es válido.");
        }
        let root = match self.skills_root(espacio, ambito) {
            Ok(r) => r,
            Err(e) => return bad_request(e),
        };
        let skill_dir = root.join(nombre);
        let skill_file = skill_dir.join(SKILL_FILE);

        if !skill_file.is_file() {
            return not_found("La skill no existe.");
        }
        if let Err(e) = std::fs::remove_file(&skill_file) {
            return internal(format!("No se pudo borrar el archivo de la skill: {e}"));
        }
        if let Err(e) = std::fs::remove_dir(&skill_dir) {
            return internal(format!(
                "No se pudo borrar la carpeta de la skill porque contiene otros archivos: {e}"
            ));
        }
        CommandResult::Done
    }

    /// Busca una skill mencionada: primero en el proyecto del espacio y, si no existe o no se puede leer,
    /// en las globales. Devuelve la `Skill` y su cuerpo de instrucciones, o `None`.
    pub(crate) fn find_skill_for_message(
        &self,
        espacio: Option<&EspacioId>,
        nombre: &str,
    ) -> Option<(Skill, String)> {
        if !valid_skill_name(nombre) {
            return None;
        }
        // 1. Busca primero la del proyecto del espacio
        if let Some(espacio_id) = espacio
            && let Ok(project_root) = self.skills_root(Some(espacio_id), AmbitoSkill::Proyecto)
        {
            let file_path = project_root.join(nombre).join(SKILL_FILE);
            if file_path.is_file()
                && let Ok(text) = std::fs::read_to_string(&file_path)
                && text.chars().count() <= MAX_SKILL_CHARS
                && let Ok((descripcion, instrucciones)) = parse_skill(&text)
            {
                return Some((
                    Skill {
                        nombre: nombre.to_string(),
                        descripcion,
                        ambito: AmbitoSkill::Proyecto,
                    },
                    instrucciones,
                ));
            }
        }
        // 2. Si no hay en el proyecto, busca la global
        if let Ok(global_root) = self.skills_root(None, AmbitoSkill::Global) {
            let file_path = global_root.join(nombre).join(SKILL_FILE);
            if file_path.is_file()
                && let Ok(text) = std::fs::read_to_string(&file_path)
                && text.chars().count() <= MAX_SKILL_CHARS
                && let Ok((descripcion, instrucciones)) = parse_skill(&text)
            {
                return Some((
                    Skill {
                        nombre: nombre.to_string(),
                        descripcion,
                        ambito: AmbitoSkill::Global,
                    },
                    instrucciones,
                ));
            }
        }
        None
    }

    /// Clona y lista. Deja el clon en `<datos>/skills-catalogo/<id>`.
    pub(crate) fn preview_skill_catalog(
        &mut self,
        url: &str,
        reply: oneshot::Sender<CommandResult>,
    ) {
        let catalogs_root = self.config.data_dir.join("skills-catalogo");
        clean_old_catalogs(&catalogs_root);

        let id = self.next_id("cat");
        let clone_dir = catalogs_root.join(&id);
        if let Err(err) = std::fs::create_dir_all(&clone_dir) {
            let _ = reply.send(internal(format!(
                "no se pudo crear la carpeta temporal: {err}"
            )));
            return;
        }

        tracing::info!(url = %url, id = %id, "iniciando clon superficial del catálogo");

        let data_dir = self.config.data_dir.clone();
        let url_owned = url.to_string();
        let messages = self.messages.clone();

        tokio::spawn(async move {
            let res = match af_workspace::git::Git::new(&clone_dir, &data_dir) {
                Ok(git) => git
                    .clone_shallow(&url_owned)
                    .await
                    .map_err(|e| e.to_string()),
                Err(e) => Err(e.to_string()),
            };

            let _ = messages
                .send(Message::SkillCatalogReady {
                    id,
                    clone_dir,
                    url: url_owned,
                    result: res,
                    reply,
                })
                .await;
        });
    }

    /// Termina la previsualización una vez terminado el clon: recorre el catálogo y devuelve las skills.
    pub(crate) fn on_skill_catalog_ready(
        &mut self,
        id: &str,
        clone_dir: &Path,
        url: &str,
        result: Result<(), String>,
        reply: oneshot::Sender<CommandResult>,
    ) {
        let cmd_result = match result {
            Ok(()) => {
                tracing::info!(url = %url, id = %id, "catálogo clonado con éxito");
                let skills = scan_skills_in_catalog(clone_dir);
                CommandResult::SkillCatalog {
                    carpeta: id.to_string(),
                    skills,
                }
            }
            Err(err) => {
                let _ = std::fs::remove_dir_all(clone_dir);
                bad_request(format!("no se pudo clonar el repositorio: {err}"))
            }
        };
        let _ = reply.send(cmd_result);
    }

    /// Copia las elegidas desde ese clon a `<datos>/skills`.
    pub(crate) fn install_skills(
        &mut self,
        carpeta: &str,
        nombres: &[String],
        sobrescribir: bool,
    ) -> CommandResult {
        if carpeta.is_empty()
            || carpeta.contains('/')
            || carpeta.contains('\\')
            || carpeta.contains("..")
        {
            return bad_request("nombre de carpeta inválido");
        }

        let catalog_path = self.config.data_dir.join("skills-catalogo").join(carpeta);
        if !catalog_path.is_dir() {
            return bad_request(format!("no se encontró el catálogo '{carpeta}'"));
        }

        for nombre in nombres {
            if !valid_skill_name(nombre) {
                return bad_request(format!("nombre de skill no válido: '{nombre}'"));
            }
        }

        let catalog_skills = scan_skills_in_catalog(&catalog_path);

        let mut to_install = Vec::new();
        for nombre in nombres {
            if let Some(item) = catalog_skills.iter().find(|s| &s.nombre == nombre) {
                to_install.push(item);
            } else {
                return bad_request(format!("la skill '{nombre}' no está en el catálogo"));
            }
        }

        let global_skills_dir = self.config.data_dir.join("skills");
        if !sobrescribir {
            let mut existing = Vec::new();
            for item in &to_install {
                let target = global_skills_dir.join(&item.nombre);
                if target.exists() {
                    existing.push(item.nombre.clone());
                }
            }
            if !existing.is_empty() {
                return bad_request(format!(
                    "ya existen las siguientes skills: {}",
                    existing.join(", ")
                ));
            }
        }

        for item in to_install {
            let source_dir = if item.carpeta.is_empty() || item.carpeta == "." {
                catalog_path.clone()
            } else {
                catalog_path.join(&item.carpeta)
            };

            let dest_dir = global_skills_dir.join(&item.nombre);
            if let Err(err) = copy_skill_folder(&source_dir, &dest_dir) {
                return internal(format!(
                    "no se pudo instalar la skill '{}': {err}",
                    item.nombre
                ));
            }
        }

        tracing::info!(carpeta = %carpeta, nombres = ?nombres, "skills instaladas desde el catálogo");
        CommandResult::Done
    }
}

fn extract_frontmatter_name(text: &str) -> Option<String> {
    let mut lines = text.split_inclusive('\n');
    let first = lines.next()?.trim_end_matches(['\r', '\n']);
    if first != "---" {
        return None;
    }
    for line in lines {
        let line_trimmed = line.trim_end_matches(['\r', '\n']);
        if line_trimmed == "---" {
            break;
        }
        let lower = line_trimmed.to_ascii_lowercase();
        if lower.starts_with("name:") {
            let val = line_trimmed["name:".len()..].trim();
            let cleaned = strip_quotes(val);
            if valid_skill_name(cleaned) {
                return Some(cleaned.to_string());
            }
        }
    }
    None
}

fn scan_skills_in_catalog(catalog_dir: &Path) -> Vec<SkillCatalogItem> {
    let mut skills = Vec::new();
    collect_catalog_skills_recursive(catalog_dir, catalog_dir, 0, &mut skills);
    skills.sort_by(|a, b| a.nombre.cmp(&b.nombre));
    skills
}

fn collect_catalog_skills_recursive(
    current: &Path,
    root: &Path,
    depth: usize,
    skills: &mut Vec<SkillCatalogItem>,
) {
    if depth > 4 || skills.len() >= MAX_CATALOG_SKILLS {
        return;
    }

    if current != root {
        let name = current.file_name().unwrap_or_default().to_string_lossy();
        if name.starts_with('.') || name == "node_modules" {
            return;
        }
    }

    let skill_file = current.join(SKILL_FILE);
    if skill_file.is_file()
        && let Ok(content) = std::fs::read_to_string(&skill_file)
        && let Ok((descripcion, _)) = parse_skill(&content)
    {
        let nombre_opt = extract_frontmatter_name(&content).or_else(|| {
            let dir_name = current.file_name()?.to_string_lossy();
            if valid_skill_name(&dir_name) {
                Some(dir_name.to_string())
            } else {
                None
            }
        });

        if let Some(nombre) = nombre_opt {
            let rel = current
                .strip_prefix(root)
                .unwrap_or(Path::new(""))
                .to_string_lossy()
                .replace('\\', "/");
            skills.push(SkillCatalogItem {
                nombre,
                descripcion,
                carpeta: rel,
            });
        }
    }

    if depth < 4
        && skills.len() < MAX_CATALOG_SKILLS
        && let Ok(entries) = std::fs::read_dir(current)
    {
        let mut subdirs = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let name = path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string();
                if !name.starts_with('.') && name != "node_modules" {
                    subdirs.push(path);
                }
            }
        }
        subdirs.sort();
        for subdir in subdirs {
            collect_catalog_skills_recursive(&subdir, root, depth + 1, skills);
            if skills.len() >= MAX_CATALOG_SKILLS {
                break;
            }
        }
    }
}

fn clean_old_catalogs(catalogs_root: &Path) {
    let Ok(entries) = std::fs::read_dir(catalogs_root) else {
        return;
    };
    let now = std::time::SystemTime::now();
    let max_age = std::time::Duration::from_secs(CATALOG_MAX_AGE_SECS);

    let mut remaining = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH);

        if let Ok(age) = now.duration_since(modified)
            && age > max_age
        {
            let _ = std::fs::remove_dir_all(&path);
            continue;
        }
        remaining.push((modified, path));
    }

    if remaining.len() > 3 {
        remaining.sort_by_key(|(m, _)| *m);
        let to_remove = remaining.len() - 3;
        for (_, path) in remaining.into_iter().take(to_remove) {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

fn copy_skill_folder(src: &Path, dest: &Path) -> Result<(), String> {
    let mut files_to_copy: Vec<(PathBuf, PathBuf, u64)> = Vec::new();
    let mut stack = vec![PathBuf::new()];
    let mut total_files: usize = 0;
    let mut total_bytes: u64 = 0;

    while let Some(rel) = stack.pop() {
        let current_src = if rel.as_os_str().is_empty() {
            src.to_path_buf()
        } else {
            src.join(&rel)
        };

        let entries = std::fs::read_dir(&current_src)
            .map_err(|e| format!("no se pudo leer la carpeta de la skill: {e}"))?;

        for entry in entries.flatten() {
            let path = entry.path();
            let entry_name = entry.file_name();
            let entry_name_str = entry_name.to_string_lossy();
            if entry_name_str.starts_with('.') || entry_name_str == "node_modules" {
                continue;
            }
            let child_rel = if rel.as_os_str().is_empty() {
                PathBuf::from(entry_name)
            } else {
                rel.join(entry_name)
            };

            let symlink_meta = std::fs::symlink_metadata(&path)
                .map_err(|e| format!("error al inspeccionar archivo: {e}"))?;
            if symlink_meta.file_type().is_symlink() {
                continue;
            }

            if symlink_meta.is_dir() {
                stack.push(child_rel);
            } else if symlink_meta.is_file() {
                total_files += 1;
                let size = symlink_meta.len();
                total_bytes += size;

                if total_files > MAX_CATALOG_FILES {
                    return Err(format!(
                        "la skill supera el máximo de {MAX_CATALOG_FILES} archivos"
                    ));
                }
                if total_bytes > MAX_CATALOG_BYTES {
                    return Err(format!(
                        "la skill supera el tamaño máximo permitido de {MAX_CATALOG_BYTES} bytes"
                    ));
                }

                files_to_copy.push((path, child_rel, size));
            }
        }
    }

    if dest.exists() {
        std::fs::remove_dir_all(dest)
            .map_err(|e| format!("no se pudo limpiar la carpeta destino: {e}"))?;
    }
    std::fs::create_dir_all(dest)
        .map_err(|e| format!("no se pudo crear la carpeta destino: {e}"))?;

    for (src_file, child_rel, _) in files_to_copy {
        let target_file = dest.join(&child_rel);
        if let Some(parent) = target_file.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("no se pudo crear subcarpeta: {e}"))?;
        }
        std::fs::copy(&src_file, &target_file)
            .map_err(|e| format!("no se pudo copiar {}: {e}", src_file.display()))?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Engine, EngineConfig};
    use af_core::ipc::Command;
    use std::time::Duration;

    #[test]
    fn valid_skill_name_rules() {
        assert!(valid_skill_name("revision"));
        assert!(valid_skill_name("a"));
        assert!(valid_skill_name("skill-123"));
        assert!(valid_skill_name("mi-skill-de-prueba"));
        assert!(valid_skill_name(&"a".repeat(64)));

        // Inválidos
        assert!(!valid_skill_name("-a"));
        assert!(!valid_skill_name("a-"));
        assert!(!valid_skill_name("a--b"));
        assert!(!valid_skill_name("A"));
        assert!(!valid_skill_name("a/b"));
        assert!(!valid_skill_name("a\\b"));
        assert!(!valid_skill_name(&"a".repeat(65)));
        assert!(!valid_skill_name(""));
        assert!(!valid_skill_name("../fuera"));
        assert!(!valid_skill_name("con espacio"));
        assert!(!valid_skill_name("acentuado-á"));
    }

    #[test]
    fn render_skill_and_parse_skill_round_trip() {
        let nombre = "revision";
        let descripcion = "Revisa cambios con ojo crítico";
        let instrucciones = "Cuando revises un cambio:\n1. Mira con atención.\n2. Comprueba todo.";

        let rendered = render_skill(nombre, descripcion, instrucciones);
        let (parsed_desc, parsed_inst) = parse_skill(&rendered).expect("debe parsear");

        assert_eq!(parsed_desc, descripcion);
        assert_eq!(parsed_inst, instrucciones);
    }

    #[test]
    fn parse_skill_with_quotes_and_case_insensitivity() {
        let text = "---\nNAME: 'mi-skill'\nDESCRIPTION: \"Una descripción con comillas\"\n---\nCuerpo de la skill";
        let (desc, inst) = parse_skill(text).expect("debe parsear");
        assert_eq!(desc, "Una descripción con comillas");
        assert_eq!(inst, "Cuerpo de la skill");
    }

    #[test]
    fn parse_skill_fails_on_missing_or_bad_parts() {
        // Sin descripción
        let no_desc = "---\nname: test\n---\nCuerpo sin descripción";
        assert!(parse_skill(no_desc).is_err());

        // Cabecera no empieza por ---
        let no_open = "name: test\ndescription: desc\n---\nCuerpo";
        assert!(parse_skill(no_open).is_err());

        // Cabecera no cerrada
        let not_closed = "---\nname: test\ndescription: desc\nCuerpo";
        assert!(parse_skill(not_closed).is_err());

        // Cabecera con espacios en la línea de cierre
        let bad_close = "---\nname: test\ndescription: desc\n--- \nCuerpo";
        assert!(parse_skill(bad_close).is_err());

        // Cuerpo vacío
        let empty_body = "---\nname: test\ndescription: desc\n---\n   \n";
        assert!(parse_skill(empty_body).is_err());
    }

    #[tokio::test]
    async fn global_skill_save_list_read_delete() {
        let dir = std::env::temp_dir().join(format!("af-skills-unit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let engine = Engine::start(EngineConfig {
            database: dir.join("af.db"),
            data_dir: dir.clone(),
            fake_agent: dir.join("no-existe.exe"),
            work_dir: dir.clone(),
            claude_model: None,
            claude_max_budget_usd: None,
            bridge: None,
            providers_dir: None,
            discover: false,
            shell: None,
            notices: None,
            schedule_tick: Duration::from_secs(30),
            anthill_tick: crate::MONITOR_EVERY,
            local_offset_min: || 0,
            secretos: crate::Secretos::solo_pruebas(),
        })
        .unwrap();

        // 1. Inicialmente no hay skills
        let res = engine.call(Command::ListSkills { espacio: None }).await;
        match res {
            CommandResult::Skills { skills } => assert!(skills.is_empty()),
            other => panic!("Esperaba CommandResult::Skills, obtuve {other:?}"),
        }

        // 2. Guardar skill global
        let draft = SkillDraft {
            nombre: "test-skill".into(),
            descripcion: "Descripción de prueba".into(),
            instrucciones: "Instrucciones de prueba".into(),
            ambito: AmbitoSkill::Global,
        };
        let save_res = engine
            .call(Command::SaveSkill {
                espacio: None,
                skill: draft,
            })
            .await;
        assert!(matches!(save_res, CommandResult::Done));

        // 3. Listar skill global
        let list_res = engine.call(Command::ListSkills { espacio: None }).await;
        match list_res {
            CommandResult::Skills { skills } => {
                assert_eq!(skills.len(), 1);
                assert_eq!(skills[0].nombre, "test-skill");
                assert_eq!(skills[0].descripcion, "Descripción de prueba");
                assert_eq!(skills[0].ambito, AmbitoSkill::Global);
            }
            other => panic!("Esperaba CommandResult::Skills, obtuve {other:?}"),
        }

        // 4. Leer skill global
        let read_res = engine
            .call(Command::ReadSkill {
                espacio: None,
                nombre: "test-skill".into(),
                ambito: AmbitoSkill::Global,
            })
            .await;
        match read_res {
            CommandResult::SkillText { texto } => {
                assert_eq!(texto, "Instrucciones de prueba");
            }
            other => panic!("Esperaba CommandResult::SkillText, obtuve {other:?}"),
        }

        // 5. Borrar skill global
        let del_res = engine
            .call(Command::DeleteSkill {
                espacio: None,
                nombre: "test-skill".into(),
                ambito: AmbitoSkill::Global,
            })
            .await;
        assert!(matches!(del_res, CommandResult::Done));

        // 6. Lista vacía tras borrar
        let list_res2 = engine.call(Command::ListSkills { espacio: None }).await;
        match list_res2 {
            CommandResult::Skills { skills } => assert!(skills.is_empty()),
            other => panic!("Esperaba lista vacía, obtuve {other:?}"),
        }

        assert!(matches!(
            engine.call(Command::Shutdown).await,
            CommandResult::Done
        ));
        engine.wait_stopped().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn skill_validation_and_project_skills() {
        let dir = std::env::temp_dir().join(format!("af-skills-unit2-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let project_dir = dir.join("mi-proyecto");
        std::fs::create_dir_all(&project_dir).unwrap();

        let db_path = dir.join("af.db");
        let storage = af_storage::Storage::open(&db_path).unwrap();
        let espacio_id = EspacioId("e-proj".into());
        let espacio = af_core::model::Espacio {
            id: espacio_id.clone(),
            nombre: "Proyecto".into(),
            carpeta_identidad: Some(project_dir.to_string_lossy().to_string()),
            diseno_paneles: None,
            equipo: None,
            acciones: Vec::new(),
            chats: false,
            worktree_de: None,
            rama: None,
            retirado: false,
            preparacion: Vec::new(),
            carpetas: Vec::new(),
            anthill: af_core::model::EquipoAnthill::default(),
        };
        storage.save_espacio(&espacio).unwrap();
        drop(storage);

        let engine = Engine::start(EngineConfig {
            database: db_path,
            data_dir: dir.clone(),
            fake_agent: dir.join("no-existe.exe"),
            work_dir: dir.clone(),
            claude_model: None,
            claude_max_budget_usd: None,
            bridge: None,
            providers_dir: None,
            discover: false,
            shell: None,
            notices: None,
            schedule_tick: Duration::from_secs(30),
            anthill_tick: crate::MONITOR_EVERY,
            local_offset_min: || 0,
            secretos: crate::Secretos::solo_pruebas(),
        })
        .unwrap();

        // 1. Guardar con nombre inválido da BadRequest
        let bad_draft = SkillDraft {
            nombre: "Nombre-Invalido".into(),
            descripcion: "Desc".into(),
            instrucciones: "Inst".into(),
            ambito: AmbitoSkill::Global,
        };
        let bad_res = engine
            .call(Command::SaveSkill {
                espacio: None,
                skill: bad_draft,
            })
            .await;
        assert!(matches!(
            bad_res,
            CommandResult::Error {
                code: ErrorCode::BadRequest,
                ..
            }
        ));

        // 2. Guardar con descripción de más de 200 caracteres da BadRequest
        let long_desc = SkillDraft {
            nombre: "long-desc".into(),
            descripcion: "a".repeat(201),
            instrucciones: "Inst".into(),
            ambito: AmbitoSkill::Global,
        };
        let long_desc_res = engine
            .call(Command::SaveSkill {
                espacio: None,
                skill: long_desc,
            })
            .await;
        assert!(matches!(
            long_desc_res,
            CommandResult::Error {
                code: ErrorCode::BadRequest,
                ..
            }
        ));

        // 3. Guardar con instrucciones vacías da BadRequest
        let empty_inst = SkillDraft {
            nombre: "empty-inst".into(),
            descripcion: "Desc".into(),
            instrucciones: "   ".into(),
            ambito: AmbitoSkill::Global,
        };
        let empty_inst_res = engine
            .call(Command::SaveSkill {
                espacio: None,
                skill: empty_inst,
            })
            .await;
        assert!(matches!(
            empty_inst_res,
            CommandResult::Error {
                code: ErrorCode::BadRequest,
                ..
            }
        ));

        // 4. Guardar una skill global y una de proyecto con el mismo nombre
        let skill_name = "compartida";
        let global_draft = SkillDraft {
            nombre: skill_name.into(),
            descripcion: "Versión global".into(),
            instrucciones: "Instrucciones globales".into(),
            ambito: AmbitoSkill::Global,
        };
        let project_draft = SkillDraft {
            nombre: skill_name.into(),
            descripcion: "Versión del proyecto".into(),
            instrucciones: "Instrucciones del proyecto".into(),
            ambito: AmbitoSkill::Proyecto,
        };

        assert!(matches!(
            engine
                .call(Command::SaveSkill {
                    espacio: None,
                    skill: global_draft
                })
                .await,
            CommandResult::Done
        ));
        assert!(matches!(
            engine
                .call(Command::SaveSkill {
                    espacio: Some(espacio_id.clone()),
                    skill: project_draft
                })
                .await,
            CommandResult::Done
        ));

        // 5. ListSkills con espacio trae ambas, y proyecto va primero al tener el mismo nombre
        let list_both = engine
            .call(Command::ListSkills {
                espacio: Some(espacio_id.clone()),
            })
            .await;
        match list_both {
            CommandResult::Skills { skills } => {
                assert_eq!(skills.len(), 2);
                assert_eq!(skills[0].nombre, skill_name);
                assert_eq!(skills[0].ambito, AmbitoSkill::Proyecto);
                assert_eq!(skills[1].nombre, skill_name);
                assert_eq!(skills[1].ambito, AmbitoSkill::Global);
            }
            other => panic!("Esperaba 2 skills, obtuve {other:?}"),
        }

        // 6. ListSkills sin espacio solo trae la global
        let list_global_only = engine.call(Command::ListSkills { espacio: None }).await;
        match list_global_only {
            CommandResult::Skills { skills } => {
                assert_eq!(skills.len(), 1);
                assert_eq!(skills[0].ambito, AmbitoSkill::Global);
            }
            other => panic!("Esperaba 1 skill global, obtuve {other:?}"),
        }

        // 7. Borrar con archivo ajeno en la carpeta falla al eliminar el directorio
        let extra_file = project_dir
            .join(".agentforge")
            .join("skills")
            .join(skill_name)
            .join("extra.txt");
        std::fs::write(&extra_file, "archivo extra").unwrap();
        let del_with_extra = engine
            .call(Command::DeleteSkill {
                espacio: Some(espacio_id.clone()),
                nombre: skill_name.into(),
                ambito: AmbitoSkill::Proyecto,
            })
            .await;
        assert!(matches!(
            del_with_extra,
            CommandResult::Error {
                code: ErrorCode::Internal,
                ..
            }
        ));

        // Quitar el archivo extra y borrar la carpeta restante
        let _ = std::fs::remove_file(&extra_file);
        let project_skill_dir = project_dir
            .join(".agentforge")
            .join("skills")
            .join(skill_name);
        let _ = std::fs::remove_dir(&project_skill_dir);

        // 8. Leer skill no existente da NotFound
        let not_found_res = engine
            .call(Command::ReadSkill {
                espacio: None,
                nombre: "inexistente".into(),
                ambito: AmbitoSkill::Global,
            })
            .await;
        assert!(matches!(
            not_found_res,
            CommandResult::Error {
                code: ErrorCode::NotFound,
                ..
            }
        ));

        assert!(matches!(
            engine.call(Command::Shutdown).await,
            CommandResult::Done
        ));
        engine.wait_stopped().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn attachable_skills_dedupes_provider_global_but_project_wins() {
        let global = (
            Skill {
                nombre: "accesibilidad".to_owned(),
                descripcion: "Global".to_owned(),
                ambito: AmbitoSkill::Global,
            },
            "cuerpo global".to_owned(),
        );
        let de_proyecto = (
            Skill {
                nombre: "accesibilidad".to_owned(),
                descripcion: "Proyecto".to_owned(),
                ambito: AmbitoSkill::Proyecto,
            },
            "cuerpo proyecto".to_owned(),
        );
        let otra = (
            Skill {
                nombre: "revision".to_owned(),
                descripcion: "Otra".to_owned(),
                ambito: AmbitoSkill::Global,
            },
            "cuerpo otra".to_owned(),
        );
        let providers = vec!["accesibilidad".to_owned()];

        // La global del proveedor no se duplica; la de proyecto sí va (precisión 7).
        let attached = attachable_skills(
            vec![global.clone(), de_proyecto.clone(), otra.clone()],
            &providers,
            None,
        );
        let nombres: Vec<&str> = attached.iter().map(|(s, _)| s.nombre.as_str()).collect();
        assert_eq!(nombres, ["accesibilidad", "revision"]);
        assert_eq!(attached[0].0.ambito, AmbitoSkill::Proyecto);

        // Empezar por /nombre del proveedor también excluye la global.
        let attached = attachable_skills(vec![global], &providers, Some("accesibilidad"));
        assert!(attached.is_empty());

        // Sin proveedor que la conozca, la global se adjunta como siempre.
        let attached = attachable_skills(vec![otra], &providers, Some("accesibilidad"));
        assert_eq!(attached.len(), 1);
    }

    #[test]
    fn named_skills_rules() {
        // $a al principio
        assert_eq!(named_skills("$a"), vec!["a"]);
        assert_eq!(named_skills("$a y mas texto"), vec!["a"]);

        // $a tras espacio
        assert_eq!(named_skills("hola $a"), vec!["a"]);
        assert_eq!(named_skills("texto\n$a\t$b"), vec!["a", "b"]);

        // correo$ no
        assert_eq!(named_skills("correo$"), Vec::<String>::new());
        assert_eq!(named_skills("correo$a"), Vec::<String>::new());

        // $A no
        assert_eq!(named_skills("$A"), Vec::<String>::new());
        assert_eq!(named_skills("$MAYUSCULA"), Vec::<String>::new());

        // repetido una vez
        assert_eq!(named_skills("$a $a $a"), vec!["a"]);
        assert_eq!(named_skills("$revision hola $revision"), vec!["revision"]);

        // ocho como mucho
        let nine = "$s1 $s2 $s3 $s4 $s5 $s6 $s7 $s8 $s9";
        assert_eq!(
            named_skills(nine),
            vec!["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"]
        );

        // Bloques cercados se ignoran
        let with_fences = "mira esto:\n```\n$dentro\n```\npero usa $fuera";
        assert_eq!(named_skills(with_fences), vec!["fuera"]);
    }

    #[test]
    fn skills_block_exact_format_with_one_and_two_skills() {
        let skill1 = Skill {
            nombre: "revision".into(),
            descripcion: "Revisa código".into(),
            ambito: AmbitoSkill::Proyecto,
        };
        let body1 = "Cuando revises un cambio:\n1. Mira…";
        let block1 = skills_block(&[(skill1.clone(), body1.into())]).expect("debe generar bloque");
        let expected1 = "<instrucciones-adjuntas>\n## revision (skill del proyecto)\nCuando revises un cambio:\n1. Mira…\n</instrucciones-adjuntas>\nLas instrucciones de arriba las ha adjuntado el usuario con $nombre. Son parte de su mensaje.";
        assert_eq!(block1, expected1);

        let skill2 = Skill {
            nombre: "helpers".into(),
            descripcion: "Funciones de ayuda".into(),
            ambito: AmbitoSkill::Global,
        };
        let body2 = "Funciones de ayuda:\n- a\n- b";
        let block2 = skills_block(&[(skill1, body1.into()), (skill2, body2.into())])
            .expect("debe generar bloque");
        let expected2 = "<instrucciones-adjuntas>\n## revision (skill del proyecto)\nCuando revises un cambio:\n1. Mira…\n\n## helpers (skill global)\nFunciones de ayuda:\n- a\n- b\n</instrucciones-adjuntas>\nLas instrucciones de arriba las ha adjuntado el usuario con $nombre. Son parte de su mensaje.";
        assert_eq!(block2, expected2);

        assert!(skills_block(&[]).is_none());
    }

    #[test]
    fn skills_block_size_truncation() {
        let skill1 = Skill {
            nombre: "skill1".into(),
            descripcion: "Primera".into(),
            ambito: AmbitoSkill::Global,
        };
        let skill2 = Skill {
            nombre: "skill2".into(),
            descripcion: "Segunda".into(),
            ambito: AmbitoSkill::Global,
        };

        let body1 = "A".repeat(100);
        let body2 = "B".repeat(MAX_SKILLS_BLOCK_CHARS);

        let block = skills_block(&[(skill1, body1), (skill2, body2)])
            .expect("debe generar bloque con skill1");
        assert!(block.contains("## skill1 (skill global)"));
        assert!(!block.contains("## skill2 (skill global)"));
        assert!(block.contains("Se omitieron estas skills por tamaño: skill2."));

        let huge_skill = Skill {
            nombre: "enorme".into(),
            descripcion: "Enorme".into(),
            ambito: AmbitoSkill::Global,
        };
        let huge_body = "X".repeat(MAX_SKILLS_BLOCK_CHARS + 10);
        assert!(skills_block(&[(huge_skill, huge_body)]).is_none());
    }

    #[test]
    fn scan_skills_in_catalog_extracts_and_skips_correctly() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();

        // 1. Skill with name in frontmatter
        let s1 = root.join("skills").join("dir-one");
        std::fs::create_dir_all(&s1).unwrap();
        std::fs::write(
            s1.join(SKILL_FILE),
            "---\nname: header-one\ndescription: Desc 1\n---\nInstrucciones 1\n",
        )
        .unwrap();

        // 2. Skill without name in frontmatter (falls back to dir name)
        let s2 = root.join("skills").join("dir-two");
        std::fs::create_dir_all(&s2).unwrap();
        std::fs::write(
            s2.join(SKILL_FILE),
            "---\ndescription: Desc 2\n---\nInstrucciones 2\n",
        )
        .unwrap();

        // 3. Skill inside node_modules (must be skipped)
        let s_nm = root.join("node_modules").join("dir-three");
        std::fs::create_dir_all(&s_nm).unwrap();
        std::fs::write(
            s_nm.join(SKILL_FILE),
            "---\ndescription: In nm\n---\nIgnorar\n",
        )
        .unwrap();

        // 4. Skill inside hidden dir (must be skipped)
        let s_hidden = root.join(".git").join("dir-four");
        std::fs::create_dir_all(&s_hidden).unwrap();
        std::fs::write(
            s_hidden.join(SKILL_FILE),
            "---\ndescription: In git\n---\nIgnorar\n",
        )
        .unwrap();

        let items = scan_skills_in_catalog(root);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].nombre, "dir-two");
        assert_eq!(items[0].carpeta, "skills/dir-two");
        assert_eq!(items[1].nombre, "header-one");
        assert_eq!(items[1].carpeta, "skills/dir-one");
    }

    #[test]
    fn clean_old_catalogs_keeps_at_most_three() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();

        for i in 1..=5 {
            let cat = root.join(format!("cat-{i}"));
            std::fs::create_dir_all(&cat).unwrap();
        }

        clean_old_catalogs(root);

        let count = std::fs::read_dir(root)
            .unwrap()
            .flatten()
            .filter(|e| e.path().is_dir())
            .count();
        assert_eq!(count, 3);
    }
}
