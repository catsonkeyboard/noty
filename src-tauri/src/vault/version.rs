use std::{fs::File, io::ErrorKind, path::Path};

pub fn digest(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

pub fn current(path: &Path) -> Result<Option<String>, String> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut hasher = blake3::Hasher::new();
    std::io::copy(&mut file, &mut hasher).map_err(|e| e.to_string())?;
    Ok(Some(hasher.finalize().to_hex().to_string()))
}

pub fn check(path: &Path, expected: Option<&str>) -> Result<(), String> {
    if current(path)?.as_deref() != expected {
        return Err("note_conflict".into());
    }
    Ok(())
}
