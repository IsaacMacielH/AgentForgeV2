import { describe, expect, it } from "vitest";
import type { ServidorMcp } from "./generated/ServidorMcp";
import {
  emptyForm,
  fromForm,
  parsePairs,
  reaches,
  splitCommand,
  toForm,
} from "./mcp";

describe("splitCommand", () => {
  it("parte un comando simple", () => {
    expect(splitCommand("npx -y paquete")).toEqual({
      comando: "npx",
      args: ["-y", "paquete"],
    });
  });

  it("respeta argumentos entre comillas con espacios", () => {
    expect(
      splitCommand('node "servidor con espacios.js" --flag "otro valor"'),
    ).toEqual({
      comando: "node",
      args: ["servidor con espacios.js", "--flag", "otro valor"],
    });
  });

  it("devuelve vacío ante una línea vacía o en blanco", () => {
    expect(splitCommand("")).toEqual({ comando: "", args: [] });
    expect(splitCommand("   \t  ")).toEqual({ comando: "", args: [] });
  });
});

describe("parsePairs", () => {
  it("lee dos líneas de pares", () => {
    expect(parsePairs("CLAVE=123\nOTRA=valor")).toEqual({
      ok: true,
      pairs: { CLAVE: "123", OTRA: "valor" },
    });
  });

  it("ignora líneas en blanco", () => {
    expect(parsePairs("A=1\n\n  \n\t\nB=2")).toEqual({
      ok: true,
      pairs: { A: "1", B: "2" },
    });
  });

  it("admite valores que contienen =", () => {
    expect(parsePairs("URL=http://api.ejemplo.com?a=1&b=2")).toEqual({
      ok: true,
      pairs: { URL: "http://api.ejemplo.com?a=1&b=2" },
    });
  });

  it("falla con una línea sin =", () => {
    expect(parsePairs("CLAVE=123\nLINEA_MALA\nOTRA=abc")).toEqual({
      ok: false,
      line: "LINEA_MALA",
    });
  });
});

describe("fromForm", () => {
  it("valida un servidor local correcto", () => {
    const res = fromForm({
      id: "s1",
      nombre: "mi_servidor",
      tipo: "local",
      comando: "npx -y @acme/mcp --puerto 8080",
      url: "",
      pares: "API_KEY=secreto\nMODO=test",
      activo: true,
      espacio: "esp1",
    });
    expect(res).toEqual({
      ok: true,
      server: {
        id: "s1",
        nombre: "mi_servidor",
        transporte: {
          tipo: "local",
          comando: "npx",
          args: ["-y", "@acme/mcp", "--puerto", "8080"],
          env: { API_KEY: "secreto", MODO: "test" },
        },
        activo: true,
        espacio: "esp1",
      },
    });
  });

  it("valida un servidor remoto correcto", () => {
    const res = fromForm({
      id: "s2",
      nombre: "remoto-1",
      tipo: "remoto",
      comando: "",
      url: "https://mcp.ejemplo.com/sse",
      pares: "Authorization=Bearer token123",
      activo: false,
      espacio: null,
    });
    expect(res).toEqual({
      ok: true,
      server: {
        id: "s2",
        nombre: "remoto-1",
        transporte: {
          tipo: "remoto",
          url: "https://mcp.ejemplo.com/sse",
          cabeceras: { Authorization: "Bearer token123" },
        },
        activo: false,
        espacio: null,
      },
    });
  });

  it("rechaza un nombre inválido", () => {
    const base = {
      ...emptyForm(),
      comando: "node s.js",
    };
    expect(fromForm({ ...base, nombre: "MALO MAYUS" })).toEqual({
      ok: false,
      error: "el nombre lleva de 1 a 32 minúsculas, cifras, guiones o guiones bajos",
    });
    expect(fromForm({ ...base, nombre: "" })).toEqual({
      ok: false,
      error: "el nombre lleva de 1 a 32 minúsculas, cifras, guiones o guiones bajos",
    });
    expect(fromForm({ ...base, nombre: "nombre con espacios" })).toEqual({
      ok: false,
      error: "el nombre lleva de 1 a 32 minúsculas, cifras, guiones o guiones bajos",
    });
  });

  it("rechaza el nombre reservado agentforge", () => {
    const base = {
      ...emptyForm(),
      nombre: "agentforge",
      comando: "node s.js",
    };
    expect(fromForm(base)).toEqual({
      ok: false,
      error: "el nombre agentforge está reservado",
    });
  });

  it("rechaza un comando vacío en local", () => {
    const base = {
      ...emptyForm(),
      nombre: "notas",
      tipo: "local" as const,
      comando: "   ",
    };
    expect(fromForm(base)).toEqual({
      ok: false,
      error: "falta el comando",
    });
  });

  it("rechaza una dirección sin http:// o https:// en remoto", () => {
    const base = {
      ...emptyForm(),
      nombre: "remoto",
      tipo: "remoto" as const,
      url: "ftp://servidor.com",
    };
    expect(fromForm(base)).toEqual({
      ok: false,
      error: "la dirección empieza por http:// o https://",
    });
  });
});

describe("toForm y fromForm", () => {
  it("toForm seguido de fromForm devuelve el mismo servidor local", () => {
    const server: ServidorMcp = {
      id: "srv-local",
      nombre: "local_1",
      transporte: {
        tipo: "local",
        comando: "node",
        args: ["servidor con espacios.js", "--verbose"],
        env: { FOO: "bar", NUM: "42" },
      },
      activo: true,
      espacio: "espacio-a",
    };
    const form = toForm(server);
    const roundtrip = fromForm(form);
    expect(roundtrip).toEqual({ ok: true, server });
  });

  it("toForm seguido de fromForm devuelve el mismo servidor remoto", () => {
    const server: ServidorMcp = {
      id: "srv-remoto",
      nombre: "remoto_1",
      transporte: {
        tipo: "remoto",
        url: "https://api.test/mcp",
        cabeceras: { "X-Api-Key": "xyz-123" },
      },
      activo: false,
      espacio: null,
    };
    const form = toForm(server);
    const roundtrip = fromForm(form);
    expect(roundtrip).toEqual({ ok: true, server });
  });
});

describe("reaches", () => {
  it("indica a qué CLIs llega según el tipo de transporte", () => {
    const local: ServidorMcp = {
      id: "1",
      nombre: "loc",
      transporte: { tipo: "local", comando: "cmd", args: [], env: {} },
      activo: true,
      espacio: null,
    };
    const remoto: ServidorMcp = {
      id: "2",
      nombre: "rem",
      transporte: { tipo: "remoto", url: "http://localhost", cabeceras: {} },
      activo: true,
      espacio: null,
    };

    expect(reaches(local)).toBe("Claude, Codex y OpenCode");
    expect(reaches(remoto)).toBe("Solo a Claude");
  });
});
