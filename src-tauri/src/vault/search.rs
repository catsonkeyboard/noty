use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};
use walkdir::WalkDir;

const MAX_HITS: usize = 200;
const SNIPPET_LEN: usize = 200;
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct SearchHit {
    pub path: String,
    pub line_number: usize,
    pub snippet: String,
}

struct Document {
    version: String,
    name: String,
    folded_name: String,
    body: String,
    folded: String,
}
// Directories also participate in structural diffs, including empty ones.
type Nodes = BTreeMap<PathBuf, Option<Arc<Document>>>;
#[derive(Default, Clone)]
pub struct SearchIndex {
    nodes: Nodes,
}
#[derive(Default, Debug)]
pub struct Changes {
    pub paths: Vec<PathBuf>,
    pub removed: Vec<PathBuf>,
    pub structure: bool,
    // Validate rename pairs against the resulting index, not just filesystem existence.
    added: BTreeMap<PathBuf, bool>,
    deleted: BTreeMap<PathBuf, bool>,
}

impl Changes {
    pub fn reliable_move(&self, from: &Path, to: &Path) -> bool {
        matches!((self.deleted.get(from), self.added.get(to)), (Some(a),Some(b)) if a==b)
    }
}

pub fn visible(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root).is_ok_and(|rel| {
        rel.components().all(|c| match c {
            std::path::Component::Normal(n) => !n.to_string_lossy().starts_with('.'),
            _ => false,
        })
    })
}

/// Only the background writer reads disk. A scan builds a replacement for the
/// specified subtree before publishing, never evicting files on IO failure.
pub struct Patch {
    pub failed: BTreeSet<PathBuf>,
    path: PathBuf,
    nodes: Nodes,
}
impl Patch {
    pub fn scan(root: &Path, path: &Path, stopped: impl Fn() -> bool) -> Result<Self, String> {
        Self::scan_with(root, path, stopped, |p| fs::read(p))
    }
    fn scan_with(
        root: &Path,
        path: &Path,
        stopped: impl Fn() -> bool,
        read: impl Fn(&Path) -> std::io::Result<Vec<u8>>,
    ) -> Result<Self, String> {
        let mut patch = Self {
            failed: BTreeSet::new(),
            path: path.to_owned(),
            nodes: Nodes::new(),
        };
        if !visible(root, path) {
            return Err("invalid_path".into());
        }
        if path != root {
            let rel = path.strip_prefix(root).map_err(|_| "invalid_path")?;
            if let Some(parent) = rel.parent() {
                super::checked_path(root, parent)?;
            }
        }
        match path.symlink_metadata() {
            Err(e) if path != root && e.kind() == std::io::ErrorKind::NotFound => return Ok(patch),
            Ok(m) if m.is_symlink() && path != root => return Ok(patch),
            Ok(m) if path != root || m.is_dir() => {}
            _ => return Err("vault_unavailable".into()),
        }
        for item in WalkDir::new(path)
            .follow_root_links(false)
            .into_iter()
            .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'))
        {
            if stopped() {
                return Err("session_closed".into());
            }
            let e = match item {
                Ok(e) => e,
                Err(err) => {
                    patch.failed.insert(err.path().unwrap_or(path).to_owned());
                    continue;
                }
            };
            let p = e.path();
            if e.file_type().is_dir() {
                patch.nodes.insert(p.to_owned(), None);
                continue;
            }
            if !e.file_type().is_file() || p.extension().is_none_or(|x| x != "md") {
                continue;
            }
            let Ok(bytes) = read(p) else {
                patch.failed.insert(p.to_owned());
                continue;
            };
            let version = super::version::digest(&bytes);
            let name = e.file_name().to_string_lossy().into_owned();
            let body = String::from_utf8_lossy(&bytes).into_owned();
            let doc = Document {
                version,
                folded_name: name.to_lowercase(),
                name,
                folded: body.to_lowercase(),
                body,
            };
            patch.nodes.insert(p.to_owned(), Some(Arc::new(doc)));
        }
        Ok(patch)
    }
}
impl SearchIndex {
    pub fn apply(&mut self, patch: Patch, out: &mut Changes) {
        let stale = self
            .nodes
            .range(patch.path.clone()..)
            .take_while(|(p, _)| p.starts_with(&patch.path))
            .filter(|(p, _)| {
                !patch.nodes.contains_key(*p) && !p.ancestors().any(|a| patch.failed.contains(a))
            })
            .map(|(p, _)| p.clone())
            .collect::<Vec<_>>();
        for path in stale {
            let old = self.nodes.remove(&path).expect("existing entry");
            out.deleted.insert(path.clone(), old.is_some());
            out.structure = true;
            out.removed.push(path);
        }
        for (p, node) in patch.nodes {
            match (self.nodes.get(&p), &node) {
                (Some(None), None) => continue,
                (Some(Some(old)), Some(new)) if old.version == new.version => continue,
                (Some(Some(_)), Some(_)) => {}
                (None, _) => {
                    out.structure = true;
                    out.added.insert(p.clone(), node.is_some());
                }
                _ => out.structure = true,
            }
            if node.is_some() {
                out.paths.push(p.clone());
            }
            self.nodes.insert(p, node);
        }
    }

    pub fn search(&self, query: &str) -> Vec<SearchHit> {
        let needle = query.trim().to_lowercase();
        let mut hits = Vec::new();
        if needle.is_empty() {
            return hits;
        }
        let docs = || {
            self.nodes
                .iter()
                .filter_map(|(path, node)| node.as_ref().map(|doc| (path, doc)))
        };
        // Two ordered passes avoid truncating better filename hits out of the result.
        for (path, doc) in docs() {
            if doc.folded_name.contains(&needle) {
                hits.push(SearchHit {
                    path: path.to_string_lossy().into(),
                    line_number: 0,
                    snippet: doc.name.clone(),
                });
                if hits.len() == MAX_HITS {
                    return hits;
                }
            }
        }
        for (path, doc) in docs() {
            if !doc.folded.contains(&needle) {
                continue;
            }
            for (i, (line, folded)) in doc.body.lines().zip(doc.folded.lines()).enumerate() {
                if folded.contains(&needle) {
                    hits.push(SearchHit {
                        path: path.to_string_lossy().into(),
                        line_number: i + 1,
                        snippet: truncate_around(line.trim(), &needle),
                    });
                    if hits.len() == MAX_HITS {
                        return hits;
                    }
                }
            }
        }
        hits
    }
}

/// Parent directory notifications subsume descendants within the same batch.
pub fn roots(paths: BTreeSet<PathBuf>) -> Vec<PathBuf> {
    let mut result = Vec::<PathBuf>::new();
    for p in paths {
        if result.last().is_none_or(|parent| !p.starts_with(parent)) {
            result.push(p);
        }
    }
    result
}
/// Keep the snippet short while making sure the match stays visible.
/// `to_lowercase` can change lengths (Turkish "İ" → two chars), so byte or
/// char offsets from the lowered line never slice the original directly.
/// Instead we build a map from lowered char positions back to original
/// char positions, then slice the original by chars.
fn truncate_around(line: &str, needle: &str) -> String {
    if line.chars().count() <= SNIPPET_LEN {
        return line.to_string();
    }
    let lowered = line.to_lowercase();
    let needle_lower: Vec<char> = needle.to_lowercase().chars().collect();

    // map[i] = index (in chars of `line`) of the original char that produced
    // the i-th char of `lowered`
    let mut map = Vec::with_capacity(lowered.chars().count());
    for (i, c) in line.chars().enumerate() {
        for _ in 0..c.to_lowercase().count() {
            map.push(i);
        }
    }

    let lowered_chars: Vec<char> = lowered.chars().collect();
    let hit = lowered_chars
        .windows(needle_lower.len())
        .position(|w| w == needle_lower)
        .unwrap_or(0);
    let orig_pos = map.get(hit).copied().unwrap_or(0);
    let start = orig_pos.saturating_sub(SNIPPET_LEN / 4);
    let taken: String = line.chars().skip(start).take(SNIPPET_LEN).collect();
    if start > 0 {
        format!("…{taken}")
    } else {
        taken
    }
}

#[cfg(test)]
fn build(root: &Path) -> SearchIndex {
    let mut index = SearchIndex::default();
    index.apply(
        Patch::scan(root, root, || false).unwrap(),
        &mut Changes::default(),
    );
    index
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_matches_across_subfolders() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("sub");
        fs::create_dir(&sub).unwrap();
        fs::write(dir.path().join("a.md"), "hello world\nsecond line").unwrap();
        fs::write(sub.join("b.md"), "nothing\nHELLO again").unwrap();
        fs::write(sub.join("c.txt"), "hello but not markdown").unwrap();

        let index = build(dir.path());
        let hits = index.search("hello");
        assert_eq!(hits.len(), 2);
        assert!(hits.iter().all(|h| h.path.ends_with(".md")));
        // case-insensitive match found in sub/b.md line 2
        assert!(hits.iter().any(|h| h.line_number == 2));
    }

    #[test]
    fn empty_query_returns_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let index = build(dir.path());
        let hits = index.search("  ");
        assert!(hits.is_empty());
    }

    #[test]
    fn incremental_index_detects_changes_and_deletions() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("doc.md");
        fs::write(&file, "first version").unwrap();

        let mut index = build(dir.path());
        let hits1 = index.search("version");
        assert_eq!(hits1.len(), 1);
        assert_eq!(hits1[0].snippet, "first version");

        // update file content
        // sleep a tiny bit if needed or modify content to change size
        fs::write(&file, "second version updated").unwrap();
        index.apply(
            Patch::scan(dir.path(), &file, || false).unwrap(),
            &mut Changes::default(),
        );
        let hits2 = index.search("updated");
        assert_eq!(hits2.len(), 1);
        assert_eq!(hits2[0].snippet, "second version updated");

        // delete file
        fs::remove_file(&file).unwrap();
        index.apply(
            Patch::scan(dir.path(), &file, || false).unwrap(),
            &mut Changes::default(),
        );
        let hits3 = index.search("version");
        assert_eq!(hits3.len(), 0);
    }

    #[test]
    fn truncate_survives_case_folding_length_changes() {
        // 'İ' lowercases to "i̇" (two chars, three bytes) — byte offsets from
        // the lowered line would slice mid-char in the original.
        let long: String = "İ".repeat(300);
        let line = format!("{long} tail");
        let snippet = truncate_around(&line, "tail");
        assert!(snippet.contains("tail"));
        assert!(snippet.starts_with('…'));

        // short lines pass through untouched
        assert_eq!(truncate_around("short", "sh"), "short");
    }

    #[test]
    fn long_ascii_lines_get_centered_snippet() {
        let line = "a".repeat(500) + "needle" + &"b".repeat(500);
        let snippet = truncate_around(&line, "needle");
        assert!(snippet.contains("needle"));
        assert!(snippet.starts_with('…'));
        assert!(snippet.chars().count() <= SNIPPET_LEN + 1);
    }
}

#[cfg(test)]
#[test]
fn hot_queries_do_not_touch_disk_and_prioritize_names() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let first = root.join("000.md");
    fs::write(&first, "needle\n".repeat(250)).unwrap();
    let other = root.join("z-needle.md");
    fs::write(&other, "only-in-memory").unwrap();
    let idx = build(dir.path());
    let _ = idx.search("needle");
    fs::remove_file(&other).unwrap();
    assert_eq!(idx.search("only-in-memory").len(), 1);
    let hits = idx.search("needle");
    assert_eq!(hits.len(), 200);
    assert_eq!(hits[0].line_number, 0);
}
#[cfg(test)]
#[test]
fn equal_metadata_and_rename_subtree() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    let sub = root.join("sub");
    fs::create_dir(&sub).unwrap();
    let p = sub.join("a.md");
    fs::write(&p, "old").unwrap();
    fs::write(root.join(".hide.md"), "hidden").unwrap();
    let other = root.join("other.md");
    fs::write(&other, "unrelated").unwrap();
    let mut index = build(root);
    let time = p.metadata().unwrap().modified().unwrap();
    fs::write(&p, "new").unwrap();
    fs::File::options()
        .write(true)
        .open(&p)
        .unwrap()
        .set_modified(time)
        .unwrap();
    fs::remove_file(&other).unwrap();
    let mut changes = Changes::default();
    index.apply(Patch::scan(root, &p, || false).unwrap(), &mut changes);
    assert!(!changes.structure);
    assert_eq!(changes.paths, vec![p]);
    assert_eq!(index.search("new").len(), 1);
    assert_eq!(index.search("unrelated").len(), 1);
    assert!(index.search("hidden").is_empty());
    let to = root.join("to");
    fs::rename(&sub, &to).unwrap();
    for path in [&sub, &to] {
        index.apply(Patch::scan(root, path, || false).unwrap(), &mut changes);
    }
    assert!(changes.structure);
    assert_eq!(
        index.search("new")[0].path,
        to.join("a.md").to_string_lossy()
    );
}

#[cfg(test)]
#[test]
#[ignore = "synthetic timing; run explicitly"]
fn search_timing() {
    use std::time::Instant;
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    let text = "ordinary nonmatching words 笔记\n".repeat(64);
    for n in 0..1000 {
        fs::write(root.join(format!("{n}.md")), &text).unwrap();
    }
    let start = Instant::now();
    let index = build(root);
    let cold = start.elapsed();
    let start = Instant::now();
    for _ in 0..50 {
        assert!(index
            .search(std::hint::black_box("absent-needle"))
            .is_empty());
    }
    println!(
        "1000 files, {} bytes each: cold {:?}; 50 warm misses {:?}",
        text.len(),
        cold,
        start.elapsed()
    );
}

#[cfg(test)]
#[test]
fn unreadable_note_does_not_stall_siblings() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    let locked = root.join("a.md");
    let other = root.join("b.md");
    fs::write(&locked, "keep").unwrap();
    fs::write(&other, "previous").unwrap();
    let mut index = build(root);
    fs::write(&other, "changed").unwrap();
    let patch = Patch::scan_with(
        root,
        root,
        || false,
        |p| {
            if p == locked {
                Err(std::io::ErrorKind::PermissionDenied.into())
            } else {
                fs::read(p)
            }
        },
    )
    .unwrap();
    let mut changes = Changes::default();
    index.apply(patch, &mut changes);
    assert_eq!(index.search("keep").len(), 1);
    assert_eq!(index.search("changed").len(), 1);
    assert!(changes.removed.is_empty());
    assert_eq!(changes.paths, vec![other]);
}

#[cfg(all(test, unix))]
#[test]
fn rejects_linked_files_and_subtrees_even_on_direct_refresh() {
    use std::os::unix::fs::symlink;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let outside = tempfile::tempdir().unwrap();
    let note = outside.path().join("note.md");
    fs::write(&note, "outside content").unwrap();
    symlink(outside.path(), root.join("sub")).unwrap();
    symlink(&note, root.join("inside.md")).unwrap();
    let mut idx = build(root);
    assert!(idx.search("outside content").is_empty());
    assert!(Patch::scan(root, &root.join("sub/note.md"), || false).is_err());
    idx.apply(
        Patch::scan(root, &root.join("inside.md"), || false).unwrap(),
        &mut Changes::default(),
    );
    assert!(idx.search("outside content").is_empty());
}
