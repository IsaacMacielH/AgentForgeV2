import { describe, expect, it } from "vitest";
import { DEVICES, parsePixels, sizeOf } from "./devices";

describe("sizeOf", () => {
  it("el tamaño del panel no pide nada", () => {
    expect(sizeOf({ kind: "panel" })).toBeNull();
  });

  it("un preajuste pide su tamaño", () => {
    expect(sizeOf({ kind: "preset", id: "movil" })).toEqual({ width: 390, height: 844, mobile: true });
    expect(sizeOf({ kind: "preset", id: "portatil" })).toEqual({ width: 1366, height: 768, mobile: false });
    for (const device of DEVICES) {
      expect(sizeOf({ kind: "preset", id: device.id })).toEqual({
        width: device.width,
        height: device.height,
        mobile: device.mobile,
      });
    }
  });

  it("un preajuste desconocido vuelve al panel", () => {
    expect(sizeOf({ kind: "preset", id: "reloj" })).toBeNull();
  });

  it("una medida libre pide su ancho y su alto, sin modo móvil", () => {
    expect(sizeOf({ kind: "custom", width: 500, height: 700 })).toEqual({
      width: 500,
      height: 700,
      mobile: false,
    });
  });
});

describe("parsePixels", () => {
  it("acepta un entero entre 200 y 4000, con espacios alrededor", () => {
    expect(parsePixels("390")).toBe(390);
    expect(parsePixels(" 390 ")).toBe(390);
    expect(parsePixels("200")).toBe(200);
    expect(parsePixels("4000")).toBe(4000);
  });

  it("rechaza decimales, texto y lo que se sale del rango", () => {
    expect(parsePixels("39.5")).toBeNull();
    expect(parsePixels("abc")).toBeNull();
    expect(parsePixels("")).toBeNull();
    expect(parsePixels("100")).toBeNull();
    expect(parsePixels("5000")).toBeNull();
  });
});
