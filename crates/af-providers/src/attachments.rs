//! Cómo llega a cada CLI un adjunto binario. El texto ya va en el prompt.

use af_core::attachments::{Contenido, TipoAdjunto};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};

use crate::manifest::Familia;

/// Si una familia de CLI recibe un adjunto de este tipo.
#[must_use]
pub fn admite(familia: Familia, tipo: TipoAdjunto) -> bool {
    match tipo {
        TipoAdjunto::Texto => true,
        TipoAdjunto::Imagen => matches!(
            familia,
            Familia::ClaudeStreamJson | Familia::CodexAppServer | Familia::Acp
        ),
        TipoAdjunto::Pdf => familia == Familia::ClaudeStreamJson,
    }
}

fn base64(adjunto: &Contenido) -> String {
    STANDARD.encode(&adjunto.datos)
}

/// El mensaje de usuario de Claude con `--input-format stream-json`, en una línea.
#[must_use]
pub fn claude_message(prompt: &str, adjuntos: &[Contenido]) -> Vec<u8> {
    let mut content = vec![json!({"type": "text", "text": prompt})];
    for adjunto in adjuntos {
        let tipo = if adjunto.tipo == TipoAdjunto::Pdf {
            "document"
        } else {
            "image"
        };
        content.push(json!({
            "type": tipo,
            "source": {"type": "base64", "media_type": adjunto.mime, "data": base64(adjunto)},
        }));
    }
    let mut line = json!({"type": "user", "message": {"role": "user", "content": content}})
        .to_string()
        .into_bytes();
    line.push(b'\n');
    line
}

/// La entrada de `turn/start` de Codex.
#[must_use]
pub fn codex_input(prompt: &str, adjuntos: &[Contenido]) -> Value {
    let mut input = vec![json!({"type": "text", "text": prompt})];
    for adjunto in adjuntos {
        input.push(json!({
            "type": "image",
            "url": format!("data:{};base64,{}", adjunto.mime, base64(adjunto)),
        }));
    }
    Value::Array(input)
}

/// El `prompt` de `session/prompt` en ACP.
#[must_use]
pub fn acp_prompt(prompt: &str, adjuntos: &[Contenido]) -> Value {
    let mut blocks = vec![json!({"type": "text", "text": prompt})];
    for adjunto in adjuntos {
        blocks.push(json!({"type": "image", "mimeType": adjunto.mime, "data": base64(adjunto)}));
    }
    Value::Array(blocks)
}

#[cfg(test)]
mod tests {
    use af_core::attachments::contenido;

    use super::*;

    fn png() -> Contenido {
        contenido("a.png", b"\x89PNG\r\n\x1a\n".to_vec()).expect("imagen")
    }

    #[test]
    fn images_reach_claude_codex_and_acp_and_pdf_only_claude() {
        for familia in [
            Familia::ClaudeStreamJson,
            Familia::CodexAppServer,
            Familia::Acp,
        ] {
            assert!(admite(familia, TipoAdjunto::Imagen), "{familia:?}");
        }
        assert!(!admite(Familia::HeadlessNdjson, TipoAdjunto::Imagen));
        assert!(admite(Familia::ClaudeStreamJson, TipoAdjunto::Pdf));
        assert!(!admite(Familia::CodexAppServer, TipoAdjunto::Pdf));
        assert!(admite(Familia::HeadlessNdjson, TipoAdjunto::Texto));
    }

    #[test]
    fn claude_gets_one_stream_json_line_with_base64_blocks() {
        let pdf = contenido("b.pdf", b"%PDF-1".to_vec()).expect("pdf");
        let line = claude_message("mira", &[png(), pdf]);
        assert_eq!(line.last(), Some(&b'\n'));
        let value: Value = serde_json::from_slice(&line).expect("json");
        assert_eq!(value["type"], "user");
        let content = &value["message"]["content"];
        assert_eq!(content[0], json!({"type": "text", "text": "mira"}));
        assert_eq!(content[1]["type"], "image");
        assert_eq!(content[1]["source"]["media_type"], "image/png");
        assert_eq!(content[1]["source"]["data"], "iVBORw0KGgo=");
        assert_eq!(content[2]["type"], "document");
        assert_eq!(content[2]["source"]["media_type"], "application/pdf");
    }

    #[test]
    fn codex_and_acp_get_the_image_after_the_text() {
        assert_eq!(
            codex_input("x", &[png()])[1],
            json!({"type": "image", "url": "data:image/png;base64,iVBORw0KGgo="})
        );
        assert_eq!(
            acp_prompt("x", &[png()])[1],
            json!({"type": "image", "mimeType": "image/png", "data": "iVBORw0KGgo="})
        );
        assert_eq!(acp_prompt("x", &[]), json!([{"type": "text", "text": "x"}]));
    }
}
