pub mod frontmatter;
pub mod fs_ops;
pub mod search;
pub mod version;
pub mod watcher;

use std::path::{Path, PathBuf};

/// Accept canonical tree paths and paths relative to the selected vault, but
/// never traverse a symlink, even if the destination does not exist yet.
pub fn resolve_in_vault(vault: &str, path: &str) -> Result<PathBuf, String> {
    let root = Path::new(vault).canonicalize().map_err(|e| e.to_string())?;
    let path = Path::new(path);
    let rel = if path.is_absolute() {
        path.strip_prefix(&root)
            .or_else(|_| path.strip_prefix(vault))
            .map_err(|_| "outside vault")?
    } else {
        path
    };
    checked_path(&root, rel)
}

pub fn checked_path(root: &Path, rel: &Path) -> Result<PathBuf, String> {
    let mut result = root.to_owned();
    for part in rel.components() {
        let std::path::Component::Normal(name) = part else {
            return Err("invalid vault path".into());
        };
        result.push(name);
        match result.symlink_metadata() {
            Ok(m) if m.is_symlink() || !(m.is_dir() || m.is_file()) => {
                return Err("unsafe vault path".into())
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rejects_path_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault");
        fs::create_dir(&vault).unwrap();
        let vault_str = vault.to_str().unwrap();

        assert!(resolve_in_vault(vault_str, "../outside.md").is_err());
        assert!(resolve_in_vault(vault_str, "sub/../../outside.md").is_err());
        assert!(resolve_in_vault(vault_str, "/etc/passwd").is_err());
    }

    #[test]
    fn accepts_paths_inside_vault() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault");
        fs::create_dir(&vault).unwrap();
        let vault_str = vault.to_str().unwrap();

        // existing file
        fs::write(vault.join("a.md"), "hi").unwrap();
        assert!(resolve_in_vault(vault_str, "a.md").is_ok());
        // not-yet-existing file in a not-yet-existing subfolder
        assert!(resolve_in_vault(vault_str, "sub/new.md").is_ok());
        // absolute path inside the vault
        let abs = vault.join("a.md");
        assert!(resolve_in_vault(vault_str, abs.to_str().unwrap()).is_ok());
    }
}
