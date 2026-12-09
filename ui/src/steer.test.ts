import { describe, expect, it } from "vitest";
import { canSteerNow } from "./steer";

const base = { admiteSteer: true, esWorker: false };

describe("canSteerNow", () => {
    it("ofrece enviar ahora solo con el turno corriendo y un proveedor que lo admite", () => {
        expect(canSteerNow({ ...base, turn: { state: "running" } })).toBe(true);
        expect(canSteerNow({ ...base, admiteSteer: false, turn: { state: "running" } })).toBe(false);
        expect(canSteerNow({ ...base, admiteSteer: undefined, turn: { state: "running" } })).toBe(false);
    });

    it("no lo ofrece en cola, esperando una tarjeta ni sin turno", () => {
        expect(canSteerNow({ ...base, turn: { state: "queued", reason: "", can_use_worktree: false } })).toBe(false);
        expect(canSteerNow({ ...base, turn: { state: "waiting_decision" } })).toBe(false);
        expect(canSteerNow({ ...base, turn: { state: "idle" } })).toBe(false);
        expect(canSteerNow({ ...base, turn: { state: "cancelled" } })).toBe(false);
    });

    it("no lo ofrece en el hilo de un worker, que es de solo lectura", () => {
        expect(canSteerNow({ turn: { state: "running" }, admiteSteer: true, esWorker: true })).toBe(false);
    });
});
