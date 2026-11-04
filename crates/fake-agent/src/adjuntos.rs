//! Los adjuntos binarios que llegan con el prompt, en las formas de Claude, Codex y ACP. Se anotan al
//! final del prompt, `[adjunto <mime> <caracteres en base64>]`, para que el eco los muestre.

use serde_json::Value;

fn one(block: &Value) -> Option<(String, usize)> {
    let get = |pointer: &str| block.pointer(pointer).and_then(Value::as_str);
    if let (Some(mime), Some(data)) = (get("/source/media_type"), get("/source/data")) {
        return Some((mime.to_owned(), data.len()));
    }
    if let (Some(mime), Some(data)) = (get("/mimeType"), get("/data")) {
        return Some((mime.to_owned(), data.len()));
    }
    let (mime, data) = get("/url")?.strip_prefix("data:")?.split_once(";base64,")?;
    Some((mime.to_owned(), data.len()))
}

/// El primer texto de los bloques, seguido de una línea por adjunto.
pub fn prompt(blocks: &[Value]) -> String {
    let mut text = blocks
        .iter()
        .find_map(|block| block.get("text").and_then(Value::as_str))
        .unwrap_or("")
        .to_owned();
    for (mime, len) in blocks.iter().filter_map(one) {
        text.push_str(&format!("\n[adjunto {mime} {len}]"));
    }
    text
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn notes_each_attachment_in_the_three_shapes() {
        let blocks = [
            json!({"type": "text", "text": "mira"}),
            json!({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}}),
            json!({"type": "image", "url": "data:image/gif;base64,AA=="}),
            json!({"type": "image", "mimeType": "image/webp", "data": "AAAAAAAA"}),
        ];
        assert_eq!(
            prompt(&blocks),
            "mira\n[adjunto image/png 4]\n[adjunto image/gif 4]\n[adjunto image/webp 8]"
        );
    }
}
