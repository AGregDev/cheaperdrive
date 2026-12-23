//! Browser sign-in through Cloudflare Access managed OAuth: discovery,
//! client registration, the authorization code flow with PKCE, and refresh.

use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use reqwest::header::{ACCEPT, WWW_AUTHENTICATE};
use reqwest::{Client, StatusCode, Url};
use serde::Deserialize;
use sha2::{Digest as _, Sha256};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinSet;
use tokio::time::{sleep, timeout};

use crate::{Error, Result, Secret};

/// How long a person has to sign in.
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_mins(5);

/// Most bytes read of the browser's request to the local page.
const MAX_REQUEST: usize = 16 * 1024;

/// Most connections to the local page that are read at the same time.
const MAX_CONNECTIONS: usize = 64;

/// Which addresses may take part in a sign-in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Policy {
    /// `https` only, and sign-in only at a Cloudflare Access team's address.
    Cloudflare,
    /// Anything on this computer, for tests.
    Loopback,
}

impl Policy {
    /// True when `url` may be a cheaperdrive.
    pub(crate) fn allows_server(self, url: &Url) -> bool {
        match self {
            Self::Cloudflare => url.scheme() == "https" && url.host_str().is_some(),
            Self::Loopback => url.host_str() == Some("127.0.0.1"),
        }
    }

    /// True when `url` may sign people in. The refresh token goes there, so a
    /// site must not be able to name an address of its choice.
    fn allows_issuer(self, url: &Url) -> bool {
        match self {
            Self::Cloudflare => {
                self.allows_server(url)
                    && url
                        .host_str()
                        .is_some_and(|host| host.ends_with(".cloudflareaccess.com"))
            }
            Self::Loopback => self.allows_server(url),
        }
    }
}

/// `n` random bytes as base64url.
fn random(n: usize) -> Result<String> {
    let mut bytes = vec![0; n];
    getrandom::fill(&mut bytes).map_err(|error| Error::Local(error.into()))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

#[derive(Debug, Deserialize)]
struct Resource {
    authorization_servers: Vec<String>,
}

/// The issuer's addresses, all checked to be on the issuer itself.
#[derive(Debug, Clone)]
pub(crate) struct Issuer {
    pub(crate) origin: Url,
    authorization: Url,
    token: Url,
    registration: Url,
    revocation: Option<Url>,
}

#[derive(Debug, Deserialize)]
struct Metadata {
    authorization_endpoint: String,
    token_endpoint: String,
    registration_endpoint: Option<String>,
    revocation_endpoint: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Registered {
    client_id: String,
}

/// What the token endpoint answers.
#[derive(Debug, Deserialize)]
pub(crate) struct Tokens {
    pub(crate) access_token: Secret,
    pub(crate) refresh_token: Option<Secret>,
}

#[derive(Debug, Deserialize)]
struct OAuthError {
    error: String,
}

/// An OAuth error code, or `unknown` when it does not look like one, so that
/// no text from outside reaches the terminal.
fn error_code(code: &str) -> String {
    let plain = |c: char| c.is_ascii_lowercase() || c == '_';
    if !code.is_empty() && code.len() <= 40 && code.chars().all(plain) {
        code.to_owned()
    } else {
        "unknown".to_owned()
    }
}

async fn json<T: for<'de> Deserialize<'de>>(response: reqwest::Response) -> Result<T> {
    let status = response.status();
    if !status.is_success() {
        return Err(Error::UnexpectedAnswer(status.as_u16()));
    }
    response
        .json()
        .await
        .map_err(|_| Error::UnexpectedAnswer(status.as_u16()))
}

/// The value of `resource_metadata="..."` in a `WWW-Authenticate` header.
fn resource_metadata(header: &str) -> Option<&str> {
    let (_, rest) = header.split_once("resource_metadata=\"")?;
    rest.split_once('"').map(|(value, _)| value)
}

impl Issuer {
    /// Finds out who signs people in at `server`.
    pub(crate) async fn discover(http: &Client, policy: Policy, server: &Url) -> Result<Self> {
        let me = server.join("api/me").map_err(|_| Error::BadAddress)?;
        let response = http
            .get(me)
            .header(ACCEPT, "application/json")
            .send()
            .await?;
        if response.status() != StatusCode::UNAUTHORIZED {
            return Err(Error::SignInNotOffered);
        }
        let metadata = response
            .headers()
            .get(WWW_AUTHENTICATE)
            .and_then(|value| value.to_str().ok())
            .and_then(resource_metadata)
            .and_then(|value| Url::parse(value).ok())
            .ok_or(Error::SignInNotOffered)?;
        if metadata.origin() != server.origin() {
            return Err(Error::UnsafeSignIn("its description is on another site"));
        }
        let resource: Resource = json(http.get(metadata).send().await?).await?;
        let origin = resource
            .authorization_servers
            .first()
            .ok_or(Error::SignInNotOffered)?;
        Self::at(http, policy, origin).await
    }

    /// Reads the addresses of the issuer at `origin`.
    pub(crate) async fn at(http: &Client, policy: Policy, origin: &str) -> Result<Self> {
        let origin = Url::parse(origin).map_err(|_| Error::SignInNotOffered)?;
        if !policy.allows_issuer(&origin) {
            return Err(Error::UnsafeSignIn("it is not run by Cloudflare Access"));
        }
        let address = origin
            .join("/.well-known/oauth-authorization-server")
            .map_err(|_| Error::SignInNotOffered)?;
        let found: Metadata = json(http.get(address).send().await?).await?;
        let checked = |endpoint: &str| {
            let url = Url::parse(endpoint).map_err(|_| Error::SignInNotOffered)?;
            if url.origin() == origin.origin() {
                Ok(url)
            } else {
                Err(Error::UnsafeSignIn("it uses more than one site"))
            }
        };
        let registration = found.registration_endpoint.ok_or(Error::SignInNotOffered)?;
        Ok(Self {
            authorization: checked(&found.authorization_endpoint)?,
            token: checked(&found.token_endpoint)?,
            registration: checked(&registration)?,
            revocation: found
                .revocation_endpoint
                .as_deref()
                .map(checked)
                .transpose()?,
            origin,
        })
    }

    /// Signs a person in with the browser that `open` shows an address in.
    /// Returns this app's client id with the tokens.
    pub(crate) async fn sign_in(
        &self,
        http: &Client,
        server: &Url,
        open: impl FnOnce(&Url),
    ) -> Result<(String, Tokens)> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(Error::Local)?;
        let port = listener.local_addr().map_err(Error::Local)?.port();
        let redirect = format!("http://127.0.0.1:{port}/callback");
        let resource = server.as_str().trim_end_matches('/');
        let registered: Registered = json(
            http.post(self.registration.clone())
                .json(&serde_json::json!({
                    "client_name": "cheaperdrive",
                    "redirect_uris": [redirect],
                    "token_endpoint_auth_method": "none",
                    "grant_types": ["authorization_code", "refresh_token"],
                    "response_types": ["code"],
                    "resource": resource,
                }))
                .send()
                .await?,
        )
        .await?;

        let state = random(32)?;
        let verifier = random(32)?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let mut address = self.authorization.clone();
        address
            .query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &registered.client_id)
            .append_pair("redirect_uri", &redirect)
            .append_pair("state", &state)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("resource", resource);
        open(&address);

        let code = timeout(SIGN_IN_TIMEOUT, wait_for_code(&listener, &state))
            .await
            .map_err(|_| Error::SignInTimeout)??;
        let tokens = self
            .token(
                http,
                &[
                    ("grant_type", "authorization_code"),
                    ("code", code.expose()),
                    ("redirect_uri", &redirect),
                    ("client_id", &registered.client_id),
                    ("code_verifier", &verifier),
                ],
            )
            .await?;
        Ok((registered.client_id, tokens))
    }

    /// Gets a new access token. The answer may replace the refresh token.
    pub(crate) async fn refresh(
        &self,
        http: &Client,
        client_id: &str,
        refresh_token: &Secret,
    ) -> Result<Tokens> {
        let form = [
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.expose()),
            ("client_id", client_id),
        ];
        match self.token(http, &form).await {
            Err(Error::SignInRefused(code)) if code == "invalid_grant" => Err(Error::SignInEnded),
            other => other,
        }
    }

    async fn token(&self, http: &Client, form: &[(&str, &str)]) -> Result<Tokens> {
        let response = http.post(self.token.clone()).form(form).send().await?;
        let status = response.status();
        if status.is_client_error() {
            let refused: OAuthError = response
                .json()
                .await
                .map_err(|_| Error::UnexpectedAnswer(status.as_u16()))?;
            return Err(Error::SignInRefused(error_code(&refused.error)));
        }
        json(response).await
    }

    /// Ends the sign-in at the issuer. An access token that is out already can
    /// work until it expires, 15 minutes at most by default.
    pub(crate) async fn revoke(
        &self,
        http: &Client,
        client_id: &str,
        refresh_token: &Secret,
    ) -> Result<()> {
        let Some(address) = self.revocation.clone() else {
            return Ok(());
        };
        let form = [("token", refresh_token.expose()), ("client_id", client_id)];
        let status = http.post(address).form(&form).send().await?.status();
        if status.is_success() {
            Ok(())
        } else {
            Err(Error::UnexpectedAnswer(status.as_u16()))
        }
    }
}

/// What a request to the local page means.
#[derive(Debug, PartialEq, Eq)]
enum Callback {
    Code(Secret),
    Refused(String),
    /// Not the answer to this sign-in; keep waiting.
    Other,
}

/// Reads the request line of a request to the local page. Any program or web
/// page can send one, so only a request with this sign-in's `state` counts.
fn parse_callback(line: &str, state: &str) -> Callback {
    let mut words = line.split(' ');
    let (Some("GET"), Some(target)) = (words.next(), words.next()) else {
        return Callback::Other;
    };
    let Ok(url) = Url::parse("http://127.0.0.1").and_then(|base| base.join(target)) else {
        return Callback::Other;
    };
    let value = |name: &str| {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.into_owned())
    };
    if url.path() != "/callback" || value("state").as_deref() != Some(state) {
        return Callback::Other;
    }
    match (value("code"), value("error")) {
        (Some(code), None) => Callback::Code(Secret::new(code)),
        (_, Some(code)) => Callback::Refused(error_code(&code)),
        (None, None) => Callback::Other,
    }
}

/// Waits for the browser to come back with the answer. Each connection is read
/// on its own, so a silent one does not hold up the browser.
async fn wait_for_code(listener: &TcpListener, state: &str) -> Result<Secret> {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) if connections.len() < MAX_CONNECTIONS => {
                    connections.spawn(answer(stream, state.to_owned()));
                }
                Ok(_) => {}
                // For example a connection that is gone already.
                Err(_) => sleep(Duration::from_millis(50)).await,
            },
            Some(answered) = connections.join_next() => match answered {
                Ok(Callback::Code(code)) => return Ok(code),
                Ok(Callback::Refused(code)) => return Err(Error::SignInRefused(code)),
                Ok(Callback::Other) | Err(_) => {}
            },
        }
    }
}

/// Reads and answers one request to the local page.
async fn answer(mut stream: TcpStream, state: String) -> Callback {
    let Ok(Some(line)) = timeout(Duration::from_secs(5), request_line(&mut stream)).await else {
        return Callback::Other;
    };
    let callback = parse_callback(&line, &state);
    let (status, text) = match callback {
        Callback::Code(_) => (
            "200 OK",
            "You are signed in. Close this tab and go back to cheaperdrive.",
        ),
        Callback::Refused(_) => ("200 OK", "The sign-in was refused. You can close this tab."),
        Callback::Other => ("404 Not Found", "Nothing here."),
    };
    let answer = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{text}",
        text.len()
    );
    // The browser may be gone already; the code counts all the same.
    let _ = timeout(Duration::from_secs(5), async {
        stream.write_all(answer.as_bytes()).await?;
        stream.shutdown().await
    })
    .await;
    callback
}

/// Reads a whole request head and returns its first line.
async fn request_line(stream: &mut TcpStream) -> Option<String> {
    let mut head = Vec::new();
    let mut chunk = [0; 1024];
    while !head.windows(4).any(|window| window == b"\r\n\r\n") {
        let read = stream.read(&mut chunk).await.ok()?;
        if read == 0 || head.len() + read > MAX_REQUEST {
            return None;
        }
        head.extend_from_slice(chunk.get(..read)?);
    }
    let text = String::from_utf8(head).ok()?;
    text.lines().next().map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_access_over_https_may_sign_in() {
        let allowed = |url| Policy::Cloudflare.allows_issuer(&Url::parse(url).unwrap());
        assert!(allowed("https://team.cloudflareaccess.com"));
        for url in [
            "http://team.cloudflareaccess.com",
            "https://cloudflareaccess.com.evil.example",
            "https://evilcloudflareaccess.com",
            "https://drive.example.com",
            "https://127.0.0.1",
        ] {
            assert!(!allowed(url), "{url}");
        }
    }

    #[test]
    fn only_the_answer_to_this_sign_in_counts() {
        let code = |line| parse_callback(line, "s1");
        assert_eq!(
            code("GET /callback?code=abc&state=s1 HTTP/1.1"),
            Callback::Code(Secret::new("abc".into()))
        );
        assert_eq!(
            code("GET /callback?error=access_denied&state=s1 HTTP/1.1"),
            Callback::Refused("access_denied".into())
        );
        assert_eq!(
            code("GET /callback?error=%1b[31mred&state=s1 HTTP/1.1"),
            Callback::Refused("unknown".into())
        );
        for line in [
            "GET /callback?code=abc&state=s2 HTTP/1.1",
            "GET /callback?code=abc HTTP/1.1",
            "GET /other?code=abc&state=s1 HTTP/1.1",
            "GET /callback?state=s1 HTTP/1.1",
            "POST /callback?code=abc&state=s1 HTTP/1.1",
            "GET",
            "",
        ] {
            assert_eq!(code(line), Callback::Other, "{line}");
        }
    }

    #[test]
    fn reads_the_metadata_address_from_the_header() {
        let header = r#"Bearer realm="OAuth", resource_metadata="https://a.example/x""#;
        assert_eq!(resource_metadata(header), Some("https://a.example/x"));
        assert_eq!(resource_metadata("Bearer"), None);
    }
}
