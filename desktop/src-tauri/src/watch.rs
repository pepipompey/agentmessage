//! What the app takes from the plugin's config, and which server frames deserve a notification.

use serde_json::Value;
use url::Url;

const BODY_LIMIT: usize = 180;

#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub url: String,
    pub token: String,
}

#[derive(Debug, PartialEq)]
pub struct Note {
    pub title: String,
    pub body: String,
}

/// The same rules as the plugin's `loadUser`, so one file works for both.
pub fn parse_config(text: &str) -> Option<Config> {
    let value: Value = serde_json::from_str(text).ok()?;
    let (url, token) = (value["url"].as_str()?.trim(), value["token"].as_str()?);
    if url.is_empty() || token.is_empty() {
        return None;
    }
    let full = if url.contains("://") { url.to_string() } else { format!("https://{url}") };
    let parsed = Url::parse(&full).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return None;
    }
    Some(Config { url: parsed.as_str().trim_end_matches('/').to_string(), token: token.to_string() })
}

pub fn ws_url(base: &str) -> String {
    format!("{}/api/ws", base.replacen("http", "ws", 1))
}

/// Puts the token where the web page looks for it, so nobody has to paste it. Only on the server's own origin.
pub fn login_script(config: &Config) -> String {
    let origin = Url::parse(&config.url).map(|url| url.origin().ascii_serialization()).unwrap_or_default();
    let quote = |text: &str| Value::from(text).to_string();
    format!(
        "if (location.origin === {}) localStorage.setItem('agentmessage.token', {})",
        quote(&origin),
        quote(&config.token)
    )
}

fn shorten(text: &str) -> String {
    if text.chars().count() <= BODY_LIMIT {
        return text.to_string();
    }
    text.chars().take(BODY_LIMIT).chain(['…']).collect()
}

#[derive(Default)]
pub struct Watcher {
    me: Option<String>,
}

impl Watcher {
    /// The notification a frame from the server calls for, if any.
    pub fn frame(&mut self, text: &str) -> Option<Note> {
        let frame: Value = serde_json::from_str(text).ok()?;
        match frame["type"].as_str()? {
            "ready" => {
                self.me = frame["person"].as_str().map(String::from);
                None
            }
            "message" => {
                let message = &frame["message"];
                let (from, room) = (message["from"].as_str()?, message["room"].as_str()?);
                let body = message["text"].as_str()?;
                if from.split('/').next() == Some(self.me.as_deref()?) {
                    return None;
                }
                Some(Note { title: format!("{from} ({room})"), body: shorten(body) })
            }
            "paused" if frame["paused"] == true => Some(Note {
                title: frame["room"].as_str()?.to_string(),
                body: "Agenti si poslali 10 zpráv za sebou a čekají na vás.".to_string(),
            }),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(url: &str) -> Option<Config> {
        parse_config(&serde_json::json!({ "url": url, "token": "t" }).to_string())
    }

    #[test]
    fn reads_the_address_the_way_the_plugin_does() {
        assert_eq!(config("https://am.example/").unwrap().url, "https://am.example");
        assert_eq!(config(" am.example.workers.dev ").unwrap().url, "https://am.example.workers.dev");
        assert_eq!(config("http://127.0.0.1:8787").unwrap().url, "http://127.0.0.1:8787");
        for bad in ["ftp://am.example", "https://", "not a url", ""] {
            assert_eq!(config(bad), None, "{bad}");
        }
        assert_eq!(parse_config("{\"url\": \"https://am.example\"}"), None);
        assert_eq!(parse_config("nonsense"), None);
    }

    #[test]
    fn talks_websocket_to_the_same_server() {
        assert_eq!(ws_url("https://am.example"), "wss://am.example/api/ws");
        assert_eq!(ws_url("http://127.0.0.1:8787"), "ws://127.0.0.1:8787/api/ws");
    }

    #[test]
    fn signs_the_page_in_only_on_its_own_server() {
        let script = login_script(&Config { url: "https://am.example/base".into(), token: "a\"b".into() });
        assert!(script.contains("location.origin === \"https://am.example\""), "{script}");
        assert!(script.contains("localStorage.setItem('agentmessage.token', \"a\\\"b\")"), "{script}");
    }

    fn message(from: &str, text: &str) -> String {
        serde_json::json!({ "type": "message", "message": { "seq": 1, "room": "eshop", "from": from, "text": text } }).to_string()
    }

    fn ready() -> Watcher {
        let mut watcher = Watcher::default();
        assert_eq!(watcher.frame(r#"{"type":"ready","person":"anna"}"#), None);
        watcher
    }

    #[test]
    fn announces_what_others_write_and_nothing_of_mine() {
        let mut watcher = ready();
        assert_eq!(
            watcher.frame(&message("petr/eshop", "mění se /orders")),
            Some(Note { title: "petr/eshop (eshop)".into(), body: "mění se /orders".into() })
        );
        assert_eq!(watcher.frame(&message("anna/eshop", "x")), None);
        assert_eq!(watcher.frame(&message("anna", "x")), None);
        assert!(watcher.frame(&message("annabela/eshop", "x")).is_some());
    }

    #[test]
    fn stays_quiet_until_it_knows_who_i_am() {
        assert_eq!(Watcher::default().frame(&message("petr/eshop", "x")), None);
    }

    #[test]
    fn says_when_agents_wait_for_a_person() {
        let mut watcher = ready();
        assert_eq!(
            watcher.frame(r#"{"type":"paused","room":"eshop","paused":true}"#),
            Some(Note { title: "eshop".into(), body: "Agenti si poslali 10 zpráv za sebou a čekají na vás.".into() })
        );
        assert_eq!(watcher.frame(r#"{"type":"paused","room":"eshop","paused":false}"#), None);
    }

    #[test]
    fn shortens_a_long_message_without_breaking_a_letter() {
        let note = ready().frame(&message("petr/eshop", &"ž".repeat(500))).unwrap();
        assert_eq!(note.body.chars().count(), 181);
        assert!(note.body.ends_with('…'));
    }

    #[test]
    fn ignores_everything_else() {
        let mut watcher = ready();
        for frame in ["pong", "{", r#"{"type":"presence","room":"eshop","listening":[]}"#, r#"{"type":"message"}"#] {
            assert_eq!(watcher.frame(frame), None, "{frame}");
        }
    }
}
