//! The OS credential store is the only source for runtime credentials.
//! Legacy plaintext files are handled only by the explicit migration command.
pub mod legacy;

const SERVICE: &str = "noty";
const LLM_KEY: &str = "llm-api-key";
const WEBDAV_KEY: &str = "webdav-password";
const STORE_ERROR: &str = "Cannot access the system credential store. Unlock it and retry.";

trait CredentialStore {
    fn read(&self, name: &str) -> keyring::Result<String>;
    fn write(&self, name: &str, value: &str) -> keyring::Result<()>;
    fn remove(&self, name: &str) -> keyring::Result<()>;
}

struct SystemStore;

impl CredentialStore for SystemStore {
    fn read(&self, name: &str) -> keyring::Result<String> {
        keyring::Entry::new(SERVICE, name)?.get_password()
    }

    fn write(&self, name: &str, value: &str) -> keyring::Result<()> {
        keyring::Entry::new(SERVICE, name)?.set_password(value)
    }

    fn remove(&self, name: &str) -> keyring::Result<()> {
        keyring::Entry::new(SERVICE, name)?.delete_credential()
    }
}

// Platform errors may contain credential data. Do not log or forward them to IPC.
fn get(store: &impl CredentialStore, name: &str) -> Result<Option<String>, String> {
    match store.read(name) {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(STORE_ERROR.into()),
    }
}

fn set(store: &impl CredentialStore, name: &str, value: &str) -> Result<(), String> {
    if value.is_empty() {
        return Err("Empty credentials are not allowed".into());
    }
    store.write(name, value).map_err(|_| STORE_ERROR.to_owned())
}

fn delete(store: &impl CredentialStore, name: &str) -> Result<(), String> {
    match store.remove(name) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(STORE_ERROR.into()),
    }
}

pub mod binding;

#[cfg(test)]
mod tests;
