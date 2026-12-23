use std::collections::{BTreeMap, BTreeSet};

use super::state::Snapshot;

/// A file on disk, as seen by the local scan.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LocalFile {
    pub mtime: u128,
    pub digest: String,
    pub size: u64,
}

/// A file on the server, as seen by PROPFIND.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RemoteFile {
    pub etag: String,
    pub digest: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    Upload(String),
    Download(String),
    /// Both sides changed: save remote as a conflict copy, then upload local.
    Conflict(String),
    DeleteRemote(String),
    DeleteLocal(String),
    /// Deleted on both sides: just drop the snapshot entry.
    Forget(String),
}

impl Action {
    pub fn path(&self) -> &str {
        match self {
            Action::Upload(p)
            | Action::Download(p)
            | Action::Conflict(p)
            | Action::DeleteRemote(p)
            | Action::DeleteLocal(p)
            | Action::Forget(p) => p,
        }
    }
}

/// Three-way diff: decide one action per path.
/// See the decision table in docs/superpowers/specs/2026-07-13-webdav-sync-design.md.
pub fn plan(
    local: &BTreeMap<String, LocalFile>,
    remote: &BTreeMap<String, RemoteFile>,
    snapshot: &Snapshot,
) -> Vec<Action> {
    let mut paths: BTreeSet<&String> = BTreeSet::new();
    paths.extend(local.keys());
    paths.extend(remote.keys());
    paths.extend(snapshot.keys());

    let mut actions = Vec::new();
    for path in paths {
        let l = local.get(path);
        let r = remote.get(path);
        let s = snapshot.get(path);

        if matches!((l,r),(Some(l),Some(r)) if l.digest==r.digest) {
            continue;
        }
        let local_changed = match (l, s) {
            (Some(l), Some(s)) => l.digest != s.digest,
            (Some(_), None) => true,
            _ => false,
        };
        let remote_changed = match (r, s) {
            (Some(r), Some(s)) => r.digest != s.digest,
            (Some(_), None) => true,
            _ => false,
        };

        let action = match (l.is_some(), r.is_some(), s.is_some()) {
            (true, true, _) => match (local_changed, remote_changed) {
                (true, true) => Some(Action::Conflict(path.clone())),
                (true, false) => Some(Action::Upload(path.clone())),
                (false, true) => Some(Action::Download(path.clone())),
                (false, false) => None,
            },
            // remote side deleted the file
            (true, false, true) => {
                if local_changed {
                    Some(Action::Upload(path.clone())) // local edits win over deletion
                } else {
                    Some(Action::DeleteLocal(path.clone()))
                }
            }
            (true, false, false) => Some(Action::Upload(path.clone())),
            // local side deleted the file
            (false, true, true) => {
                if remote_changed {
                    Some(Action::Download(path.clone())) // remote edits win over deletion
                } else {
                    Some(Action::DeleteRemote(path.clone()))
                }
            }
            (false, true, false) => Some(Action::Download(path.clone())),
            (false, false, true) => Some(Action::Forget(path.clone())),
            (false, false, false) => None,
        };
        if let Some(a) = action {
            actions.push(a);
        }
    }
    actions
}

use std::path::Path;

fn mtime_ns(meta: &std::fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

/// Walk the vault; skip hidden entries and leftover atomic-write .tmp files.
pub fn scan_local(root: &Path) -> Result<BTreeMap<String, LocalFile>, String> {
    let mut files = BTreeMap::new();
    let walker = walkdir::WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'));
    for entry in walker {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().is_symlink() {
            return Err("unsafe vault path".into());
        }
        if !entry.file_type().is_file() {
            continue;
        }
        if entry.file_name().to_string_lossy().ends_with(".tmp") {
            continue;
        }
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        let rel = entry
            .path()
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_str()
            .ok_or("invalid path")?
            .replace(std::path::MAIN_SEPARATOR, "/");
        if rel.contains(['\\', ':']) {
            return Err("invalid path".into());
        }
        files.insert(
            rel,
            LocalFile {
                mtime: mtime_ns(&meta),
                size: meta.len(),
                digest: version::current(entry.path())?.ok_or("note_conflict")?,
            },
        );
    }
    Ok(files)
}

/// All ancestor directories of a relative path, shallow → deep.
fn parent_dirs(rel: &str) -> Vec<String> {
    let segs: Vec<&str> = rel.split('/').collect();
    let mut dirs = Vec::new();
    let mut acc = String::new();
    for seg in &segs[..segs.len().saturating_sub(1)] {
        if !acc.is_empty() {
            acc.push('/');
        }
        acc.push_str(seg);
        dirs.push(acc.clone());
    }
    dirs
}

/// Save remote bytes as "name (conflict YYYY-MM-DD HHMM).ext" next to the
/// original; appends " 1", " 2", … when the name is taken. Returns the
/// vault-relative path of the copy.
fn write_conflict_copy(vault_root: &Path, rel: &str, bytes: &[u8]) -> Result<String, String> {
    let abs = local_path(vault_root, rel)?;
    let dir = abs.parent().unwrap_or(vault_root).to_path_buf();
    let stem = abs
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note")
        .to_string();
    let ext = abs.extension().and_then(|s| s.to_str()).map(String::from);
    let stamp = chrono::Local::now().format("%Y-%m-%d %H%M");
    let base = format!("{stem} (conflict {stamp})");
    let make = |suffix: &str| match &ext {
        Some(e) => dir.join(format!("{base}{suffix}.{e}")),
        None => dir.join(format!("{base}{suffix}")),
    };
    let mut candidate = make("");
    let mut i = 1;
    while candidate.exists() || candidate.is_symlink() {
        candidate = make(&format!(" {i}"));
        i += 1;
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    storage::commit(&candidate, bytes, None)?;
    Ok(candidate
        .strip_prefix(vault_root)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .replace('\\', "/"))
}

use serde::Serialize;
use tauri::Emitter;

use super::state::FileState;
use super::webdav::WebdavClient;

#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSummary {
    pub preview: Option<Preview>,
    pub paused: bool,
    pub skipped: Vec<String>,
    pub uploaded: u32,
    /// Vault-relative paths written locally (downloads + conflict copies).
    pub downloaded: Vec<String>,
    /// Vault-relative paths of conflict copies created.
    pub conflicts: Vec<String>,
    pub deleted_local: Vec<String>,
    pub deleted_remote: u32,
    /// Local deletions skipped by the empty-remote safety valve.
    pub skipped_deletes: u32,
}

/// Safety valve: when the server listing came back empty but we have synced
/// files before, "remote deleted everything" is far more likely a listing
/// failure (404 quirk, href/root mismatch) than an intentional wipe — and
/// executing it would erase the local vault. Keep everything else, drop the
/// local deletes.
fn strip_local_deletes_if_remote_vanished(
    actions: Vec<Action>,
    remote_empty: bool,
    snapshot_empty: bool,
) -> (Vec<Action>, u32) {
    if !remote_empty || snapshot_empty {
        return (actions, 0);
    }
    let mut skipped = 0;
    let kept = actions
        .into_iter()
        .filter(|a| {
            if matches!(a, Action::DeleteLocal(_)) {
                skipped += 1;
                false
            } else {
                true
            }
        })
        .collect();
    (kept, skipped)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProgressPayload {
    current: usize,
    total: usize,
    path: String,
}

use super::{
    safety::{self, Preview},
    state::{History, Target},
    webdav::strong,
};
use crate::{
    storage,
    vault::{checked_path, fs_ops::trash_file, version},
};

fn local_path(root: &Path, p: &str) -> Result<std::path::PathBuf, String> {
    checked_path(root, Path::new(p))
}

fn reviewed(
    summary: &mut SyncSummary,
    kind: &'static str,
    history: &History,
    paths: Vec<String>,
    versions: &impl Serialize,
    approval: Option<&str>,
) -> bool {
    let token = safety::token(&(kind, history, &paths, versions));
    if approval == Some(token.as_str()) {
        return true;
    }
    summary.preview = Some(Preview {
        kind,
        target: history.target.label(),
        paths,
        token,
    });
    false
}

pub async fn run_sync(
    app: Option<&tauri::AppHandle>,
    home: &Path,
    vault: &str,
    cfg: &crate::config::WebdavConfig,
    password: &str,
    manual: bool,
    approval: Option<String>,
) -> Result<SyncSummary, String> {
    let root = Path::new(vault)
        .canonicalize()
        .map_err(|_| "vault_unavailable")?;
    if !root.is_dir() {
        return Err("vault_unavailable".into());
    }
    let target = Target {
        vault: root.to_str().ok_or("invalid_vault")?.into(),
        url: crate::endpoint::base(cfg.url.as_deref().ok_or("invalid_endpoint")?)?,
        username: cfg.username.as_deref().unwrap_or_default().trim().into(),
        directory: crate::endpoint::directory(cfg.remote_dir.as_deref().unwrap_or("noty"))?,
    };
    let client = WebdavClient::new(&target.url, &target.directory, &target.username, password)?;
    let path = target.path(home);
    let mut history = History::load(&path, target)?;
    let mut summary = SyncSummary::default();
    if !history.initialized && !manual {
        summary.paused = true;
        return Ok(summary);
    }
    let scan_root = root.clone();
    let local = tokio::task::spawn_blocking(move || scan_local(&scan_root))
        .await
        .map_err(|_| "scan_failed")??;
    let mut created = false;
    let mut remote = match client.list_all().await {
        Err(e)
            if e == "missing_root"
                && !history.initialized
                && !path.exists()
                && !history.target.directory.is_empty() =>
        {
            client.check_base().await?;
            if !reviewed(
                &mut summary,
                "create",
                &history,
                local.keys().cloned().collect(),
                &local,
                approval.as_deref(),
            ) {
                return Ok(summary);
            }
            client.ensure_root().await?;
            created = true;
            client.list_all().await?
        }
        other => other?,
    };
    // Reuse verified bytes only for a matching *strong* remote validator.
    for (p, r) in &mut remote {
        local_path(&root, p)?;
        r.digest = match history.files.get(p) {
            Some(s) if strong(&r.etag) && s.etag == r.etag => s.digest.clone(),
            _ => version::digest(&client.get(p, &r.etag).await?),
        };
    }
    let empty = Snapshot::new();
    let baseline = if history.initialized {
        &history.files
    } else {
        &empty
    };
    let actions = plan(&local, &remote, baseline);
    let (mut actions, skipped) =
        strip_local_deletes_if_remote_vanished(actions, remote.is_empty(), baseline.is_empty());
    summary.skipped_deletes = skipped;
    let local_deletes = actions
        .iter()
        .filter(|a| matches!(a, Action::DeleteLocal(_)))
        .count();
    let remote_deletes = actions
        .iter()
        .filter(|a| matches!(a, Action::DeleteRemote(_)))
        .count();
    let bulk =
        history.deletion_hold || safety::bulk(local_deletes.max(remote_deletes), baseline.len());
    actions.retain(|a| {
        let skip = matches!(a, Action::DeleteRemote(_)) && local.is_empty()
            || (!manual && bulk && matches!(a, Action::DeleteLocal(_) | Action::DeleteRemote(_)));
        if skip {
            summary.skipped_deletes += 1;
        }
        !skip
    });
    let init = !history.initialized;
    let needs_review = init && !actions.is_empty()
        || (manual
            && bulk
            && actions
                .iter()
                .any(|a| matches!(a, Action::DeleteLocal(_) | Action::DeleteRemote(_))));
    if needs_review {
        let kind = if init { "initialize" } else { "delete" };
        let paths = actions
            .iter()
            .map(|a| match a {
                Action::Upload(p) => format!("↑ {p}"),
                Action::Download(p) => format!("↓ {p}"),
                Action::Conflict(p) => format!("⇄ {p}"),
                Action::DeleteLocal(p) => format!("− ↓ {p}"),
                Action::DeleteRemote(p) => format!("− ↑ {p}"),
                Action::Forget(p) => format!("· {p}"),
            })
            .collect();
        if !reviewed(
            &mut summary,
            kind,
            &history,
            paths,
            &(&local, &remote),
            approval.as_deref(),
        ) {
            return Ok(summary);
        }
    } else if approval.is_some() && !created {
        return Err("plan_changed".into());
    }
    // Verify every inferred remote deletion before mutating either side.
    for a in &actions {
        if let Action::DeleteLocal(p) = a {
            if !client.missing(p).await? {
                return Err("incomplete_listing".into());
            }
        }
    }
    // Other downloads or uploads can make an empty side non-empty or grow
    // the denominator. Never let that silently release a deletion guard.
    if summary.skipped_deletes > 0 || bulk {
        history.deletion_hold = true;
        history.save(&path)?;
    }
    if init {
        history.files.clear();
    }
    for (p, r) in &remote {
        if local.get(p).is_some_and(|l| l.digest == r.digest) {
            history.files.insert(
                p.clone(),
                FileState {
                    digest: r.digest.clone(),
                    etag: r.etag.clone(),
                },
            );
        }
    }
    let mut dirs = BTreeSet::new();
    for (i, action) in actions.iter().enumerate() {
        let p = action.path();
        if let Some(app) = app {
            let _ = app.emit(
                "sync://progress",
                ProgressPayload {
                    current: i + 1,
                    total: actions.len(),
                    path: p.into(),
                },
            );
        }
        let ctx = Step {
            root: &root,
            client: &client,
            p,
            local: local.get(p),
            remote: remote.get(p),
            snapshot: &path,
        };
        match ctx
            .execute(action, &mut history, &mut dirs, &mut summary)
            .await
        {
            Ok(Some(state)) => {
                history.files.insert(p.into(), state);
            }
            Ok(None) => {
                history.files.remove(p);
            }
            Err(e) if matches!(e.as_str(), "weak_etag" | "note_conflict" | "remote_changed") => {
                summary.skipped.push(p.into());
                continue;
            }
            Err(e) => return Err(e),
        }
        history.save(&path)?;
    }
    if summary.skipped.is_empty() {
        history.initialized = true;
        if manual && summary.skipped_deletes == 0 {
            history.deletion_hold = false;
        }
    }
    history.save(&path)?;
    Ok(summary)
}

struct Step<'a> {
    root: &'a Path,
    client: &'a WebdavClient,
    p: &'a str,
    local: Option<&'a LocalFile>,
    remote: Option<&'a RemoteFile>,
    snapshot: &'a Path,
}
impl Step<'_> {
    fn check(&self) -> Result<std::path::PathBuf, String> {
        let path = local_path(self.root, self.p)?;
        version::check(&path, self.local.map(|l| l.digest.as_str()))?;
        Ok(path)
    }
    async fn fetch(&self, r: &RemoteFile) -> Result<Vec<u8>, String> {
        let bytes = self.client.get(self.p, &r.etag).await?;
        if version::digest(&bytes) != r.digest {
            return Err("remote_changed".into());
        }
        Ok(bytes)
    }
    async fn execute(
        &self,
        a: &Action,
        h: &mut History,
        dirs: &mut BTreeSet<String>,
        summary: &mut SyncSummary,
    ) -> Result<Option<FileState>, String> {
        let p = self.p;
        match a {
            Action::Upload(_) | Action::Conflict(_) => {
                let l = self.local.ok_or("note_conflict")?;
                let mut pending = None;
                if matches!(a, Action::Conflict(_)) {
                    let r = self.remote.ok_or("remote_changed")?;
                    let bytes = self.fetch(r).await?;
                    let key = safety::token(&(p, &l.digest, &r.digest));
                    let _guard = storage::writer()?;
                    self.check()?;
                    let copy = if let Some(copy) = h.pending.get(&key) {
                        version::check(&local_path(self.root, copy)?, Some(&r.digest))?;
                        copy.clone()
                    } else {
                        let copy = write_conflict_copy(self.root, p, &bytes)?;
                        version::check(&local_path(self.root, &copy)?, Some(&r.digest))?;
                        h.pending.insert(key.clone(), copy.clone());
                        h.save(self.snapshot)?;
                        copy
                    };
                    pending = Some(key);
                    summary.downloaded.push(copy.clone());
                    summary.conflicts.push(copy);
                }
                let previous = self.remote.map(|r| r.etag.as_str());
                if previous.is_some_and(|tag| !strong(tag)) {
                    return Err("weak_etag".into());
                }
                for dir in parent_dirs(p) {
                    if dirs.insert(dir.clone()) {
                        self.client.mkcol(&dir).await?;
                    }
                }
                let bytes =
                    std::fs::read(local_path(self.root, p)?).map_err(|_| "note_conflict")?;
                if version::digest(&bytes) != l.digest {
                    return Err("note_conflict".into());
                }
                let etag = self.client.put(p, bytes, previous).await?;
                if let Some(key) = pending {
                    h.pending.remove(&key);
                }
                summary.uploaded += 1;
                Ok(Some(FileState {
                    etag,
                    digest: l.digest.clone(),
                }))
            }
            Action::Download(_) => {
                let r = self.remote.ok_or("remote_changed")?;
                let bytes = self.fetch(r).await?;
                let _guard = storage::writer()?;
                let path = self.check()?;
                std::fs::create_dir_all(path.parent().ok_or("invalid path")?)
                    .map_err(|e| e.to_string())?;
                storage::commit(&path, &bytes, self.local.map(|l| l.digest.as_str()))?;
                summary.downloaded.push(p.into());
                Ok(Some(FileState {
                    etag: r.etag.clone(),
                    digest: r.digest.clone(),
                }))
            }
            Action::DeleteRemote(_) => {
                self.check()?;
                self.client
                    .delete(p, &self.remote.ok_or("remote_changed")?.etag)
                    .await?;
                summary.deleted_remote += 1;
                Ok(None)
            }
            Action::DeleteLocal(_) => {
                if !self.client.missing(p).await? {
                    return Err("remote_changed".into());
                }
                let _guard = storage::writer()?;
                trash_file(self.root, &self.check()?)?;
                summary.deleted_local.push(p.into());
                Ok(None)
            }
            Action::Forget(_) => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn lf(mtime: i64, size: u64) -> LocalFile {
        LocalFile {
            mtime: mtime as u128,
            size,
            digest: format!("{mtime}:{size}"),
        }
    }
    fn rf(etag: &str) -> RemoteFile {
        RemoteFile {
            etag: etag.into(),
            size: 0,
            digest: if etag == "e1" {
                "10:1".into()
            } else {
                "remote".into()
            },
        }
    }
    fn st(etag: &str, mtime: i64, size: u64) -> crate::sync::state::FileState {
        crate::sync::state::FileState {
            etag: etag.into(),
            digest: format!("{mtime}:{size}"),
        }
    }

    /// Build maps from a single optional entry each, keyed "a.md".
    fn run(
        l: Option<LocalFile>,
        r: Option<RemoteFile>,
        s: Option<crate::sync::state::FileState>,
    ) -> Vec<Action> {
        let key = "a.md".to_string();
        let local: BTreeMap<_, _> = l.map(|v| (key.clone(), v)).into_iter().collect();
        let remote: BTreeMap<_, _> = r.map(|v| (key.clone(), v)).into_iter().collect();
        let snap: crate::sync::state::Snapshot = s.map(|v| (key.clone(), v)).into_iter().collect();
        plan(&local, &remote, &snap)
    }

    #[test]
    fn local_new_uploads() {
        assert_eq!(
            run(Some(lf(10, 1)), None, None),
            vec![Action::Upload("a.md".into())]
        );
    }

    #[test]
    fn remote_new_downloads() {
        assert_eq!(
            run(None, Some(rf("e1")), None),
            vec![Action::Download("a.md".into())]
        );
    }

    #[test]
    fn both_new_conflicts() {
        assert_eq!(
            run(Some(lf(10, 1)), Some(rf("e2")), None),
            vec![Action::Conflict("a.md".into())]
        );
    }

    #[test]
    fn local_modified_uploads() {
        assert_eq!(
            run(Some(lf(20, 1)), Some(rf("e1")), Some(st("e1", 10, 1))),
            vec![Action::Upload("a.md".into())]
        );
    }

    #[test]
    fn remote_modified_downloads() {
        assert_eq!(
            run(Some(lf(10, 1)), Some(rf("e2")), Some(st("e1", 10, 1))),
            vec![Action::Download("a.md".into())]
        );
    }

    #[test]
    fn both_modified_conflicts() {
        assert_eq!(
            run(Some(lf(20, 2)), Some(rf("e2")), Some(st("e1", 10, 1))),
            vec![Action::Conflict("a.md".into())]
        );
    }

    #[test]
    fn local_deleted_remote_unchanged_deletes_remote() {
        assert_eq!(
            run(None, Some(rf("e1")), Some(st("e1", 10, 1))),
            vec![Action::DeleteRemote("a.md".into())]
        );
    }

    #[test]
    fn remote_deleted_local_unchanged_deletes_local() {
        assert_eq!(
            run(Some(lf(10, 1)), None, Some(st("e1", 10, 1))),
            vec![Action::DeleteLocal("a.md".into())]
        );
    }

    #[test]
    fn local_deleted_remote_modified_downloads() {
        assert_eq!(
            run(None, Some(rf("e2")), Some(st("e1", 10, 1))),
            vec![Action::Download("a.md".into())]
        );
    }

    #[test]
    fn local_modified_remote_deleted_uploads() {
        assert_eq!(
            run(Some(lf(20, 1)), None, Some(st("e1", 10, 1))),
            vec![Action::Upload("a.md".into())]
        );
    }

    #[test]
    fn both_deleted_forgets_snapshot_entry() {
        assert_eq!(
            run(None, None, Some(st("e1", 10, 1))),
            vec![Action::Forget("a.md".into())]
        );
    }

    #[test]
    fn unchanged_does_nothing() {
        assert_eq!(
            run(Some(lf(10, 1)), Some(rf("e1")), Some(st("e1", 10, 1))),
            vec![]
        );
    }

    #[test]
    fn size_change_counts_as_local_modification() {
        assert_eq!(
            run(Some(lf(10, 99)), Some(rf("e1")), Some(st("e1", 10, 1))),
            vec![Action::Upload("a.md".into())]
        );
    }

    #[test]
    fn empty_remote_with_history_skips_local_deletes() {
        let actions = vec![
            Action::DeleteLocal("a.md".into()),
            Action::Upload("b.md".into()),
            Action::DeleteLocal("c.md".into()),
        ];
        let (kept, skipped) = strip_local_deletes_if_remote_vanished(actions, true, false);
        assert_eq!(kept, vec![Action::Upload("b.md".into())]);
        assert_eq!(skipped, 2);
    }

    #[test]
    fn delete_guard_inactive_when_remote_has_files_or_on_first_sync() {
        let actions = vec![
            Action::DeleteLocal("a.md".into()),
            Action::Upload("b.md".into()),
        ];
        // remote has files → deletes are legitimate
        let (kept, skipped) = strip_local_deletes_if_remote_vanished(actions.clone(), false, false);
        assert_eq!(kept, actions);
        assert_eq!(skipped, 0);
        // first sync (empty snapshot) → nothing to protect
        let (kept, skipped) = strip_local_deletes_if_remote_vanished(actions.clone(), true, true);
        assert_eq!(kept, actions);
        assert_eq!(skipped, 0);
    }

    #[test]
    fn scan_local_skips_hidden_and_tmp_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join("a.md"), "hello").unwrap();
        std::fs::write(root.join("sub/b.md"), "world!").unwrap();
        std::fs::write(root.join(".hidden.md"), "x").unwrap();
        std::fs::write(root.join(".git/config"), "x").unwrap();
        std::fs::write(root.join("a.md.tmp"), "x").unwrap();

        let files = scan_local(root).unwrap();
        let keys: Vec<&String> = files.keys().collect();
        assert_eq!(keys, vec!["a.md", "sub/b.md"]);
        assert_eq!(files["a.md"].size, 5);
        assert!(files["a.md"].mtime > 0);
    }

    #[test]
    fn parent_dirs_lists_every_ancestor() {
        assert_eq!(parent_dirs("a.md"), Vec::<String>::new());
        assert_eq!(
            parent_dirs("x/y/z.md"),
            vec!["x".to_string(), "x/y".to_string()]
        );
    }

    #[test]
    fn conflict_copy_gets_stamped_name_and_dedupes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("sub")).unwrap();
        let first = write_conflict_copy(root, "sub/note.md", b"remote").unwrap();
        assert!(first.starts_with("sub/note (conflict "));
        assert!(first.ends_with(".md"));
        assert_eq!(std::fs::read(root.join(&first)).unwrap(), b"remote");
        // second copy in the same minute must not overwrite the first
        let second = write_conflict_copy(root, "sub/note.md", b"remote2").unwrap();
        assert_ne!(first, second);
    }
}
#[cfg(test)]
mod safety_tests {
    use super::*;
    #[test]
    fn thresholds_and_approval_scope() {
        use super::super::safety::*;
        assert!(!bulk(9, 100));
        assert!(bulk(10, 100));
        assert!(bulk(2, 8));
        assert!(!bulk(1, 4));
        let id = |s: &str| token(&("/v", s, "a.md"));
        assert_ne!(id("old"), id("new"));
    }
    #[test]
    fn same_time_same_size_is_not_the_same_revision() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("a.md");
        std::fs::write(&path, "old").unwrap();
        let before = scan_local(d.path()).unwrap();
        let time = path.metadata().unwrap().modified().unwrap();
        std::fs::write(&path, "new").unwrap();
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(time)
            .unwrap();
        assert_ne!(
            before["a.md"].digest,
            scan_local(d.path()).unwrap()["a.md"].digest
        );
    }
}
