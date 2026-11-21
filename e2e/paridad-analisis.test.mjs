// node --test e2e/paridad-analisis.test.mjs  (sin tokens, sin ventana)
import assert from "node:assert/strict";
import test from "node:test";
import {
  analizaAdds,
  analizaContador,
  ESPERADAS,
  parseLog,
  parseWorktrees,
  pasoPorCola,
  solape,
  tramos,
} from "./paridad-analisis.mjs";

const m = (ms, estado) => ({ ms, estado });

test("tramos y solape: ant y bee a la vez", () => {
  const ant = tramos([m(0, "idle"), m(1000, "running"), m(2000, "running"), m(5000, "idle")]);
  const bee = tramos([m(0, "idle"), m(1500, "running"), m(4000, "running"), m(6000, "idle")]);
  assert.deepEqual(ant, [{ estado: "running", inicio_ms: 1000, fin_ms: 5000 }]);
  assert.equal(solape(ant, bee), 3500);
});

test("sin solape y con cola: se turnan", () => {
  const ant = tramos([m(0, "running"), m(3000, "idle")]);
  const bee = tramos([m(0, "queued"), m(3000, "running"), m(6000, "idle")]);
  assert.equal(solape(ant, bee), 0);
  assert.equal(pasoPorCola([m(0, "queued")]), true);
  assert.equal(pasoPorCola([m(0, "running")]), false);
});

test("counter.txt completo, con la línea inicial", () => {
  const texto = ["inicio", ...ESPERADAS].join("\r\n") + "\r\n";
  const r = analizaContador(texto);
  assert.equal(r.completo, true);
  assert.equal(r.presentes, 20);
  assert.deepEqual(r.otras, ["inicio"]);
});

test("counter.txt con pérdidas y repeticiones", () => {
  const texto = ["inicio", ...ESPERADAS.filter((l) => l !== "bee 3"), "ant 2"].join("\n");
  const r = analizaContador(texto);
  assert.equal(r.completo, false);
  assert.deepEqual(r.faltan, ["bee 3"]);
  assert.deepEqual(r.repetidas, ["ant 2"]);
});

test("adds: JSON directo y envuelto", () => {
  const directo = { entrada: JSON.stringify({ action: "add", name: "wasp", workspace: "share", brief: "x" }) };
  const envuelto = {
    entrada: 'await anthill({action:"add", name:"moth", workspace:"share", brief:"y"}); await anthill({action:"add", name:"ant", brief:"z"})',
  };
  const r = analizaAdds([directo, envuelto]);
  assert.equal(r.wasp.workspace, "share");
  assert.equal(r.moth.workspace, "share");
  assert.equal(r.ant.workspace, null);
  assert.equal(r.bee, undefined);
});

test("git log y worktree list", () => {
  const log = parseLog("a1|b2 c3|t|Merge branch 'x'\nb2||t|inicio\n");
  assert.equal(log[0].padres.length, 2);
  assert.equal(log[1].asunto, "inicio");
  const wt = parseWorktrees(
    "worktree C:/p\nHEAD abc\nbranch refs/heads/main\n\nworktree C:/w/moth\nHEAD def\nbranch refs/heads/anthill/moth\n",
  );
  assert.deepEqual(wt, [
    { ruta: "C:/p", rama: "main" },
    { ruta: "C:/w/moth", rama: "anthill/moth" },
  ]);
});
