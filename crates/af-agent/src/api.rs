//! La API compatible con OpenAI: `GET /models` y `POST /chat/completions` en streaming (SSE).

use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::{Value, json};

/// Un error de la API, con lo que dijo el servidor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    /// El código HTTP. Sin valor, no se llegó a hablar con el servidor.
    pub status: Option<u16>,
    /// El mensaje, para el usuario.
    pub message: String,
}

impl ApiError {
    /// La clave falta, no vale o no tiene permiso.
    pub const fn is_auth(&self) -> bool {
        matches!(self.status, Some(401 | 403))
    }

    fn network(error: &reqwest::Error) -> Self {
        Self {
            status: None,
            message: format!("No se pudo hablar con la API: {error}"),
        }
    }

    /// Lo que dice el cuerpo de una respuesta de error: `{"error": {"message", "code"}}` u otra cosa.
    pub fn from_body(status: u16, body: &str) -> Self {
        let parsed: Option<Value> = serde_json::from_str(body).ok();
        let error = parsed
            .as_ref()
            .map(|value| value.get("error").unwrap_or(value));
        let text = |key: &str| {
            error
                .and_then(|error| error.get(key))
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        // Openference manda a veces `{"error": "Invalid API key"}`: el error es el propio texto.
        let detail = text("message")
            .or_else(|| error.and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_else(|| body.chars().take(300).collect());
        let message = match (status, text("code")) {
            (401 | 403, _) => format!("La clave de API no vale ({status}): {detail}"),
            (402, Some(code)) => format!("Sin cuota en tu plan ({code}): {detail}"),
            (429, _) => format!("Demasiadas peticiones (rate limit, 429): {detail}"),
            (_, Some(code)) => format!("La API respondió {status} ({code}): {detail}"),
            (_, None) => format!("La API respondió {status}: {detail}"),
        };
        Self {
            status: Some(status),
            message,
        }
    }
}

/// Un modelo del catálogo de `GET /models`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogModel {
    /// El id que entiende la API. Puede llevar espacios.
    pub id: String,
    /// La ventana de contexto, en tokens.
    pub context: Option<u64>,
    /// Los niveles de `reasoning_effort` que admite, de menos a más.
    pub efforts: Vec<String>,
}

/// Los niveles conocidos, de menos a más.
const EFFORT_ORDER: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/// Lo que se puede usar para programar: fuera los modelos de imagen, de vídeo y de embeddings.
fn is_chat_model(model: &Value) -> bool {
    let id = model.get("id").and_then(Value::as_str).unwrap_or("");
    let lower = id.to_lowercase();
    let media = ["image", "video", "embedding", "tts", "whisper"]
        .iter()
        .any(|word| lower.contains(word));
    let context = model.get("context_length").and_then(Value::as_u64);
    !id.is_empty() && !media && context.is_none_or(|context| context > 8192)
}

/// Lee la respuesta de `GET /models`.
pub fn parse_models(body: &Value) -> Vec<CatalogModel> {
    body.get("data")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|model| is_chat_model(model))
        .filter_map(|model| {
            let id = model.get("id")?.as_str()?.to_owned();
            let mut efforts: Vec<String> = model
                .pointer("/reasoning/supported_efforts")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice)
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect();
            efforts.sort_by_key(|level| {
                EFFORT_ORDER
                    .iter()
                    .position(|known| known == level)
                    .unwrap_or(EFFORT_ORDER.len())
            });
            Some(CatalogModel {
                id,
                context: model.get("context_length").and_then(Value::as_u64),
                efforts,
            })
        })
        .collect()
}

/// Una llamada a herramienta que pidió el modelo.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    /// Los argumentos, en JSON tal como llegaron.
    pub arguments: String,
}

/// Lo que va llegando del stream y se muestra ya.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delta {
    Text(String),
    Reasoning(String),
}

/// El razonamiento y el texto de un `content`. Suele ser una cadena, pero Openference lo manda a veces como
/// lista de bloques: `[{"type": "thinking", "thinking": [{"type": "text", "text": "…"}]}, {"type": "text",
/// "text": "V"}]`. Leer solo cadenas perdía el razonamiento y la primera letra de la respuesta.
fn content_parts(content: Option<&Value>) -> (String, String) {
    fn texts(value: &Value, out: &mut String) {
        match value {
            Value::String(text) => out.push_str(text),
            Value::Array(items) => items.iter().for_each(|item| texts(item, out)),
            Value::Object(item) => {
                if let Some(text) = item.get("text") {
                    texts(text, out);
                }
            }
            _ => {}
        }
    }
    let mut reasoning = String::new();
    let mut text = String::new();
    match content {
        Some(Value::String(plain)) => text.push_str(plain),
        Some(Value::Array(blocks)) => {
            for block in blocks {
                match block.get("type").and_then(Value::as_str) {
                    Some("thinking" | "reasoning") => {
                        for key in ["thinking", "reasoning", "text"] {
                            if let Some(value) = block.get(key) {
                                texts(value, &mut reasoning);
                                break;
                            }
                        }
                    }
                    _ => texts(block, &mut text),
                }
            }
        }
        _ => {}
    }
    (reasoning, text)
}

/// Lo que dejó una respuesta entera.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Completion {
    pub text: String,
    pub tool_calls: Vec<ToolCall>,
    pub finish_reason: Option<String>,
    /// `prompt_tokens` y `completion_tokens`, si los dijo.
    pub usage: Option<(u64, u64)>,
    /// Se paró porque el usuario canceló.
    pub cancelled: bool,
    /// Las líneas del stream tal como llegaron, para diagnosticar una respuesta rota.
    pub raw: Vec<String>,
}

impl Completion {
    /// Alguna llamada trae argumentos que no son JSON: el stream perdió trozos o el modelo los cortó.
    pub fn has_broken_calls(&self) -> bool {
        self.tool_calls.iter().any(|call| {
            !call.name.is_empty()
                && !call.arguments.trim().is_empty()
                && serde_json::from_str::<Value>(&call.arguments).is_err()
        })
    }

    /// Una respuesta sin streaming: `choices[0].message`, con los argumentos como texto o como objeto.
    pub fn from_response(response: &Value) -> Self {
        let mut completion = Self::default();
        if let Some(usage) = response.get("usage").filter(|usage| !usage.is_null()) {
            let tokens = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
            completion.usage = Some((tokens("prompt_tokens"), tokens("completion_tokens")));
        }
        let Some(choice) = response
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|choices| choices.first())
        else {
            return completion;
        };
        completion.finish_reason = choice
            .get("finish_reason")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let message = choice.get("message").unwrap_or(&Value::Null);
        completion.text = content_parts(message.get("content")).1;
        for call in message
            .get("tool_calls")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            let text = |pointer: &str| {
                call.pointer(pointer)
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned()
            };
            let arguments = match call.pointer("/function/arguments") {
                Some(Value::String(text)) => text.clone(),
                Some(Value::Null) | None => String::new(),
                Some(other) => other.to_string(),
            };
            completion.tool_calls.push(ToolCall {
                id: text("/id"),
                name: text("/function/name"),
                arguments,
            });
        }
        completion
    }

    /// Añade un trozo del stream y devuelve lo que hay que mostrar ya.
    pub fn absorb(&mut self, chunk: &Value) -> Vec<Delta> {
        let mut deltas = Vec::new();
        if let Some(usage) = chunk.get("usage").filter(|usage| !usage.is_null()) {
            let tokens = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
            self.usage = Some((tokens("prompt_tokens"), tokens("completion_tokens")));
        }
        let Some(choice) = chunk
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|choices| choices.first())
        else {
            return deltas;
        };
        if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str) {
            self.finish_reason = Some(reason.to_owned());
        }
        let Some(delta) = choice.get("delta") else {
            return deltas;
        };
        for key in ["reasoning_content", "reasoning"] {
            if let Some(text) = delta.get(key).and_then(Value::as_str)
                && !text.is_empty()
            {
                deltas.push(Delta::Reasoning(text.to_owned()));
                break;
            }
        }
        let (reasoning, text) = content_parts(delta.get("content"));
        if !reasoning.is_empty() {
            deltas.push(Delta::Reasoning(reasoning));
        }
        if !text.is_empty() {
            self.text.push_str(&text);
            deltas.push(Delta::Text(text));
        }
        for call in delta
            .get("tool_calls")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            let index = call
                .get("index")
                .and_then(Value::as_u64)
                .and_then(|index| usize::try_from(index).ok())
                .unwrap_or_else(|| self.tool_calls.len().saturating_sub(1));
            while self.tool_calls.len() <= index {
                self.tool_calls.push(ToolCall::default());
            }
            let slot = &mut self.tool_calls[index];
            if let Some(id) = call.get("id").and_then(Value::as_str)
                && !id.is_empty()
            {
                id.clone_into(&mut slot.id);
            }
            // Algunas rutas de Openference vuelven a mandar la llamada entera en un trozo posterior. Sumarla
            // daba `list_directorylist_directory` y `{"path":"a"}{"path":"a"}`. El nombre repetido no se
            // añade, y unos argumentos completos que llegan cuando ya había otros completos los sustituyen.
            if let Some(name) = call.pointer("/function/name").and_then(Value::as_str)
                && slot.name != name
            {
                slot.name.push_str(name);
            }
            if let Some(arguments) = call.pointer("/function/arguments").and_then(Value::as_str) {
                let whole = |text: &str| serde_json::from_str::<Value>(text).is_ok();
                if whole(&slot.arguments) && whole(arguments) {
                    arguments.clone_into(&mut slot.arguments);
                } else {
                    slot.arguments.push_str(arguments);
                }
            }
        }
        deltas
    }
}

/// Una línea de un stream SSE.
#[derive(Debug, PartialEq, Eq)]
pub enum Payload {
    Data(Value),
    Done,
}

/// Lo que trae una línea `data:`. Comentarios, eventos y líneas vacías no traen nada.
pub fn sse_payload(line: &str) -> Option<Payload> {
    let data = line.strip_prefix("data:")?.trim();
    if data == "[DONE]" {
        return Some(Payload::Done);
    }
    serde_json::from_str(data).ok().map(Payload::Data)
}

/// La API, con su clave.
pub struct Api {
    base: String,
    key: String,
    client: reqwest::blocking::Client,
}

impl Api {
    /// # Errors
    ///
    /// Si no se puede crear el cliente HTTP.
    pub fn new(base: &str, key: &str) -> Result<Self, ApiError> {
        let client = reqwest::blocking::Client::builder()
            .user_agent(concat!("AgentForge/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(30))
            // Una respuesta larga puede tardar minutos: la para el usuario, no un reloj.
            .timeout(None::<Duration>)
            .build()
            .map_err(|error| ApiError::network(&error))?;
        Ok(Self {
            base: base.trim_end_matches('/').to_owned(),
            key: key.to_owned(),
            client,
        })
    }

    /// El catálogo de modelos de esta clave.
    ///
    /// # Errors
    ///
    /// Si la API no responde bien.
    pub fn models(&self) -> Result<Vec<CatalogModel>, ApiError> {
        let response = self
            .client
            .get(format!("{}/models", self.base))
            .bearer_auth(&self.key)
            .send()
            .map_err(|error| ApiError::network(&error))?;
        let status = response.status().as_u16();
        let body = response.text().map_err(|error| ApiError::network(&error))?;
        if !(200..300).contains(&status) {
            return Err(ApiError::from_body(status, &body));
        }
        let value: Value = serde_json::from_str(&body).map_err(|error| ApiError {
            status: Some(status),
            message: format!("La lista de modelos no es JSON: {error}"),
        })?;
        Ok(parse_models(&value))
    }

    /// Una respuesta en streaming. `on_delta` recibe el texto según llega; `cancelled` la corta.
    ///
    /// # Errors
    ///
    /// Si la API no responde bien.
    pub fn chat(
        &self,
        mut body: Value,
        cancelled: &AtomicBool,
        mut on_delta: impl FnMut(Delta),
    ) -> Result<Completion, ApiError> {
        body["stream"] = json!(true);
        body["stream_options"] = json!({"include_usage": true});
        let response = self
            .client
            .post(format!("{}/chat/completions", self.base))
            .bearer_auth(&self.key)
            .header("content-type", "application/json")
            .body(body.to_string())
            .send()
            .map_err(|error| ApiError::network(&error))?;
        let status = response.status().as_u16();
        if !(200..300).contains(&status) {
            let text = response.text().unwrap_or_default();
            return Err(ApiError::from_body(status, &text));
        }
        let mut completion = Completion::default();
        let reader = BufReader::new(response);
        for line in reader.lines() {
            if cancelled.load(Ordering::SeqCst) {
                completion.cancelled = true;
                break;
            }
            let line = line.map_err(|error| ApiError {
                status: Some(status),
                message: format!("Se cortó la respuesta: {error}"),
            })?;
            if !line.trim().is_empty() {
                completion.raw.push(line.clone());
            }
            match sse_payload(&line) {
                Some(Payload::Done) => break,
                Some(Payload::Data(chunk)) => {
                    if let Some(error) = chunk.get("error").filter(|error| !error.is_null()) {
                        return Err(ApiError::from_body(
                            status,
                            &json!({"error": error}).to_string(),
                        ));
                    }
                    for delta in completion.absorb(&chunk) {
                        on_delta(delta);
                    }
                }
                None => {}
            }
        }
        Ok(completion)
    }

    /// La misma petición sin streaming: la respuesta llega de una vez, con las llamadas enteras.
    ///
    /// # Errors
    ///
    /// Si la API no responde bien.
    pub fn complete(&self, mut body: Value) -> Result<Completion, ApiError> {
        body["stream"] = json!(false);
        if let Some(object) = body.as_object_mut() {
            object.remove("stream_options");
        }
        let response = self
            .client
            .post(format!("{}/chat/completions", self.base))
            .bearer_auth(&self.key)
            .header("content-type", "application/json")
            .body(body.to_string())
            .send()
            .map_err(|error| ApiError::network(&error))?;
        let status = response.status().as_u16();
        let text = response.text().map_err(|error| ApiError::network(&error))?;
        if !(200..300).contains(&status) {
            return Err(ApiError::from_body(status, &text));
        }
        let value: Value = serde_json::from_str(&text).map_err(|error| ApiError {
            status: Some(status),
            message: format!(
                "La respuesta no es JSON: {error}: {}",
                text.chars().take(300).collect::<String>()
            ),
        })?;
        if let Some(error) = value.get("error").filter(|error| !error.is_null()) {
            return Err(ApiError::from_body(
                status,
                &json!({"error": error}).to_string(),
            ));
        }
        let mut completion = Completion::from_response(&value);
        completion.raw.push(text);
        Ok(completion)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_lines_give_data_done_or_nothing() {
        assert_eq!(sse_payload("data: [DONE]"), Some(Payload::Done));
        assert_eq!(
            sse_payload(r#"data: {"a":1}"#),
            Some(Payload::Data(json!({"a": 1})))
        );
        assert_eq!(sse_payload(": keep-alive"), None);
        assert_eq!(sse_payload(""), None);
        assert_eq!(sse_payload("event: message"), None);
    }

    /// Trozos copiados del stream real de Openference del 2026-11-20 (H10-28).
    #[test]
    fn content_as_blocks_gives_reasoning_and_keeps_the_first_letter() {
        let mut completion = Completion::default();
        let mut deltas = Vec::new();
        for chunk in [
            json!({"choices": [{"index": 0, "delta": {"role": "assistant", "index": 0, "content": ""}, "finish_reason": null}]}),
            json!({"choices": [{"index": 0, "delta": {"index": 0, "content": [
                {"type": "thinking", "thinking": [{"type": "text", "text": "Let"}], "closed": true}
            ]}, "finish_reason": null}]}),
            json!({"choices": [{"index": 0, "delta": {"index": 0, "content": [
                {"type": "thinking", "thinking": [{"type": "text", "text": "."}], "closed": true},
                {"type": "text", "text": "V"}
            ]}, "finish_reason": null}]}),
            json!({"choices": [{"index": 0, "delta": {"index": 0, "content": "oy a leer"}, "finish_reason": null}]}),
        ] {
            deltas.extend(completion.absorb(&chunk));
        }
        assert_eq!(completion.text, "Voy a leer");
        assert_eq!(
            deltas,
            [
                Delta::Reasoning("Let".into()),
                Delta::Reasoning(".".into()),
                Delta::Text("V".into()),
                Delta::Text("oy a leer".into()),
            ]
        );
    }

    #[test]
    fn a_null_error_is_not_an_error() {
        let mut completion = Completion::default();
        completion
            .absorb(&json!({"error": null, "choices": [{"index": 0, "delta": {"content": "ok"}}]}));
        assert_eq!(completion.text, "ok");
        let whole = Completion::from_response(&json!({"error": null, "choices": [{"index": 0,
            "finish_reason": "stop", "message": {"content": [{"type": "text", "text": "ok"}]}}]}));
        assert_eq!(whole.text, "ok");
    }

    #[test]
    fn a_stream_joins_text_reasoning_tool_calls_and_usage() {
        let mut completion = Completion::default();
        let chunks = [
            json!({"choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": "pienso"}}]}),
            json!({"choices": [{"index": 0, "delta": {"content": "Hola"}}]}),
            json!({"choices": [{"index": 0, "delta": {"tool_calls": [
                {"index": 0, "id": "c1", "type": "function", "function": {"name": "read_", "arguments": "{\"pa"}}
            ]}}]}),
            json!({"choices": [{"index": 0, "delta": {"tool_calls": [
                {"index": 0, "function": {"name": "file", "arguments": "th\":\"a\"}"}},
                {"index": 1, "id": "c2", "function": {"name": "list_directory", "arguments": "{}"}}
            ]}}]}),
            json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
            json!({"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 3}}),
        ];
        let mut deltas = Vec::new();
        for chunk in &chunks {
            deltas.extend(completion.absorb(chunk));
        }
        assert_eq!(
            deltas,
            [
                Delta::Reasoning("pienso".into()),
                Delta::Text("Hola".into())
            ]
        );
        assert_eq!(completion.text, "Hola");
        assert_eq!(completion.finish_reason.as_deref(), Some("tool_calls"));
        assert_eq!(completion.usage, Some((10, 3)));
        assert_eq!(
            completion.tool_calls,
            [
                ToolCall {
                    id: "c1".into(),
                    name: "read_file".into(),
                    arguments: r#"{"path":"a"}"#.into()
                },
                ToolCall {
                    id: "c2".into(),
                    name: "list_directory".into(),
                    arguments: "{}".into()
                },
            ]
        );
    }

    #[test]
    fn a_call_sent_again_whole_is_not_added_twice() {
        let mut completion = Completion::default();
        let call = json!({"choices": [{"index": 0, "delta": {"tool_calls": [
            {"index": 0, "id": "call_7", "type": "function",
             "function": {"name": "list_directory", "arguments": "{\"path\":\"docs\"}"}}
        ]}}]});
        completion.absorb(&call);
        completion.absorb(&call);
        assert_eq!(
            completion.tool_calls,
            [ToolCall {
                id: "call_7".into(),
                name: "list_directory".into(),
                arguments: r#"{"path":"docs"}"#.into()
            }]
        );
    }

    #[test]
    fn a_name_repeated_in_every_piece_keeps_joining_the_arguments() {
        let mut completion = Completion::default();
        for piece in ["{\"command\":", "\"git status\"", "}"] {
            completion.absorb(&json!({"choices": [{"index": 0, "delta": {"tool_calls": [
                {"index": 0, "function": {"name": "run_command", "arguments": piece}}
            ]}}]}));
        }
        assert_eq!(completion.tool_calls[0].name, "run_command");
        assert_eq!(
            completion.tool_calls[0].arguments,
            r#"{"command":"git status"}"#
        );
    }

    #[test]
    fn a_whole_response_gives_text_calls_and_usage() {
        let completion = Completion::from_response(&json!({
            "choices": [{"index": 0, "finish_reason": "tool_calls", "message": {
                "role": "assistant", "content": "Leo.", "tool_calls": [
                    {"id": "c1", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"a\"}"}},
                    {"id": "c2", "type": "function", "function": {"name": "list_directory", "arguments": {"path": "b"}}},
                ]}}],
            "usage": {"prompt_tokens": 7, "completion_tokens": 2},
        }));
        assert_eq!(completion.text, "Leo.");
        assert_eq!(completion.finish_reason.as_deref(), Some("tool_calls"));
        assert_eq!(completion.usage, Some((7, 2)));
        assert_eq!(completion.tool_calls[0].arguments, r#"{"path":"a"}"#);
        assert_eq!(completion.tool_calls[1].arguments, r#"{"path":"b"}"#);
        assert!(!completion.has_broken_calls());
    }

    #[test]
    fn a_call_missing_its_end_is_broken() {
        let mut completion = Completion::default();
        completion.tool_calls.push(ToolCall {
            id: "c1".into(),
            name: "read_file".into(),
            arguments: "{\"path\": \"docs/pl".into(),
        });
        assert!(completion.has_broken_calls());
        completion.tool_calls[0].arguments = String::new();
        assert!(!completion.has_broken_calls(), "sin argumentos vale {{}}");
    }

    #[test]
    fn the_catalog_keeps_chat_models_with_their_efforts_in_order() {
        let body = json!({"data": [
            {"id": "GLM-5.2", "context_length": 262_144, "reasoning": {"supported": true, "supported_efforts": ["high", "low"]}},
            {"id": "Kimi K3", "context_length": 1_048_576, "reasoning": {"supported": true, "supported_efforts": ["max", "high", "low"]}},
            {"id": "MiniMax M3", "context_length": 1_048_576, "reasoning": {"supported": true, "control": "adaptive"}},
            {"id": "GPT Image 2.6 Flare", "context_length": 4096},
            {"id": "Agnes-Video-2.5-Flash", "context_length": 4096},
        ]});
        let models = parse_models(&body);
        let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["GLM-5.2", "Kimi K3", "MiniMax M3"]);
        assert_eq!(models[0].efforts, ["low", "high"]);
        assert_eq!(models[1].efforts, ["low", "high", "max"]);
        assert!(models[2].efforts.is_empty());
        assert_eq!(models[1].context, Some(1_048_576));
    }

    #[test]
    fn errors_say_what_happened() {
        let auth = ApiError::from_body(401, r#"{"error":{"message":"Invalid API key"}}"#);
        assert!(auth.is_auth());
        assert!(auth.message.contains("Invalid API key"));
        let quota = ApiError::from_body(
            402,
            r#"{"error":{"message":"Weekly limit","code":"weekly_request_limit_exceeded"}}"#,
        );
        assert!(quota.message.contains("weekly_request_limit_exceeded"));
        assert!(!quota.is_auth());
        let plain = ApiError::from_body(401, r#"{"error":"Invalid API key"}"#);
        assert_eq!(
            plain.message,
            "La clave de API no vale (401): Invalid API key"
        );
        let limit = ApiError::from_body(429, "slow down");
        assert!(limit.message.contains("rate limit"));
    }
}
