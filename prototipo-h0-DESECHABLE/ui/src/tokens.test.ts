import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../docs/design/README.md");
const tokens = readFileSync(resolve(__dirname, "tokens.css"), "utf8");
const readme = readFileSync(root, "utf8");

describe("tokens", () => {
  it("contiene los 15 colores del README del diseño con su valor exacto", () => {
    const colores = [...readme.matchAll(/^\| [^|]+ \| `(#[0-9A-Fa-f]{6})` \|$/gm)].map((m) => m[1]);
    expect(colores).toHaveLength(15);
    for (const c of colores) expect(tokens).toContain(c);
  });
});
