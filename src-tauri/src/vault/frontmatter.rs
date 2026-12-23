mod wide;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Frontmatter {
    #[serde(flatten)]
    pub fields: Fields,
    // Pass extension data through the renderer as opaque YAML. Converting via
    // JavaScript numbers would truncate integer IDs larger than 2^53.
    #[serde(default, rename = "extraYaml", skip_serializing_if = "Option::is_none")]
    pub extra_yaml: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Fields {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub created: String,
    #[serde(default)]
    pub updated: String,
    #[serde(default)]
    pub tags: Vec<String>,
}

impl Frontmatter {
    pub fn new_now() -> Self {
        let now = chrono::Utc::now().to_rfc3339();
        Frontmatter {
            extra_yaml: None,
            fields: Fields {
                id: uuid::Uuid::new_v4().to_string(),
                created: now.clone(),
                updated: now,
                tags: Vec::new(),
            },
        }
    }
}

/// Split a note file into frontmatter and body.
/// Returns None for the frontmatter when the file has none (or it is invalid);
/// in that case the whole content is the body.
pub fn parse(content: &str) -> (Option<Frontmatter>, String) {
    let Some(rest) = content
        .strip_prefix("---\n")
        .or_else(|| content.strip_prefix("---\r\n"))
    else {
        return (None, content.to_string());
    };

    // Find the first delimiter even if the editor mixed CRLF and LF.
    let mut start = 0;
    for line in rest.split_inclusive('\n') {
        let end = start + line.len();
        if line.trim_end_matches(['\r', '\n']) == "---" {
            let yaml = &rest[..start];
            if let Ok(fm) = parse_header(yaml) {
                return (Some(fm), rest[end..].to_owned());
            }
            break;
        }
        start = end;
    }
    (None, content.to_owned())
}
const KNOWN: [&str; 4] = ["id", "created", "updated", "tags"];
fn parse_header(yaml: &str) -> Result<Frontmatter, yaml_serde::Error> {
    let fields = yaml_serde::from_str(yaml)?;
    let Ok(mut extra) = yaml_serde::from_str::<yaml_serde::Mapping>(yaml) else {
        // Keep unsupported headers attached to the note, never silently turn
        // them into body text. Unrepresentable values fail closed at write time.
        return Ok(Frontmatter {
            fields,
            extra_yaml: Some(wide::extensions(yaml).unwrap_or_else(|| yaml.to_owned())),
        });
    };
    for key in KNOWN {
        extra.remove(key);
    }
    let extra_yaml = if extra.is_empty() {
        None
    } else {
        Some(yaml_serde::to_string(&extra)?)
    };
    Ok(Frontmatter { fields, extra_yaml })
}

/// Never fall back to an empty header when extension data cannot be preserved.
pub fn serialize(fm: &Frontmatter, body: &str) -> Result<String, String> {
    const INVALID: &str = "invalid_frontmatter";
    let mut value = yaml_serde::to_value(&fm.fields).map_err(|_| INVALID)?;
    if let Some(text) = &fm.extra_yaml {
        let Ok(extra) = yaml_serde::from_str::<yaml_serde::Mapping>(text) else {
            let yaml = wide::encode(&fm.fields, text).ok_or(INVALID)?;
            return Ok(format!("---\n{yaml}---\n{body}"));
        };
        let fields = value.as_mapping_mut().ok_or(INVALID)?;
        for (key, val) in extra {
            if fields.insert(key, val).is_some() {
                return Err(INVALID.into());
            }
        }
    }
    let yaml = yaml_serde::to_string(&value).map_err(|_| INVALID)?;
    Ok(format!("---\n{yaml}---\n{body}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let fm = Frontmatter {
            extra_yaml: None,
            fields: Fields {
                id: "abc-123".into(),
                created: "2026-07-04T10:00:00Z".into(),
                updated: "2026-07-04T11:00:00Z".into(),
                tags: vec!["work".into(), "含中文".into()],
            },
        };
        let body = "# Hello\n\nSome *markdown* here.\n";
        let content = serialize(&fm, body).unwrap();
        let (parsed, parsed_body) = parse(&content);
        assert_eq!(parsed, Some(fm));
        assert_eq!(parsed_body, body);
    }

    #[test]
    fn file_without_frontmatter() {
        let content = "just a plain note\nwith two lines";
        let (fm, body) = parse(content);
        assert!(fm.is_none());
        assert_eq!(body, content);
    }

    #[test]
    fn invalid_frontmatter_is_treated_as_body() {
        let content = "---\ntags: [unclosed\n---\nbody";
        let (fm, body) = parse(content);
        assert!(fm.is_none());
        assert_eq!(body, content);
    }

    #[test]
    fn missing_keys_get_defaults() {
        let content = "---\nid: only-id\n---\nbody";
        let (fm, body) = parse(content);
        let fm = fm.unwrap();
        assert_eq!(fm.fields.id, "only-id");
        assert!(fm.fields.tags.is_empty());
        assert_eq!(body, "body");
    }
}
#[cfg(test)]
#[test]
fn legacy_shapes_and_empty_values() {
    for header in [
        "id: abc\ntags: []",
        "id: '0003'\ncreated: ''\nupdated: ''\ntags:\n- 含中文",
        "id: abc\ncustom: null\ndescription: |\n  a\n  b",
    ] {
        let input = format!("---\n{header}\n---\n# text\n\n---\nrest");
        let (fm, body) = parse(&input);
        assert!(fm.is_some());
        assert_eq!(body, "# text\n\n---\nrest");
    }
    for input in [
        "---\ntags: [bad\n---\n# x",
        "---\ntags: []\nno delimiter",
        "---\ntags: invalid\n---\ntext",
    ] {
        assert_eq!(parse(input), (None, input.to_owned()));
    }
}

#[cfg(test)]
#[test]
fn invalid_or_overlapping_extension_data_cannot_erase_the_header() {
    let mut fm = Frontmatter::new_now();
    for extra in ["x: [broken", "id: other", "tags: [bad]"] {
        fm.extra_yaml = Some(extra.to_owned());
        assert_eq!(serialize(&fm, "draft").unwrap_err(), "invalid_frontmatter");
    }
}
