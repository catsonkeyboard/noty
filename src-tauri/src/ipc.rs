//! Tauri command adapters: only registered functions may convert a domain
//! failure to a wire error. Raw platform, network and credential details stay here.
use crate::{
    config::{self, AppConfig, Patch},
    endpoint,
    llm::{self, LlmEvent, LlmRequest, LlmState},
    secrets::{
        binding::{self, Kind, Service, Status},
        legacy,
    },
    sync::{self, engine, SyncGuard},
    vault::{
        frontmatter::Frontmatter,
        fs_ops::{self, DraftCopy, NoteFile, TreeNode},
        search::SearchHit,
        watcher::{self, ActiveVault},
    },
};
use tauri::{ipc::Channel, AppHandle, State};

#[derive(serde::Serialize, Clone, Debug)]
pub struct CommandError {
    code: String,
}
impl CommandError {
    pub fn new(reason: &str, fallback: &'static str) -> Self {
        // Exact matches only: never forward exception text, paths, URLs or request data.
        let code = match reason {
            "cleanup_pending"
            | "config_invalid"
            | "config_save_failed"
            | "config_unavailable"
            | "credential_mismatch"
            | "credential_required"
            | "credential_unavailable"
            | "invalid_endpoint"
            | "legacy_conflict"
            | "legacy_file_error"
            | "model_required"
            | "note_conflict"
            | "note_missing"
            | "storage_busy"
            | "invalid_path"
            | "invalid_vault"
            | "session_closed"
            | "watch_failed"
            | "scan_failed"
            | "search_failed"
            | "vault_unavailable"
            | "vault_changed"
            | "sync_busy"
            | "invalid_snapshot"
            | "missing_root"
            | "incomplete_listing"
            | "plan_changed"
            | "remote_changed"
            | "snapshot_unavailable"
            | "weak_etag"
            | "network_error"
            | "header_timeout"
            | "invalid_stream"
            | "stream_error"
            | "stream_event_too_large"
            | "stream_idle_timeout"
            | "invalid_frontmatter"
            | "api_error" => reason,
            "sync already in progress" => "sync_busy",
            "entry already exists"
            | "an entry with that name already exists"
            | "target already exists" => "entry_exists",
            _ => fallback,
        };
        Self {
            code: code.to_owned(),
        }
    }
}
type Reply<T> = Result<T, CommandError>;

#[tauri::command]
pub fn load_config(app: tauri::AppHandle) -> Reply<AppConfig> {
    config::load_config(app).map_err(|reason| CommandError::new(&reason, "config_unavailable"))
}

#[tauri::command]
pub async fn save_config(
    app: tauri::AppHandle,
    guard: tauri::State<'_, crate::sync::SyncGuard>,
    patch: Patch,
) -> Reply<()> {
    config::save_config(app, guard, patch)
        .await
        .map_err(|reason| CommandError::new(&reason, "config_unavailable"))
}

#[tauri::command]
pub fn binding_target(url: String, username: String) -> Reply<String> {
    endpoint::binding_target(url, username)
        .map_err(|reason| CommandError::new(&reason, "invalid_endpoint"))
}

#[tauri::command]
pub fn ensure_default_vault(app: tauri::AppHandle) -> Reply<String> {
    fs_ops::ensure_default_vault(app).map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn list_vault(vault: String) -> Reply<Vec<TreeNode>> {
    fs_ops::list_vault(vault).map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn read_note(vault: String, path: String) -> Reply<NoteFile> {
    fs_ops::read_note(vault, path).map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn write_note(
    vault: String,
    path: String,
    frontmatter: Frontmatter,
    body: String,
    expected_version: String,
) -> Reply<NoteFile> {
    fs_ops::write_note(vault, path, frontmatter, body, expected_version)
        .map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn save_draft_copy(
    vault: String,
    path: String,
    frontmatter: Frontmatter,
    body: String,
) -> Reply<DraftCopy> {
    fs_ops::save_draft_copy(vault, path, frontmatter, body)
        .map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn create_note(vault: String, dir: String, title: String) -> Reply<String> {
    fs_ops::create_note(vault, dir, title)
        .map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn create_folder(vault: String, dir: String, name: String) -> Reply<String> {
    fs_ops::create_folder(vault, dir, name)
        .map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn rename_entry(vault: String, path: String, new_name: String) -> Reply<String> {
    fs_ops::rename_entry(vault, path, new_name)
        .map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn delete_entry(vault: String, path: String) -> Reply<()> {
    fs_ops::delete_entry(vault, path).map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn move_entry(vault: String, from: String, to_dir: String) -> Reply<String> {
    fs_ops::move_entry(vault, from, to_dir)
        .map_err(|reason| CommandError::new(&reason, "vault_error"))
}

#[tauri::command]
pub fn watch_vault(
    app: AppHandle,
    state: State<'_, ActiveVault>,
    vault: String,
    session: String,
) -> Reply<()> {
    watcher::watch_vault(app, state, vault, session)
        .map_err(|reason| CommandError::new(&reason, "watch_failed"))
}

#[tauri::command]
pub async fn search_vault(
    vault: String,
    query: String,
    state: State<'_, ActiveVault>,
) -> Reply<Vec<SearchHit>> {
    watcher::search_vault(vault, query, state)
        .await
        .map_err(|reason| CommandError::new(&reason, "watch_failed"))
}

#[tauri::command]
pub async fn llm_stream(
    app: tauri::AppHandle,
    request: LlmRequest,
    request_id: u64,
    on_event: Channel<LlmEvent>,
    state: State<'_, LlmState>,
) -> Reply<()> {
    llm::llm_stream(app, request, request_id, on_event, state)
        .await
        .map_err(|reason| CommandError::new(&reason, "ai_failed"))
}

#[tauri::command]
pub async fn list_models(
    app: tauri::AppHandle,
    base_url: String,
    key: Option<String>,
) -> Reply<Vec<String>> {
    llm::list_models(app, base_url, key)
        .await
        .map_err(|reason| CommandError::new(&reason, "ai_failed"))
}

#[tauri::command]
pub async fn credential_status(app: AppHandle, kind: Kind) -> Reply<Status> {
    binding::credential_status(app, kind)
        .await
        .map_err(|reason| CommandError::new(&reason, "credential_unavailable"))
}

#[tauri::command]
pub async fn manage_credential(
    app: AppHandle,
    guard: State<'_, SyncGuard>,
    kind: Kind,
    cleanup: bool,
) -> Reply<()> {
    binding::manage_credential(app, guard, kind, cleanup)
        .await
        .map_err(|reason| CommandError::new(&reason, "credential_unavailable"))
}

#[tauri::command]
pub async fn save_service(
    app: AppHandle,
    guard: State<'_, SyncGuard>,
    service: Service,
) -> Reply<AppConfig> {
    binding::save_service(app, guard, service)
        .await
        .map_err(|reason| CommandError::new(&reason, "credential_unavailable"))
}

#[tauri::command]
pub fn has_legacy_credentials() -> Reply<bool> {
    legacy::has_legacy_credentials()
        .map_err(|reason| CommandError::new(&reason, "legacy_file_error"))
}

#[tauri::command]
pub async fn migrate_legacy_credentials(
    app: tauri::AppHandle,
    guard: tauri::State<'_, crate::sync::SyncGuard>,
) -> Reply<()> {
    legacy::migrate_legacy_credentials(app, guard)
        .await
        .map_err(|reason| CommandError::new(&reason, "legacy_file_error"))
}

#[tauri::command]
pub async fn sync_now(
    app: AppHandle,
    guard: State<'_, SyncGuard>,
    vault: String,
    manual: bool,
    approval: Option<String>,
) -> Reply<engine::SyncSummary> {
    sync::sync_now(app, guard, vault, manual, approval)
        .await
        .map_err(|reason| CommandError::new(&reason, "sync_failed"))
}

#[tauri::command]
pub async fn webdav_test_connection(
    app: AppHandle,
    url: String,
    username: String,
    password: Option<String>,
) -> Reply<()> {
    sync::webdav_test_connection(app, url, username, password)
        .await
        .map_err(|reason| CommandError::new(&reason, "sync_failed"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_known_codes_and_redacts_everything_else() {
        for reason in [
            "secret",
            "network_error: secret",
            "https://host/?key=secret",
            "secret_field",
        ] {
            let wire = serde_json::to_value(CommandError::new(reason, "sync_failed")).unwrap();
            assert_eq!(wire, serde_json::json!({"code":"sync_failed"}));
        }
        let wire = serde_json::to_value(CommandError::new("note_conflict", "vault_error")).unwrap();
        assert_eq!(wire, serde_json::json!({"code":"note_conflict"}));
    }
}

#[cfg(test)]
#[test]
fn command_boundary_protects_changed_file_and_returns_only_code() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().to_string_lossy().to_string();
    let file = dir.path().join("note.md");
    std::fs::write(&file, "original").unwrap();
    let note = read_note(vault.clone(), "note.md".into()).unwrap();
    std::fs::write(&file, "changed outside").unwrap();
    let error = write_note(
        vault.clone(),
        "note.md".into(),
        note.frontmatter,
        "draft".into(),
        note.version,
    )
    .unwrap_err();
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        serde_json::json!({"code":"note_conflict"})
    );
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "changed outside");
    let missing = read_note(vault, "private-note.md".into()).unwrap_err();
    assert_eq!(
        serde_json::to_value(missing).unwrap(),
        serde_json::json!({"code":"note_missing"})
    );
}
