import { describe, expect, it } from "vitest";
import { decodeEncryptionKey, decryptJson, encryptJson, notionCredentialAad } from "./notion-crypto.ts";

const key = crypto.getRandomValues(new Uint8Array(32));
const aad = notionCredentialAad("workspace-a", "v1");

describe("Notion credential encryption", () => {
  it("round-trips a token bundle using PostgreSQL bytea values", async () => {
    const tokens = { access_token: "secret-access", refresh_token: "secret-refresh", workspace_name: "Team" };
    const encrypted = await encryptJson(tokens, key, aad);

    expect(encrypted.ciphertext).toMatch(/^\\x[0-9a-f]+$/u);
    expect(await decryptJson({ ...encrypted, authentication_tag: encrypted.authenticationTag }, key, aad)).toEqual(tokens);
  });

  it("uses a different nonce for each encryption", async () => {
    const first = await encryptJson({ token: "same" }, key, aad);
    const second = await encryptJson({ token: "same" }, key, aad);

    expect(first.nonce).not.toBe(second.nonce);
  });

  it("binds ciphertext to the workspace and key version", async () => {
    const encrypted = await encryptJson({ access_token: "secret" }, key, aad);

    const databaseValue = { ...encrypted, authentication_tag: encrypted.authenticationTag };
    await expect(decryptJson(databaseValue, key, notionCredentialAad("workspace-b", "v1"))).rejects.toThrow();
    await expect(decryptJson(databaseValue, key, notionCredentialAad("workspace-a", "v2"))).rejects.toThrow();
  });

  it("rejects malformed or incorrectly sized encryption keys", () => {
    expect(() => decodeEncryptionKey("not base64%%%" )).toThrow("INVALID_ENCRYPTION_KEY_ENCODING");
    expect(() => decodeEncryptionKey(btoa("short"))).toThrow("INVALID_ENCRYPTION_KEY_LENGTH");
  });
});
