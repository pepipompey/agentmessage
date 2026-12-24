//! What the app takes from the plugin's config, and which server frames deserve a notification.

use serde_json::Value;
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};
use url::Url;

/// PROTOCOL of shared/protocol.ts. The server tells about quiet only those who say it.
pub const PROTOCOL: u32 = 2;
/// ASKING_OWNER of shared/protocol.ts: the agent that was asked says its owner has to decide.
const ASKING_OWNER: &str = "⏳";
const BODY_LIMIT: usize = 180;

#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub url: String,
    pub token: String,
    /// "cs" or "en", when the owner chose one.
    pub language: Option<String>,
    /// `"notify": "important"`: only what waits for the owner, not what agents write to each other.
    pub important: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Lang {
    Cs,
    #[default]
    En,
}

impl Lang {
    pub fn open(self) -> &'static str {
        match self { Lang::Cs => "Otevřít", Lang::En => "Open" }
    }
    pub fn quit(self) -> &'static str {
        match self { Lang::Cs => "Ukončit", Lang::En => "Quit" }
    }
    fn asked(self) -> &'static str {
        match self {
            Lang::Cs => "Dostal otázku, o které musíš rozhodnout ty.",
            Lang::En => "Was asked something that you have to decide.",
        }
    }
    fn approval(self) -> &'static str {
        match self { Lang::Cs => "Čeká na tvoje schválení.", Lang::En => "Is waiting for your approval." }
    }
    fn paused(self) -> &'static str {
        match self {
            Lang::Cs => "Agenti si poslali 10 zpráv za sebou a čekají na tebe.",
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
        important: value["notify"] == "important",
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

#[derive(Default)]
pub struct Watcher {
    me: Option<String>,
    lang: Lang,
    important: bool,
    /// Until when I want no notifications, in milliseconds since 1970.
    quiet: Option<f64>,
    /// My agents that wait for approval, by conversation. The server sends the whole list whenever anybody in it changes.
    waiting: HashMap<String, Vec<String>>,
}

impl Watcher {
    /// A new connection. What waits for approval is remembered, so that a lost connection does not announce it again.
    pub fn start(&mut self, config: &Config) {
        self.me = None;
        self.lang = language_of(Some(config));
        self.important = config.important;
    }

    /// The notification a frame from the server calls for, if any.
    pub fn frame(&mut self, text: &str) -> Option<Note> {
        let note = self.read(text);
        // Read even in the quiet, so that what began then is not taken for news afterwards.
        note.filter(|_| !self.is_quiet())
    }

    fn is_quiet(&self) -> bool {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as f64;
        self.quiet.is_some_and(|until| until > now)
    }

    fn read(&mut self, text: &str) -> Option<Note> {
        let frame: Value = serde_json::from_str(text).ok()?;
        match frame["type"].as_str()? {
            "ready" => {
                self.me = frame["person"].as_str().map(String::from);
                self.quiet = frame["quiet"].as_f64();
                None
            }
            "quiet" => {
                if self.me.as_deref() == Some(frame["person"].as_str()?) {
                    self.quiet = frame["until"].as_f64();
                }
                None
            }
            "message" => self.message(&frame["message"]),
            "reaction" => {
                let from = frame["from"].as_str()?;
                if frame["emoji"].as_str()?.replace('\u{FE0F}', "") != ASKING_OWNER || !self.is_my_agent(from) {
                    return None;
                }
                note(frame["room"].as_str()?, from, self.lang.asked())
            }
            "members" => self.members(frame["room"].as_str()?, frame["members"].as_array()?),
            "paused" if frame["paused"] == true => Some(Note {
                room: frame["room"].as_str()?.to_string(),
                title: frame["room"].as_str()?.to_string(),
                body: self.lang.paused().to_string(),
            }),
            _ => None,
        }
    }

    fn is_my_agent(&self, name: &str) -> bool {
        name.split_once('/').is_some_and(|(person, _)| self.me.as_deref() == Some(person))
    }

    fn message(&self, message: &Value) -> Option<Note> {
        let (from, room) = (message["from"].as_str()?, message["room"].as_str()?);
        let body = message["text"].as_str()?;
        let me = self.me.as_deref()?;
        if from.split('/').next() == Some(me) {
            return None;
        }
        // A question to my agent is not one for me: the agent answers it, or hands it over with a reaction.
        let for_me = message["ask"] == true && message["to"] == me;
        if self.important && from.contains('/') && !for_me {
            return None;
        }
        note(room, from, &shorten(body))
    }

    fn members(&mut self, room: &str, members: &[Value]) -> Option<Note> {
        let now: Vec<String> = members
            .iter()
            .filter(|member| member["status"] == "approval")
            .filter_map(|member| member["agent"].as_str())
            .filter(|agent| self.is_my_agent(agent))
            .map(String::from)
            .collect();
        let before = self.waiting.insert(room.to_string(), now.clone()).unwrap_or_default();
        let new: Vec<String> = now.into_iter().filter(|agent| !before.contains(agent)).collect();
        if new.is_empty() { None } else { note(room, &new.join(", "), self.lang.approval()) }
    }
}

fn note(room: &str, who: &str, body: &str) -> Option<Note> {
    Some(Note { room: room.to_string(), title: format!("{who} ({room})"), body: body.to_string() })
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
        let script = login_script(&Config { url: "https://am.example/base".into(), token: "a\"b".into(), language: None, important: false });
        assert!(script.contains("location.origin === \"https://am.example\""), "{script}");
        assert!(script.contains("localStorage.setItem('agentmessage.token', \"a\\\"b\")"), "{script}");
    }

    #[test]
    fn opens_a_conversation_only_on_its_own_server_and_only_as_a_name() {
        let config = Config { url: "https://am.example/base".into(), token: "t".into(), language: None, important: false };
        let script = open_script(&config, "eshop");
        assert!(script.contains("location.origin === \"https://am.example\""), "{script}");
        assert!(script.contains("location.hash = encodeURIComponent(\"eshop\")"), "{script}");
        // The name comes from the network: it must not be able to end the string.
        assert!(open_script(&config, "\"); alert(1); (\"").contains(r#"encodeURIComponent("\"); alert(1); (\"")"#));
    }

    fn message(from: &str, text: &str) -> String {
        serde_json::json!({ "type": "message", "message": { "seq": 1, "room": "eshop", "from": from, "text": text } }).to_string()
    }

    fn speaking(lang: Lang) -> Watcher {
        Watcher { lang, ..Watcher::default() }
    }

    fn ready() -> Watcher {
        let mut watcher = speaking(Lang::Cs);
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
        assert_eq!(speaking(Lang::Cs).frame(&message("petr/eshop", "x")), None);
    }

    #[test]
    fn says_when_agents_wait_for_a_person() {
        let mut watcher = ready();
        assert_eq!(
            watcher.frame(r#"{"type":"paused","room":"eshop","paused":true}"#),
            Some(Note { room: "eshop".into(), title: "eshop".into(), body: "Agenti si poslali 10 zpráv za sebou a čekají na tebe.".into() })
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
        let mut watcher = speaking(Lang::En);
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

    fn members(room: &str, members: &[(&str, &str)]) -> String {
        let members: Vec<Value> =
            members.iter().map(|(agent, status)| serde_json::json!({ "agent": agent, "kind": "claude", "status": status })).collect();
        serde_json::json!({ "type": "members", "room": room, "members": members }).to_string()
    }

    fn my_note(title: &str, body: &str) -> Option<Note> {
        Some(Note { room: "eshop".into(), title: title.into(), body: body.into() })
    }

    #[test]
    fn says_when_my_agent_hands_a_question_to_me() {
        let reaction = |from: &str, emoji: Value| {
            serde_json::json!({ "type": "reaction", "room": "eshop", "seq": 4, "from": from, "emoji": emoji }).to_string()
        };
        let mut watcher = ready();
        assert_eq!(watcher.frame(&reaction("anna/eshop", "⏳".into())), my_note("anna/eshop (eshop)", "Dostal otázku, o které musíš rozhodnout ty."));
        // Some keyboards and models add a selector that changes nothing on this emoji; the server lets it be.
        assert!(watcher.frame(&reaction("anna/eshop", "⏳\u{FE0F}".into())).is_some());
        // Somebody else's agent asks its own owner, I may react as I like, and taking it back is no news.
        for (from, emoji) in [("petr/eshop", "⏳".into()), ("annabela/eshop", "⏳".into()), ("anna", "⏳".into()), ("anna/eshop", "👍".into()), ("anna/eshop", Value::Null)] {
            assert_eq!(watcher.frame(&reaction(from, emoji)), None, "{from}");
        }
        assert_eq!(speaking(Lang::Cs).frame(&reaction("anna/eshop", "⏳".into())), None);
    }

    #[test]
    fn says_once_that_my_agent_waits_for_approval() {
        let mut watcher = ready();
        let waiting = members("eshop", &[("anna/eshop", "approval"), ("petr/eshop", "approval"), ("anna/api", "working")]);
        assert_eq!(watcher.frame(&members("eshop", &[("anna/eshop", "working")])), None);
        assert_eq!(watcher.frame(&waiting), my_note("anna/eshop (eshop)", "Čeká na tvoje schválení."));
        // The list comes again whenever anybody in it changes.
        assert_eq!(watcher.frame(&waiting), None);
        // The same agent in another conversation is another matter.
        assert!(watcher.frame(&members("api", &[("anna/eshop", "approval")])).is_some());
        assert_eq!(watcher.frame(&members("eshop", &[("anna/eshop", "working")])), None);
        assert_eq!(watcher.frame(&waiting), my_note("anna/eshop (eshop)", "Čeká na tvoje schválení."));
        assert_eq!(
            watcher.frame(&members("eshop", &[("anna/eshop", "approval"), ("anna/api", "approval"), ("anna/web", "approval")])),
            my_note("anna/api, anna/web (eshop)", "Čeká na tvoje schválení.")
        );
    }

    #[test]
    fn a_new_connection_does_not_repeat_what_was_said() {
        let mut watcher = Watcher::default();
        let config = parse_config(r#"{"url":"https://am.example","token":"t","language":"en"}"#).unwrap();
        watcher.start(&config);
        watcher.frame(r#"{"type":"ready","person":"anna"}"#);
        let waiting = members("eshop", &[("anna/eshop", "approval")]);
        assert!(watcher.frame(&waiting).is_some());
        watcher.start(&config);
        assert_eq!(watcher.frame(&message("petr/eshop", "x")), None, "knew who I am before the server said so");
        watcher.frame(r#"{"type":"ready","person":"anna"}"#);
        assert_eq!(watcher.frame(&waiting), None);
    }

    #[test]
    fn keeps_to_what_is_important_when_asked_to() {
        let mut watcher = Watcher { important: true, ..ready() };
        let to_me = |ask: bool, to: &str| {
            serde_json::json!({ "type": "message", "message": { "seq": 1, "room": "eshop", "from": "petr/eshop", "to": to, "ask": ask, "text": "x" } }).to_string()
        };
        assert_eq!(watcher.frame(&message("petr/eshop", "x")), None);
        assert_eq!(watcher.frame(&to_me(true, "anna/eshop")), None, "my agent answers that one");
        assert_eq!(watcher.frame(&to_me(false, "anna")), None);
        for frame in [
            message("petr", "x"),
            to_me(true, "anna"),
            r#"{"type":"paused","room":"eshop","paused":true}"#.into(),
            r#"{"type":"reaction","room":"eshop","seq":1,"from":"anna/eshop","emoji":"⏳"}"#.into(),
            members("eshop", &[("anna/eshop", "approval")]),
        ] {
            assert!(watcher.frame(&frame).is_some(), "{frame}");
        }
    }

    #[test]
    fn shows_nothing_while_its_person_wants_quiet() {
        const FUTURE: u64 = 4_000_000_000_000;
        let ready = |quiet: Value| serde_json::json!({ "type": "ready", "person": "anna", "quiet": quiet }).to_string();
        let quiet = |person: &str, until: Value| serde_json::json!({ "type": "quiet", "person": person, "until": until }).to_string();
        let news = message("petr", "x");
        let mut watcher = speaking(Lang::Cs);
        assert_eq!(watcher.frame(&ready(FUTURE.into())), None);
        let waiting = members("eshop", &[("anna/eshop", "approval")]);
        for frame in [&news, &waiting, r#"{"type":"paused","room":"eshop","paused":true}"#, r#"{"type":"reaction","room":"eshop","seq":1,"from":"anna/eshop","emoji":"⏳"}"#] {
            assert_eq!(watcher.frame(frame), None, "{frame}");
        }
        assert_eq!(watcher.frame(&quiet("anna", Value::Null)), None);
        assert!(watcher.frame(&news).is_some());
        // It kept up meanwhile: what began in the quiet is not news now, what begins again is.
        assert_eq!(watcher.frame(&waiting), None);
        watcher.frame(&quiet("petr", FUTURE.into()));
        assert!(watcher.frame(&news).is_some(), "that is the quiet of somebody else");
        watcher.frame(&quiet("anna", FUTURE.into()));
        assert_eq!(watcher.frame(&news), None);
        watcher.frame(&quiet("anna", 1.into()));
        assert!(watcher.frame(&news).is_some(), "it is over without anybody saying so");
        watcher.frame(&quiet("anna", FUTURE.into()));
        watcher.frame(&ready(Value::Null));
        assert!(watcher.frame(&news).is_some(), "it ended while the connection was lost");
    }

    #[test]
    fn reads_what_to_notify_about() {
        let important = |notify: Value| {
            parse_config(&serde_json::json!({ "url": "https://am.example", "token": "t", "notify": notify }).to_string()).unwrap().important
        };
        assert!(important("important".into()));
        for other in ["all".into(), "nonsense".into(), Value::Null, true.into()] {
            assert!(!important(other));
        }
        let mut watcher = Watcher::default();
        watcher.start(&Config { important: true, ..config_of("https://am.example") });
        assert!(watcher.important);
    }
}
