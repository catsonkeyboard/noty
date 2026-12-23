use super::*;
use std::cell::RefCell;
use std::collections::HashMap;
use std::fs;

// No test uses the machine's credential store or the user's home directory.
#[derive(Default)]
struct MockStore {
    values: RefCell<HashMap<String, String>>,
    locked: bool,
    fail_write: Option<&'static str>,
    ignore_write: bool,
    fail_delete: bool,
}

impl CredentialStore for MockStore {
    fn read(&self, name: &str) -> keyring::Result<String> {
        if self.locked {
            return Err(keyring::Error::NoDefaultStore);
        }
        self.values
            .borrow()
            .get(name)
            .cloned()
            .ok_or(keyring::Error::NoEntry)
    }

    fn write(&self, name: &str, value: &str) -> keyring::Result<()> {
        if self.locked || self.fail_write == Some(name) {
            return Err(keyring::Error::BadStoreFormat(value.into()));
        }
        if !self.ignore_write {
            self.values.borrow_mut().insert(name.into(), value.into());
        }
        Ok(())
    }

    fn remove(&self, name: &str) -> keyring::Result<()> {
        if self.locked || self.fail_delete {
            return Err(keyring::Error::NoDefaultStore);
        }
        self.values
            .borrow_mut()
            .remove(name)
            .map(|_| ())
            .ok_or(keyring::Error::NoEntry)
    }
}

const OLD: &str = r#"{"llm-api-key":"old-key","webdav-password":"old-password"}"#;

#[test]
fn crud_isolated_by_credential_and_delete_is_idempotent() {
    let store = MockStore::default();
    assert_eq!(get(&store, LLM_KEY).unwrap(), None);
    set(&store, LLM_KEY, "key").unwrap();
    set(&store, WEBDAV_KEY, "password").unwrap();
    assert!(set(&store, LLM_KEY, "").is_err());
    assert_eq!(get(&store, LLM_KEY).unwrap().as_deref(), Some("key"));
    delete(&store, LLM_KEY).unwrap();
    delete(&store, LLM_KEY).unwrap();
    assert_eq!(get(&store, LLM_KEY).unwrap(), None);
    assert_eq!(
        get(&store, WEBDAV_KEY).unwrap().as_deref(),
        Some("password")
    );
}

#[test]
fn locked_store_fails_closed_and_redacts_errors() {
    let store = MockStore {
        locked: true,
        ..Default::default()
    };
    assert_eq!(
        set(&store, WEBDAV_KEY, "sensitive").unwrap_err(),
        STORE_ERROR
    );
    assert!(get(&store, WEBDAV_KEY).is_err());
    assert!(delete(&store, WEBDAV_KEY).is_err());
}

#[test]
fn partial_import_can_be_retried_without_overwriting_existing_entries() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(".secrets");
    fs::write(&path, OLD).unwrap();
    let mut store = MockStore {
        fail_write: Some(WEBDAV_KEY),
        ..Default::default()
    };
    assert!(legacy::migrate(&path, &store).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), OLD);
    store.fail_write = Some(LLM_KEY);
    legacy::migrate(&path, &store).unwrap();
    assert_eq!(store.read(LLM_KEY).unwrap(), "old-key");
    assert_eq!(store.read(WEBDAV_KEY).unwrap(), "old-password");
    assert!(!path.exists());
    legacy::migrate(&path, &store).unwrap();
    assert!(!path.exists());
}

#[test]
fn conflicting_credentials_stop_import_before_any_write() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(".secrets");
    fs::write(&path, OLD).unwrap();
    let store = MockStore::default();
    store.write(WEBDAV_KEY, "newer").unwrap();
    assert_eq!(
        legacy::migrate(&path, &store).unwrap_err(),
        "legacy_conflict"
    );
    assert_eq!(get(&store, LLM_KEY).unwrap(), None);
    assert_eq!(store.read(WEBDAV_KEY).unwrap(), "newer");
    assert_eq!(fs::read_to_string(&path).unwrap(), OLD);
}

#[test]
fn failed_readback_keeps_original() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(".secrets");
    fs::write(&path, OLD).unwrap();
    let store = MockStore {
        ignore_write: true,
        ..Default::default()
    };
    assert!(legacy::migrate(&path, &store).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), OLD);
}

#[test]
fn malformed_or_unknown_entries_are_not_discarded() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(".secrets");
    let store = MockStore::default();
    for contents in [
        "not json",
        r#"{"unknown":"data"}"#,
        r#"{"llm-api-key":null}"#,
        r#"["key","password"]"#,
        r#"{"llm-api-key":"x","llm-api-key":"y"}"#,
        r#"{"llm-api-key":""}"#,
    ] {
        fs::write(&path, contents).unwrap();
        assert_eq!(
            legacy::migrate(&path, &store).unwrap_err(),
            "legacy_file_error"
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), contents);
    }
    assert!(store.values.borrow().is_empty());
}

#[cfg(unix)]
#[test]
fn refuses_symlinked_source() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(".secrets");
    let target = dir.path().join("other");
    fs::write(&target, OLD).unwrap();
    std::os::unix::fs::symlink(&target, &path).unwrap();
    let store = MockStore::default();
    assert!(legacy::migrate(&path, &store).is_err());
    assert!(store.values.borrow().is_empty());
    assert!(path.is_symlink());
}

#[test]
fn binds_only_on_confirmation_and_preserves_previous_slot_on_disk_failure() {
    use binding::*;
    let store = MockStore::default();
    let mut cfg = crate::config::AppConfig::default();
    cfg.webdav.url = Some("https://example.org/dav".into());
    cfg.webdav.username = Some("Alice".into());
    store.write(WEBDAV_KEY, " old ").unwrap();
    assert!(resolve(&store, &cfg, Kind::Sync, None).is_err());
    rotate(&store, &mut cfg, Kind::Sync, Action::Bind, |_| Ok(())).unwrap();
    assert_eq!(resolve(&store, &cfg, Kind::Sync, None).unwrap(), " old ");
    for (url, user) in [
        ("https://example.org/other", "Alice"),
        ("https://example.org/dav", "alice"),
    ] {
        assert!(resolve(&store, &cfg, Kind::Sync, Some((url, user))).is_err());
    }
    let previous = cfg.clone();
    assert!(rotate(
        &store,
        &mut cfg,
        Kind::Sync,
        Action::Replace("new".into()),
        |_| Err("disk".into())
    )
    .is_err());
    assert_eq!(cfg, previous);
    assert_eq!(store.values.borrow().len(), 1);
    assert!(!serde_json::to_string(&cfg).unwrap().contains(" old "));
    rotate(&store, &mut cfg, Kind::Sync, Action::Remove, |_| Ok(())).unwrap();
    assert!(resolve(&store, &cfg, Kind::Sync, None).is_err());
    assert!(store.values.borrow().is_empty());
}
#[test]
fn cleanup_failure_cannot_restore_deleted_key() {
    use binding::*;
    let mut store = MockStore::default();
    let mut cfg = crate::config::AppConfig::default();
    rotate(
        &store,
        &mut cfg,
        Kind::Ai,
        Action::Replace("old".into()),
        |_| Ok(()),
    )
    .unwrap();
    store.fail_delete = true;
    rotate(&store, &mut cfg, Kind::Ai, Action::Remove, |_| Ok(())).unwrap();
    assert!(resolve(&store, &cfg, Kind::Ai, None).is_err());
    assert_eq!(cfg.ai_auth.retired.len(), 1);
    store.fail_delete = false;
    rotate(&store, &mut cfg, Kind::Ai, Action::Cleanup, |_| Ok(())).unwrap();
    assert!(cfg.ai_auth.retired.is_empty());
    assert!(store.values.borrow().is_empty());
}
#[test]
fn failed_config_and_failed_rollback_leave_retryable_candidate() {
    use binding::*;
    let mut store = MockStore::default();
    let mut cfg = crate::config::AppConfig::default();
    rotate(
        &store,
        &mut cfg,
        Kind::Ai,
        Action::Replace("working".into()),
        |_| Ok(()),
    )
    .unwrap();
    let prior = cfg.clone();
    let disk = RefCell::new(prior.clone());
    store.fail_delete = true;
    assert!(rotate(
        &store,
        &mut cfg,
        Kind::Ai,
        Action::Replace("pending".into()),
        |next| {
            if next.ai_auth.slot != prior.ai_auth.slot {
                return Err("disk_full".into());
            }
            *disk.borrow_mut() = next.clone();
            Ok(())
        }
    )
    .is_err());
    let mut restarted = disk.into_inner();
    assert_eq!(restarted.ai_auth.retired.len(), 1);
    assert_eq!(
        resolve(&store, &restarted, Kind::Ai, None).unwrap(),
        "working"
    );
    store.fail_delete = false;
    rotate(
        &store,
        &mut restarted,
        Kind::Ai,
        Action::Cleanup,
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(store.values.borrow().len(), 1);
}
