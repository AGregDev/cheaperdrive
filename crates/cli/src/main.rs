//! The `cheaperdrive` command line tool.

use std::fs::File;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand};
use tracing::{debug, error};
use tracing_subscriber::filter::LevelFilter;

/// Back up and export a cheaperdrive.
#[derive(Debug, Parser)]
#[command(version, about)]
struct Cli {
    /// Log debug detail to stderr.
    #[arg(short, long, global = true)]
    verbose: bool,

    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Print the BLAKE3 hash of each file.
    Hash {
        /// Files to hash.
        #[arg(required = true)]
        paths: Vec<PathBuf>,
    },
    /// Upload local folders to the drive (not implemented yet).
    Backup,
    /// Rebuild the folder tree on disk from the bucket (not implemented yet).
    Export,
}

fn hash_file(path: &Path) -> Result<cheaperdrive_hash::Digest> {
    let file = File::open(path).with_context(|| format!("cannot open {}", path.display()))?;
    debug!(path = %path.display(), "hashing");
    cheaperdrive_hash::hash_reader(file).with_context(|| format!("cannot read {}", path.display()))
}

fn run_hash(paths: &[PathBuf]) -> Result<()> {
    let mut stdout = io::stdout().lock();
    let mut failed = 0usize;
    for path in paths {
        match hash_file(path) {
            Ok(digest) => {
                writeln!(stdout, "{digest}  {}", path.display())
                    .context("cannot write to stdout")?;
            }
            Err(err) => {
                error!("{err:#}");
                failed += 1;
            }
        }
    }
    if failed > 0 {
        bail!("{failed} of {} files failed", paths.len() as u32);
    }
    Ok(())
}

fn run(cli: Cli) -> Result<()> {
    match cli.command {
        Command::Hash { paths } => run_hash(&paths),
        Command::Backup => bail!("backup is not implemented yet"),
        Command::Export => bail!("export is not implemented yet"),
    }
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let level = if cli.verbose {
        LevelFilter::DEBUG
    } else {
        LevelFilter::WARN
    };
    tracing_subscriber::fmt()
        .with_max_level(level)
        .with_writer(io::stderr)
        .without_time()
        .with_target(false)
        .init();

    match run(cli) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            error!("{err:#}");
            ExitCode::FAILURE
        }
    }
}
