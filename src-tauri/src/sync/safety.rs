use crate::vault::version;
use serde::Serialize;

pub fn bulk(count: usize, baseline: usize) -> bool {
    count >= 10 || (count >= 2 && count.saturating_mul(4) >= baseline)
}

/// Only called with serializable, deterministically ordered snapshots/plans.
pub fn token(value: &impl Serialize) -> String {
    version::digest(&serde_json::to_vec(value).expect("serializable sync plan"))
}

#[derive(Debug, Clone, Serialize)]
pub struct Preview {
    pub kind: &'static str,
    pub target: String,
    pub paths: Vec<String>,
    pub token: String,
}
