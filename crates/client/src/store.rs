//! The stored connection: which cheaperdrive this PC belongs to, and the
//! secrets to reach it.

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::{Error, Result};

/// A value that must not be printed. `Debug` shows `[secret]`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    /// Wraps a secret value.
    #[must_use]
    pub fn new(value: String) -> Self {
        Self(value)
    }

    /// The value itself, to send it where it belongs.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[secret]")
    }
}

/// Everything this PC keeps to reach its cheaperdrive.
///
/// Windows allows 2,560 bytes for it, so it holds only what is needed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Connection {
    /// The address, like `https://drive.example.com/`.
    pub address: String,
    /// The Access team's address, which signs people in.
    pub issuer: String,
    /// This app's id at the issuer.
    pub client_id: String,
    /// Gets new access tokens until the sign-in ends.
    pub refresh_token: Secret,
    /// This PC's id.
    pub device_id: String,
    /// This PC's key.
    pub device_key: Secret,
}

/// Where the [`Connection`] is kept.
pub trait Store {
    /// The stored connection, or `None` when this PC is not connected.
    ///
    /// # Errors
    ///
    /// When the store fails, or what it holds cannot be read.
    fn load(&self) -> Result<Option<Connection>>;

    /// Stores the connection in place of the one before.
    ///
    /// # Errors
    ///
    /// When the store fails.
    fn save(&self, connection: &Connection) -> Result<()>;

    /// Forgets the connection. Does nothing when there is none.
    ///
    /// # Errors
    ///
    /// When the store fails.
    fn clear(&self) -> Result<()>;
}

/// The operating system's store for secrets: Credential Manager on Windows.
#[derive(Debug, Clone, Copy, Default)]
pub struct KeyringStore;

impl KeyringStore {
    fn entry() -> Result<keyring::Entry> {
        keyring::Entry::new("cheaperdrive", "connection").map_err(Error::Store)
    }
}

impl Store for KeyringStore {
    fn load(&self) -> Result<Option<Connection>> {
        match Self::entry()?.get_secret() {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|_| Error::BadStoredConnection),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(Error::Store(error)),
        }
    }

    fn save(&self, connection: &Connection) -> Result<()> {
        let bytes = serde_json::to_vec(connection).map_err(|_| Error::BadStoredConnection)?;
        Self::entry()?.set_secret(&bytes).map_err(Error::Store)
    }

    fn clear(&self) -> Result<()> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(Error::Store(error)),
        }
    }
}
