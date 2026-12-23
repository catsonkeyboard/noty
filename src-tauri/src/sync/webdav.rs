/// One entry from a PROPFIND multistatus response, path relative to the sync root.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct RemoteEntry {
    pub rel_path: String,
    pub etag: String,
    pub size: u64,
    pub is_dir: bool,
}

pub fn strong(tag: &str) -> bool {
    tag.len() >= 2
        && tag.starts_with('"')
        && tag.ends_with('"')
        && !tag[1..tag.len() - 1].contains('"')
        && !tag.chars().any(char::is_control)
}
#[cfg(test)]
fn parse_multistatus(xml: &str, root: &str) -> Result<Vec<RemoteEntry>, String> {
    super::listing::parse(xml, root, None)
}

use std::collections::{BTreeMap, HashSet};

use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};

use super::engine::RemoteFile;

/// Characters to escape inside one path segment of a URL.
const SEGMENT: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'%')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'`')
    .add(b'{')
    .add(b'}');

const PROPFIND_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:getetag/><D:getcontentlength/><D:resourcetype/></D:prop></D:propfind>"#;

fn method(name: &str) -> reqwest::Method {
    reqwest::Method::from_bytes(name.as_bytes()).expect("valid method name")
}

pub enum Propfind {
    Entries(Vec<RemoteEntry>),
    /// The server rejected this Depth (jianguoyun disallows "infinity").
    Unsupported,
}

pub struct WebdavClient {
    http: reqwest::Client,
    /// Server base URL without trailing slash, e.g. "https://dav.jianguoyun.com/dav"
    base: String,
    /// Path segments of the remote sync dir, e.g. ["noty"]
    root_segments: Vec<String>,
    username: String,
    password: String,
}

impl WebdavClient {
    pub fn new(
        base_url: &str,
        remote_dir: &str,
        username: &str,
        password: &str,
    ) -> Result<Self, String> {
        let base = crate::endpoint::base(base_url)?;
        let remote_dir = crate::endpoint::directory(remote_dir)?;
        let http = crate::endpoint::client()
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            http,
            base,
            root_segments: remote_dir
                .split('/')
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect(),
            username: username.trim().to_string(),
            password: password.to_string(),
        })
    }

    /// URL for a root-relative path ("" = the sync root itself), no trailing slash.
    fn url_for(&self, rel: &str) -> String {
        let mut url = self.base.clone();
        let segments = self
            .root_segments
            .iter()
            .map(String::as_str)
            .chain(rel.split('/').filter(|s| !s.is_empty()));
        for seg in segments {
            url.push('/');
            url.push_str(&utf8_percent_encode(seg, SEGMENT).to_string());
        }
        url
    }

    /// Percent-decoded server path of the sync root with trailing slash,
    /// used to relativize PROPFIND hrefs (e.g. "/dav/noty/").
    fn root_path(&self) -> String {
        let after_scheme = self
            .base
            .split_once("://")
            .map(|(_, r)| r)
            .unwrap_or(&self.base);
        let mut p = match after_scheme.find('/') {
            Some(i) => after_scheme[i..].trim_end_matches('/').to_string(),
            None => String::new(),
        };
        p = percent_encoding::percent_decode_str(&p)
            .decode_utf8_lossy()
            .into_owned();
        for seg in &self.root_segments {
            p.push('/');
            p.push_str(seg);
        }
        p.push('/');
        p
    }

    fn auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        req.basic_auth(&self.username, Some(&self.password))
    }

    /// Send with up to 3 attempts; retries on 429 / 5xx / transport errors
    /// with exponential backoff (jianguoyun rate-limits free accounts).
    async fn send_retry(&self, req: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
        let mut delay = std::time::Duration::from_millis(500);
        for attempt in 1..=3u32 {
            let cloned = req
                .try_clone()
                .ok_or_else(|| "internal error: request is not cloneable".to_string())?;
            match cloned.send().await {
                Ok(resp) => {
                    let s = resp.status();
                    if attempt < 3 && (s.as_u16() == 429 || s.is_server_error()) {
                        // fall through to backoff
                    } else {
                        return Ok(resp);
                    }
                }
                Err(_) => {
                    if attempt == 3 {
                        return Err("network_error".into());
                    }
                }
            }
            tokio::time::sleep(delay).await;
            delay *= 2;
        }
        unreachable!("loop always returns on attempt 3");
    }

    async fn propfind_dir(&self, rel: &str, depth: &str) -> Result<Propfind, String> {
        let url = format!("{}/", self.url_for(rel));
        let req = self
            .auth(self.http.request(method("PROPFIND"), &url))
            .header("Depth", depth)
            .header("Content-Type", "application/xml")
            .body(PROPFIND_BODY);
        let resp = self.send_retry(req).await?;
        match resp.status().as_u16() {
            207 => {
                let bytes = resp.bytes().await.map_err(|_| "network_error")?;
                let xml = std::str::from_utf8(&bytes).map_err(|_| "incomplete_listing")?;
                Ok(Propfind::Entries(super::listing::parse(
                    xml,
                    &self.root_path(),
                    Some((rel, &self.base)),
                )?))
            }
            400 | 501 => Ok(Propfind::Unsupported),
            // jianguoyun answers Depth:infinity with 403; on any other depth
            // a 403 is a real permission error, not a Depth limitation
            403 if depth == "infinity" => Ok(Propfind::Unsupported),
            403 => Err("server refused PROPFIND (permission denied)".to_string()),
            401 => Err("authentication failed — check username / app password".to_string()),
            404 if rel.is_empty() => Err("missing_root".into()),
            404 => Err("incomplete_listing".into()),
            s => Err(format!("PROPFIND failed with status {s}")),
        }
    }

    /// List every file under the sync root. Tries a single Depth:infinity
    /// request first, falls back to a per-directory Depth:1 walk.
    pub async fn list_all(&self) -> Result<BTreeMap<String, RemoteFile>, String> {
        let mut files = BTreeMap::new();
        match self.propfind_dir("", "infinity").await? {
            Propfind::Entries(entries) => {
                let listed: HashSet<_> = entries
                    .iter()
                    .filter(|e| e.is_dir)
                    .map(|e| e.rel_path.as_str())
                    .collect();
                if entries.iter().any(|e| {
                    e.rel_path
                        .rsplit_once('/')
                        .is_some_and(|(parent, _)| !listed.contains(parent))
                }) {
                    return Err("incomplete_listing".into());
                }
                for e in entries {
                    if !e.is_dir {
                        files.insert(
                            e.rel_path,
                            RemoteFile {
                                etag: e.etag,
                                size: e.size,
                                digest: String::new(),
                            },
                        );
                    }
                }
            }
            Propfind::Unsupported => {
                let mut dirs = vec![String::new()];
                let mut visited = HashSet::new();
                visited.insert(String::new());

                while let Some(dir) = dirs.pop() {
                    let entries = match self.propfind_dir(&dir, "1").await? {
                        Propfind::Entries(e) => e,
                        Propfind::Unsupported => {
                            return Err("server rejected PROPFIND Depth 1".to_string())
                        }
                    };
                    for e in entries {
                        if e.rel_path == dir {
                            continue; // the directory itself
                        }
                        if e.rel_path.rsplit_once('/').map_or("", |(p, _)| p) != dir {
                            return Err("incomplete_listing".into());
                        }
                        if e.is_dir {
                            if visited.insert(e.rel_path.clone()) {
                                dirs.push(e.rel_path);
                            }
                        } else {
                            files.insert(
                                e.rel_path,
                                RemoteFile {
                                    etag: e.etag,
                                    size: e.size,
                                    digest: String::new(),
                                },
                            );
                        }
                    }
                }
            }
        }
        Ok(files)
    }

    pub async fn missing(&self, rel: &str) -> Result<bool, String> {
        let req = self
            .auth(self.http.request(method("PROPFIND"), self.url_for(rel)))
            .header("Depth", "0")
            .body(PROPFIND_BODY);
        Ok(self.send_retry(req).await?.status().as_u16() == 404)
    }
    pub async fn get(&self, rel: &str, etag: &str) -> Result<Vec<u8>, String> {
        let mut req = self.auth(self.http.get(self.url_for(rel)));
        if strong(etag) {
            req = req.header("If-Match", etag);
        }
        let resp = self.send_retry(req).await?;
        if resp.status().as_u16() != 200 {
            return Err(format!("GET failed: {}", resp.status()));
        }
        if strong(etag) && resp.headers().get("etag").is_some_and(|v| v != etag) {
            return Err("remote_changed".into());
        }
        Ok(resp.bytes().await.map_err(|_| "network_error")?.to_vec())
    }
    pub async fn put(
        &self,
        rel: &str,
        body: Vec<u8>,
        previous: Option<&str>,
    ) -> Result<String, String> {
        let req = self.auth(self.http.put(self.url_for(rel))).body(body);
        let req = match previous {
            Some(tag) if strong(tag) => req.header("If-Match", tag),
            None => req.header("If-None-Match", "*"),
            _ => return Err("weak_etag".into()),
        };
        // Don't replay an ambiguous write. The next run compares actual content.
        let resp = req.send().await.map_err(|_| "network_error")?;
        if !matches!(resp.status().as_u16(), 200 | 201 | 204) {
            return Err(format!("PUT failed: {}", resp.status()));
        }
        Ok(resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .into())
    }
    pub async fn delete(&self, rel: &str, tag: &str) -> Result<(), String> {
        if !strong(tag) {
            return Err("weak_etag".into());
        }
        let resp = self
            .auth(self.http.delete(self.url_for(rel)))
            .header("If-Match", tag)
            .send()
            .await
            .map_err(|_| "network_error")?;
        if matches!(resp.status().as_u16(), 200 | 204) {
            Ok(())
        } else {
            Err(format!("DELETE failed: {}", resp.status()))
        }
    }
    pub async fn check_base(&self) -> Result<(), String> {
        test_connection(&self.base, &self.username, &self.password).await
    }
    /// Create one directory (root-relative). 405 means it already exists.
    pub async fn mkcol(&self, rel: &str) -> Result<(), String> {
        let url = format!("{}/", self.url_for(rel));
        let resp = self
            .send_retry(self.auth(self.http.request(method("MKCOL"), &url)))
            .await?;
        match resp.status().as_u16() {
            200..=299 | 405 => Ok(()),
            s => Err(format!("MKCOL {rel} failed with status {s}")),
        }
    }

    /// Create every level of the remote sync dir itself (e.g. "noty").
    pub async fn ensure_root(&self) -> Result<(), String> {
        for i in 1..=self.root_segments.len() {
            let mut url = self.base.clone();
            for seg in &self.root_segments[..i] {
                url.push('/');
                url.push_str(&utf8_percent_encode(seg, SEGMENT).to_string());
            }
            url.push('/');
            let resp = self
                .send_retry(self.auth(self.http.request(method("MKCOL"), &url)))
                .await?;
            match resp.status().as_u16() {
                200..=299 | 405 => {}
                401 => {
                    return Err("authentication failed — check username / app password".to_string())
                }
                s => return Err(format!("MKCOL failed with status {s}")),
            }
        }
        Ok(())
    }
}

/// Probe URL + credentials with a Depth:0 PROPFIND against the base URL.
pub async fn test_connection(url: &str, username: &str, password: &str) -> Result<(), String> {
    let client = WebdavClient::new(url, "", username, password)?;
    match client.propfind_dir("", "0").await? {
        Propfind::Entries(_) => Ok(()),
        Propfind::Unsupported => Err("server rejected PROPFIND".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const JIANGUOYUN_SAMPLE: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/noty/</D:href>
    <D:propstat>
      <D:prop>
        <D:getetag></D:getetag>
        <D:resourcetype><D:collection/></D:resourcetype>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/noty/%E7%AC%94%E8%AE%B0.md</D:href>
    <D:propstat>
      <D:prop>
        <D:getetag>"abc123"</D:getetag>
        <D:getcontentlength>42</D:getcontentlength>
        <D:resourcetype/>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/noty/sub/</D:href>
    <D:propstat>
      <D:prop>
        <D:getetag>"d1"</D:getetag>
        <D:resourcetype><D:collection/></D:resourcetype>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/noty/sub/a.md</D:href>
    <D:propstat>
      <D:prop>
        <D:getetag>W/"weak-9"</D:getetag>
        <D:getcontentlength>7</D:getcontentlength>
        <D:resourcetype/>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/noty/.hidden.md</D:href>
    <D:propstat>
      <D:prop>
        <D:getetag>"h1"</D:getetag>
        <D:resourcetype/>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>"#;

    #[test]
    fn parses_files_dirs_and_skips_root_and_hidden() {
        let entries = parse_multistatus(JIANGUOYUN_SAMPLE, "/dav/noty/").unwrap();
        assert_eq!(
            entries,
            vec![
                RemoteEntry {
                    rel_path: "笔记.md".into(),
                    etag: r#""abc123""#.into(),
                    size: 42,
                    is_dir: false
                },
                RemoteEntry {
                    rel_path: "sub".into(),
                    etag: r#""d1""#.into(),
                    size: 0,
                    is_dir: true
                },
                RemoteEntry {
                    rel_path: "sub/a.md".into(),
                    etag: r#"W/"weak-9""#.into(),
                    size: 7,
                    is_dir: false
                },
            ]
        );
    }

    #[test]
    fn handles_full_url_hrefs() {
        let xml = r#"<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>https://dav.example.com/dav/noty/a.md</D:href>
    <D:propstat><D:prop><D:getetag>"x"</D:getetag><D:resourcetype/></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</D:multistatus>"#;
        let entries = parse_multistatus(xml, "/dav/noty/").unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].rel_path, "a.md");
    }

    #[test]
    fn decodes_xml_references_before_url_escapes() {
        let xml = r#"<multistatus><response><href>/dav/A%20&amp;%20B.md</href>
            <propstat><prop><getetag>&quot;tag-1&quot;</getetag></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>"#;
        let entries = parse_multistatus(xml, "/dav/").unwrap();
        assert_eq!(entries[0].rel_path, "A & B.md");
        assert_eq!(entries[0].etag, r#""tag-1""#);
    }

    #[test]
    fn rejects_entries_outside_root() {
        let xml = r#"<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/other/a.md</D:href>
    <D:propstat><D:prop><D:getetag>"x"</D:getetag><D:resourcetype/></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</D:multistatus>"#;
        assert!(parse_multistatus(xml, "/dav/noty/").is_err());
    }

    #[test]
    fn only_strong_tags_permit_overwriting() {
        assert!(strong(r#""abc""#));
        assert!(!strong(r#"W/"abc""#));
        assert!(!strong("abc"));
        assert!(!strong(""));
    }

    #[test]
    fn rejects_malformed_xml() {
        assert!(parse_multistatus("<not-closed", "/dav/").is_err());
    }

    #[test]
    fn url_for_encodes_segments() {
        let c = WebdavClient::new("https://dav.jianguoyun.com/dav/", "noty", "u", "p").unwrap();
        assert_eq!(c.url_for(""), "https://dav.jianguoyun.com/dav/noty");
        assert_eq!(
            c.url_for("sub dir/笔记#1.md"),
            // percent-encoding encodes non-ASCII bytes too: 笔记 → %E7%AC%94%E8%AE%B0
            "https://dav.jianguoyun.com/dav/noty/sub%20dir/%E7%AC%94%E8%AE%B0%231.md"
        );
    }

    #[test]
    fn root_path_is_decoded_server_path_with_trailing_slash() {
        let c = WebdavClient::new("https://dav.jianguoyun.com/dav/", "noty", "u", "p").unwrap();
        assert_eq!(c.root_path(), "/dav/noty/");
        let c2 = WebdavClient::new("https://dav.example.com", "", "u", "p").unwrap();
        assert_eq!(c2.root_path(), "/");
    }
}

#[cfg(test)]
mod endpoint_tests {
    use super::*;
    #[test]
    fn endpoint_policy() {
        for url in [
            "http://remote.test",
            "https://user:p@remote.test",
            "https://remote.test/?token=x",
            "https://host/a%2fb",
            "https://host/%2e%2e/x",
            "https://host/#x",
            "http://localhost.other",
        ] {
            assert!(WebdavClient::new(url, "noty", "u", "p").is_err(), "{url}");
        }
        for dir in ["../a", "a/../b", "a\\b", "%2e%2e", "a//b"] {
            assert!(WebdavClient::new("https://example.org", dir, "u", "p").is_err());
        }
        let c = WebdavClient::new("https://EXAMPLE.org:443/api/", "", "u", "p").unwrap();
        assert_eq!(c.base, "https://example.org/api");
        assert!(WebdavClient::new("http://[::1]:8000", "", "u", "p").is_ok());
    }
}
#[cfg(test)]
mod safety_tests {
    use super::*;
    #[test]
    fn partial_listing_stops_sync() {
        let entry = "<response><href>/dav/a.md</href><status>HTTP/1.1 200 OK</status></response>";
        for xml in [
            format!("<multistatus>{entry}"),
            format!("<multistatus>{entry}{entry}</multistatus>"),
            format!(
                "<multistatus>{}</multistatus>",
                entry.replace("200 OK", "403 Forbidden")
            ),
            "<html/>".to_owned(),
        ] {
            assert!(parse_multistatus(&xml, "/dav/").is_err(), "{xml}");
        }
    }
    #[tokio::test]
    async fn missing_directory_is_not_success() {
        use std::io::{Read, Write};
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = socket.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut s, _) = socket.accept().unwrap();
            let _ = s.read(&mut [0; 4096]);
            s.write_all(
                b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            )
            .unwrap();
        });
        assert!(test_connection(&format!("http://{addr}"), "test", "fake")
            .await
            .is_err());
    }
}
