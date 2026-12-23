//! Requests to the Worker as a connected PC.

use std::time::Duration;

use reqwest::header::{ACCEPT, ORIGIN};
use reqwest::{Client, Method, StatusCode, Url};
use serde::Deserialize;
use serde_json::Value;

use crate::oauth::{Issuer, Policy};
use crate::{Connection, Error, Result, Secret, Store};

/// The header with this PC's key.
const DEVICE_KEY_HEADER: &str = "Cheaperdrive-Device";

/// The signed-in person, from `GET /api/me`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Me {
    /// Who this PC acts for.
    pub user: User,
}

/// A person.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct User {
    /// Their email address.
    pub email: String,
}

#[derive(Debug, Deserialize)]
struct Device {
    id: String,
}

#[derive(Debug, Deserialize)]
struct Connected {
    device: Device,
    key: Secret,
}

#[derive(Debug, Deserialize)]
struct ErrorBody {
    error: ErrorDetail,
}

#[derive(Debug, Deserialize)]
struct ErrorDetail {
    code: String,
    message: String,
}

fn http_client(policy: Policy) -> Result<Client> {
    let builder = Client::builder()
        .user_agent(concat!("cheaperdrive/", env!("CARGO_PKG_VERSION")))
        // A redirect could carry a token to another site.
        .redirect(reqwest::redirect::Policy::none())
        .https_only(policy == Policy::Cloudflare)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_mins(1));
    // Tests talk to this computer, never through a proxy.
    let builder = match policy {
        Policy::Cloudflare => builder,
        Policy::Loopback => builder.no_proxy(),
    };
    Ok(builder.build()?)
}

/// The address of a cheaperdrive as a person types it: `https://` may be
/// missing, and everything after the host is dropped.
///
/// # Errors
///
/// [`Error::BadAddress`] when there is no `https` site in it.
pub fn server_address(text: &str, policy: Policy) -> Result<Url> {
    let text = text.trim();
    let full = if text.contains("://") {
        text.to_owned()
    } else {
        format!("https://{text}")
    };
    let url = Url::parse(&full).map_err(|_| Error::BadAddress)?;
    if !policy.allows_server(&url) || !url.username().is_empty() || url.password().is_some() {
        return Err(Error::BadAddress);
    }
    url.join("/").map_err(|_| Error::BadAddress)
}

/// A connected PC that can call the Worker.
#[derive(Debug)]
pub struct Session {
    http: Client,
    server: Url,
    issuer: Issuer,
    access_token: Secret,
    connection: Connection,
}

/// One request; `device_key` is missing only while a PC is being connected.
async fn send(
    http: &Client,
    server: &Url,
    access_token: &Secret,
    device_key: Option<&Secret>,
    (method, path, body): (Method, &str, Option<&Value>),
) -> Result<reqwest::Response> {
    let address = server.join(path).map_err(|_| Error::BadAddress)?;
    let mut request = http
        .request(method, address)
        .bearer_auth(access_token.expose())
        .header(ACCEPT, "application/json")
        // The Worker's check against requests from other sites wants it.
        .header(ORIGIN, server.origin().ascii_serialization());
    if let Some(key) = device_key {
        request = request.header(DEVICE_KEY_HEADER, key.expose());
    }
    if let Some(body) = body {
        request = request.json(body);
    }
    let response = request.send().await?;
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    // Access answers 401 without a body of ours.
    let refused = response.json::<ErrorBody>().await.map(|body| body.error);
    Err(match refused {
        Ok(error) if error.code == "device_disconnected" => Error::Disconnected,
        Ok(error) => Error::Refused {
            code: printable(&error.code),
            message: printable(&error.message),
        },
        Err(_) if status == StatusCode::UNAUTHORIZED => Error::SignInEnded,
        Err(_) => Error::UnexpectedAnswer(status.as_u16()),
    })
}

/// Text from the server without control characters, for the terminal.
fn printable(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).take(300).collect()
}

async fn parse<T: for<'de> Deserialize<'de>>(response: reqwest::Response) -> Result<T> {
    let status = response.status().as_u16();
    response
        .json()
        .await
        .map_err(|_| Error::UnexpectedAnswer(status))
}

impl Session {
    /// Signs a person in and connects this PC to the cheaperdrive at `server`
    /// under `name`. `open` shows an address in the browser.
    ///
    /// A PC that was connected to the same address keeps its place in the
    /// list, unless it was disconnected or somebody else signs in now.
    ///
    /// # Errors
    ///
    /// When the sign-in, the Worker or the store fails. Nothing is stored then.
    pub async fn connect(
        store: &impl Store,
        policy: Policy,
        server: &Url,
        name: &str,
        open: impl FnOnce(&Url),
    ) -> Result<Self> {
        let before = match store.load() {
            Err(Error::BadStoredConnection) => None,
            other => other?,
        };
        if let Some(before) = &before
            && before.address != server.as_str()
        {
            return Err(Error::ConnectedElsewhere(before.address.clone()));
        }
        let http = http_client(policy)?;
        let issuer = Issuer::discover(&http, policy, server).await?;
        let (client_id, tokens) = issuer.sign_in(&http, server, open).await?;
        let refresh_token = tokens.refresh_token.ok_or(Error::SignInNotOffered)?;
        let access_token = tokens.access_token;

        let mut device = None;
        if let Some(before) = &before {
            let request = (Method::GET, "api/me", None);
            match send(
                &http,
                server,
                &access_token,
                Some(&before.device_key),
                request,
            )
            .await
            {
                Ok(_) => device = Some((before.device_id.clone(), before.device_key.clone())),
                Err(Error::Disconnected) => {}
                Err(error) => return Err(error),
            }
        }
        let (device_id, device_key) = if let Some(device) = device {
            device
        } else {
            let body = serde_json::json!({ "name": name });
            let request = (Method::POST, "api/devices", Some(&body));
            let response = send(&http, server, &access_token, None, request).await?;
            let connected: Connected = parse(response).await?;
            (connected.device.id, connected.key)
        };
        let connection = Connection {
            address: server.as_str().to_owned(),
            issuer: issuer.origin.as_str().to_owned(),
            client_id,
            refresh_token,
            device_id,
            device_key,
        };
        let session = Self {
            http,
            server: server.clone(),
            issuer,
            access_token,
            connection,
        };
        if let Err(error) = store.save(&session.connection) {
            // Without the stored key nobody could use this PC's entry.
            let _ = session.end().await;
            return Err(error);
        }
        // The sign-in from before is replaced. It ends by itself if this fails.
        if let Some(before) = before
            && before.issuer == session.issuer.origin.as_str()
        {
            let _ = session
                .issuer
                .revoke(&session.http, &before.client_id, &before.refresh_token)
                .await;
        }
        Ok(session)
    }

    /// Resumes the stored connection, or returns `None` when there is none.
    ///
    /// # Errors
    ///
    /// [`Error::SignInEnded`] when the person has to sign in again, and any
    /// failure of the network or the store.
    pub async fn resume(store: &impl Store, policy: Policy) -> Result<Option<Self>> {
        let Some(mut connection) = store.load()? else {
            return Ok(None);
        };
        let server = server_address(&connection.address, policy)?;
        let http = http_client(policy)?;
        let issuer = Issuer::at(&http, policy, &connection.issuer).await?;
        let tokens = issuer
            .refresh(&http, &connection.client_id, &connection.refresh_token)
            .await?;
        // The old token may be used up by now, so the new one is stored first.
        if let Some(refresh_token) = tokens.refresh_token {
            connection.refresh_token = refresh_token;
            store.save(&connection)?;
        }
        Ok(Some(Self {
            http,
            server,
            issuer,
            access_token: tokens.access_token,
            connection,
        }))
    }

    /// The address of the cheaperdrive.
    #[must_use]
    pub fn address(&self) -> &Url {
        &self.server
    }

    async fn request(&self, method: Method, path: &str) -> Result<reqwest::Response> {
        let key = Some(&self.connection.device_key);
        let request = (method, path, None);
        send(&self.http, &self.server, &self.access_token, key, request).await
    }

    /// Who this PC acts for.
    ///
    /// # Errors
    ///
    /// [`Error::Disconnected`] when somebody disconnected this PC, and any
    /// other failure of the request.
    pub async fn me(&self) -> Result<Me> {
        parse(self.request(Method::GET, "api/me").await?).await
    }

    /// Takes this PC off the person's list, then ends its sign-in.
    async fn end(&self) -> Result<()> {
        let path = format!("api/devices/{}", self.connection.device_id);
        let removed = match self.request(Method::DELETE, &path).await {
            Ok(_) | Err(Error::Disconnected) => Ok(()),
            Err(error) => Err(error),
        };
        let revoked = self
            .issuer
            .revoke(
                &self.http,
                &self.connection.client_id,
                &self.connection.refresh_token,
            )
            .await;
        removed.and(revoked)
    }
}

/// Disconnects this PC and forgets the connection, also when the server cannot
/// be reached. Returns `false` when this PC was not connected.
///
/// # Errors
///
/// When the store fails, or when the PC may still be on the person's list. The
/// connection is forgotten in the second case.
pub async fn disconnect(store: &impl Store, policy: Policy) -> Result<bool> {
    let ended = match Session::resume(store, policy).await {
        Ok(None) => return Ok(false),
        Ok(Some(session)) => session.end().await,
        Err(error) => Err(error),
    };
    store.clear()?;
    ended.map(|()| true)
}
