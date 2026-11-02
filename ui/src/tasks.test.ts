import { describe, expect, it } from "vitest";
import type { ProviderInfo } from "./generated/ProviderInfo";
import { canWork, isFinished, toggleWorker, workerChoices } from "./tasks";

const ALL = ["claude", "codex", "opencode"];

describe("workers permitidos", () => {
  it("sin elegir, puede cualquiera", () => {
    expect(canWork([], "codex")).toBe(true);
    expect(canWork(["claude"], "codex")).toBe(false);
  });

  it("desmarcar una de «todas» deja las demás, y marcarlas todas vuelve a «todas»", () => {
    const some = toggleWorker([], ALL, "codex");
    expect(some).toEqual(["claude", "opencode"]);
    expect(toggleWorker(some, ALL, "codex")).toEqual([]);
  });

  it("nunca se queda sin ninguna", () => {
    expect(toggleWorker(["claude"], ALL, "claude")).toEqual(["claude"]);
  });

  it("solo se ofrecen las instaladas", () => {
    const providers = [
      { id: "claude", estado: "disponible" },
      { id: "codex", estado: "sin_instalar" },
      { id: "agy", estado: "sin_comprobar" },
    ] as ProviderInfo[];
    expect(workerChoices(providers).map((provider) => provider.id)).toEqual(["claude", "agy"]);
  });
});

it("terminada, fallida y cancelada son finales", () => {
  expect(isFinished("terminada")).toBe(true);
  expect(isFinished("cancelada")).toBe(true);
  expect(isFinished("esperando")).toBe(false);
  expect(isFinished("en_curso")).toBe(false);
});
