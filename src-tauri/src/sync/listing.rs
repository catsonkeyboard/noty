//! Fail closed on partial multistatus responses; optional DAV properties may be missing.
use super::webdav::RemoteEntry;
use quick_xml::{events::Event, Reader};
use std::collections::HashSet;
const BAD: &str = "incomplete_listing";

pub fn parse(
    xml: &str,
    root: &str,
    requested: Option<(&str, &str)>,
) -> Result<Vec<RemoteEntry>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().expand_empty_elements = true;
    let mut stack = Vec::<String>::new();
    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    let mut complete = false;
    let mut entry = RemoteEntry::default();
    let mut props = RemoteEntry::default();
    let mut code = None;
    let mut ok = false;
    let mut href = None;
    let mut found = requested.is_none();
    loop {
        match reader.read_event().map_err(|_| BAD)? {
            Event::Start(e) => {
                let name = e.local_name().as_ref().to_owned();
                if stack.is_empty() && (complete || name != "multistatus") {
                    return Err(BAD.into());
                }
                match name.as_str() {
                    "response" => {
                        if stack.len() != 1 {
                            return Err(BAD.into());
                        }
                        entry = RemoteEntry::default();
                        href = None;
                        ok = false;
                    }
                    "propstat" => {
                        code = None;
                        props = RemoteEntry::default();
                    }
                    "collection" => props.is_dir = true,
                    "href" | "status" | "getetag" | "getcontentlength" => {
                        let raw = reader.read_text(e.name()).map_err(|_| BAD)?;
                        let text = quick_xml::escape::unescape(raw.trim()).map_err(|_| BAD)?;
                        let parent = stack.last().map(String::as_str);
                        match name.as_str() {
                            "href" if parent == Some("response") => {
                                if href.is_some() {
                                    return Err(BAD.into());
                                }
                                href = Some(text.into_owned());
                            }
                            "status" => {
                                let n = text
                                    .split_whitespace()
                                    .nth(1)
                                    .ok_or(BAD)?
                                    .parse::<u16>()
                                    .map_err(|_| BAD)?;
                                if parent == Some("propstat") {
                                    code = Some(n);
                                } else if n != 200 {
                                    return Err(BAD.into());
                                } else {
                                    ok = true;
                                }
                            }
                            "getetag" => props.etag = text.into_owned(),
                            "getcontentlength" => props.size = text.parse().unwrap_or_default(),
                            _ => {}
                        }
                        continue;
                    }
                    _ => {}
                }
                stack.push(name);
            }
            Event::End(_) => match stack.pop().ok_or(BAD)?.as_str() {
                "multistatus" => complete = true,
                "propstat" => match code {
                    Some(200) => {
                        ok = true;
                        entry.is_dir |= props.is_dir;
                        if !props.etag.is_empty() {
                            entry.etag = std::mem::take(&mut props.etag);
                        }
                        entry.size = entry.size.max(props.size);
                    }
                    Some(404) => {} // optional properties unavailable; still require a success
                    _ => return Err(BAD.into()),
                },
                "response" => {
                    if !ok {
                        return Err(BAD.into());
                    }
                    let raw = href.take().ok_or(BAD)?;
                    let path = if raw.starts_with('/') {
                        raw.as_str()
                    } else {
                        if let Some((_, base)) = requested {
                            let url = reqwest::Url::parse(&raw).map_err(|_| BAD)?;
                            if url.origin() != reqwest::Url::parse(base).map_err(|_| BAD)?.origin()
                                || !url.username().is_empty()
                                || url.password().is_some()
                            {
                                return Err(BAD.into());
                            }
                        }
                        raw.split_once("://")
                            .and_then(|(_, s)| s.find('/').map(|i| &s[i..]))
                            .ok_or(BAD)?
                    };
                    if path.contains(['?', '#', '\\']) || path.to_ascii_lowercase().contains("%2f")
                    {
                        return Err(BAD.into());
                    }
                    let decoded = percent_encoding::percent_decode_str(path)
                        .decode_utf8()
                        .map_err(|_| BAD)?;
                    let rel = if decoded.trim_end_matches('/') == root.trim_end_matches('/') {
                        ""
                    } else {
                        decoded.strip_prefix(root).ok_or(BAD)?.trim_end_matches('/')
                    };
                    if !seen.insert(rel.to_owned()) {
                        return Err(BAD.into());
                    }
                    if let Some((dir, _)) = requested {
                        if rel == dir {
                            if !entry.is_dir {
                                return Err(BAD.into());
                            }
                            found = true;
                            continue;
                        }
                        if !dir.is_empty() && !rel.starts_with(&format!("{dir}/")) {
                            return Err(BAD.into());
                        }
                    }
                    if rel.is_empty() {
                        continue;
                    }
                    if rel.split('/').any(|s| {
                        s.is_empty()
                            || matches!(s, "." | "..")
                            || s.contains([':', '\\'])
                            || s.chars().any(char::is_control)
                    }) {
                        return Err(BAD.into());
                    }
                    if rel.split('/').any(|s| s.starts_with('.'))
                        || (!entry.is_dir && rel.ends_with(".tmp"))
                    {
                        continue;
                    }
                    entry.rel_path = rel.into();
                    entries.push(std::mem::take(&mut entry));
                }
                _ => {}
            },
            Event::Eof if complete && stack.is_empty() && found => return Ok(entries),
            Event::DocType(_) | Event::Eof => return Err(BAD.into()),
            _ => {}
        }
    }
}
