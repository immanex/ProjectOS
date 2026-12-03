export type VerifiedFileMime = "application/pdf" | "text/plain" | "text/markdown" | "image/png" | "image/jpeg";
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function configuredFileLimit(value: string | undefined) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return MAX_FILE_BYTES;
  return Math.max(1_024, Math.min(MAX_FILE_BYTES, parsed));
}

function isDisallowedControl(codePoint: number) {
  return codePoint <= 8 || codePoint === 11 || codePoint === 12
    || (codePoint >= 14 && codePoint <= 31) || codePoint === 127;
}

function hasPrefix(bytes: Uint8Array, prefix: number[]) {
  return bytes.length >= prefix.length && prefix.every((value, index) => bytes[index] === value);
}

function safeText(bytes: Uint8Array) {
  if (bytes.includes(0)) return false;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (Array.from(text).some((character) => isDisallowedControl(character.codePointAt(0) ?? 0))) return false;
  } catch {
    return false;
  }
  return true;
}

export function verifyFileBytes(bytes: Uint8Array, fileName: string): VerifiedFileMime | null {
  if (!bytes.length || bytes.length > MAX_FILE_BYTES) return null;
  const extension = fileName.toLowerCase().split(".").pop() ?? "";
  if (hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return extension === "pdf" ? "application/pdf" : null;
  if (hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    if (bytes.length < 33 || bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13
      || bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 && width <= 30_000 && height <= 30_000 && extension === "png" ? "image/png" : null;
  }
  if (hasPrefix(bytes, [0xff, 0xd8, 0xff])) {
    return bytes.length >= 4 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9
      && ["jpg", "jpeg"].includes(extension) ? "image/jpeg" : null;
  }
  if (!safeText(bytes)) return null;
  if (["md", "markdown"].includes(extension)) return "text/markdown";
  if (["txt", "text"].includes(extension)) return "text/plain";
  return null;
}

export function sanitizeFileName(value: string) {
  const basename = value.replaceAll("\\", "/").split("/").pop() ?? "";
  const cleaned = Array.from(basename.normalize("NFC"))
    .filter((character) => !isDisallowedControl(character.codePointAt(0) ?? 0))
    .join("").trim();
  const bounded = Array.from(cleaned).slice(0, 255).join("");
  return bounded && bounded !== "." && bounded !== ".." ? bounded : null;
}
