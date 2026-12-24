// The web page in a window of its own, plus notifications. The page itself is served by the server, unchanged.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod links;
mod listen;
mod watch;

use std::time::{Duration, Instant};
use std::{env, fs, path::PathBuf, thread};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;

/// Where a notification carries the name of its conversation.
const ROOM: &str = "room";

fn load_config() -> Option<watch::Config> {
    let folder = env::var_os("AGENTMESSAGE_HOME")
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|home| home.join(".agentmessage")))?;
    watch::parse_config(&fs::read_to_string(folder.join("config.json")).ok()?)
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// A click on a notification brings the window forward with the conversation it was about.
fn open_from_notifications(app: &AppHandle) {
    let handle = app.clone();
    let registered = app.notification().on_action(move |action| {
        if action.action_id() != "tap" {
            return;
        }
        show(&handle);
        let room = action.notification().and_then(|note| note.extra().get(ROOM)).and_then(|room| room.as_str());
        if let (Some(room), Some(config), Some(window)) = (room, load_config(), handle.get_webview_window("main")) {
            let _ = window.eval(watch::open_script(&config, room));
        }
    });
    if let Err(error) = registered {
        eprintln!("clicks on notifications will not open conversations: {error}");
    }
}

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let config = load_config();
    let server: Option<tauri::Url> = config.as_ref().and_then(|config| config.url.parse().ok());
    let page = server.clone().map(WebviewUrl::External).unwrap_or_else(|| WebviewUrl::App("index.html".into()));
    let mut window = WebviewWindowBuilder::new(app, "main", page)
        .title("agentmessage")
        .inner_size(1000.0, 700.0)
        .min_inner_size(360.0, 480.0);
    if let Some(config) = &config {
        window = window.initialization_script(watch::login_script(config));
    }
    if let Some(server) = server {
        let home = server.clone();
        window = window
            .on_navigation(move |address| match links::target_of(&home, address) {
                links::Target::Window => true,
                links::Target::Browser => {
                    links::open_in_browser(address);
                    false
                }
                links::Target::Nowhere => false,
            })
            // Only links that ask for a new window get here, so even one to the server opens in the browser.
            .on_new_window(move |address, _| {
                if links::target_of(&server, &address) != links::Target::Nowhere {
                    links::open_in_browser(&address);
                }
                NewWindowResponse::Deny
            });
    }
    window.build()?;
    Ok(())
}

fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    let lang = watch::language_of(load_config().as_ref());
    let open = MenuItem::with_id(app, "open", lang.open(), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", lang.quit(), true, None::<&str>)?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("bundled icon").clone())
        .tooltip("agentmessage")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn notify(app: &AppHandle, note: watch::Note) {
    // Someone looking at the conversation needs no notification about it.
    let watching = app
        .get_webview_window("main")
        .is_some_and(|window| window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false));
    if cfg!(debug_assertions) {
        eprintln!("note (shown: {}): {}", !watching, note.title);
    }
    if watching {
        return;
    }
    if let Err(error) = app.notification().builder().title(note.title).body(note.body).extra(ROOM, note.room).show() {
        eprintln!("notification failed: {error}");
    }
}

fn keep_listening(app: AppHandle) {
    thread::spawn(move || {
        let mut wait = Duration::from_secs(1);
        let mut watcher = watch::Watcher::default();
        loop {
            let Some(config) = load_config() else {
                thread::sleep(Duration::from_secs(5));
                continue;
            };
            let started = Instant::now();
            let end = listen::session(&config, listen::TIMING, &mut watcher, |note| notify(&app, note));
            // A connection that held for a while was fine: start over with a short wait.
            if started.elapsed() > Duration::from_secs(60) {
                wait = Duration::from_secs(1);
            }
            thread::sleep(if end == listen::End::Refused { Duration::from_secs(60) } else { wait });
            wait = (wait * 2).min(Duration::from_secs(30));
        }
    });
}

fn main() {
    tauri::Builder::default()
        // First, so that starting the app again only brings the running one forward.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            open_window(app.handle())?;
            add_tray(app.handle())?;
            open_from_notifications(app.handle());
            keep_listening(app.handle().clone());
            Ok(())
        })
        // Closing the window leaves the app in the tray, still notifying.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to start agentmessage")
        .run(|_app, _event| {
            // A click on the Dock icon.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show(_app);
            }
        });
}
