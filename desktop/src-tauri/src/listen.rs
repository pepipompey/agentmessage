//! A connection of its own to the server, so that notifications come even with the window closed.

use crate::watch::{ws_url, Config, Note, Watcher, PROTOCOL};
use std::io::ErrorKind;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Error, Message, WebSocket};

const CONNECT_LIMIT: Duration = Duration::from_secs(10);
const CLOSE_REFUSED: u16 = 4003;

#[derive(Clone, Copy)]
pub struct Timing {
    pub ping_every: Duration,
    pub dead_after: Duration,
    /// How often a quiet read gives up, so that the two limits above get checked.
    pub tick: Duration,
}

pub const TIMING: Timing =
    Timing { ping_every: Duration::from_secs(30), dead_after: Duration::from_secs(45), tick: Duration::from_secs(5) };

#[derive(Debug, PartialEq)]
pub enum End {
    /// The server does not accept the token.
    Refused,
    Lost,
}

type Socket = WebSocket<MaybeTlsStream<TcpStream>>;

fn connect(url: &str, tick: Duration) -> Option<Socket> {
    let target = url::Url::parse(url).ok()?;
    let address = (target.host_str()?.trim_matches(['[', ']']), target.port_or_known_default()?);
    let stream = address.to_socket_addrs().ok()?.find_map(|a| TcpStream::connect_timeout(&a, CONNECT_LIMIT).ok())?;
    // A server that accepts and then says nothing must not hang the handshake either.
    stream.set_read_timeout(Some(CONNECT_LIMIT)).ok()?;
    stream.set_write_timeout(Some(CONNECT_LIMIT)).ok()?;
    let (socket, _) = tungstenite::client_tls(url, stream).ok()?;
    let inner = match socket.get_ref() {
        MaybeTlsStream::Plain(stream) => stream,
        MaybeTlsStream::NativeTls(stream) => stream.get_ref(),
        _ => return None,
    };
    inner.set_read_timeout(Some(tick)).ok()?;
    Some(socket)
}

/// One connection, from hello until it ends. The watcher outlives it.
pub fn session(config: &Config, timing: Timing, watcher: &mut Watcher, mut on_note: impl FnMut(Note)) -> End {
    watcher.start(config);
    let Some(mut socket) = connect(&ws_url(&config.url), timing.tick) else { return End::Lost };
    let hello = serde_json::json!({ "type": "hello", "token": config.token, "role": "web", "v": PROTOCOL });
    if socket.send(Message::text(hello.to_string())).is_err() {
        return End::Lost;
    }
    let (mut pinged, mut heard) = (Instant::now(), Instant::now());
    loop {
        match socket.read() {
            Ok(Message::Text(text)) => {
                heard = Instant::now();
                if let Some(note) = watcher.frame(&text) {
                    on_note(note);
                }
            }
            Ok(Message::Close(frame)) => {
                let refused = frame.is_some_and(|frame| u16::from(frame.code) == CLOSE_REFUSED);
                return if refused { End::Refused } else { End::Lost };
            }
            Ok(_) => heard = Instant::now(),
            Err(Error::Io(error)) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => return End::Lost,
        }
        // A laptop that slept or changed network leaves a connection that looks open and delivers nothing.
        if heard.elapsed() > timing.dead_after {
            return End::Lost;
        }
        if pinged.elapsed() >= timing.ping_every {
            if socket.send(Message::text("ping")).is_err() {
                return End::Lost;
            }
            pinged = Instant::now();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::watch::{Config, Note};
    use std::net::TcpListener;
    use std::thread;
    use std::time::Duration;
    use tungstenite::protocol::{frame::coding::CloseCode, CloseFrame};
    use tungstenite::Message;

    fn server(serve: impl FnOnce(tungstenite::WebSocket<std::net::TcpStream>) + Send + 'static) -> Config {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        thread::spawn(move || serve(tungstenite::accept(listener.accept().unwrap().0).unwrap()));
        Config { url, token: "t-anna".into(), language: None, important: false }
    }

    const FAST: Timing = Timing { ping_every: Duration::from_millis(100), dead_after: Duration::from_millis(400), tick: Duration::from_millis(20) };

    #[test]
    fn says_hello_passes_notes_on_and_recognises_a_refused_token() {
        let config = server(|mut socket| {
            let hello: serde_json::Value = serde_json::from_str(socket.read().unwrap().to_text().unwrap()).unwrap();
            assert_eq!(hello, serde_json::json!({ "type": "hello", "token": "t-anna", "role": "web", "v": 2 }));
            socket.send(Message::text(r#"{"type":"ready","person":"anna"}"#)).unwrap();
            socket.send(Message::text(r#"{"type":"message","message":{"room":"eshop","from":"petr/eshop","text":"ahoj"}}"#)).unwrap();
            let _ = socket.close(Some(CloseFrame { code: CloseCode::from(4003), reason: "unauthorized".into() }));
            while socket.read().is_ok() {}
        });
        let mut notes = Vec::new();
        let end = session(&config, FAST, &mut Watcher::default(), |note| notes.push(note));
        assert_eq!(end, End::Refused);
        assert_eq!(notes, [Note { room: "eshop".into(), title: "petr/eshop (eshop)".into(), body: "ahoj".into() }]);
    }

    #[test]
    fn gives_up_on_a_server_that_went_silent() {
        let config = server(|socket| {
            thread::sleep(Duration::from_secs(3));
            drop(socket);
        });
        let started = std::time::Instant::now();
        assert_eq!(session(&config, FAST, &mut Watcher::default(), |_| {}), End::Lost);
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn keeps_a_connection_that_answers_pings() {
        let config = server(|mut socket| {
            let started = std::time::Instant::now();
            while let Ok(message) = socket.read() {
                if message.to_text().is_ok_and(|t| t == "ping") {
                    socket.send(Message::text("pong")).unwrap();
                }
                if started.elapsed() > Duration::from_millis(900) {
                    let _ = socket.close(None);
                }
            }
        });
        let started = std::time::Instant::now();
        assert_eq!(session(&config, FAST, &mut Watcher::default(), |_| {}), End::Lost);
        assert!(started.elapsed() > Duration::from_millis(800), "dropped a live connection");
    }

    #[test]
    fn reports_a_server_that_is_not_there() {
        let config = Config { url: "http://127.0.0.1:1".into(), token: "t".into(), language: None, important: false };
        assert_eq!(session(&config, FAST, &mut Watcher::default(), |_| {}), End::Lost);
    }
}
