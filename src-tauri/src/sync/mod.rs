mod listing;
mod safety;
use crate::secrets::binding::{self, Kind};
pub mod engine;
pub mod state;
pub mod webdav;

use tauri::{AppHandle, Emitter, Manager, State};

/// Prevents overlapping sync runs (manual + timer can race).
#[derive(Default)]
pub struct SyncGuard(pub tokio::sync::Mutex<()>);

pub async fn sync_now(
    app: AppHandle,
    guard: State<'_, SyncGuard>,
    vault: String,
    manual: bool,
    approval: Option<String>,
) -> Result<engine::SyncSummary, String> {
    let _lock = guard
        .0
        .try_lock()
        .map_err(|_| "sync already in progress".to_string())?;
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let cfg = crate::config::load_config(app.clone())?;
    if cfg.vault_path.as_deref() != Some(&vault) {
        return Err("vault_changed".into());
    }
    if !manual && (!cfg.sync_ready || cfg.sync_auth.slot.is_none()) {
        return Ok(engine::SyncSummary {
            paused: true,
            ..Default::default()
        });
    }
    let password = binding::runtime(&cfg, Kind::Sync)?;
    let result = engine::run_sync(
        Some(&app),
        &home,
        &vault,
        &cfg.webdav,
        &password,
        manual,
        approval,
    )
    .await;
    if manual
        && !cfg.sync_ready
        && result
            .as_ref()
            .is_ok_and(|r| r.preview.is_none() && !r.paused && r.skipped.is_empty())
    {
        let _lock = crate::config::MUTATION
            .lock()
            .map_err(|_| "config_unavailable")?;
        let mut current = crate::config::load_config(app.clone())?;
        if current.webdav == cfg.webdav
            && current.vault_path == cfg.vault_path
            && current.sync_auth == cfg.sync_auth
        {
            current.sync_ready = true;
            crate::config::persist(&app, &current)?;
        }
    }
    match &result {
        Ok(summary) => app.emit("sync://done", summary).ok(),
        Err(e) => app
            .emit(
                "sync://error",
                crate::ipc::CommandError::new(e, "sync_failed"),
            )
            .ok(),
    };
    result
}

/// Probe URL + credentials. `password: None` / empty falls back to the
/// password already stored in the keychain.
pub async fn webdav_test_connection(
    app: AppHandle,
    url: String,
    username: String,
    password: Option<String>,
) -> Result<(), String> {
    let url = crate::endpoint::base(&url)?;
    let password = binding::probe(app, Kind::Sync, &url, &username, password)?;
    webdav::test_connection(&url, &username, &password).await
}

#[cfg(test)]
mod integration;
