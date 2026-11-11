import { describe, expect, it } from "vitest";
import { applyTheme, DEFAULT_THEME } from "./theme";

describe("applyTheme", () => {
  it("deja el oscuro con contraste normal si no se elige nada", () => {
    const root = { dataset: {} as DOMStringMap };
    applyTheme(root);
    expect(root.dataset).toEqual({ theme: "dark", contrast: "normal" });
    expect(DEFAULT_THEME).toEqual({ theme: "dark", contrast: "normal" });
  });

  it("escribe el tema y el contraste elegidos", () => {
    const root = { dataset: { theme: "dark", contrast: "normal" } as DOMStringMap };
    applyTheme(root, { theme: "light", contrast: "strong" });
    expect(root.dataset).toEqual({ theme: "light", contrast: "strong" });
  });
});
