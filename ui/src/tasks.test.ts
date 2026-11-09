import { expect, it } from "vitest";
import type { Tarea } from "./generated/Tarea";
import { isFinished, workerName } from "./tasks";

it("un worker se nombra por su rol y, sin rol, por su CLI", () => {
  expect(workerName({ rol: "QA" } as Tarea, "Codex")).toBe("QA");
  expect(workerName({ rol: null } as Tarea, "Codex")).toBe("Codex");
  expect(workerName(undefined, "Codex")).toBe("Codex");
});

it("terminada, fallida y cancelada son finales", () => {
  expect(isFinished("terminada")).toBe(true);
  expect(isFinished("cancelada")).toBe(true);
  expect(isFinished("esperando")).toBe(false);
  expect(isFinished("en_curso")).toBe(false);
});
