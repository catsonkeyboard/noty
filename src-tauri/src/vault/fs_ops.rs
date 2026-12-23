use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::Manager;

use super::frontmatter::{self, Frontmatter};
use super::resolve_in_vault;

#[derive(Debug, Serialize)]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<TreeNode>,
}

#[derive(Debug, Serialize)]
pub struct NoteFile {
    pub frontmatter: Frontmatter,
    pub body: String,
    pub version: String,
}

pub fn ensure_default_vault(app: tauri::AppHandle) -> Result<String, String> {
    let docs = app
        .path()
        .document_dir()
        .map_err(|e| format!("cannot locate Documents directory: {e}"))?;
    let vault = docs.join("Noty");
    fs::create_dir_all(&vault).map_err(|e| e.to_string())?;
    Ok(vault.to_string_lossy().into_owned())
}

pub fn list_vault(vault: String) -> Result<Vec<TreeNode>, String> {
    let root = Path::new(&vault)
        .canonicalize()
        .map_err(|e| format!("vault not accessible: {e}"))?;
    build_tree(&root)
}

fn build_tree(dir: &Path) -> Result<Vec<TreeNode>, String> {
    let mut nodes: Vec<TreeNode> = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if path.is_symlink() || name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            nodes.push(TreeNode {
                name,
                path: path.to_string_lossy().into_owned(),
                is_dir: true,
                children: build_tree(&path)?,
            });
        } else if path.extension().is_some_and(|e| e == "md") {
            nodes.push(TreeNode {
                name,
                path: path.to_string_lossy().into_owned(),
                is_dir: false,
                children: Vec::new(),
            });
        }
    }
    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(nodes)
}

// The root is a valid create/move destination, never a note or operation source.
fn entry_path(vault: &str, path: &str) -> Result<PathBuf, String> {
    let resolved = resolve_in_vault(vault, path)?;
    if resolved == Path::new(vault).canonicalize().map_err(|e| e.to_string())? {
        return Err("invalid entry".into());
    }
    Ok(resolved)
}

pub fn read_note(vault: String, path: String) -> Result<NoteFile, String> {
    let path = entry_path(&vault, &path)?;
    let content = fs::read_to_string(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "note_missing".to_owned()
        } else {
            e.to_string()
        }
    })?;
    let (fm, body) = frontmatter::parse(&content);
    let frontmatter = fm.unwrap_or_else(Frontmatter::new_now);
    Ok(NoteFile {
        frontmatter,
        body,
        version: super::version::digest(content.as_bytes()),
    })
}

pub fn write_note(
    vault: String,
    path: String,
    mut frontmatter: Frontmatter,
    body: String,
    expected_version: String,
) -> Result<NoteFile, String> {
    let _lock = crate::storage::writer()?;
    let path = entry_path(&vault, &path)?;
    frontmatter.fields.updated = chrono::Utc::now().to_rfc3339();
    if frontmatter.fields.id.is_empty() {
        frontmatter.fields.id = uuid::Uuid::new_v4().to_string();
    }
    let content = frontmatter::serialize(&frontmatter, &body)?;
    if !path.is_file() {
        return Err("note_conflict".into());
    }
    crate::storage::commit(&path, content.as_bytes(), Some(&expected_version))?;
    Ok(NoteFile {
        frontmatter,
        body,
        version: super::version::digest(content.as_bytes()),
    })
}

#[derive(Serialize)]
pub struct DraftCopy {
    path: String,
    note: NoteFile,
}
pub fn save_draft_copy(
    vault: String,
    path: String,
    frontmatter: Frontmatter,
    body: String,
) -> Result<DraftCopy, String> {
    let _lock = crate::storage::writer()?;
    let original = entry_path(&vault, &path)?;
    let root = Path::new(&vault)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let dir = original.parent().filter(|p| p.is_dir()).unwrap_or(&root);
    let stem = original
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note");
    let target = dedupe_path(dir, &format!("{stem} (draft)"), Some("md"));
    let target = entry_path(&vault, target.to_str().ok_or("invalid path")?)?;
    let mut copy = Frontmatter::new_now();
    copy.fields.tags = frontmatter.fields.tags;
    copy.extra_yaml = frontmatter.extra_yaml;
    let frontmatter = copy;
    let content = frontmatter::serialize(&frontmatter, &body)?;
    crate::storage::commit(&target, content.as_bytes(), None)?;
    Ok(DraftCopy {
        path: target.to_string_lossy().into(),
        note: NoteFile {
            frontmatter,
            body,
            version: super::version::digest(content.as_bytes()),
        },
    })
}

/// Replace characters that are illegal in file names on macOS/Windows/Linux.
fn slugify(title: &str) -> String {
    let cleaned: String = title
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim_matches('.').trim().to_string();
    if cleaned.is_empty() {
        "Untitled".to_string()
    } else {
        cleaned
    }
}

/// Find a free path by appending " 1", " 2", ... before the extension.
fn dedupe_path(dir: &Path, stem: &str, extension: Option<&str>) -> PathBuf {
    let make = |suffix: &str| match extension {
        Some(ext) => dir.join(format!("{stem}{suffix}.{ext}")),
        None => dir.join(format!("{stem}{suffix}")),
    };
    let mut candidate = make("");
    let mut i = 1;
    while candidate.exists() {
        candidate = make(&format!(" {i}"));
        i += 1;
    }
    candidate
}

pub fn create_note(vault: String, dir: String, title: String) -> Result<String, String> {
    let _lock = crate::storage::writer()?;
    let dir = resolve_in_vault(&vault, &dir)?;
    if !dir.is_dir() {
        return Err("target directory does not exist".to_string());
    }
    let stem = slugify(&title);
    let path = dedupe_path(&dir, &stem, Some("md"));
    let fm = Frontmatter::new_now();
    let content = frontmatter::serialize(&fm, "")?;
    crate::storage::commit(&path, content.as_bytes(), None)?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn create_folder(vault: String, dir: String, name: String) -> Result<String, String> {
    let _lock = crate::storage::writer()?;
    let dir = resolve_in_vault(&vault, &dir)?;
    if !dir.is_dir() {
        return Err("target directory does not exist".to_string());
    }
    let path = dedupe_path(&dir, &slugify(&name), None);
    fs::create_dir(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn rename_entry(vault: String, path: String, new_name: String) -> Result<String, String> {
    let _lock = crate::storage::writer()?;
    let path = entry_path(&vault, &path)?;
    if !path.exists() {
        return Err("entry does not exist".to_string());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "invalid path".to_string())?
        .to_path_buf();
    let stem = slugify(&new_name);
    let target = if path.is_dir() {
        parent.join(&stem)
    } else {
        parent.join(format!("{stem}.md"))
    };
    if target == path {
        return Ok(path.to_string_lossy().into_owned());
    }
    if target.exists() {
        return Err("an entry with that name already exists".to_string());
    }
    fs::rename(&path, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

/// Soft-delete: move the entry into `<vault>/.trash/` instead of removing it
/// from disk. The hidden `.trash` dir is skipped by listing, search and sync.
/// Entries already inside `.trash` (or `.trash` itself) are removed for real.
pub fn delete_entry(vault: String, path: String) -> Result<(), String> {
    let _lock = crate::storage::writer()?;
    let path = entry_path(&vault, &path)?;
    if !path.exists() {
        return Err("entry does not exist".to_string());
    }
    let vault_root = Path::new(&vault)
        .canonicalize()
        .map_err(|e| format!("vault not accessible: {e}"))?;
    let trash = super::checked_path(&vault_root, Path::new(".trash"))?;

    if path.starts_with(&trash) {
        return if path.is_dir() {
            fs::remove_dir_all(&path).map_err(|e| e.to_string())
        } else {
            fs::remove_file(&path).map_err(|e| e.to_string())
        };
    }

    trash_file(&vault_root, &path)
}

/// Caller holds writer(); sync never enters the permanent deletion branch.
pub fn trash_file(root: &Path, path: &Path) -> Result<(), String> {
    let trash = super::checked_path(root, Path::new(".trash"))?;
    if path == root || !path.starts_with(root) || path.starts_with(&trash) {
        return Err("invalid trash source".into());
    }
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .ok_or_else(|| "invalid path".to_string())?
        .to_string_lossy()
        .into_owned();
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let mut target = trash.join(format!("{stamp} {name}"));
    let mut i = 1;
    while target.exists() || target.is_symlink() {
        target = trash.join(format!("{stamp} {name} ({i})"));
        i += 1;
    }
    fs::rename(path, &target).map_err(|e| e.to_string())
}

pub fn move_entry(vault: String, from: String, to_dir: String) -> Result<String, String> {
    let _lock = crate::storage::writer()?;
    let from = entry_path(&vault, &from)?;
    let to_dir = resolve_in_vault(&vault, &to_dir)?;
    if !to_dir.is_dir() {
        return Err("target directory does not exist".to_string());
    }
    let name = from
        .file_name()
        .ok_or_else(|| "invalid source path".to_string())?;
    let target = to_dir.join(name);
    if target == from {
        return Ok(from.to_string_lossy().into_owned());
    }
    if target.exists() {
        return Err("an entry with that name already exists in the target folder".to_string());
    }
    if from.is_dir() && target.starts_with(&from) {
        return Err("cannot move a folder into itself".to_string());
    }
    fs::rename(&from, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugify_strips_illegal_chars() {
        assert_eq!(slugify("a/b:c*d"), "a-b-c-d");
        assert_eq!(slugify("   "), "Untitled");
        assert_eq!(slugify("中文标题"), "中文标题");
    }

    #[test]
    fn dedupe_appends_counter() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("Note.md"), "").unwrap();
        fs::write(dir.path().join("Note 1.md"), "").unwrap();
        let p = dedupe_path(dir.path(), "Note", Some("md"));
        assert_eq!(p.file_name().unwrap().to_str().unwrap(), "Note 2.md");
    }

    #[test]
    fn delete_moves_to_trash_and_list_vault_hides_it() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault");
        fs::create_dir_all(vault.join("sub")).unwrap();
        fs::write(vault.join("sub/note.md"), "hi").unwrap();

        delete_entry(
            vault.to_string_lossy().into_owned(),
            vault.join("sub/note.md").to_string_lossy().into_owned(),
        )
        .unwrap();

        let trash = vault.join(".trash");
        assert!(!vault.join("sub/note.md").exists());
        assert_eq!(
            fs::read_dir(&trash).unwrap().flatten().count(),
            1,
            "one entry in .trash"
        );
        // the trashed file keeps its content
        let trashed: Vec<_> = fs::read_dir(&trash).unwrap().flatten().collect();
        assert!(trashed[0].path().is_file());
        let content = fs::read_to_string(trashed[0].path()).unwrap();
        assert_eq!(content, "hi");
        // listing skips the hidden .trash dir entirely
        let tree = list_vault(vault.to_string_lossy().into_owned()).unwrap();
        let names: Vec<String> = tree.iter().map(|n| n.name.clone()).collect();
        assert!(!names.contains(&".trash".to_string()));
    }

    #[test]
    fn deleting_trashed_entry_removes_it_for_real() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault");
        fs::create_dir_all(vault.join(".trash")).unwrap();
        let trashed = vault.join(".trash/20260101-000000 note.md");
        fs::write(&trashed, "bye").unwrap();

        delete_entry(
            vault.to_string_lossy().into_owned(),
            trashed.to_string_lossy().into_owned(),
        )
        .unwrap();

        assert!(!trashed.exists(), "second delete is permanent");
    }

    #[test]
    fn deleting_missing_entry_errors() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault");
        fs::create_dir_all(&vault).unwrap();
        assert!(delete_entry(
            vault.to_string_lossy().into_owned(),
            vault.join("nope.md").to_string_lossy().into_owned(),
        )
        .is_err());
    }
}
#[cfg(test)]
mod revision_tests {
    use super::*;
    #[test]
    fn same_size_same_mtime_and_deleted_note() {
        let dir = tempfile::tempdir().unwrap();
        let v = dir.path().to_string_lossy().to_string();
        let path = dir.path().join("a.md");
        fs::write(&path, b"old").unwrap();
        let time = path.metadata().unwrap().modified().unwrap();
        let note = read_note(v.clone(), "a.md".into()).unwrap();
        fs::write(&path, b"new").unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(time)
            .unwrap();
        let save = || {
            write_note(
                v.clone(),
                "a.md".into(),
                note.frontmatter.clone(),
                "draft".into(),
                note.version.clone(),
            )
        };
        assert_eq!(save().unwrap_err(), "note_conflict");
        assert_eq!(fs::read(&path).unwrap(), b"new");
        fs::remove_file(&path).unwrap();
        assert_eq!(save().unwrap_err(), "note_conflict");
        assert!(!path.exists());
        let copy = || {
            save_draft_copy(
                v.clone(),
                "gone/a.md".into(),
                note.frontmatter.clone(),
                "draft".into(),
            )
            .unwrap()
        };
        let a = copy();
        let b = copy();
        assert_ne!(a.path, b.path);
        assert_ne!(a.note.frontmatter.fields.id, b.note.frontmatter.fields.id);
        assert_eq!(read_note(v, a.path).unwrap().body, "draft");
    }
    #[cfg(unix)]
    #[test]
    fn symlinked_trash_is_not_a_recovery_directory() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join(".trash")).unwrap();
        fs::write(dir.path().join("note.md"), "private").unwrap();
        assert!(delete_entry(dir.path().to_string_lossy().into(), "note.md".into()).is_err());
        assert!(dir.path().join("note.md").exists());
    }
}
#[cfg(test)]
#[test]
fn file_targets_reject_root() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("vault");
    fs::create_dir(&root).unwrap();
    let v = root.to_str().unwrap().to_owned();
    assert!(save_draft_copy(
        v.clone(),
        v.clone(),
        Frontmatter::new_now(),
        "private".into()
    )
    .is_err());
    assert!(rename_entry(v, String::new(), "renamed".into()).is_err());
    assert!(root.exists());
    assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
}

#[cfg(test)]
#[test]
fn metadata_survives_ipc_save_and_recovery_copy() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().to_string_lossy().to_string();
    let p = d.path().join("old.md");
    let original="---\r\nid: legacy\r\ncreated: 2025-10-04T14:03:00Z\r\ntags: [中文, example]\r\npriority: '0001'\r\nextraYaml: keep-me\r\ncustom:\r\n  enabled: true\r\n  data: [null, 9007199254740993]\r\n---\r\n原文\r\nsecond line\r\n";
    fs::write(&p, original).unwrap();
    let note = read_note(root.clone(), "old.md".into()).unwrap();
    assert_eq!(note.body, "原文\r\nsecond line\r\n");
    let payload = serde_json::to_value(&note.frontmatter).unwrap();
    assert_eq!(payload["id"], "legacy");
    assert_eq!(payload["tags"][0], "中文");
    let fm = serde_json::from_value(payload).unwrap();
    let saved = write_note(
        root.clone(),
        "old.md".into(),
        fm,
        "edited".into(),
        note.version,
    )
    .unwrap();
    let copy = save_draft_copy(root, "old.md".into(), saved.frontmatter, "draft".into()).unwrap();
    for (path, body) in [(p, "edited"), (PathBuf::from(copy.path), "draft")] {
        let text = fs::read_to_string(path).unwrap();
        let (yaml, rest) = text
            .strip_prefix("---\n")
            .unwrap()
            .split_once("\n---\n")
            .unwrap();
        assert_eq!(rest, body);
        let value: yaml_serde::Value = yaml_serde::from_str(yaml).unwrap();
        assert_eq!(value["priority"].as_str(), Some("0001"));
        assert_eq!(value["extraYaml"].as_str(), Some("keep-me"));
        assert_eq!(value["custom"]["enabled"].as_bool(), Some(true));
        assert!(value["custom"]["data"][0].is_null());
        assert_eq!(value["custom"]["data"][1].as_u64(), Some(9007199254740993));
        assert_eq!(value["id"].as_str() == Some("legacy"), body == "edited");
    }
}

#[cfg(test)]
#[test]
fn wide_ids_are_not_downgraded_to_body_or_rounded_on_save() {
    #[derive(serde::Deserialize)]
    struct Metadata {
        external_id: u128,
        nested: Vec<i128>,
        tags: Vec<String>,
    }
    let dir = tempfile::tempdir().unwrap();
    let v = dir.path().to_string_lossy().to_string();
    let path = dir.path().join("wide.md");
    let input="---\nid: legacy\ntags: [keep]\nexternal_id: 18446744073709551616\nnested: [-9223372036854775809]\n---\nbody";
    fs::write(&path, input).unwrap();
    let note = read_note(v.clone(), "wide.md".into()).unwrap();
    assert_eq!(note.body, "body");
    assert_eq!(note.frontmatter.fields.id, "legacy");
    let fm = serde_json::from_value(serde_json::to_value(&note.frontmatter).unwrap()).unwrap();
    let saved = write_note(
        v.clone(),
        "wide.md".into(),
        fm,
        "edited".into(),
        note.version,
    )
    .unwrap();
    let copy = save_draft_copy(v, "wide.md".into(), saved.frontmatter, "draft".into()).unwrap();
    for file in [path, PathBuf::from(copy.path)] {
        let text = fs::read_to_string(file).unwrap();
        let header = text
            .strip_prefix("---\n")
            .unwrap()
            .split_once("\n---\n")
            .unwrap()
            .0;
        let data: Metadata = yaml_serde::from_str(header).unwrap();
        assert_eq!(data.external_id, 18446744073709551616);
        assert_eq!(data.nested, [-9223372036854775809]);
        assert_eq!(data.tags, ["keep"]);
    }
}
