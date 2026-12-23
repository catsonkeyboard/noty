use super::*;
use crate::{
    config::{self, AppConfig, Auth, LlmConfig, WebdavConfig},
    endpoint,
    sync::SyncGuard,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Ai,
    Sync,
}
const MISSING: &str = "credential_required";
const MISMATCH: &str = "credential_mismatch";

#[derive(Serialize, Deserialize, PartialEq)]
struct Identity {
    kind: Kind,
    base: String,
    username: String,
}
#[derive(Serialize, Deserialize)]
struct Record {
    identity: Identity,
    secret: String,
}
impl Kind {
    fn legacy(self) -> &'static str {
        match self {
            Self::Ai => LLM_KEY,
            Self::Sync => WEBDAV_KEY,
        }
    }
    fn auth(self, c: &AppConfig) -> &Auth {
        match self {
            Self::Ai => &c.ai_auth,
            Self::Sync => &c.sync_auth,
        }
    }
    fn auth_mut(self, c: &mut AppConfig) -> &mut Auth {
        match self {
            Self::Ai => &mut c.ai_auth,
            Self::Sync => &mut c.sync_auth,
        }
    }
    fn identity(self, c: &AppConfig) -> Result<Identity, String> {
        let (url, user) = match self {
            Self::Ai => (
                c.llm
                    .base_url
                    .as_deref()
                    .unwrap_or("https://api.openai.com/v1"),
                "",
            ),
            Self::Sync => (
                c.webdav.url.as_deref().ok_or(MISSING)?,
                c.webdav.username.as_deref().unwrap_or_default().trim(),
            ),
        };
        if user.contains(':') || user.chars().any(char::is_control) {
            return Err("invalid_endpoint".into());
        }
        Ok(Identity {
            kind: self,
            base: endpoint::base(url)?,
            username: user.into(),
        })
    }
    fn slot(self, name: &str) -> bool {
        name.strip_prefix(&format!("v2-{}-", self.legacy()))
            .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
    }
}

pub(super) fn resolve(
    store: &impl CredentialStore,
    c: &AppConfig,
    kind: Kind,
    probe: Option<(&str, &str)>,
) -> Result<String, String> {
    let expected = kind.identity(c)?;
    if let Some((url, user)) = probe {
        if endpoint::base(url)? != expected.base || user.trim() != expected.username {
            return Err(MISMATCH.into());
        }
    }
    let slot = kind
        .auth(c)
        .slot
        .as_deref()
        .filter(|name| kind.slot(name))
        .ok_or(MISSING)?;
    let value = get(store, slot)?.ok_or(MISSING)?;
    let record: Record = serde_json::from_str(&value).map_err(|_| STORE_ERROR)?;
    if record.identity != expected || record.secret.is_empty() {
        return Err(MISMATCH.into());
    }
    Ok(record.secret)
}

pub fn runtime(c: &AppConfig, kind: Kind) -> Result<String, String> {
    resolve(&SystemStore, c, kind, None)
}
pub fn probe(
    app: AppHandle,
    kind: Kind,
    url: &str,
    user: &str,
    temporary: Option<String>,
) -> Result<String, String> {
    if let Some(key) = temporary.filter(|s| !s.is_empty()) {
        return Ok(key);
    }
    resolve(
        &SystemStore,
        &config::load_config(app)?,
        kind,
        Some((url, user)),
    )
}

pub(super) enum Action {
    Keep,
    Bind,
    Replace(String),
    Remove,
    Cleanup,
}
// The config rename is the commit point. Retired entries are never used at runtime.
pub(super) fn rotate(
    store: &impl CredentialStore,
    c: &mut AppConfig,
    kind: Kind,
    action: Action,
    save: impl Fn(&AppConfig) -> Result<(), String>,
) -> Result<(), String> {
    let committed = c.clone();
    rotate_from(store, c, &committed, kind, action, save)
}

fn rotate_from(
    store: &impl CredentialStore,
    c: &mut AppConfig,
    committed: &AppConfig,
    kind: Kind,
    action: Action,
    save: impl Fn(&AppConfig) -> Result<(), String>,
) -> Result<(), String> {
    let rollback = |name: &str, reason: String| {
        if delete(store, name).is_err() || save(committed).is_err() {
            "cleanup_pending".to_string()
        } else {
            reason
        }
    };
    let mut next = c.clone();
    let old = kind.auth(c);
    let mut created = None;
    if matches!(action, Action::Keep) && old.slot.is_some() {
        resolve(store, c, kind, None)?;
    }
    if !matches!(action, Action::Keep | Action::Cleanup) {
        let legacy = kind.legacy();
        let unbound = get(store, legacy)?;
        let mut slot = None;
        if !matches!(action, Action::Remove) {
            let secret = match action {
                Action::Replace(value) if !value.is_empty() => value,
                Action::Bind if old.slot.is_none() && !old.retired.iter().any(|n| n == legacy) => {
                    unbound.clone().ok_or(MISSING)?
                }
                _ => return Err(MISSING.into()),
            };
            let record = Record {
                identity: kind.identity(c)?,
                secret,
            };
            let raw = serde_json::to_string(&record).map_err(|_| STORE_ERROR)?;
            let name = format!("v2-{legacy}-{}", uuid::Uuid::new_v4());
            // Write-ahead cleanup reference only. A crash or rollback failure
            // must leave the old destination and slot active, never the draft.
            let mut journal = committed.clone();
            kind.auth_mut(&mut journal).retired.push(name.clone());
            save(&journal)?;
            let result = set(store, &name, &raw)
                .and_then(|_| get(store, &name))
                .and_then(|v| {
                    if v.as_ref() == Some(&raw) {
                        Ok(())
                    } else {
                        Err(STORE_ERROR.into())
                    }
                });
            if let Err(e) = result {
                return Err(rollback(&name, e));
            }
            created = Some(name.clone());
            slot = Some(name);
        }
        let auth = kind.auth_mut(&mut next);
        if let Some(previous) = auth.slot.take() {
            auth.retired.push(previous);
        }
        if unbound.is_some() && !auth.retired.iter().any(|s| s == legacy) {
            auth.retired.push(legacy.into());
        }
        auth.slot = slot;
    }
    if let Err(err) = save(&next) {
        if let Some(name) = created {
            return Err(rollback(&name, err));
        }
        return Err(err);
    }
    *c = next.clone();
    let auth = kind.auth_mut(&mut next);
    if auth.retired.is_empty() {
        return Ok(());
    }
    auth.retired.retain(|s| {
        (s != kind.legacy() && !kind.slot(s))
            || Some(s) == auth.slot.as_ref()
            || delete(store, s).is_err()
    });
    if save(&next).is_ok() {
        *c = next;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Status {
    state: &'static str,
    cleanup: bool,
}
#[tauri::command]
pub async fn credential_status(app: AppHandle, kind: Kind) -> Result<Status, String> {
    let _lock = config::MUTATION.lock().map_err(|_| STORE_ERROR)?;
    let c = config::load_config(app)?;
    let auth = kind.auth(&c);
    let state = if auth.slot.is_some() {
        match runtime(&c, kind) {
            Ok(_) => "bound",
            Err(e) if e == STORE_ERROR => return Err(e),
            Err(_) => "mismatch",
        }
    } else if !auth.retired.iter().any(|s| s == kind.legacy())
        && get(&SystemStore, kind.legacy())?.is_some()
    {
        "unbound"
    } else {
        "missing"
    };
    Ok(Status {
        state,
        cleanup: !auth.retired.is_empty(),
    })
}

#[tauri::command]
pub async fn manage_credential(
    app: AppHandle,
    guard: State<'_, SyncGuard>,
    kind: Kind,
    cleanup: bool,
) -> Result<(), String> {
    let _sync = guard.0.try_lock().map_err(|_| "sync_busy")?;
    let _lock = config::MUTATION.lock().map_err(|_| STORE_ERROR)?;
    let mut c = config::load_config(app.clone())?;
    rotate(
        &SystemStore,
        &mut c,
        kind,
        if cleanup {
            Action::Cleanup
        } else {
            Action::Remove
        },
        |c| config::persist(&app, c),
    )?;
    if !kind.auth(&c).retired.is_empty() {
        return Err("cleanup_pending".into());
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    kind: Kind,
    llm: Option<LlmConfig>,
    webdav: Option<WebdavConfig>,
    secret: Option<String>,
    bind: bool,
}
#[tauri::command]
pub async fn save_service(
    app: AppHandle,
    guard: State<'_, SyncGuard>,
    service: Service,
) -> Result<AppConfig, String> {
    let kind = service.kind;
    let _sync = if kind == Kind::Sync {
        Some(guard.0.try_lock().map_err(|_| "sync_busy")?)
    } else {
        None
    };
    let _lock = config::MUTATION.lock().map_err(|_| STORE_ERROR)?;
    let mut c = config::load_config(app.clone())?;
    let committed = c.clone();
    match kind {
        Kind::Ai => {
            c.llm = service.llm.ok_or("invalid_endpoint")?;
            c.llm.base_url = Some(kind.identity(&c)?.base);
        }
        Kind::Sync => {
            let old = c.webdav.clone();
            c.webdav = service.webdav.ok_or("invalid_endpoint")?;
            if c.webdav.url.is_some() {
                let i = kind.identity(&c)?;
                c.webdav.url = Some(i.base);
                c.webdav.username = Some(i.username);
            }
            c.webdav.remote_dir = Some(endpoint::directory(
                c.webdav.remote_dir.as_deref().unwrap_or("noty"),
            )?);
            if old.url != c.webdav.url
                || old.username != c.webdav.username
                || old.remote_dir != c.webdav.remote_dir
                || service.bind
                || service.secret.is_some()
            {
                c.sync_ready = false;
            }
        }
    }
    let action = match (service.secret, service.bind) {
        (Some(s), false) => Action::Replace(s),
        (None, true) => Action::Bind,
        (None, false) => Action::Keep,
        _ => return Err(MISMATCH.into()),
    };
    rotate_from(&SystemStore, &mut c, &committed, kind, action, |c| {
        config::persist(&app, c)
    })?;
    Ok(c)
}
