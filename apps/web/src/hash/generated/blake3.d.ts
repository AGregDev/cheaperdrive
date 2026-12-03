/* tslint:disable */
/* eslint-disable */

/**
 * An incremental BLAKE3 hasher, exported to JavaScript as `Blake3Hasher`.
 */
export class Blake3Hasher {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Returns the digest of everything fed so far, as 64 lowercase hex characters.
     *
     * The hasher can keep being updated afterwards.
     */
    finalizeHex(): string;
    /**
     * Creates a hasher with no input yet.
     */
    constructor();
    /**
     * Feeds more input into the hasher.
     */
    update(data: Uint8Array | number[]): void;
}

/**
 * Hashes `data` in one call and returns 64 lowercase hex characters.
 */
export function blake3Hex(data: Uint8Array | number[]): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_blake3hasher_free: (a: number, b: number) => void;
    readonly blake3Hex: (a: number, b: number) => [number, number];
    readonly blake3hasher_finalizeHex: (a: number) => [number, number];
    readonly blake3hasher_new: () => number;
    readonly blake3hasher_update: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
