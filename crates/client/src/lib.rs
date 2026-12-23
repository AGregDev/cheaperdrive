//! Connects a PC to a cheaperdrive (ADR 0024).
//!
//! A person signs in with their browser through Cloudflare Access (managed
//! OAuth). The PC keeps a refresh token and a key of its own in the operating
//! system's store for secrets. [`Session`] uses both to call the Worker.
//!
//! Secrets never appear in errors or in `Debug` output.

mod error;
mod oauth;
mod session;
mod store;

pub use error::{Error, Result};
pub use oauth::{Policy, SIGN_IN_TIMEOUT};
/// A web address, as used in this crate's functions.
pub use reqwest::Url;
pub use session::{Me, Session, User, disconnect, server_address};
pub use store::{Connection, KeyringStore, Secret, Store};
