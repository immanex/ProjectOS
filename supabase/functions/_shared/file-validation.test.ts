import { describe, expect, it } from "vitest";
import { configuredFileLimit, MAX_FILE_BYTES, sanitizeFileName, verifyFileBytes } from "./file-validation.ts";

describe("server-side project file validation", () => {
  it("identifies supported formats from bytes and requires a safe file extension", () => {
    expect(verifyFileBytes(new TextEncoder().encode("%PDF-1.7\nbody"), "report.pdf")).toBe("application/pdf");
    expect(verifyFileBytes(new TextEncoder().encode("%PDF-1.7\nbody"), "report.html")).toBeNull();
    expect(verifyFileBytes(new TextEncoder().encode("Readable notes\n"), "notes.txt")).toBe("text/plain");
    expect(verifyFileBytes(new TextEncoder().encode("# Heading\nText"), "notes.md")).toBe("text/markdown");
    expect(verifyFileBytes(new Uint8Array([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]), "photo.jpg")).toBe("image/jpeg");
  });

  it("checks PNG header dimensions and rejects binary text disguises", () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    png.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
    new DataView(png.buffer).setUint32(16, 32, false);
    new DataView(png.buffer).setUint32(20, 24, false);
    expect(verifyFileBytes(png, "image.png")).toBe("image/png");
    expect(verifyFileBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image.png")).toBeNull();
    expect(verifyFileBytes(new Uint8Array([0x00, 0x01, 0x02]), "notes.txt")).toBeNull();
    expect(verifyFileBytes(new Uint8Array([0xff, 0xfe]), "notes.txt")).toBeNull();
  });

  it("clamps configured limits to the private bucket cap and strips path/control characters", () => {
    expect(configuredFileLimit(undefined)).toBe(MAX_FILE_BYTES);
    expect(configuredFileLimit("999999999")).toBe(MAX_FILE_BYTES);
    expect(configuredFileLimit("512")).toBe(1_024);
    expect(sanitizeFileName("..\\folder\\notes\u0000.md")).toBe("notes.md");
    expect(sanitizeFileName("../..//\u0000")).toBeNull();
  });
});
