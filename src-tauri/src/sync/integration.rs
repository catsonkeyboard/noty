//! Loopback-only DAV fixtures. Each expected response consumes a fresh connection.
use super::{
    engine::{run_sync, SyncSummary},
    webdav::WebdavClient,
};
use crate::config::WebdavConfig;
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
};

struct Server {
    url: String,
    requests: Arc<Mutex<Vec<String>>>,
}
impl Server {
    fn start(replies: Vec<(u16, String)>) -> Self {
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", socket.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        std::thread::spawn(move || {
            for (status, body) in replies {
                let (mut conn, _) = socket.accept().unwrap();
                let mut bytes = Vec::new();
                let mut buf = [0; 4096];
                loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                    let Some(i) = bytes.windows(4).position(|w| w == b"\r\n\r\n") else {
                        continue;
                    };
                    let header = String::from_utf8_lossy(&bytes[..i]).to_lowercase();
                    let len = header
                        .lines()
                        .find_map(|s| s.strip_prefix("content-length: "))
                        .and_then(|s| s.parse().ok())
                        .unwrap_or(0usize);
                    if bytes.len() >= i + 4 + len {
                        log.lock().unwrap().push(header);
                        break;
                    }
                }
                write!(conn,"HTTP/1.1 {status} DAV\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len()).unwrap();
            }
        });
        Self { url, requests }
    }
    async fn sync(
        &self,
        d: &tempfile::TempDir,
        approval: Option<String>,
    ) -> Result<SyncSummary, String> {
        let vault = d.path().join("vault");
        fs::create_dir_all(&vault).unwrap();
        let cfg = WebdavConfig {
            url: Some(self.url.clone()),
            remote_dir: Some("notes".into()),
            ..Default::default()
        };
        run_sync(
            None,
            d.path(),
            vault.to_str().unwrap(),
            &cfg,
            "fake",
            true,
            approval,
        )
        .await
    }
}
fn listing(entries: &[(&str, &str)]) -> (u16, String) {
    let mut xml=String::from("<multistatus><response><href>/notes/</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>");
    for (name, tag) in entries {
        let ty = if name.ends_with('/') {
            "<collection/>"
        } else {
            ""
        };
        xml.push_str(&format!("<response><href>/notes/{name}</href><propstat><prop><getetag>{tag}</getetag><resourcetype>{ty}</resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>"));
    }
    (207, xml + "</multistatus>")
}
#[tokio::test]
async fn conditional_writes_refuse_weak_tags_and_precondition_failure() {
    let server = Server::start(vec![
        (201, String::new()),
        (412, String::new()),
        (412, String::new()),
    ]);
    let c = WebdavClient::new(&server.url, "notes", "alice", "fake").unwrap();
    assert!(c.put("a", vec![], Some("W/\"1\"")).await.is_err());
    assert!(c.delete("a", "").await.is_err());
    c.put("a", vec![], None).await.unwrap();
    assert!(c.put("a", vec![], Some("\"1\"")).await.is_err());
    assert!(c.delete("a", "\"1\"").await.is_err());
    let log = server.requests.lock().unwrap();
    assert_eq!(log.len(), 3);
    assert!(log[0].contains("if-none-match: *"));
    assert!(log[1].contains("if-match: \"1\""));
    assert!(log[2].contains("if-match: \"1\""));
}
#[tokio::test]
async fn missing_child_directory_stops_before_any_write() {
    let server = Server::start(vec![
        (403, String::new()),
        listing(&[("sub/", ""), ("b.md", "\"2\"")]),
        (404, String::new()),
    ]);
    let d = tempfile::tempdir().unwrap();
    assert_eq!(
        server.sync(&d, None).await.unwrap_err(),
        "incomplete_listing"
    );
    assert!(server
        .requests
        .lock()
        .unwrap()
        .iter()
        .all(|r| r.starts_with("propfind")));
}
#[tokio::test]
async fn rejected_or_stale_first_plan_does_not_upload() {
    let server = Server::start(vec![
        listing(&[]),
        listing(&[]),
        listing(&[]),
        (201, String::new()),
    ]);
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    fs::write(v.join("a.md"), "one").unwrap();
    let a = server.sync(&d, None).await.unwrap().preview.unwrap();
    fs::write(v.join("a.md"), "two").unwrap();
    let b = server
        .sync(&d, Some(a.token.clone()))
        .await
        .unwrap()
        .preview
        .unwrap();
    assert_ne!(a.token, b.token);
    assert_eq!(server.requests.lock().unwrap().len(), 2);
    assert_eq!(server.sync(&d, Some(b.token)).await.unwrap().uploaded, 1);
}
#[tokio::test]
async fn confirmed_absence_recycles_only_unchanged_files() {
    let both = listing(&[("a.md", "\"1\""), ("b.md", "\"2\"")]);
    let server = Server::start(vec![
        both,
        (200, "one".into()),
        (200, "two".into()),
        listing(&[("b.md", "\"2\"")]),
        (404, String::new()),
        (404, String::new()),
    ]);
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    fs::write(v.join("a.md"), "one").unwrap();
    fs::write(v.join("b.md"), "two").unwrap();
    assert!(server.sync(&d, None).await.unwrap().preview.is_none());
    assert_eq!(
        server.sync(&d, None).await.unwrap().deleted_local,
        vec!["a.md"]
    );
    let trash = fs::read_dir(v.join(".trash"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap();
    assert_eq!(fs::read(trash.path()).unwrap(), b"one");
    assert_eq!(fs::read(v.join("b.md")).unwrap(), b"two");
}
#[tokio::test]
async fn changed_second_download_does_not_commit_stale_version() {
    let page = listing(&[("a.md", "W/\"1\"")]);
    let server = Server::start(vec![
        page.clone(),
        (200, "one".into()),
        page,
        (200, "one".into()),
        (200, "two".into()),
    ]);
    let d = tempfile::tempdir().unwrap();
    let approval = server.sync(&d, None).await.unwrap().preview.unwrap();
    assert_eq!(
        server.sync(&d, Some(approval.token)).await.unwrap().skipped,
        vec!["a.md"]
    );
    assert!(!d.path().join("vault/a.md").exists());
}

#[tokio::test]
async fn creation_approval_does_not_authorize_initial_upload() {
    let base = listing(&[]).1.replace("/notes/", "/");
    let server = Server::start(vec![
        (404, String::new()),
        (207, base.clone()),
        (404, String::new()),
        (207, base),
        (201, String::new()),
        listing(&[]),
    ]);
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    fs::write(v.join("a.md"), "local").unwrap();
    let create = server.sync(&d, None).await.unwrap().preview.unwrap();
    assert_eq!(create.kind, "create");
    let init = server
        .sync(&d, Some(create.token))
        .await
        .unwrap()
        .preview
        .unwrap();
    assert_eq!(init.kind, "initialize");
    let requests = server.requests.lock().unwrap();
    assert_eq!(
        requests.iter().filter(|r| r.starts_with("mkcol ")).count(),
        1
    );
    assert!(!requests
        .iter()
        .any(|r| r.starts_with("put ") || r.starts_with("delete ")));
}

#[tokio::test]
async fn interrupted_conflict_does_not_duplicate_remote_copy() {
    let mut replies = Vec::new();
    for _ in 0..2 {
        let page = listing(&[("a.md", "\"remote-v1\"")]);
        replies.extend([
            page.clone(),
            (200, "theirs".into()),
            page,
            (200, "theirs".into()),
            (200, "theirs".into()),
            (412, String::new()),
        ]);
    }
    let server = Server::start(replies);
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    fs::write(v.join("a.md"), "mine").unwrap();
    for _ in 0..2 {
        let preview = server.sync(&d, None).await.unwrap().preview.unwrap();
        assert!(server.sync(&d, Some(preview.token)).await.is_err());
        assert_eq!(fs::read(v.join("a.md")).unwrap(), b"mine");
        let copies: Vec<_> = fs::read_dir(&v)
            .unwrap()
            .flatten()
            .filter(|f| f.file_name() != "a.md")
            .collect();
        assert_eq!(copies.len(), 1);
        assert_eq!(fs::read(copies[0].path()).unwrap(), b"theirs");
    }
}

#[tokio::test]
async fn automatic_first_run_is_paused_without_connecting() {
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    socket.set_nonblocking(true).unwrap();
    let cfg = WebdavConfig {
        url: Some(format!("http://{}", socket.local_addr().unwrap())),
        ..Default::default()
    };
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(2),
        run_sync(
            None,
            d.path(),
            v.to_str().unwrap(),
            &cfg,
            "fake",
            false,
            None,
        ),
    )
    .await
    .unwrap()
    .unwrap();
    assert!(result.paused);
    assert!(result.preview.is_none());
    assert_eq!(
        socket.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[tokio::test]
async fn bulk_deletions_need_review_before_touching_notes() {
    let files = [
        ("a.md", "\"a\""),
        ("b.md", "\"b\""),
        ("c.md", "\"c\""),
        ("d.md", "\"d\""),
        ("e.md", "\"e\""),
        ("f.md", "\"f\""),
        ("g.md", "\"g\""),
        ("h.md", "\"h\""),
    ];
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    let mut replies = vec![listing(&files)];
    for (name, _) in files {
        fs::write(v.join(name), name).unwrap();
        replies.push((200, name.to_string()));
    }
    replies.push(listing(&files[2..]));
    let server = Server::start(replies);
    assert!(server.sync(&d, None).await.unwrap().preview.is_none());
    let review = server.sync(&d, None).await.unwrap().preview.unwrap();
    assert_eq!(review.kind, "delete");
    assert_eq!(review.paths.len(), 2);
    assert_eq!(fs::read_dir(&v).unwrap().count(), 8);
    assert!(!v.join(".trash").exists());
}

#[tokio::test]
async fn empty_vault_guard_survives_new_download_and_second_sync() {
    let first = listing(&[("a.md", "\"a\"")]);
    let later = listing(&[("a.md", "\"a\""), ("b.md", "\"b\"")]);
    let server = Server::start(vec![
        first,
        (200, "a".into()),
        later.clone(),
        (200, "b".into()),
        (200, "b".into()),
        later,
        (204, String::new()),
    ]);
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    fs::write(v.join("a.md"), "a").unwrap();
    server.sync(&d, None).await.unwrap();
    fs::remove_file(v.join("a.md")).unwrap();
    let cfg = WebdavConfig {
        url: Some(server.url.clone()),
        remote_dir: Some("notes".into()),
        ..Default::default()
    };
    for _ in 0..2 {
        let result = run_sync(
            None,
            d.path(),
            v.to_str().unwrap(),
            &cfg,
            "fake",
            false,
            None,
        )
        .await
        .unwrap();
        assert_eq!(result.skipped_deletes, 1);
        assert_eq!(result.deleted_remote, 0);
    }
    assert!(!server
        .requests
        .lock()
        .unwrap()
        .iter()
        .any(|r| r.starts_with("delete ")));
}
#[tokio::test]
async fn stale_approval_cannot_initialize_an_empty_plan() {
    let server = Server::start(vec![listing(&[]), listing(&[])]);
    let d = tempfile::tempdir().unwrap();
    let v = d.path().join("vault");
    fs::create_dir(&v).unwrap();
    let a = v.join("a.md");
    fs::write(&a, "draft").unwrap();
    let preview = server.sync(&d, None).await.unwrap().preview.unwrap();
    fs::remove_file(a).unwrap();
    assert!(server.sync(&d, Some(preview.token)).await.is_err());
    assert!(!d.path().join(".noty/sync").exists());
}
#[tokio::test]
async fn rejects_foreign_href_and_orphaned_descendants() {
    let foreign = listing(&[])
        .1
        .replace("/notes/", "https://other.test/notes/");
    let server = Server::start(vec![(207, foreign), listing(&[("sub/a.md", "\"1\"")])]);
    let client = WebdavClient::new(&server.url, "notes", "user", "fake").unwrap();
    for _ in 0..2 {
        assert!(client.list_all().await.is_err());
    }
}
