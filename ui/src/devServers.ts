// Los servidores de desarrollo: qué enseña el navegador vacío y qué direcciones de una terminal se abren.
import type { ServidorLocal } from "./generated/ServidorLocal";

/** Los del proyecto y los demás, por separado. */
export function splitServers(list: readonly ServidorLocal[]): {
  project: ServidorLocal[];
  others: ServidorLocal[];
} {
  return {
    project: list.filter((server) => server.del_proyecto),
    others: list.filter((server) => !server.del_proyecto),
  };
}

/** La dirección que abre ese servidor: `http://localhost:<puerto>`. */
export function serverUrl(server: ServidorLocal): string {
  return `http://localhost:${server.puerto}`;
}

/** Candidatas: todo lo que empieza por http:// o https:// hasta un espacio o unas comillas. */
const CANDIDATE = /https?:\/\/[^\s"'`<>]+/gi;
/** Lo que cierra una frase y no es parte de la dirección. */
const TRAILING = /[.,;:!?)\]}]+$/;

function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".localhost")
  );
}

/** Las direcciones locales de un texto: http o https sobre localhost, 127.0.0.1, [::1] o un nombre terminado en .localhost, con puerto opcional y ruta. Sin el signo de puntuación final. */
export function localUrls(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(CANDIDATE)) {
    const candidate = match[0].replace(TRAILING, "");
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      continue;
    }
    if (isLocalHost(url.hostname)) found.push(candidate);
  }
  return found;
}
