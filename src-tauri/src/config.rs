use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager;

/// App configuration persisted at ~/.noty/config.json.
/// All fields are optional so hand-edited / older files stay loadable.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppConfig {
    pub vault_path: Option<String>,
    pub theme: Option<String>,
    pub language: Option<String>,
    pub editor_width: Option<String>,
    pub llm: LlmConfig,
    pub webdav: WebdavConfig,
    pub ai_auth: Auth,
    pub sync_auth: Auth,
    pub sync_ready: bool,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Auth {
    pub slot: Option<String>,
    pub retired: Vec<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LlmConfig {
    pub base_url: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WebdavConfig {
    pub url: Option<String>,
    pub username: Option<String>,
    pub remote_dir: Option<String>,
    pub sync_on_start: Option<bool>,
    pub auto_sync_interval_mins: Option<u32>,
}

fn config_file(home: &Path) -> PathBuf {
    home.join(".noty").join("config.json")
}

pub static MUTATION: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn load_from(path: &Path) -> Result<AppConfig, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "config_invalid".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(AppConfig::default()),
        Err(_) => Err("config_unavailable".into()),
    }
}
fn save_to(path: &Path, config: &AppConfig) -> Result<(), String> {
    crate::storage::write_json(path, config).map_err(|_| "config_save_failed".into())
}
fn path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(config_file(
        &app.path().home_dir().map_err(|_| "config_unavailable")?,
    ))
}
pub fn persist(app: &tauri::AppHandle, config: &AppConfig) -> Result<(), String> {
    save_to(&path(app)?, config)
}
#[tauri::command]
pub fn load_config(app: tauri::AppHandle) -> Result<AppConfig, String> {
    load_from(&path(&app)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Patch {
    vault_path: Option<String>,
    theme: Option<String>,
    language: Option<String>,
    editor_width: Option<String>,
}
#[tauri::command]
pub async fn save_config(
    app: tauri::AppHandle,
    guard: tauri::State<'_, crate::sync::SyncGuard>,
    patch: Patch,
) -> Result<(), String> {
    let _sync = if patch.vault_path.is_some() {
        Some(guard.0.try_lock().map_err(|_| "sync_busy")?)
    } else {
        None
    };
    let _guard = MUTATION.lock().map_err(|_| "config_unavailable")?;
    let mut c = load_config(app.clone())?;
    if patch.vault_path.is_some() {
        if c.vault_path != patch.vault_path {
            c.sync_ready = false;
        }
        c.vault_path = patch.vault_path;
    }
    if patch.theme.is_some() {
        c.theme = patch.theme;
    }
    if patch.language.is_some() {
        c.language = patch.language;
    }
    if patch.editor_width.is_some() {
        c.editor_width = patch.editor_width;
    }
    persist(&app, &c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = config_file(dir.path());
        let config = AppConfig {
            sync_ready: false,
            ai_auth: Default::default(),
            sync_auth: Default::default(),
            vault_path: Some("/tmp/vault".into()),
            theme: Some("dark".into()),
            language: Some("zh-CN".into()),
            editor_width: Some("wide".into()),
            llm: LlmConfig {
                base_url: Some("http://localhost:11434/v1".into()),
                model: Some("llama3".into()),
            },
            webdav: WebdavConfig {
                url: Some("https://dav.jianguoyun.com/dav/".into()),
                username: Some("me@example.com".into()),
                remote_dir: Some("noty".into()),
                sync_on_start: Some(true),
                auto_sync_interval_mins: Some(10),
            },
        };
        save_to(&path, &config).unwrap();
        assert_eq!(load_from(&path).unwrap(), config);
        // written as camelCase JSON for hand-editing
        let raw = fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"vaultPath\""));
        assert!(raw.contains("\"baseUrl\""));
        assert!(raw.contains("\"remoteDir\""));
        assert!(raw.contains("\"autoSyncIntervalMins\""));
    }

    #[test]
    fn only_missing_file_yields_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = config_file(dir.path());
        assert_eq!(load_from(&path).unwrap(), AppConfig::default());
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "not json").unwrap();
        assert!(load_from(&path).is_err());
    }

    #[test]
    fn partial_file_keeps_defaults_for_missing_keys() {
        let dir = tempfile::tempdir().unwrap();
        let path = config_file(dir.path());
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, r#"{"theme":"light"}"#).unwrap();
        let cfg = load_from(&path).unwrap();
        assert_eq!(cfg.theme.as_deref(), Some("light"));
        assert!(cfg.vault_path.is_none());
        assert!(cfg.llm.base_url.is_none());
    }
}
