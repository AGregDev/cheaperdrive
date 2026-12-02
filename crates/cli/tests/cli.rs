//! Runs the built `cheaperdrive` binary.

use std::error::Error;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_cheaperdrive");
const ABC: &str = "6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85";
const EMPTY: &str = "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";

/// Temp file removed on drop.
struct TempFile(PathBuf);

impl TempFile {
    fn new(name: &str, contents: &[u8]) -> Result<Self, Box<dyn Error>> {
        let path = std::env::temp_dir().join(format!("cheaperdrive-{}-{name}", std::process::id()));
        fs::write(&path, contents)?;
        Ok(Self(path))
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[test]
fn hash_prints_hex_and_path() -> Result<(), Box<dyn Error>> {
    let file = TempFile::new("abc.txt", b"abc")?;
    let output = Command::new(BIN).arg("hash").arg(&file.0).output()?;
    assert!(output.status.success());
    let expected = format!("{ABC}  {}\n", file.0.display());
    assert_eq!(String::from_utf8(output.stdout)?, expected);
    Ok(())
}

#[test]
fn hash_missing_file_fails_but_hashes_the_rest() -> Result<(), Box<dyn Error>> {
    let file = TempFile::new("empty.txt", b"")?;
    let missing = file.0.with_file_name("cheaperdrive-does-not-exist");
    let output = Command::new(BIN)
        .arg("hash")
        .arg(&missing)
        .arg(&file.0)
        .output()?;
    assert!(!output.status.success());
    let stdout = String::from_utf8(output.stdout)?;
    assert!(stdout.starts_with(&format!("{EMPTY}  ")), "{stdout}");
    let stderr = String::from_utf8(output.stderr)?;
    assert!(stderr.contains("cheaperdrive-does-not-exist"), "{stderr}");
    Ok(())
}

#[test]
fn backup_is_not_implemented() -> Result<(), Box<dyn Error>> {
    let output = Command::new(BIN).arg("backup").output()?;
    assert!(!output.status.success());
    assert!(String::from_utf8(output.stderr)?.contains("not implemented yet"));
    Ok(())
}

#[test]
fn export_is_not_implemented() -> Result<(), Box<dyn Error>> {
    let output = Command::new(BIN).arg("export").output()?;
    assert!(!output.status.success());
    Ok(())
}

#[test]
fn version_flag_works() -> Result<(), Box<dyn Error>> {
    let output = Command::new(BIN).arg("--version").output()?;
    assert!(output.status.success());
    assert!(String::from_utf8(output.stdout)?.starts_with("cheaperdrive "));
    Ok(())
}
