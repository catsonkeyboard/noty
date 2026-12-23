//! Each session has its own worker, native subscription, and immutable search snapshots.
use super::search::{roots, visible, Changes, Patch, SearchHit, SearchIndex};
use notify::{
    event::{ModifyKind, RenameMode},
    Event, EventKind, RecursiveMode, Watcher,
};
use serde::Serialize;
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::watch;

const STALE: &str = "session_closed";
const QUIET: Duration = Duration::from_millis(200);
const MAX_BATCH: Duration = Duration::from_secs(1);
type Snapshot = Option<Result<Arc<SearchIndex>, String>>;
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct Update {
    session: String,
    paths: Vec<PathBuf>,
    touched: Vec<PathBuf>,
    removed: Vec<PathBuf>,
    renames: Vec<(PathBuf, PathBuf)>,
    structure: bool,
    rescan: bool,
    degraded: bool,
}

enum Signal {
    Event(Event),
    Refresh,
    Stop,
}
#[derive(Clone)]
struct Inbox {
    tx: mpsc::SyncSender<Signal>,
    overflow: Arc<AtomicBool>,
}
impl Inbox {
    fn send(&self, signal: Signal) {
        if let Err(mpsc::TrySendError::Full(_)) = self.tx.try_send(signal) {
            self.overflow.store(true, Ordering::Release);
        }
    }
}
struct Session {
    id: String,
    vault: String,
    inbox: Inbox,
    stop: Arc<AtomicBool>,
    index: watch::Receiver<Snapshot>,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        self.inbox.send(Signal::Stop);
    }
}
#[derive(Default)]
pub struct ActiveVault(Mutex<Option<Session>>);

#[derive(Default)]
struct Batch {
    paths: BTreeSet<PathBuf>,
    renames: Vec<(PathBuf, PathBuf)>,
    full: bool,
}
impl Batch {
    fn push(&mut self, signal: Signal, root: &Path) {
        let Signal::Event(e) = signal else {
            self.full = true;
            return;
        };
        if self.full {
            return;
        }
        if e.need_rescan() || e.paths.is_empty() || self.paths.len() + e.paths.len() > 512 {
            self.full = true;
            return;
        }
        if matches!(
            e.kind,
            EventKind::Modify(ModifyKind::Name(RenameMode::Both))
        ) && e.paths.len() == 2
            && e.paths.iter().all(|p| visible(root, p))
        {
            self.renames.push((e.paths[0].clone(), e.paths[1].clone()));
        }
        for p in e.paths {
            if p == root || !p.starts_with(root) {
                self.full = true;
                return;
            }
            if visible(root, &p) {
                self.paths.insert(p);
            }
        }
    }
}

fn run(
    root: &Path,
    id: &str,
    inbox: Inbox,
    rx: mpsc::Receiver<Signal>,
    stop: &AtomicBool,
    tx: watch::Sender<Snapshot>,
    emit: impl Fn(Update),
) {
    let events = inbox.clone();
    let mut native = notify::RecommendedWatcher::new(
        move |event: notify::Result<Event>| match event {
            Ok(e) if !matches!(e.kind, EventKind::Access(_)) => events.send(Signal::Event(e)),
            Err(_) => events.send(Signal::Refresh),
            _ => {}
        },
        notify::Config::default().with_follow_symlinks(false),
    )
    .ok();
    if native
        .as_mut()
        .is_some_and(|w| w.watch(root, RecursiveMode::Recursive).is_err())
    {
        native = None;
    }
    let stopped = || stop.load(Ordering::Acquire);
    let mut initial = true;
    let mut retry = BTreeSet::new();
    let mut next_check = Instant::now();
    let mut retry_at = Instant::now();
    let mut batch = Batch {
        full: true,
        ..Default::default()
    };
    while !stopped() {
        if !initial {
            let deadline = if retry.is_empty() {
                next_check
            } else {
                next_check.min(retry_at)
            };
            let delay = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(delay) {
                Ok(Signal::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
                Err(_) => {}
                Ok(first) => {
                    batch.push(first, root);
                    let deadline = Instant::now() + MAX_BATCH;
                    while !stopped() && Instant::now() < deadline {
                        match rx.recv_timeout(
                            QUIET.min(deadline.saturating_duration_since(Instant::now())),
                        ) {
                            Ok(Signal::Stop) => return,
                            Ok(next) => batch.push(next, root),
                            Err(_) => break,
                        }
                    }
                }
            }
        }
        if stopped() {
            break;
        }
        let now = Instant::now();
        let was_failed = !retry.is_empty();
        if was_failed && now >= retry_at {
            batch.paths.append(&mut retry);
        }
        let full = batch.full
            || batch.paths.contains(root)
            || now >= next_check
            || inbox.overflow.swap(false, Ordering::AcqRel);
        let paths = if full {
            retry.clear();
            next_check = now + Duration::from_secs(if native.is_none() { 15 } else { 300 });
            vec![root.to_owned()]
        } else {
            roots(std::mem::take(&mut batch.paths))
        };
        let mut patches = vec![];
        for path in &paths {
            if stopped() {
                return;
            }
            retry.retain(|p: &PathBuf| !p.starts_with(path));
            match Patch::scan(root, path, stopped) {
                Ok(patch) => {
                    retry.extend(patch.failed.iter().cloned());
                    patches.push(patch);
                }
                Err(_) => {
                    retry.insert(path.clone());
                }
            }
        }
        if stopped() {
            break;
        }
        if !retry.is_empty() && (!was_failed || now >= retry_at) {
            retry_at = Instant::now() + Duration::from_secs(15);
        }
        let mut changes = Changes::default();
        if !patches.is_empty() {
            tx.send_modify(|slot| {
                if !matches!(slot, Some(Ok(_))) {
                    *slot = Some(Ok(Arc::new(SearchIndex::default())));
                }
                if let Some(Ok(index)) = slot {
                    for patch in patches {
                        Arc::make_mut(index).apply(patch, &mut changes);
                    }
                }
            });
        } else if initial {
            tx.send_replace(Some(Err("scan_failed".into())));
        }
        // An event may restore the indexed version after our editor saved an
        // intermediate one. Active-note validation is independent of index diffs.
        let big = initial || changes.paths.len() + changes.removed.len() > 512 || paths.len() > 512;
        if full || !paths.is_empty() {
            let renames = if big || full {
                vec![]
            } else {
                batch
                    .renames
                    .into_iter()
                    .filter(|(from, to)| changes.reliable_move(from, to))
                    .collect()
            };
            if big {
                changes.paths.clear();
                changes.removed.clear();
            }
            emit(Update {
                session: id.into(),
                paths: changes.paths,
                touched: if full || big { vec![] } else { paths },
                removed: changes.removed,
                renames,
                structure: changes.structure,
                rescan: big || full,
                degraded: native.is_none() || !retry.is_empty(),
            });
        }
        initial = false;
        batch = Batch::default();
    }
}

fn start(
    root: PathBuf,
    vault: String,
    id: String,
    emit: impl Fn(Update) + Send + 'static,
) -> Result<Session, String> {
    let (tx, rx) = mpsc::sync_channel(512);
    let inbox = Inbox {
        tx,
        overflow: Arc::new(AtomicBool::new(false)),
    };
    let stop = Arc::new(AtomicBool::new(false));
    let (sender, index) = watch::channel(None);
    let session = Session {
        id: id.clone(),
        vault,
        inbox: inbox.clone(),
        stop: stop.clone(),
        index,
    };
    std::thread::Builder::new()
        .name("vault-index".into())
        .spawn(move || run(&root, &id, inbox, rx, &stop, sender, emit))
        .map_err(|_| "watch_failed")?;
    Ok(session)
}

#[tauri::command]
pub fn watch_vault(
    app: AppHandle,
    state: State<'_, ActiveVault>,
    vault: String,
    session: String,
) -> Result<(), String> {
    let mut active = state.0.lock().map_err(|_| STALE)?;
    if crate::config::load_config(app.clone())?
        .vault_path
        .as_deref()
        != Some(&vault)
    {
        return Err(STALE.into());
    }
    let root = Path::new(&vault)
        .canonicalize()
        .map_err(|_| "vault_unavailable")?;
    *active = Some(start(root, vault, session, move |event| {
        let _ = app.emit("vault://changes", event);
    })?);
    Ok(())
}
#[tauri::command]
pub fn refresh_vault(state: State<'_, ActiveVault>, session: String) {
    if let Ok(active) = state.0.lock() {
        if let Some(s) = active.as_ref().filter(|s| s.id == session) {
            s.inbox.send(Signal::Refresh);
        }
    }
}
#[tauri::command]
pub fn unwatch_vault(state: State<'_, ActiveVault>, session: String) {
    if let Ok(mut active) = state.0.lock() {
        if active.as_ref().is_some_and(|s| s.id == session) {
            *active = None;
        }
    }
}
#[tauri::command]
pub async fn search_vault(
    vault: String,
    query: String,
    state: State<'_, ActiveVault>,
) -> Result<Vec<SearchHit>, String> {
    let mut rx = state
        .0
        .lock()
        .map_err(|_| STALE)?
        .as_ref()
        .filter(|s| s.vault == vault)
        .ok_or(STALE)?
        .index
        .clone();
    let index = rx
        .wait_for(Option::is_some)
        .await
        .map_err(|_| STALE)?
        .clone()
        .ok_or(STALE)??;
    tokio::task::spawn_blocking(move || index.search(&query))
        .await
        .map_err(|_| "search_failed".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_replace_and_manual_reconcile() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().canonicalize().unwrap();
        let p = root.join("a.md");
        std::fs::write(&p, "before").unwrap();
        let (tx, rx) = mpsc::channel();
        let session = start(root.clone(), "vault".into(), "id".into(), move |u| {
            let _ = tx.send(u);
        })
        .unwrap();
        let next = || rx.recv_timeout(Duration::from_secs(8)).unwrap();
        let initial = next();
        assert!(initial.rescan);
        let tmp = root.join(".staging.tmp");
        std::fs::write(&tmp, "new").unwrap();
        std::fs::rename(tmp, &p).unwrap();
        if initial.degraded {
            session.inbox.send(Signal::Refresh);
        }
        let changed = next();
        assert!(!changed.structure);
        assert_eq!(changed.paths, vec![p.clone()]);
        assert_eq!(
            session
                .index
                .borrow()
                .as_ref()
                .unwrap()
                .as_ref()
                .unwrap()
                .search("new")
                .len(),
            1
        );
        std::fs::remove_file(&p).unwrap();
        session.inbox.send(Signal::Refresh);
        let removed = next();
        assert!(removed.structure);
        assert_eq!(removed.removed, vec![p]);
    }
}

#[cfg(test)]
#[test]
fn explicit_refresh_rechecks_an_unchanged_index() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().canonicalize().unwrap();
    let p = root.join("a.md");
    std::fs::write(&p, "original").unwrap();
    let (tx, rx) = mpsc::channel();
    let session = start(root, "vault".into(), "test".into(), move |e| {
        let _ = tx.send(e);
    })
    .unwrap();
    assert!(rx.recv_timeout(Duration::from_secs(3)).unwrap().rescan);
    session.inbox.send(Signal::Refresh);
    let check = rx
        .recv_timeout(Duration::from_secs(2))
        .expect("external V2 -> V1 restoration still requires an editor check");
    assert!(check.rescan);
    assert!(!check.structure);
}
#[cfg(test)]
#[test]
fn never_follow_rename_to_backup() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().canonicalize().unwrap();
    let p = root.join("a.md");
    let backup = root.join("a.bak");
    std::fs::write(&p, "original").unwrap();
    let (tx, rx) = mpsc::channel();
    let session = start(root, "vault".into(), "test".into(), move |e| {
        let _ = tx.send(e);
    })
    .unwrap();
    rx.recv_timeout(Duration::from_secs(3)).unwrap();
    std::fs::rename(&p, &backup).unwrap();
    let rename = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
        .add_path(p.clone())
        .add_path(backup);
    session.inbox.send(Signal::Event(rename));
    let changed = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(changed.removed, vec![p]);
    assert!(changed.renames.is_empty());
}
