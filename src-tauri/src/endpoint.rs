//! The canonical URL checked here is the one used for both binding and transport.
use reqwest::{Client, Url};
use std::net::IpAddr;
const INVALID: &str = "invalid_endpoint";

pub fn base(input: &str) -> Result<String, String> {
    let s = input.trim();
    let (_, rest) = s.split_once("://").ok_or(INVALID)?;
    let authority = rest.split('/').next().ok_or(INVALID)?;
    if authority.is_empty()
        || authority.contains('@')
        || s.contains(['\\', '?', '#'])
        || s.chars().any(char::is_control)
    {
        return Err(INVALID.into());
    }
    // Check before URL parsing, which collapses dot segments.
    for segment in rest.split('/').skip(1) {
        let decoded = percent_encoding::percent_decode_str(segment)
            .decode_utf8()
            .map_err(|_| INVALID)?;
        if matches!(&*decoded, "." | "..")
            || decoded.contains(['/', '\\', '%'])
            || decoded.chars().any(char::is_control)
        {
            return Err(INVALID.into());
        }
    }
    let url = Url::parse(s).map_err(|_| INVALID)?;
    let host = url.host_str().ok_or(INVALID)?;
    let local = host == "localhost"
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if !(url.scheme() == "https" || (url.scheme() == "http" && local)) || url.path().contains("//")
    {
        return Err(INVALID.into());
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

pub fn directory(input: &str) -> Result<String, String> {
    let dir = input.trim().trim_matches('/');
    if !dir.is_empty()
        && dir.split('/').any(|p| {
            p.is_empty()
                || p.starts_with('.')
                || p.contains(['\\', ':', '%', '?', '#'])
                || p.chars().any(char::is_control)
        })
    {
        return Err(INVALID.into());
    }
    Ok(dir.into())
}

pub fn client() -> reqwest::ClientBuilder {
    Client::builder().redirect(reqwest::redirect::Policy::none())
}

#[tauri::command]
pub fn binding_target(url: String, username: String) -> Result<String, String> {
    if username.chars().any(char::is_control) {
        return Err(INVALID.into());
    }
    Ok(format!("{}\n{}", base(&url)?, username.trim()))
}
#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn no_authenticated_redirect() {
        use std::io::{Read, Write};
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = socket.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut s, _) = socket.accept().unwrap();
            let _ = s.read(&mut [0; 4096]);
            s.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: /other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        let status = super::client()
            .build()
            .unwrap()
            .get(format!("http://{addr}/api"))
            .bearer_auth("test")
            .send()
            .await
            .unwrap()
            .status();
        assert_eq!(status, 307);
    }
}
