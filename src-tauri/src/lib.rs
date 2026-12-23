mod config;
mod endpoint;
mod ipc;
mod llm;
mod secrets;
mod storage;
mod sync;
mod vault;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            use tauri::Manager;
            #[cfg(target_os = "macos")]
            if let Some(win) = app.get_webview_window("main") {
                // overlay traffic lights on the transparent drag region drawn by AppBar;
                // decorations must stay enabled on macOS or the TITLED mask is gone
                // and the traffic lights cannot exist.
                let _ = win.set_title_bar_style(tauri::TitleBarStyle::Overlay);
                let _ = win.set_title("");
            }
            #[cfg(not(target_os = "macos"))]
            {
                // keep the old frameless look on Windows/Linux
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_decorations(false);
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .manage(llm::LlmState::default())
        .manage(sync::SyncGuard::default())
        .manage(vault::watcher::ActiveVault::default())
        .invoke_handler(tauri::generate_handler![
            ipc::load_config,
            ipc::binding_target,
            ipc::save_config,
            ipc::ensure_default_vault,
            ipc::list_vault,
            ipc::read_note,
            ipc::write_note,
            ipc::save_draft_copy,
            ipc::create_note,
            ipc::create_folder,
            ipc::rename_entry,
            ipc::delete_entry,
            ipc::move_entry,
            ipc::watch_vault,
            vault::watcher::refresh_vault,
            vault::watcher::unwatch_vault,
            ipc::search_vault,
            ipc::llm_stream,
            llm::llm_cancel,
            ipc::list_models,
            ipc::save_service,
            ipc::credential_status,
            ipc::manage_credential,
            ipc::has_legacy_credentials,
            ipc::migrate_legacy_credentials,
            ipc::sync_now,
            ipc::webdav_test_connection,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
