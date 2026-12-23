//! What can go wrong between this PC and a cheaperdrive.

use thiserror::Error;

/// A [`std::result::Result`] with this crate's [`Error`].
pub type Result<T> = std::result::Result<T, Error>;

/// What can go wrong between this PC and a cheaperdrive.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum Error {
    /// The address is not the `https://` address of a site.
    #[error("this is not a cheaperdrive address: use one like https://drive.example.com")]
    BadAddress,
    /// This PC is connected to another cheaperdrive; holds its address.
    #[error("this PC is connected to {0}; disconnect it first")]
    ConnectedElsewhere(String),
    /// Access did not offer browser sign-in for apps at this address.
    #[error(
        "this address does not offer sign-in for apps; the owner has to turn on Managed OAuth \
         for it in Cloudflare Access"
    )]
    SignInNotOffered,
    /// The sign-in pointed somewhere it must not.
    #[error("the sign-in at this address is not safe to use: {0}")]
    UnsafeSignIn(&'static str),
    /// The person or Access refused the sign-in; holds the OAuth error code.
    #[error("the sign-in was refused ({0})")]
    SignInRefused(String),
    /// Nobody finished the sign-in in time.
    #[error("nobody signed in within 5 minutes")]
    SignInTimeout,
    /// The stored sign-in ended, or was ended.
    #[error("the sign-in on this PC has ended; connect it again")]
    SignInEnded,
    /// Somebody disconnected this PC.
    #[error("this PC was disconnected from cheaperdrive")]
    Disconnected,
    /// The connection is forgotten, but the server may not know it.
    #[error(
        "this PC has forgotten its sign-in, but may still be on your list: disconnect it on the \
         PCs page as well"
    )]
    StillListed(#[source] Box<Error>),
    /// The Worker refused a request.
    #[error("cheaperdrive refused the request: {message} ({code})")]
    Refused {
        /// The code in `error.code`.
        code: String,
        /// The message for people.
        message: String,
    },
    /// An answer that is not from a cheaperdrive, or not one this version knows.
    #[error("unexpected answer from the server (status {0})")]
    UnexpectedAnswer(u16),
    /// The network or the server failed. The address is left out: the ones of
    /// a sign-in can hold secrets.
    #[error("cannot reach the server")]
    Network(#[source] reqwest::Error),
    /// The operating system's store for secrets failed.
    #[error("cannot use this computer's store for passwords")]
    Store(#[source] keyring::Error),
    /// The stored connection cannot be read, for example from a newer version.
    #[error("the stored connection cannot be read; connect this PC again")]
    BadStoredConnection,
    /// This computer refused something basic, such as a local port.
    #[error("cannot prepare the sign-in on this computer")]
    Local(#[source] std::io::Error),
}

impl From<reqwest::Error> for Error {
    fn from(error: reqwest::Error) -> Self {
        Self::Network(error.without_url())
    }
}
