//! `connect`, `status` and `disconnect`.

use std::io::{self, Write};
use std::process::{Command, Stdio};

use anyhow::{Context, Result, bail};
use cheaperdrive_client::{
    Error, KeyringStore, Policy, Session, Store, disconnect as end, server_address,
};

/// Most characters in a PC's name, as in `packages/api/src/devices.ts`.
const MAX_NAME: usize = 60;

fn runtime() -> Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .context("cannot start")
}

fn say(text: &str) -> Result<()> {
    writeln!(io::stdout().lock(), "{text}").context("cannot write to stdout")
}

/// The computer's name, as the first suggestion for the PC's name.
fn computer_name() -> String {
    ["COMPUTERNAME", "HOSTNAME"]
        .iter()
        .find_map(|name| std::env::var(name).ok())
        .map(|name| name.trim().chars().take(MAX_NAME).collect::<String>())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "My PC".to_owned())
}

/// Shows an address in the browser. The address is one argument and never goes
/// through a shell. A failure is fine: the address is printed as well.
fn open_browser(address: &str) {
    let mut command = if cfg!(windows) {
        let mut command = Command::new("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else if cfg!(target_os = "macos") {
        Command::new("open")
    } else {
        Command::new("xdg-open")
    };
    let _ = command
        .arg(address)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

/// Connects this PC to the cheaperdrive at `address`.
pub fn connect(address: &str, name: Option<String>) -> Result<()> {
    let server = server_address(address, Policy::Cloudflare)?;
    let name = name.unwrap_or_else(computer_name);
    runtime()?.block_on(async {
        let open = |url: &cheaperdrive_client::Url| {
            // Not worth stopping for: the browser opens anyway.
            let _ = say(&format!(
                "Sign in with your browser. If it does not open, go to:\n{url}"
            ));
            open_browser(url.as_str());
        };
        let session = Session::connect(&KeyringStore, Policy::Cloudflare, &server, &name, open)
            .await
            .context("this PC is not connected")?;
        let me = session.me().await?;
        say(&format!(
            "Connected to {} as {}.",
            session.address(),
            me.user.email
        ))
    })
}

/// Says what this PC is connected to, and checks that it still is.
pub fn status() -> Result<()> {
    runtime()?.block_on(async {
        let me = match Session::resume(&KeyringStore, Policy::Cloudflare).await? {
            None => return say("This PC is not connected."),
            Some(session) => session.me().await.map(|me| (session, me)),
        };
        match me {
            Ok((session, me)) => say(&format!(
                "Connected to {} as {}.",
                session.address(),
                me.user.email
            )),
            Err(error @ Error::Disconnected) => {
                KeyringStore.clear()?;
                Err(error.into())
            }
            Err(error) => Err(error.into()),
        }
    })
}

/// Disconnects this PC.
pub fn disconnect() -> Result<()> {
    match runtime()?.block_on(end(&KeyringStore, Policy::Cloudflare)) {
        Ok(true) => say("This PC is disconnected."),
        Ok(false) => say("This PC is not connected."),
        Err(error @ Error::Store(_)) => Err(error.into()),
        Err(error) => {
            bail!(
                "this PC has forgotten its sign-in, but may still be on your list ({error}): \
                 disconnect it on the PCs page as well"
            )
        }
    }
}
