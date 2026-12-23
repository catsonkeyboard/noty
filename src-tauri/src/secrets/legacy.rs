//! One-way import. Never update or recreate the old plaintext file.
use super::{get, set, CredentialStore, SystemStore, LLM_KEY, WEBDAV_KEY};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

const FILE_ERROR: &str = "legacy_file_error";
const CONFLICT: &str = "legacy_conflict";

// Match the previous release's location. IPC callers cannot supply a path.
fn legacy_path() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|home| home.is_absolute())
        .map(|home| home.join(".noty").join(".secrets"))
        .ok_or_else(|| FILE_ERROR.into())
}

fn exists(path: &Path) -> Result<bool, String> {
    let parent = path.parent().ok_or(FILE_ERROR)?;
    if parent.is_symlink() {
        return Err(FILE_ERROR.into());
    }
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && meta.len() <= 64 * 1024 => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        _ => Err(FILE_ERROR.into()),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Legacy {
    #[serde(rename = "llm-api-key", default, deserialize_with = "non_null")]
    api_key: Option<String>,
    #[serde(rename = "webdav-password", default, deserialize_with = "non_null")]
    password: Option<String>,
}

// Missing fields are valid, but explicit null is not a legacy credential.
fn non_null<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    <String as serde::Deserialize>::deserialize(d).map(Some)
}

pub(super) fn migrate(path: &Path, store: &impl CredentialStore) -> Result<(), String> {
    if !exists(path)? {
        return Ok(());
    }
    let original = fs::read(path).map_err(|_| FILE_ERROR)?;
    // serde can also deserialize structs from positional arrays. The old
    // format was strictly a map, never infer credential names by position.
    if original.trim_ascii_start().first() != Some(&b'{') {
        return Err(FILE_ERROR.into());
    }
    let legacy: Legacy = serde_json::from_slice(&original).map_err(|_| FILE_ERROR)?;
    let fields = [(LLM_KEY, legacy.api_key), (WEBDAV_KEY, legacy.password)];
    let mut missing = Vec::new();
    // Preflight all entries. Never overwrite a different, possibly newer key.
    for (name, value) in &fields {
        let Some(value) = value else { continue };
        if value.is_empty() {
            return Err(FILE_ERROR.into());
        }
        match get(store, name)? {
            Some(current) if current != *value => return Err(CONFLICT.into()),
            Some(_) => (),
            None => missing.push((*name, value)),
        }
    }
    for (name, value) in missing {
        set(store, name, value)?;
    }
    // A partial import is retryable. Remove the source only after verifying
    // every credential and checking that the source has not changed.
    for (name, value) in fields {
        if value.is_some() && get(store, name)? != value {
            return Err(super::STORE_ERROR.into());
        }
    }
    if !exists(path)? || fs::read(path).map_err(|_| FILE_ERROR)? != original {
        return Err(FILE_ERROR.into());
    }
    fs::remove_file(path).map_err(|_| FILE_ERROR.into())
}

#[tauri::command]
pub fn has_legacy_credentials() -> Result<bool, String> {
    exists(&legacy_path()?)
}

#[tauri::command]
pub async fn migrate_legacy_credentials(
    app: tauri::AppHandle,
    guard: tauri::State<'_, crate::sync::SyncGuard>,
) -> Result<(), String> {
    let _sync = guard.0.try_lock().map_err(|_| "sync_busy")?;
    let _lock = crate::config::MUTATION.lock().map_err(|_| FILE_ERROR)?;
    let cfg = crate::config::load_config(app)?;
    if cfg
        .ai_auth
        .retired
        .iter()
        .chain(&cfg.sync_auth.retired)
        .any(|s| s == LLM_KEY || s == WEBDAV_KEY)
    {
        return Err(CONFLICT.into());
    }
    migrate(&legacy_path()?, &SystemStore)
}
