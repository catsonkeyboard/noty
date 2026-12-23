use super::safety::token;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileState {
    pub etag: String,
    pub digest: String,
}
pub type Snapshot = BTreeMap<String, FileState>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Target {
    pub vault: String,
    pub url: String,
    pub username: String,
    pub directory: String,
}
impl Target {
    pub fn path(&self, home: &Path) -> PathBuf {
        home.join(".noty")
            .join("sync")
            .join(format!("v2-{}.json", token(self)))
    }
    pub fn label(&self) -> String {
        format!(
            "{}\n{}\n{} / {}",
            self.vault, self.username, self.url, self.directory
        )
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct History {
    pub schema: u8,
    pub target: Target,
    pub initialized: bool,
    #[serde(default)]
    pub deletion_hold: bool,
    pub files: Snapshot,
    /// Id of the planned pair of revisions -> saved remote copy.
    pub pending: BTreeMap<String, String>,
}
impl History {
    pub fn load(path: &Path, target: Target) -> Result<Self, String> {
        match fs::read(path) {
            Ok(bytes) => {
                let h: History = serde_json::from_slice(&bytes).map_err(|_| "invalid_snapshot")?;
                if h.schema != 2 || h.target != target {
                    return Err("invalid_snapshot".into());
                }
                Ok(h)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self {
                schema: 2,
                target,
                initialized: false,
                deletion_hold: false,
                files: Snapshot::new(),
                pending: BTreeMap::new(),
            }),
            Err(_) => Err("snapshot_unavailable".into()),
        }
    }
    pub fn save(&self, path: &Path) -> Result<(), String> {
        crate::storage::write_json(path, self)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolates_account_and_preserves_legacy_snapshots() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let a = Target {
            vault: "/v".into(),
            url: "https://example.org".into(),
            username: "a".into(),
            directory: "notes".into(),
        };
        let path = a.path(root);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let old = path.with_file_name("old.json");
        fs::write(&old, b"{}").unwrap();
        let mut h = History::load(&path, a.clone()).unwrap();
        assert!(!h.initialized);
        h.initialized = true;
        h.files.insert(
            "sub/笔记.md".into(),
            FileState {
                etag: "\"1\"".into(),
                digest: "x".into(),
            },
        );
        h.save(&path).unwrap();
        assert_eq!(History::load(&path, a.clone()).unwrap(), h);
        for b in [
            Target {
                username: "b".into(),
                ..a.clone()
            },
            Target {
                directory: "other".into(),
                ..a.clone()
            },
            Target {
                vault: "/w".into(),
                ..a.clone()
            },
            Target {
                url: "https://other.test".into(),
                ..a.clone()
            },
        ] {
            assert_ne!(path, b.path(root));
            assert!(History::load(&path, b).is_err());
        }
        fs::write(&path, b"bad").unwrap();
        assert!(History::load(&path, a).is_err());
        assert_eq!(fs::read(old).unwrap(), b"{}");
    }
}
