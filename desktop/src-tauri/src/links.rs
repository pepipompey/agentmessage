//! Where an address on the page leads: the window stays on the server, everything else belongs in the browser.

use std::process::Command;
use std::thread;
use url::Url;

#[derive(Debug, PartialEq)]
pub enum Target {
    Window,
    Browser,
    Nowhere,
}

/// Only web addresses go to the browser: any other scheme could start a program with what a message says.
pub fn target_of(server: &Url, address: &Url) -> Target {
    match address.scheme() {
        "http" | "https" if address.origin() == server.origin() => Target::Window,
        "http" | "https" => Target::Browser,
        _ => Target::Nowhere,
    }
}

/// The system's own opener, started directly. The address is one argument and no shell reads it.
fn browser(address: &Url) -> Command {
    let (program, first): (&str, &[&str]) = if cfg!(target_os = "macos") {
        ("open", &[])
    } else if cfg!(windows) {
        ("rundll32", &["url.dll,FileProtocolHandler"])
    } else {
        ("xdg-open", &[])
    };
    let mut command = Command::new(program);
    command.args(first).arg(address.as_str());
    command
}

pub fn open_in_browser(address: &Url) {
    let mut command = browser(address);
    // On a thread of its own: the window must not wait, and the finished process has to be collected.
    thread::spawn(move || {
        if let Err(error) = command.status() {
            eprintln!("the browser did not open: {error}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(address: &str) -> Target {
        target_of(&"https://am.example/base".parse().unwrap(), &address.parse().unwrap())
    }

    #[test]
    fn keeps_the_window_on_the_server() {
        for own in ["https://am.example/", "https://am.example:443/base#eshop", "https://am.example/other?x=1"] {
            assert_eq!(target(own), Target::Window, "{own}");
        }
    }

    #[test]
    fn sends_other_web_addresses_to_the_browser() {
        for foreign in [
            "https://github.com/x/y", "http://am.example/", "https://am.example:8443/", "https://am.example.evil.example/",
            "https://am.example@evil.example/", "http://127.0.0.1:3000/",
        ] {
            assert_eq!(target(foreign), Target::Browser, "{foreign}");
        }
    }

    #[test]
    fn opens_nothing_but_web_addresses() {
        for other in [
            "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "about:blank", "mailto:petr@example.com",
            "vscode://file/x", "ssh://host", "blob:https://am.example/1", "tauri://localhost",
        ] {
            assert_eq!(target(other), Target::Nowhere, "{other}");
        }
    }

    #[test]
    fn hands_the_address_over_as_one_argument_without_a_shell() {
        let command = browser(&"https://x.example/a b\"?q=$(id)&c=`d`;e|f'#g h".parse().unwrap());
        assert!(!["sh", "cmd", "cmd.exe"].contains(&command.get_program().to_str().unwrap()));
        let address = command.get_args().last().unwrap().to_str().unwrap();
        assert!(address.starts_with("https://x.example/a%20b%22?q="), "{address}");
        assert!(!address.contains([' ', '"']), "{address}");
    }
}
