//! Shared BLAKE3 hashing for the cheaperdrive CLI and the browser.
//!
//! Both clients use this crate (the browser through WebAssembly), so a file
//! uploaded from either one is recognised as unchanged by the other.

use std::fmt;
use std::io::{self, Read};
use std::str::FromStr;

use thiserror::Error;

/// Length of a digest in bytes.
pub const DIGEST_LEN: usize = 32;

/// Size of the buffer [`hash_reader`] streams through, in bytes.
pub const CHUNK_SIZE: usize = 64 * 1024;

const HEX: &[u8; 16] = b"0123456789abcdef";

/// A 32-byte BLAKE3 digest.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Digest([u8; DIGEST_LEN]);

impl Digest {
    /// Wraps raw digest bytes.
    #[must_use]
    pub const fn from_bytes(bytes: [u8; DIGEST_LEN]) -> Self {
        Self(bytes)
    }

    /// Returns the raw digest bytes.
    #[must_use]
    pub const fn as_bytes(&self) -> &[u8; DIGEST_LEN] {
        &self.0
    }

    /// Returns the digest as 64 lowercase hexadecimal characters.
    #[must_use]
    pub fn to_hex(&self) -> String {
        let mut out = String::with_capacity(DIGEST_LEN * 2);
        for byte in self.0 {
            out.push(char::from(HEX[usize::from(byte >> 4)]));
            out.push(char::from(HEX[usize::from(byte & 0x0f)]));
        }
        out
    }
}

impl fmt::Display for Digest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_hex())
    }
}

impl fmt::Debug for Digest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Digest({})", self.to_hex())
    }
}

impl AsRef<[u8]> for Digest {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

/// Error returned when a string is not a valid hexadecimal digest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum ParseDigestError {
    /// The string does not have exactly 64 bytes.
    #[error("digest must be 64 hex characters, got {actual} bytes")]
    InvalidLength {
        /// Number of bytes in the input string.
        actual: usize,
    },
    /// The string contains a character that is not a hexadecimal digit.
    #[error("invalid hex character at byte {index}")]
    InvalidCharacter {
        /// Byte offset of the offending character.
        index: usize,
    },
}

const fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

impl FromStr for Digest {
    type Err = ParseDigestError;

    /// Parses 64 hexadecimal characters; upper and lower case are accepted.
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let bytes = s.as_bytes();
        if bytes.len() != DIGEST_LEN * 2 {
            return Err(ParseDigestError::InvalidLength {
                actual: bytes.len(),
            });
        }
        let mut out = [0u8; DIGEST_LEN];
        let (pairs, _) = bytes.as_chunks::<2>();
        for (i, ([hi, lo], slot)) in pairs.iter().zip(out.iter_mut()).enumerate() {
            let hi = hex_value(*hi).ok_or(ParseDigestError::InvalidCharacter { index: i * 2 })?;
            let lo =
                hex_value(*lo).ok_or(ParseDigestError::InvalidCharacter { index: i * 2 + 1 })?;
            *slot = (hi << 4) | lo;
        }
        Ok(Self(out))
    }
}

/// An incremental BLAKE3 hasher.
#[derive(Debug, Clone, Default)]
pub struct Hasher(blake3::Hasher);

impl Hasher {
    /// Creates a hasher with no input yet.
    #[must_use]
    pub fn new() -> Self {
        Self(blake3::Hasher::new())
    }

    /// Feeds more input into the hasher.
    pub fn update(&mut self, data: &[u8]) {
        self.0.update(data);
    }

    /// Returns the digest of everything fed so far.
    ///
    /// The hasher can keep being updated afterwards.
    #[must_use]
    pub fn finalize(&self) -> Digest {
        Digest(*self.0.finalize().as_bytes())
    }
}

/// Hashes everything `reader` yields, streaming in [`CHUNK_SIZE`] chunks.
///
/// The input is never held in memory as a whole.
///
/// # Errors
///
/// Returns any I/O error from `reader`, other than `Interrupted`, which is retried.
pub fn hash_reader<R: Read>(mut reader: R) -> Result<Digest, io::Error> {
    let mut hasher = Hasher::new();
    let mut buf = vec![0u8; CHUNK_SIZE];
    loop {
        match reader.read(&mut buf) {
            Ok(0) => return Ok(hasher.finalize()),
            Ok(n) => hasher.update(&buf[..n]),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EMPTY: &str = "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";

    /// Deterministic filler bytes.
    fn data(len: usize) -> Vec<u8> {
        (0..len)
            .map(|i| u8::try_from(i % 251).unwrap_or(0))
            .collect()
    }

    /// A reader that returns at most `step` bytes per call.
    struct Trickle<'a> {
        data: &'a [u8],
        step: usize,
    }

    impl Read for Trickle<'_> {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let n = self.step.min(buf.len()).min(self.data.len());
            buf[..n].copy_from_slice(&self.data[..n]);
            self.data = &self.data[n..];
            Ok(n)
        }
    }

    #[test]
    fn empty_input_matches_official_vector() {
        assert_eq!(Hasher::new().finalize().to_hex(), EMPTY);
        assert_eq!(hash_reader(io::empty()).unwrap().to_hex(), EMPTY);
    }

    #[test]
    fn abc_matches_blake3_crate() {
        let mut hasher = Hasher::new();
        hasher.update(b"abc");
        assert_eq!(
            hasher.finalize().to_hex(),
            blake3::hash(b"abc").to_hex().to_string()
        );
        assert_eq!(
            hash_reader(&b"abc"[..]).unwrap().to_hex(),
            "6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85"
        );
    }

    #[test]
    fn streaming_in_odd_chunks_equals_one_shot() {
        for len in [0, 1, 1023, 1024, 1025, (1 << 20) + 7] {
            let input = data(len);
            let expected = Digest::from_bytes(*blake3::hash(&input).as_bytes());
            for step in [1, 7, 1000, 1024, 4096, CHUNK_SIZE + 3] {
                let got = hash_reader(Trickle { data: &input, step }).unwrap();
                assert_eq!(got, expected, "len {len} step {step}");
            }
            let mut hasher = Hasher::new();
            for piece in input.chunks(333) {
                hasher.update(piece);
            }
            assert_eq!(hasher.finalize(), expected, "len {len} update");
        }
    }

    #[test]
    fn hex_round_trip() {
        let digest = Hasher::new().finalize();
        let hex = digest.to_hex();
        assert_eq!(hex.len(), 64);
        assert_eq!(hex, hex.to_lowercase());
        assert_eq!(digest.to_string(), hex);
        assert_eq!(hex.parse::<Digest>().unwrap(), digest);
        assert_eq!(hex.to_uppercase().parse::<Digest>().unwrap(), digest);
        assert_eq!(digest.as_bytes().len(), DIGEST_LEN);
    }

    #[test]
    fn invalid_hex_is_rejected() {
        assert_eq!(
            "".parse::<Digest>(),
            Err(ParseDigestError::InvalidLength { actual: 0 })
        );
        assert_eq!(
            "ab".parse::<Digest>(),
            Err(ParseDigestError::InvalidLength { actual: 2 })
        );
        let too_long = format!("{EMPTY}0");
        assert_eq!(
            too_long.parse::<Digest>(),
            Err(ParseDigestError::InvalidLength { actual: 65 })
        );
        let mut bad = EMPTY.to_owned();
        bad.replace_range(5..6, "g");
        assert_eq!(
            bad.parse::<Digest>(),
            Err(ParseDigestError::InvalidCharacter { index: 5 })
        );
        let non_ascii = "\u{e9}".repeat(32);
        assert_eq!(
            non_ascii.parse::<Digest>(),
            Err(ParseDigestError::InvalidCharacter { index: 0 })
        );
    }
}
