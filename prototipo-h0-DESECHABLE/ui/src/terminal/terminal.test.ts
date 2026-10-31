import { describe, expect, it } from "vitest";
import { b64ToBytes } from "./decode";

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

describe("b64ToBytes", () => {
  it("no rompe un carácter partido entre dos fragmentos", () => {
    const original = new TextEncoder().encode("ñandú");
    // «ñ» ocupa dos bytes: el corte cae en medio.
    const a = b64ToBytes(toB64(original.slice(0, 1)));
    const b = b64ToBytes(toB64(original.slice(1)));
    const decoder = new TextDecoder("utf-8");
    const text = decoder.decode(a, { stream: true }) + decoder.decode(b);
    expect(text).toBe("ñandú");
  });
});
