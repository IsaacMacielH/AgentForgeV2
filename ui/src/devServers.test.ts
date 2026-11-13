import { describe, expect, it } from "vitest";
import { localUrls, serverUrl, splitServers } from "./devServers";
import type { ServidorLocal } from "./generated/ServidorLocal";

function server(puerto: number, del_proyecto: boolean): ServidorLocal {
  return { puerto, pid: 1, proceso: "node.exe", carpeta: null, del_proyecto };
}

describe("splitServers", () => {
  it("separa los del proyecto de los demás sin cambiar el orden", () => {
    const list = [server(5173, true), server(8000, true), server(135, false), server(3000, false)];
    const { project, others } = splitServers(list);
    expect(project.map((s) => s.puerto)).toEqual([5173, 8000]);
    expect(others.map((s) => s.puerto)).toEqual([135, 3000]);
  });

  it("una lista vacía da dos grupos vacíos", () => {
    expect(splitServers([])).toEqual({ project: [], others: [] });
  });
});

describe("serverUrl", () => {
  it("abre el puerto en localhost", () => {
    expect(serverUrl(server(5173, true))).toBe("http://localhost:5173");
  });
});

describe("localUrls", () => {
  it("encuentra localhost con barra final", () => {
    expect(localUrls("  ➜  Local:   http://localhost:5173/")).toEqual(["http://localhost:5173/"]);
  });

  it("encuentra https sobre 127.0.0.1 con ruta y consulta", () => {
    expect(localUrls("listo en https://127.0.0.1:8443/a?b=1")).toEqual(["https://127.0.0.1:8443/a?b=1"]);
  });

  it("encuentra IPv6 local", () => {
    expect(localUrls("http://[::1]:3000")).toEqual(["http://[::1]:3000"]);
  });

  it("encuentra un nombre terminado en .localhost", () => {
    expect(localUrls("abre http://app.localhost:3000 ya")).toEqual(["http://app.localhost:3000"]);
  });

  it("no incluye el punto ni el paréntesis finales", () => {
    expect(localUrls("Servidor en http://localhost:3000.")).toEqual(["http://localhost:3000"]);
    expect(localUrls("(ver http://localhost:4000/docs)")).toEqual(["http://localhost:4000/docs"]);
  });

  it("no cuenta una dirección que no es local", () => {
    expect(localUrls("visita http://ejemplo.com")).toEqual([]);
    expect(localUrls("http://localhost.ejemplo.com:3000")).toEqual([]);
  });

  it("encuentra dos direcciones en una línea", () => {
    expect(localUrls("Local: http://localhost:5173/ Red: http://127.0.0.1:5173/")).toEqual([
      "http://localhost:5173/",
      "http://127.0.0.1:5173/",
    ]);
  });
});
