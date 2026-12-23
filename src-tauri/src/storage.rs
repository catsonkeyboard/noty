use std::fs;
use std::io::{self, Write};
use std::path::Path;

static WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub fn writer() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    WRITER.lock().map_err(|_| "storage_busy".into())
}

fn stage(path: &Path, bytes: &[u8]) -> io::Result<tempfile::NamedTempFile> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut tmp = tempfile::Builder::new()
        .prefix(".noty-")
        .suffix(".tmp")
        .tempfile_in(dir)?;
    tmp.write_all(bytes)?;
    Ok(tmp)
}

/// Caller holds writer(). New files are private; replacements retain the old mode.
pub fn commit(path: &Path, bytes: &[u8], expected: Option<&str>) -> Result<(), String> {
    let tmp = stage(path, bytes).map_err(|e| e.to_string())?;
    crate::vault::version::check(path, expected)?;
    if expected.is_some() {
        let meta = path.symlink_metadata().map_err(|_| "note_conflict")?;
        if !meta.is_file() {
            return Err("note_conflict".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            tmp.as_file()
                .set_permissions(fs::Permissions::from_mode(
                    meta.permissions().mode() & 0o777,
                ))
                .map_err(|e| e.to_string())?;
        }
        tmp.persist(path).map_err(|e| e.error.to_string())?;
    } else {
        tmp.persist_noclobber(path)
            .map_err(|e| e.error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
pub fn write_vault_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let _lock = writer()?;
    let expected = crate::vault::version::current(path)?;
    commit(path, bytes, expected.as_deref())
}

/// App-owned settings and sync snapshots. Named temp files are
/// owner-only by default on Unix, including before they are persisted.
pub fn write_json(path: &Path, value: &impl serde::Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    stage(path, &bytes)
        .map_err(|e| e.to_string())?
        .persist(path)
        .map_err(|e| e.error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaves_unrelated_tmp_files_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("a.md");
        let other = dir.path().join("a.md.tmp");
        fs::write(&other, "unrelated").unwrap();
        write_vault_file(&note, b"first").unwrap();
        write_vault_file(&note, b"second").unwrap();
        assert_eq!(fs::read(&note).unwrap(), b"second");
        assert_eq!(fs::read(&other).unwrap(), b"unrelated");
    }

    #[test]
    fn failed_replace_cleans_up_staging_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("directory");
        fs::create_dir(&target).unwrap();
        assert!(write_vault_file(&target, b"data").is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn json_files_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(".noty/config.json");
        write_json(&path, &"value").unwrap();
        assert_eq!(fs::metadata(path).unwrap().permissions().mode() & 0o077, 0);
    }
}

#[cfg(all(test, unix))]
#[test]
fn preserves_private_note_permissions() {
    use std::os::unix::fs::PermissionsExt;
    let d = tempfile::tempdir().unwrap();
    let p = d.path().join("note.md");
    fs::write(&p, b"old").unwrap();
    fs::set_permissions(&p, fs::Permissions::from_mode(0o600)).unwrap();
    write_vault_file(&p, b"new").unwrap();
    assert_eq!(p.metadata().unwrap().permissions().mode() & 0o777, 0o600);
}
