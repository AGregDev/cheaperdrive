/**
 * Encryption of S3 credentials at rest (ADR 0009): AES-256-GCM with the
 * `MASTER_KEY` Worker secret and a fresh 96-bit IV per record. The record's
 * id, endpoint and bucket are authenticated with it, so a ciphertext copied
 * to another row, or a row pointed at another server, does not decrypt.
 */
import { z } from "zod";

/** The version written with every record; a rotated key would get the next one. */
export const KEY_VERSION = 1;

const MasterKeyEnv = z.object({
  // 32 bytes in base64, padded. The example placeholder does not match.
  MASTER_KEY: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9+/]{43}=$/u),
});

const Credentials = z.object({
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
});
/** An S3 key pair in plain text. Never log it or send it to a client. */
export type Credentials = z.infer<typeof Credentials>;

/** What the ciphertext is bound to. */
export interface CredentialScope {
  id: string;
  endpoint: string;
  bucket: string;
}

/** An encrypted key pair, as stored in `storage_settings`. */
export interface SealedCredentials {
  ciphertext: Uint8Array;
  iv: Uint8Array;
}

/** The master key, or `undefined` when `MASTER_KEY` is missing or malformed. */
export async function masterKey(env: unknown): Promise<CryptoKey | undefined> {
  const parsed = MasterKeyEnv.safeParse(env);
  if (!parsed.success) {
    return undefined;
  }
  const raw = Uint8Array.from(
    atob(parsed.data.MASTER_KEY),
    (char) => char.codePointAt(0) ?? 0,
  );
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

function additionalData(scope: CredentialScope): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify([scope.id, scope.endpoint, scope.bucket]),
  );
}

/** Encrypts a key pair for one `storage_settings` row. */
export async function sealCredentials(
  key: CryptoKey,
  scope: CredentialScope,
  credentials: Credentials,
): Promise<SealedCredentials> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(scope) },
    key,
    new TextEncoder().encode(
      JSON.stringify([credentials.accessKeyId, credentials.secretAccessKey]),
    ),
  );
  return { ciphertext: new Uint8Array(ciphertext), iv };
}

/** Decrypts a row's key pair; `undefined` when the key or the row does not match. */
export async function openCredentials(
  key: CryptoKey,
  scope: CredentialScope,
  sealed: SealedCredentials,
): Promise<Credentials | undefined> {
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: sealed.iv,
        additionalData: additionalData(scope),
      },
      key,
      sealed.ciphertext,
    );
    const [accessKeyId, secretAccessKey] = z
      .tuple([z.string(), z.string()])
      .parse(JSON.parse(new TextDecoder().decode(plain)));
    return Credentials.parse({ accessKeyId, secretAccessKey });
  } catch {
    return undefined;
  }
}
