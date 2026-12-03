//! The official BLAKE3 test vectors in `tests/vectors.json`.
//!
//! The web app checks the WebAssembly build against the same file
//! (`apps/web/src/hash/blake3.test.ts`), so the CLI and the browser are held
//! to one list of expected digests.

use cheaperdrive_hash::{Hasher, hash_reader};
use serde_json::Value;

/// The test-vector input: byte `i` is `i % 251`.
fn input(len: usize) -> Vec<u8> {
    (0..len)
        .map(|i| u8::try_from(i % 251).unwrap_or(0))
        .collect()
}

/// Reads `(input_len, expected hex digest)` pairs from `vectors.json`.
///
/// Returns `None` if the file does not have the expected shape.
fn try_cases() -> Option<Vec<(usize, String)>> {
    let doc: Value = serde_json::from_str(include_str!("vectors.json")).ok()?;
    doc.get("cases")?
        .as_array()?
        .iter()
        .map(|case| {
            let len = usize::try_from(case.get("input_len")?.as_u64()?).ok()?;
            let hash = case.get("hash")?.as_str()?.to_owned();
            Some((len, hash))
        })
        .collect()
}

/// [`try_cases`], failing the test if `vectors.json` is malformed.
fn cases() -> Vec<(usize, String)> {
    let cases = try_cases();
    assert!(cases.is_some(), "tests/vectors.json is malformed");
    cases.unwrap_or_default()
}

#[test]
fn file_lists_all_expected_lengths() {
    let lengths: Vec<usize> = cases().into_iter().map(|(len, _)| len).collect();
    assert_eq!(
        lengths,
        [
            0, 1, 1023, 1024, 1025, 2048, 2049, 3072, 3073, 4096, 4097, 5120, 5121, 6144, 6145,
            7168, 7169, 8192, 8193, 16384, 31744, 102_400
        ]
    );
}

#[test]
fn one_shot_matches_official_vectors() {
    for (len, expected) in cases() {
        let mut hasher = Hasher::new();
        hasher.update(&input(len));
        assert_eq!(hasher.finalize().to_hex(), expected, "input_len {len}");
    }
}

#[test]
fn streaming_matches_official_vectors() {
    for (len, expected) in cases() {
        let data = input(len);
        assert_eq!(
            hash_reader(data.as_slice()).unwrap().to_hex(),
            expected,
            "input_len {len} (hash_reader)"
        );
        for step in [1, 63, 64, 1023, 1025] {
            let mut hasher = Hasher::new();
            for piece in data.chunks(step) {
                hasher.update(piece);
            }
            assert_eq!(
                hasher.finalize().to_hex(),
                expected,
                "input_len {len} step {step}"
            );
        }
    }
}
