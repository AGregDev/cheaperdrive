//! Hashing throughput: `hash_reader` over in-memory data and one-shot
//! `Hasher::update`, at 4 KiB, 1 MiB and 64 MiB.
//!
//! Run with `cargo bench -p cheaperdrive-hash`. Add `-- --quick` for a fast,
//! less precise run.

use std::hint::black_box;

use cheaperdrive_hash::{Hasher, hash_reader};
use criterion::{BenchmarkId, Criterion, Throughput, criterion_group, criterion_main};

const SIZES: [(&str, usize); 3] = [
    ("4KiB", 4 * 1024),
    ("1MiB", 1024 * 1024),
    ("64MiB", 64 * 1024 * 1024),
];

/// Deterministic filler bytes.
fn data(len: usize) -> Vec<u8> {
    (0..len)
        .map(|i| u8::try_from(i % 251).unwrap_or(0))
        .collect()
}

fn hashing(c: &mut Criterion) {
    let mut group = c.benchmark_group("hash");
    // The 64 MiB case takes about 10 ms per iteration; 10 samples keep runs short.
    group.sample_size(10);
    for (label, len) in SIZES {
        let input = data(len);
        group.throughput(Throughput::Bytes(u64::try_from(len).unwrap_or(u64::MAX)));
        group.bench_with_input(
            BenchmarkId::new("hash_reader", label),
            &input,
            |b, input| {
                b.iter(|| hash_reader(black_box(input.as_slice())));
            },
        );
        group.bench_with_input(BenchmarkId::new("update", label), &input, |b, input| {
            b.iter(|| {
                let mut hasher = Hasher::new();
                hasher.update(black_box(input));
                hasher.finalize()
            });
        });
    }
    group.finish();
}

criterion_group!(benches, hashing);
criterion_main!(benches);
