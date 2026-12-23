mod sse;
use crate::{
    endpoint,
    secrets::binding::{self, Kind},
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmRequest {
    #[serde(skip)]
    pub base_url: String,
    pub model: String,
    pub messages: Vec<ChatMessage>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", content = "data")]
pub enum LlmEvent {
    #[serde(rename = "delta")]
    Delta(String),
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "error")]
    Error(String),
}

/// Holds the cancellation token of the stream currently in flight.
#[derive(Default)]
pub struct LlmState(std::sync::Mutex<Current>);
#[derive(Default)]
struct Current {
    id: u64,
    token: Option<CancellationToken>,
}
impl Current {
    fn begin(&mut self, id: u64) -> Option<CancellationToken> {
        if id <= self.id {
            return None;
        }
        if let Some(previous) = self.token.take() {
            previous.cancel();
        }
        self.id = id;
        let token = CancellationToken::new();
        self.token = Some(token.clone());
        Some(token)
    }
    fn cancel(&mut self, id: u64) {
        if id >= self.id {
            self.id = id;
            if let Some(token) = self.token.take() {
                token.cancel();
            }
        }
    }
}

fn chat_completions_url(base_url: &str) -> String {
    format!("{}/chat/completions", base_url.trim_end_matches('/'))
}

/// Extract the content deltas from one SSE `data:` payload.
fn delta_from_sse_data(data: &str) -> Result<Option<String>, String> {
    let json: serde_json::Value = serde_json::from_str(data).map_err(|_| "invalid_stream")?;
    if !json["error"].is_null() || !json.is_object() {
        return Err("stream_error".into());
    }
    Ok(json["choices"][0]["delta"]["content"]
        .as_str()
        .map(|s| s.to_string()))
}

#[tauri::command]
pub async fn llm_stream(
    app: tauri::AppHandle,
    mut request: LlmRequest,
    request_id: u64,
    on_event: Channel<LlmEvent>,
    state: State<'_, LlmState>,
) -> Result<(), String> {
    let Some(token) = state
        .0
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .begin(request_id)
    else {
        return Ok(());
    };
    let cfg = crate::config::load_config(app)?;
    let api_key = binding::runtime(&cfg, Kind::Ai)?;
    request.base_url = endpoint::base(
        cfg.llm
            .base_url
            .as_deref()
            .unwrap_or("https://api.openai.com/v1"),
    )?;
    request.model = cfg.llm.model.ok_or("model_required")?;

    run_stream(request, &api_key, token, |event| {
        let _ = on_event.send(event);
    })
    .await
}

/// Core streaming loop, factored out of the command so it is testable
/// without a Tauri runtime.
async fn run_stream(
    request: LlmRequest,
    api_key: &str,
    token: CancellationToken,
    emit: impl Fn(LlmEvent),
) -> Result<(), String> {
    let body = serde_json::json!({
        "model": request.model,
        "messages": request.messages.iter().map(|m| {
            serde_json::json!({ "role": m.role, "content": m.content })
        }).collect::<Vec<_>>(),
        "stream": true,
    });

    let client = endpoint::client()
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "network_error")?;
    let sending = client
        .post(chat_completions_url(&request.base_url))
        .bearer_auth(api_key)
        .json(&body)
        .send();
    let response = tokio::select! {
        biased;
        _=token.cancelled()=>{emit(LlmEvent::Done);return Ok(());},
        result=tokio::time::timeout(Duration::from_secs(60),sending)=>result.map_err(|_|"header_timeout")?.map_err(|_|"network_error")?,
    };
    if !response.status().is_success() {
        let status = response.status();
        // Providers may echo submitted API keys in authentication errors.
        let msg = format!("API error {status}");
        emit(LlmEvent::Error(msg.clone()));
        return Err(msg);
    }

    let mut stream = response.bytes_stream();
    let mut decoder = sse::Decoder::default();
    let consume = |data: &str| {
        if data.trim() == "[DONE]" {
            return Ok(true);
        }
        if !data.trim().is_empty() {
            if let Some(delta) = delta_from_sse_data(data)?.filter(|s| !s.is_empty()) {
                emit(LlmEvent::Delta(delta));
            }
        }
        Ok(false)
    };
    loop {
        tokio::select! {
            biased;
            _=token.cancelled()=>break,
            result=tokio::time::timeout(Duration::from_secs(90),stream.next())=>{
                match result.map_err(|_|"stream_idle_timeout")? {
                    None=>{decoder.finish(consume)?;break;},
                    Some(Err(_))=>return Err("stream_error".into()),
                    Some(Ok(bytes))=>{if decoder.push(&bytes,consume)?{break;}}
                }
            }
        }
    }
    emit(LlmEvent::Done);
    Ok(())
}

#[tauri::command]
pub fn llm_cancel(state: State<'_, LlmState>, request_id: u64) {
    state
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .cancel(request_id);
}

#[tauri::command]
pub async fn list_models(
    app: tauri::AppHandle,
    base_url: String,
    key: Option<String>,
) -> Result<Vec<String>, String> {
    let base_url = endpoint::base(&base_url)?;
    let api_key = binding::probe(app, Kind::Ai, &base_url, "", key)?;
    let url = format!("{}/models", base_url.trim_end_matches('/'));
    let client = endpoint::client()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| "network_error")?;
    let response = client
        .get(&url)
        .bearer_auth(&api_key)
        .send()
        .await
        .map_err(|_| "network_error")?;
    if !response.status().is_success() {
        return Err(format!("API error {}", response.status()));
    }
    let json: serde_json::Value = response.json().await.map_err(|_| "network_error")?;
    let models = json["data"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m["id"].as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_openai_style_delta() {
        let data = r#"{"choices":[{"delta":{"content":"Hello"},"index":0}]}"#;
        assert_eq!(
            delta_from_sse_data(data).unwrap(),
            Some("Hello".to_string())
        );
    }

    #[test]
    fn ignores_non_content_events() {
        // role-only first chunk
        let data = r#"{"choices":[{"delta":{"role":"assistant"},"index":0}]}"#;
        assert_eq!(delta_from_sse_data(data).unwrap(), None);
        assert_eq!(
            delta_from_sse_data("not json").unwrap_err(),
            "invalid_stream"
        );
        assert_eq!(
            delta_from_sse_data(r#"{"error":"fake credential"}"#).unwrap_err(),
            "stream_error"
        );
    }
    #[test]
    fn stale_cancel_does_not_stop_new_request() {
        let mut c = Current::default();
        let old = c.begin(11).unwrap();
        let new = c.begin(12).unwrap();
        c.cancel(11);
        assert!(old.is_cancelled());
        assert!(!new.is_cancelled());
        c.cancel(13);
        assert!(c.begin(13).is_none());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn streams_deltas_from_mock_sse_server() {
        use std::io::{Read, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            let _ = stream.read(&mut buf);
            let body = concat!(
                "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\r\n\r\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"Hello\"}}]}\r\n\r\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\" world\"}}]}\r\n\r\n",
                "data: [DONE]\r\n\r\n",
            );
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
        });

        let events = std::sync::Mutex::new(Vec::new());
        let request = LlmRequest {
            base_url: format!("http://{addr}"),
            model: "test-model".into(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "hi".into(),
            }],
        };
        run_stream(request, "test-key", CancellationToken::new(), |e| {
            events.lock().unwrap().push(e);
        })
        .await
        .unwrap();

        let events = events.into_inner().unwrap();
        assert_eq!(
            events,
            vec![
                LlmEvent::Delta("Hello".into()),
                LlmEvent::Delta(" world".into()),
                LlmEvent::Done,
            ]
        );
    }

    #[tokio::test]
    async fn cancel_before_response_headers() {
        use std::time::Duration;
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = socket.local_addr().unwrap();
        let token = CancellationToken::new();
        let stop = token.clone();
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        let worker = std::thread::spawn(move || {
            let (_client, _) = socket.accept().unwrap();
            stop.cancel();
            let _ = rx.recv_timeout(Duration::from_secs(3));
        });
        let req = LlmRequest {
            base_url: format!("http://{addr}"),
            model: "fake".into(),
            messages: vec![],
        };
        let events = std::sync::Mutex::new(Vec::new());
        let outcome = tokio::time::timeout(
            Duration::from_secs(1),
            run_stream(req, "test", token, |e| events.lock().unwrap().push(e)),
        )
        .await;
        drop(tx);
        worker.join().unwrap();
        assert_eq!(outcome.unwrap(), Ok(()));
        assert_eq!(events.into_inner().unwrap(), vec![LlmEvent::Done]);
    }

    #[test]
    fn builds_url_without_double_slash() {
        assert_eq!(
            chat_completions_url("https://api.openai.com/v1/"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("http://localhost:11434/v1"),
            "http://localhost:11434/v1/chat/completions"
        );
    }
}
