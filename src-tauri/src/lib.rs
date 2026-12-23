mod config;
mod endpoint;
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
            config::load_config,
            endpoint::binding_target,
            config::save_config,
            vault::fs_ops::ensure_default_vault,
            vault::fs_ops::list_vault,
            vault::fs_ops::read_note,
            vault::fs_ops::write_note,
            vault::fs_ops::save_draft_copy,
            vault::fs_ops::create_note,
            vault::fs_ops::create_folder,
            vault::fs_ops::rename_entry,
            vault::fs_ops::delete_entry,
            vault::fs_ops::move_entry,
            vault::watcher::watch_vault,
            vault::watcher::refresh_vault,
            vault::watcher::unwatch_vault,
            vault::watcher::search_vault,
            llm::llm_stream,
            llm::llm_cancel,
            llm::list_models,
            secrets::binding::save_service,
            secrets::binding::credential_status,
            secrets::binding::manage_credential,
            secrets::legacy::has_legacy_credentials,
            secrets::legacy::migrate_legacy_credentials,
            sync::sync_now,
            sync::webdav_test_connection,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
