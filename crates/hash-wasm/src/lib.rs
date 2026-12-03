//! WebAssembly bindings of [`cheaperdrive_hash`] for the browser.
//!
//! `just wasm` builds this crate for `wasm32-unknown-unknown` and runs
//! `wasm-bindgen --target web`, which writes the module and its JS glue to
//! `apps/web/src/hash/generated/`. The browser therefore hashes with the same
//! code as the CLI.

use cheaperdrive_hash::Hasher;
use wasm_bindgen::prelude::wasm_bindgen;

/// An incremental BLAKE3 hasher, exported to JavaScript as `Blake3Hasher`.
#[wasm_bindgen]
#[derive(Debug, Clone, Default)]
pub struct Blake3Hasher(Hasher);

#[wasm_bindgen]
impl Blake3Hasher {
    /// Creates a hasher with no input yet.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self(Hasher::new())
    }

    /// Feeds more input into the hasher.
    pub fn update(&mut self, data: &[u8]) {
        self.0.update(data);
    }

    /// Returns the digest of everything fed so far, as 64 lowercase hex characters.
    ///
    /// The hasher can keep being updated afterwards.
    #[wasm_bindgen(js_name = finalizeHex)]
    #[must_use]
    pub fn finalize_hex(&self) -> String {
        self.0.finalize().to_hex()
    }
}

/// Hashes `data` in one call and returns 64 lowercase hex characters.
#[wasm_bindgen(js_name = blake3Hex)]
#[must_use]
pub fn blake3_hex(data: &[u8]) -> String {
    let mut hasher = Hasher::new();
    hasher.update(data);
    hasher.finalize().to_hex()
}

#[cfg(test)]
mod tests {
    use super::*;

    const EMPTY: &str = "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";
    const ABC: &str = "6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85";

    #[test]
    fn one_shot_matches_known_digests() {
        assert_eq!(blake3_hex(b""), EMPTY);
        assert_eq!(blake3_hex(b"abc"), ABC);
    }

    #[test]
    fn incremental_matches_one_shot() {
        let mut hasher = Blake3Hasher::new();
        assert_eq!(hasher.finalize_hex(), EMPTY);
        hasher.update(b"a");
        hasher.update(b"");
        hasher.update(b"bc");
        assert_eq!(hasher.finalize_hex(), ABC);
        assert_eq!(Blake3Hasher::default().finalize_hex(), EMPTY);
    }
}
