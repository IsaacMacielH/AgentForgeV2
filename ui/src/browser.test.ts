import { describe, expect, it } from "vitest";
import { addressOf } from "./BrowserPanel";
import { defaultLayout, openBeside, parseLayout, updatePanel } from "./layout";

describe("la barra de direcciones", () => {
  it("añade http a lo local y https a lo demás", () => {
    expect(addressOf("localhost:5173")).toBe("http://localhost:5173");
    expect(addressOf("127.0.0.1/app")).toBe("http://127.0.0.1/app");
    expect(addressOf("example.com")).toBe("https://example.com");
    expect(addressOf(" https://a.org ")).toBe("https://a.org");
    expect(addressOf("")).toBe("about:blank");
  });

  it("deja el esquema que escribas: la ventana decide si lo abre", () => {
    expect(addressOf("file:///C:/x")).toBe("file:///C:/x");
  });
});

it("un navegador recuerda su dirección en el diseño guardado", () => {
  const layout = openBeside(defaultLayout(), { id: "web-1", kind: "browser" });
  const saved = JSON.stringify(updatePanel(layout, "web-1", { url: "http://localhost:3000/" }));
  expect(saved).toContain('"kind":"browser"');
  const restored = parseLayout(saved);
  expect(JSON.stringify(restored)).toContain('"url":"http://localhost:3000/"');
});
