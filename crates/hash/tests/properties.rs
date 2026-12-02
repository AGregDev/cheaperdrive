//! Property tests: streaming and chunked hashing always equal one-shot BLAKE3,
//! and hex digests round-trip.

use std::io::{self, Read};

use cheaperdrive_hash::{CHUNK_SIZE, DIGEST_LEN, Digest, Hasher, hash_reader};
use proptest::prelude::*;
use proptest::sample::Index;

/// Largest generated input, in bytes.
const MAX_LEN: usize = 256 * 1024;

/// Deterministic pseudo-random bytes (xorshift64*), so a failing case shrinks
/// on `(seed, len)` instead of on every byte.
fn bytes(seed: u64, len: usize) -> Vec<u8> {
    let mut state = seed | 1;
    let mut out = Vec::with_capacity(len + 8);
    while out.len() < len {
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        out.extend_from_slice(&state.wrapping_mul(0x2545_f491_4f6c_dd1d).to_le_bytes());
    }
    out.truncate(len);
    out
}

fn one_shot(data: &[u8]) -> Digest {
    Digest::from_bytes(*blake3::hash(data).as_bytes())
}

/// Input data: up to [`MAX_LEN`] bytes.
fn input() -> impl Strategy<Value = Vec<u8>> {
    (any::<u64>(), 0..=MAX_LEN).prop_map(|(seed, len)| bytes(seed, len))
}

/// What one `read` call of [`ShortReader`] does.
#[derive(Debug, Clone, Copy)]
enum Step {
    /// Return at most this many bytes (at least 1).
    Read(usize),
    /// Fail with `ErrorKind::Interrupted`, which `hash_reader` must retry.
    Interrupt,
}

fn step() -> impl Strategy<Value = Step> {
    prop_oneof![
        4 => (1..=16usize).prop_map(Step::Read),
        4 => (1..=CHUNK_SIZE + 1).prop_map(Step::Read),
        1 => Just(Step::Interrupt),
    ]
}

/// A reader that cycles through `steps`: short reads and interruptions.
struct ShortReader<'a> {
    data: &'a [u8],
    steps: &'a [Step],
    next: usize,
    /// Set after an interruption so the following call makes progress.
    interrupted: bool,
}

impl Read for ShortReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let step = self.steps[self.next % self.steps.len()];
        self.next += 1;
        let max = match step {
            Step::Interrupt if !self.interrupted => {
                self.interrupted = true;
                return Err(io::ErrorKind::Interrupted.into());
            }
            Step::Interrupt => 1,
            Step::Read(max) => max,
        };
        self.interrupted = false;
        let n = max.min(buf.len()).min(self.data.len());
        buf[..n].copy_from_slice(&self.data[..n]);
        self.data = &self.data[n..];
        Ok(n)
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    /// Feeding the input split at arbitrary points (empty pieces included)
    /// gives the one-shot digest.
    #[test]
    fn update_in_arbitrary_chunks_equals_one_shot(
        data in input(),
        cuts in prop::collection::vec(any::<Index>(), 0..32),
    ) {
        let mut cuts: Vec<usize> = cuts.iter().map(|c| c.index(data.len() + 1)).collect();
        cuts.push(data.len());
        cuts.sort_unstable();
        let mut hasher = Hasher::new();
        let mut start = 0;
        for end in cuts {
            hasher.update(&data[start..end]);
            start = end;
        }
        prop_assert_eq!(hasher.finalize(), one_shot(&data));
    }

    /// `hash_reader` over a reader with arbitrary short reads and
    /// interruptions gives the one-shot digest.
    #[test]
    fn hash_reader_with_short_reads_equals_one_shot(
        data in input(),
        steps in prop::collection::vec(step(), 1..16),
    ) {
        let reader = ShortReader { data: &data, steps: &steps, next: 0, interrupted: false };
        prop_assert_eq!(hash_reader(reader)?, one_shot(&data));
    }

    /// Hex formatting round-trips through parsing, in lower and upper case.
    #[test]
    fn hex_round_trips(raw in any::<[u8; DIGEST_LEN]>()) {
        let digest = Digest::from_bytes(raw);
        let hex = digest.to_hex();
        prop_assert_eq!(hex.len(), DIGEST_LEN * 2);
        prop_assert!(hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        prop_assert_eq!(digest.to_string(), hex.clone());
        prop_assert_eq!(hex.parse::<Digest>(), Ok(digest));
        prop_assert_eq!(hex.to_uppercase().parse::<Digest>(), Ok(digest));
        prop_assert_eq!(digest.as_bytes(), &raw);
    }
}
