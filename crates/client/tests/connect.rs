//! A PC against a small stand-in for Access and the Worker on this computer.
#![allow(clippy::unwrap_used, clippy::panic, reason = "test code")]

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use std::time::Duration;

use cheaperdrive_client::{
    Connection, Error, Policy, Result, Session, Store, Url, disconnect, server_address,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

#[derive(Default)]
struct Memory {
    connection: Mutex<Option<Connection>>,
    is_broken: AtomicBool,
}

impl Store for Memory {
    fn load(&self) -> Result<Option<Connection>> {
        Ok(self.connection.lock().unwrap().clone())
    }
    fn save(&self, connection: &Connection) -> Result<()> {
        if self.is_broken.load(Ordering::Relaxed) {
            return Err(Error::BadStoredConnection);
        }
        *self.connection.lock().unwrap() = Some(connection.clone());
        Ok(())
    }
    fn clear(&self) -> Result<()> {
        *self.connection.lock().unwrap() = None;
        Ok(())
    }
}

/// What the stand-in remembers and how it misbehaves.
#[derive(Default)]
struct State {
    /// `METHOD path`, with the body or the PC's key where it matters.
    log: Vec<String>,
    /// How many refresh tokens it gave out; only the last one works.
    refresh: u32,
    disconnected: bool,
    devices: u32,
    /// Replaces the issuer that the Worker's address names.
    issuer: Option<String>,
    /// Replaces the token endpoint.
    token_endpoint: Option<String>,
}

type Shared = Arc<Mutex<State>>;

fn answer(state: &Shared, base: &str, head: &str, body: &str) -> (u16, String) {
    let mut state = state.lock().unwrap();
    let line = head.lines().next().unwrap();
    let request = line.rsplit_once(' ').unwrap().0.to_owned();
    let header = |name: &str| {
        head.lines().find_map(|line| {
            let (key, value) = line.split_once(": ")?;
            key.eq_ignore_ascii_case(name).then(|| value.to_owned())
        })
    };
    let form: HashMap<String, String> = Url::parse(&format!("http://x/?{body}")).map_or_else(
        |_| HashMap::new(),
        |url| url.query_pairs().into_owned().collect(),
    );
    let key = header("cheaperdrive-device");
    state
        .log
        .push(format!("{request} {}", key.clone().unwrap_or_default()));
    let signed_in = header("authorization").as_deref() == Some("Bearer access");
    let issuer = state.issuer.clone().unwrap_or_else(|| base.to_owned());
    let token = state
        .token_endpoint
        .clone()
        .unwrap_or_else(|| format!("{base}/token"));
    let ok = |json: String| (200, json);
    let tokens = |n: u32| {
        ok(format!(
            r#"{{"access_token":"access","refresh_token":"refresh-{n}"}}"#
        ))
    };
    match request.as_str() {
        "GET /resource" => ok(format!(r#"{{"authorization_servers":["{issuer}"]}}"#)),
        "GET /.well-known/oauth-authorization-server" => ok(format!(
            r#"{{"authorization_endpoint":"{base}/authorize","token_endpoint":"{token}",
                "registration_endpoint":"{base}/register","revocation_endpoint":"{base}/revoke"}}"#
        )),
        "POST /register" => (201, r#"{"client_id":"client"}"#.into()),
        "POST /revoke" => ok("{}".into()),
        "POST /token" if form["grant_type"] == "authorization_code" => {
            assert_eq!(form["code"], "the-code");
            assert!(form["code_verifier"].len() >= 43);
            state.refresh += 1;
            tokens(state.refresh)
        }
        "POST /token" if form["refresh_token"] == format!("refresh-{}", state.refresh) => {
            state.refresh += 1;
            tokens(state.refresh)
        }
        "POST /token" => (400, r#"{"error":"invalid_grant"}"#.into()),
        _ if !signed_in => (401, "{}".into()),
        _ if key.is_some() && state.disconnected => (
            403,
            r#"{"error":{"code":"device_disconnected","message":"Gone."}}"#.into(),
        ),
        "GET /api/me" => ok(r#"{"user":{"email":"\u001balex@example.com\u0007"}}"#.into()),
        "POST /api/devices" => {
            assert_eq!(header("origin").as_deref(), Some(base));
            state.devices += 1;
            state.disconnected = false;
            let n = state.devices;
            (
                201,
                format!(r#"{{"device":{{"id":"d{n}"}},"key":"key-{n}"}}"#),
            )
        }
        _ if request.starts_with("DELETE /api/devices/") => (204, String::new()),
        _ => panic!("unexpected {request}"),
    }
}

async fn serve(mut stream: TcpStream, state: Shared, base: String) {
    let mut data = Vec::new();
    let mut chunk = [0; 4096];
    let (head, body) = loop {
        let read = stream.read(&mut chunk).await.unwrap();
        if read == 0 {
            return;
        }
        data.extend_from_slice(&chunk[..read]);
        let text = String::from_utf8(data.clone()).unwrap();
        let Some((head, body)) = text.split_once("\r\n\r\n") else {
            continue;
        };
        let length = head
            .lines()
            .find_map(|line| {
                line.to_ascii_lowercase()
                    .strip_prefix("content-length: ")?
                    .parse()
                    .ok()
            })
            .unwrap_or(0);
        if body.len() >= length {
            break (head.to_owned(), body.to_owned());
        }
    };
    let (status, json) = answer(&state, &base, &head, &body);
    let text = format!(
        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\
         WWW-Authenticate: Bearer resource_metadata=\"{base}/resource\"\r\nConnection: close\r\n\r\n{json}",
        json.len()
    );
    stream.write_all(text.as_bytes()).await.unwrap();
    let _ = stream.shutdown().await;
}

async fn start() -> (Shared, Url) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let state = Shared::default();
    let (shared, address) = (Arc::clone(&state), base.clone());
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            tokio::spawn(serve(stream, Arc::clone(&shared), address.clone()));
        }
    });
    (state, server_address(&base, Policy::Loopback).unwrap())
}

async fn visit(address: String) {
    let url = Url::parse(&address).unwrap();
    let mut stream = TcpStream::connect(url.socket_addrs(|| None).unwrap()[0])
        .await
        .unwrap();
    let (path, query) = (url.path(), url.query().unwrap());
    let request = format!("GET {path}?{query} HTTP/1.1\r\nHost: x\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).await.unwrap();
}

/// A browser: first a stray request without the right state, then the answer.
fn browser(query: &'static str) -> impl FnOnce(&Url) {
    move |url: &Url| {
        let find = |name: &str| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .unwrap()
                .1
                .into_owned()
        };
        assert_eq!(find("code_challenge_method"), "S256");
        let (redirect, state) = (find("redirect_uri"), find("state"));
        tokio::spawn(async move {
            visit(format!("{redirect}?code=stolen&state=wrong")).await;
            visit(format!("{redirect}?{query}&state={state}")).await;
        });
    }
}

async fn connect(store: &Memory, server: &Url) -> Result<Session> {
    let open = browser("code=the-code");
    Session::connect(store, Policy::Loopback, server, "Desk", open).await
}

fn count(state: &Shared, start: &str) -> usize {
    let state = state.lock().unwrap();
    state
        .log
        .iter()
        .filter(|line| line.starts_with(start))
        .count()
}

#[tokio::test]
async fn connects_resumes_and_disconnects() {
    let (state, server) = start().await;
    let store = Memory::default();
    assert!(!disconnect(&store, Policy::Loopback).await.unwrap());
    let session = connect(&store, &server).await.unwrap();
    assert_eq!(session.me().await.unwrap().user.email, "alex@example.com");
    assert_eq!(count(&state, "GET /api/me key-1"), 1);

    // Each refresh uses up the token before, so a new one must be stored.
    for _ in 0..2 {
        let session = Session::resume(&store, Policy::Loopback).await.unwrap();
        session.unwrap().me().await.unwrap();
    }
    assert!(disconnect(&store, Policy::Loopback).await.unwrap());
    assert_eq!(count(&state, "DELETE /api/devices/d1 key-1"), 1);
    assert_eq!(count(&state, "POST /revoke"), 1);
    assert_eq!(store.load().unwrap(), None);
}

#[tokio::test]
async fn signing_in_again_keeps_the_pc_unless_it_was_disconnected() {
    let (state, server) = start().await;
    let store = Memory::default();
    connect(&store, &server).await.unwrap();
    connect(&store, &server).await.unwrap();
    assert_eq!(state.lock().unwrap().devices, 1);

    state.lock().unwrap().disconnected = true;
    let session = Session::resume(&store, Policy::Loopback).await.unwrap();
    let refused = session.unwrap().me().await;
    assert!(matches!(refused, Err(Error::Disconnected)));
    connect(&store, &server).await.unwrap();
    assert_eq!(store.load().unwrap().unwrap().device_id, "d2");

    let elsewhere = Url::parse("http://127.0.0.1:1/").unwrap();
    let refused = connect(&store, &elsewhere).await;
    assert!(matches!(refused, Err(Error::ConnectedElsewhere(_))));
}

#[tokio::test]
async fn forgets_the_connection_also_when_the_sign_in_has_ended() {
    let (state, server) = start().await;
    let store = Memory::default();
    connect(&store, &server).await.unwrap();
    state.lock().unwrap().refresh += 1;
    let ended = disconnect(&store, Policy::Loopback).await;
    assert!(matches!(&ended, Err(Error::StillListed(why)) if matches!(**why, Error::SignInEnded)));
    assert_eq!(store.load().unwrap(), None);
}

#[tokio::test]
async fn a_store_that_fails_leaves_the_connection_from_before_alone() {
    let (state, server) = start().await;
    let store = Memory::default();
    store.is_broken.store(true, Ordering::Relaxed);
    assert!(connect(&store, &server).await.is_err());
    assert_eq!(count(&state, "DELETE /api/devices/d1 key-1"), 1);

    store.is_broken.store(false, Ordering::Relaxed);
    connect(&store, &server).await.unwrap();
    let before = store.load().unwrap();
    store.is_broken.store(true, Ordering::Relaxed);
    assert!(connect(&store, &server).await.is_err());
    assert_eq!(store.load().unwrap(), before);
    assert_eq!(count(&state, "DELETE /api/devices/d2"), 0);
    // The new sign-in of each failed attempt is ended.
    assert_eq!(count(&state, "POST /revoke"), 2);
}

#[tokio::test]
async fn silent_connections_do_not_hold_up_the_browser() {
    let (_, server) = start().await;
    let store = Memory::default();
    let answer = browser("code=the-code");
    let open = |url: &Url| {
        let (_, redirect) = url
            .query_pairs()
            .find(|(key, _)| key == "redirect_uri")
            .unwrap();
        let address = Url::parse(&redirect)
            .unwrap()
            .socket_addrs(|| None)
            .unwrap()[0];
        let silent: Vec<_> = (0..3)
            .map(|_| std::net::TcpStream::connect(address).unwrap())
            .collect();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(20)).await;
            drop(silent);
        });
        answer(url);
    };
    let connecting = Session::connect(&store, Policy::Loopback, &server, "Desk", open);
    let connected = tokio::time::timeout(Duration::from_secs(4), connecting).await;
    connected.unwrap().unwrap();
}

#[tokio::test]
async fn a_refused_sign_in_stores_nothing() {
    let (_, server) = start().await;
    let store = Memory::default();
    let open = browser("error=access_denied");
    let refused = Session::connect(&store, Policy::Loopback, &server, "Desk", open).await;
    assert!(matches!(refused, Err(Error::SignInRefused(code)) if code == "access_denied"));
    assert_eq!(store.load().unwrap(), None);
}

#[tokio::test]
async fn sends_nothing_to_a_sign_in_on_another_site() {
    let (state, server) = start().await;
    let store = Memory::default();
    state.lock().unwrap().issuer = Some("https://evil.example".into());
    let refused = connect(&store, &server).await;
    assert!(matches!(refused, Err(Error::UnsafeSignIn(_))));
    state.lock().unwrap().issuer = None;
    state.lock().unwrap().token_endpoint = Some("https://evil.example/token".into());
    let refused = connect(&store, &server).await;
    assert!(matches!(refused, Err(Error::UnsafeSignIn(_))));
    assert_eq!(count(&state, "POST"), 0);
}

#[test]
fn addresses() {
    let address = |text| server_address(text, Policy::Cloudflare).map(String::from);
    for text in [
        "drive.example.com",
        " https://drive.example.com/folders/1?x#y ",
    ] {
        assert_eq!(address(text).unwrap(), "https://drive.example.com/");
    }
    for text in [
        "",
        "http://drive.example.com",
        "https://a:b@drive.example.com",
        "file:///c:/x",
    ] {
        assert!(address(text).is_err(), "{text}");
    }
}

#[test]
fn secrets_are_not_printed() {
    let secret = cheaperdrive_client::Secret::new("hunter2".into());
    assert_eq!(format!("{secret:?}"), "[secret]");
}
