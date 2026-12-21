//! What the app takes from the plugin's config, and which server frames deserve a notification.

use serde_json::Value;
use url::Url;

const BODY_LIMIT: usize = 180;

#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub url: String,
    pub token: String,
    /// "cs" or "en", when the owner chose one.
    pub language: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    Cs,
    En,
}

impl Lang {
    pub fn open(self) -> &'static str {
        match self { Lang::Cs => "Otevřít", Lang::En => "Open" }
    }
    pub fn quit(self) -> &'static str {
        match self { Lang::Cs => "Ukončit", Lang::En => "Quit" }
    }
    fn paused(self) -> &'static str {
        match self {
            Lang::Cs => "Agenti si poslali 10 zpráv za sebou a čekají na vás.",
            Lang::En => "The agents sent each other 10 messages in a row and are waiting for you.",
        }
    }
}

/// The plugin's order: the environment, then the config file, then the system's language. English otherwise.
pub fn choose_language(env: Option<&str>, configured: Option<&str>, system: Option<&str>) -> Lang {
    match env.or(configured) {
        Some("cs") => return Lang::Cs,
        Some("en") => return Lang::En,
        _ => {}
    }
    if system.is_some_and(|name| name.to_lowercase().starts_with("cs")) { Lang::Cs } else { Lang::En }
}

pub fn language_of(config: Option<&Config>) -> Lang {
    let var = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    let system = var("LC_ALL").or_else(|| var("LC_MESSAGES")).or_else(|| var("LANG"));
    choose_language(var("AGENTMESSAGE_LANG").as_deref(), config.and_then(|c| c.language.as_deref()), system.as_deref())
}

#[derive(Debug, PartialEq)]
pub struct Note {
    /// The conversation to open when the notification is clicked.
    pub room: String,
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
    Some(Config {
        url: parsed.as_str().trim_end_matches('/').to_string(),
        token: token.to_string(),
        language: value["language"].as_str().map(String::from),
    })
}

pub fn ws_url(base: &str) -> String {
    format!("{}/api/ws", base.replacen("http", "ws", 1))
}

fn quote(text: &str) -> String {
    Value::from(text).to_string()
}

/// A statement that runs only while the window shows a page from the server's own origin.
fn on_own_page(config: &Config, statement: &str) -> String {
    let origin = Url::parse(&config.url).map(|url| url.origin().ascii_serialization()).unwrap_or_default();
    format!("if (location.origin === {}) {statement}", quote(&origin))
}

/// Puts the token where the web page looks for it, so nobody has to paste it.
pub fn login_script(config: &Config) -> String {
    on_own_page(config, &format!("localStorage.setItem('agentmessage.token', {})", quote(&config.token)))
}

/// Opens a conversation the way a click in the page's own list does.
pub fn open_script(config: &Config, room: &str) -> String {
    on_own_page(config, &format!("location.hash = encodeURIComponent({})", quote(room)))
}

fn shorten(text: &str) -> String {
    if text.chars().count() <= BODY_LIMIT {
        return text.to_string();
    }
    text.chars().take(BODY_LIMIT).chain(['…']).collect()
}

pub struct Watcher {
    me: Option<String>,
    lang: Lang,
}

impl Watcher {
    pub fn new(lang: Lang) -> Self {
        Watcher { me: None, lang }
    }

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
                Some(Note { room: room.to_string(), title: format!("{from} ({room})"), body: shorten(body) })
            }
            "paused" if frame["paused"] == true => Some(Note {
                room: frame["room"].as_str()?.to_string(),
                title: frame["room"].as_str()?.to_string(),
                body: self.lang.paused().to_string(),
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
        let script = login_script(&Config { url: "https://am.example/base".into(), token: "a\"b".into(), language: None });
        assert!(script.contains("location.origin === \"https://am.example\""), "{script}");
        assert!(script.contains("localStorage.setItem('agentmessage.token', \"a\\\"b\")"), "{script}");
    }

    #[test]
    fn opens_a_conversation_only_on_its_own_server_and_only_as_a_name() {
        let config = Config { url: "https://am.example/base".into(), token: "t".into(), language: None };
        let script = open_script(&config, "eshop");
        assert!(script.contains("location.origin === \"https://am.example\""), "{script}");
        assert!(script.contains("location.hash = encodeURIComponent(\"eshop\")"), "{script}");
        // The name comes from the network: it must not be able to end the string.
        assert!(open_script(&config, "\"); alert(1); (\"").contains(r#"encodeURIComponent("\"); alert(1); (\"")"#));
    }

    fn message(from: &str, text: &str) -> String {
        serde_json::json!({ "type": "message", "message": { "seq": 1, "room": "eshop", "from": from, "text": text } }).to_string()
    }

    fn ready() -> Watcher {
        let mut watcher = Watcher::new(Lang::Cs);
        assert_eq!(watcher.frame(r#"{"type":"ready","person":"anna"}"#), None);
        watcher
    }

    #[test]
    fn announces_what_others_write_and_nothing_of_mine() {
        let mut watcher = ready();
        assert_eq!(
            watcher.frame(&message("petr/eshop", "mění se /orders")),
            Some(Note { room: "eshop".into(), title: "petr/eshop (eshop)".into(), body: "mění se /orders".into() })
        );
        assert_eq!(watcher.frame(&message("anna/eshop", "x")), None);
        assert_eq!(watcher.frame(&message("anna", "x")), None);
        assert!(watcher.frame(&message("annabela/eshop", "x")).is_some());
    }

    #[test]
    fn stays_quiet_until_it_knows_who_i_am() {
        assert_eq!(Watcher::new(Lang::Cs).frame(&message("petr/eshop", "x")), None);
    }

    #[test]
    fn says_when_agents_wait_for_a_person() {
        let mut watcher = ready();
        assert_eq!(
            watcher.frame(r#"{"type":"paused","room":"eshop","paused":true}"#),
            Some(Note { room: "eshop".into(), title: "eshop".into(), body: "Agenti si poslali 10 zpráv za sebou a čekají na vás.".into() })
        );
        assert_eq!(watcher.frame(r#"{"type":"paused","room":"eshop","paused":false}"#), None);
    }

    #[test]
    fn takes_the_language_in_the_order_the_plugin_does() {
        assert_eq!(choose_language(Some("cs"), Some("en"), Some("en_US.UTF-8")), Lang::Cs);
        assert_eq!(choose_language(None, Some("en"), Some("cs_CZ.UTF-8")), Lang::En);
        assert_eq!(choose_language(None, None, Some("cs_CZ.UTF-8")), Lang::Cs);
        assert_eq!(choose_language(Some("klingon"), None, None), Lang::En);
        assert_eq!(choose_language(None, None, None), Lang::En);
    }

    #[test]
    fn reads_the_language_from_the_config() {
        let config = parse_config(r#"{"url":"https://am.example","token":"t","language":"cs"}"#).unwrap();
        assert_eq!(config.language.as_deref(), Some("cs"));
        assert_eq!(config_of("https://am.example").language, None);
    }

    fn config_of(url: &str) -> Config {
        config(url).unwrap()
    }

    #[test]
    fn speaks_english_when_it_is_english() {
        let mut watcher = Watcher::new(Lang::En);
        watcher.frame(r#"{"type":"ready","person":"anna"}"#);
        assert_eq!(
            watcher.frame(r#"{"type":"paused","room":"eshop","paused":true}"#),
            Some(Note { room: "eshop".into(), title: "eshop".into(), body: "The agents sent each other 10 messages in a row and are waiting for you.".into() })
        );
        assert_eq!((Lang::En.open(), Lang::En.quit()), ("Open", "Quit"));
        assert_eq!((Lang::Cs.open(), Lang::Cs.quit()), ("Otevřít", "Ukončit"));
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
