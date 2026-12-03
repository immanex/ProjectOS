const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value: string) {
  const hex = value.startsWith("\\x") ? value.slice(2) : value;
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/iu.test(hex)) throw new Error("INVALID_CIPHERTEXT_FORMAT");
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

export function decodeEncryptionKey(base64: string) {
  let decoded: string;
  try {
    decoded = atob(base64.trim());
  } catch {
    throw new Error("INVALID_ENCRYPTION_KEY_ENCODING");
  }
  const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new Error("INVALID_ENCRYPTION_KEY_LENGTH");
  return bytes;
}

function importAesKey(keyBytes: Uint8Array, usage: KeyUsage[]) {
  if (keyBytes.byteLength !== 32) throw new Error("INVALID_ENCRYPTION_KEY_LENGTH");
  const rawKey = new ArrayBuffer(32);
  new Uint8Array(rawKey).set(keyBytes);
  return crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, usage);
}

export async function encryptJson(payload: unknown, keyBytes: Uint8Array, additionalData: string) {
  const key = await importAesKey(keyBytes, ["encrypt"]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(payload));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({
    name: "AES-GCM",
    iv: nonce,
    additionalData: encoder.encode(additionalData),
    tagLength: 128,
  }, key, plaintext));
  const tagLength = 16;
  const ciphertext = encrypted.slice(0, -tagLength);
  const authenticationTag = encrypted.slice(-tagLength);
  return {
    ciphertext: `\\x${toHex(ciphertext)}`,
    nonce: `\\x${toHex(nonce)}`,
    authenticationTag: `\\x${toHex(authenticationTag)}`,
  };
}

export async function decryptJson<T>(
  value: { ciphertext: string; nonce: string; authentication_tag: string },
  keyBytes: Uint8Array,
  additionalData: string,
): Promise<T> {
  const key = await importAesKey(keyBytes, ["decrypt"]);
  const ciphertext = fromHex(value.ciphertext);
  const nonce = fromHex(value.nonce);
  const tag = fromHex(value.authentication_tag);
  if (nonce.byteLength !== 12 || tag.byteLength !== 16) throw new Error("INVALID_ENCRYPTED_CREDENTIAL");
  const encrypted = new Uint8Array(ciphertext.byteLength + tag.byteLength);
  encrypted.set(ciphertext);
  encrypted.set(tag, ciphertext.byteLength);
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: nonce,
    additionalData: encoder.encode(additionalData),
    tagLength: 128,
  }, key, encrypted);
  return JSON.parse(decoder.decode(plaintext)) as T;
}

export function notionCredentialAad(workspaceId: string, keyVersion: string) {
  return `projectos:integration:notion:${workspaceId}:${keyVersion}`;
}
