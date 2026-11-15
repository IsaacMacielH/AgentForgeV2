import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SPEECH,
  loadSpeech,
  phrases,
  saveSpeech,
  speakable,
  canSpeak,
  voices,
  speak,
} from "./speech";

const store: Record<string, string> = {};

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      for (const key of Object.keys(store)) delete store[key];
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("speakable", () => {
  it("un bloque de código no se lee pero el texto de al lado sí", () => {
    const input = "Texto antes\n```ts\nconst x = 1;\nconsole.log(x);\n```\nTexto después";
    expect(speakable(input)).toBe("Texto antes Texto después");
  });

  it("un bloque con virgulillas tampoco se lee", () => {
    const input = "Inicio ~~~bash\necho test\n~~~ Fin";
    expect(speakable(input)).toBe("Inicio Fin");
  });

  it("[texto](url) deja texto", () => {
    expect(speakable("Haz clic en [este enlace](https://example.com) para ver más.")).toBe(
      "Haz clic en este enlace para ver más.",
    );
  });

  it("![imagen](url) no deja nada", () => {
    expect(speakable("Aquí hay una imagen ![diagrama de flujo](img/flow.png) descriptiva.")).toBe(
      "Aquí hay una imagen descriptiva.",
    );
  });

  it("el código en línea conserva lo de dentro", () => {
    expect(speakable("Ejecuta `npm install` antes de compilar.")).toBe(
      "Ejecuta npm install antes de compilar.",
    );
  });

  it("encabezados, citas y listas pierden sus marcas", () => {
    const input = [
      "# Encabezado 1",
      "## Encabezado 2",
      "> Esto es una cita.",
      "- Elemento con guion",
      "* Elemento con asterisco",
      "+ Elemento con más",
      "1. Elemento ordenado",
    ].join("\n");
    expect(speakable(input)).toBe(
      "Encabezado 1 Encabezado 2 Esto es una cita. Elemento con guion Elemento con asterisco Elemento con más Elemento ordenado",
    );
  });

  it("una tabla cambia los pipes por  · ", () => {
    const input = [
      "| Columna A | Columna B |",
      "|---|---|",
      "| Valor 1 | Valor 2 |",
    ].join("\n");
    const result = speakable(input);
    expect(result).toContain("·");
    expect(result).not.toContain("|");
    expect(result).not.toContain("---");
    expect(result).toBe("· Columna A · Columna B · · Valor 1 · Valor 2 ·");
  });

  it("**negrita** queda en negrita", () => {
    expect(speakable("Este es un texto en **negrita**, este en *cursiva* y este en ~~tachado~~.")).toBe(
      "Este es un texto en negrita, este en cursiva y este en tachado.",
    );
  });

  it("las etiquetas HTML se quitan", () => {
    expect(speakable("Texto con <span>etiqueta</span> y <br/> salto.")).toBe(
      "Texto con etiqueta y salto.",
    );
  });
});

describe("phrases", () => {
  it("phrases(\"\") devuelve []", () => {
    expect(phrases("")).toEqual([]);
    expect(phrases("   ")).toEqual([]);
  });

  it("parte por signos de puntuación habituales", () => {
    const input = "Hola mundo. ¿Cómo estás? Bien; gracias: todo en orden!";
    const res = phrases(input);
    expect(res).toEqual(["Hola mundo. ¿Cómo estás? Bien; gracias: todo en orden!"]);
  });

  it("una frase de 250 caracteres se parte en trozos de 200 como mucho", () => {
    // 25 palabras de 9 letras más espacio = 250 caracteres
    const longSentence = "palabrita ".repeat(25).trim();
    expect(longSentence.length).toBe(249);
    const chunks = phrases(longSentence, 200);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(Array.from(chunk).length).toBeLessThanOrEqual(200);
    }
  });

  it("una frase con un espacio en el punto 200 se parte por ese espacio", () => {
    const firstPart = "a".repeat(200);
    const secondPart = "b".repeat(49);
    const sentence = `${firstPart} ${secondPart}`;
    expect(sentence.length).toBe(250);
    expect(sentence[200]).toBe(" ");

    const chunks = phrases(sentence, 200);
    expect(chunks).toEqual([firstPart, secondPart]);
  });

  it("un emoji no se rompe", () => {
    // 105 emojis de 2 unidades utf-16 cada uno
    const emojiSentence = "😀".repeat(105);
    const chunks = phrases(emojiSentence, 100);
    expect(chunks.length).toBe(2);
    expect(chunks[0]).toBe("😀".repeat(100));
    expect(chunks[1]).toBe("😀".repeat(5));
    // Comprobar que no hay sustitutos huérfanos
    for (const chunk of chunks) {
      expect(chunk).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(chunk).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
  });
});

describe("ajustes de voz (SpeechPrefs)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("loadSpeech con JSON inválido devuelve DEFAULT_SPEECH", () => {
    localStorage.setItem("af.voz", "esto no es json valido{");
    expect(loadSpeech()).toEqual(DEFAULT_SPEECH);
  });

  it("loadSpeech devuelve DEFAULT_SPEECH si está vacío", () => {
    expect(loadSpeech()).toEqual(DEFAULT_SPEECH);
  });

  it("guarda y recupera preferencias válidas", () => {
    saveSpeech({ voice: "Microsoft Helena - Spanish (Spain)", rate: 1.25 });
    expect(loadSpeech()).toEqual({
      voice: "Microsoft Helena - Spanish (Spain)",
      rate: 1.25,
    });
  });

  it("una velocidad fuera de rango se limita", () => {
    saveSpeech({ voice: null, rate: 0.1 });
    expect(loadSpeech().rate).toBe(0.5);

    saveSpeech({ voice: null, rate: 5 });
    expect(loadSpeech().rate).toBe(2);
  });
});

describe("síntesis en entorno sin speechSynthesis", () => {
  it("voices() devuelve array vacío en Vitest", () => {
    expect(voices()).toEqual([]);
  });

  it("canSpeak() devuelve false en Vitest", () => {
    expect(canSpeak()).toBe(false);
  });

  it("speak devuelve sin-voces si canSpeak() es false", () => {
    expect(speak("1", "Hola mundo")).toBe("sin-voces");
  });
});

describe("síntesis con speechSynthesis simulado", () => {
  it("speak devuelve vacio si el texto limpiado queda vacío", () => {
    vi.stubGlobal("window", {
      speechSynthesis: {
        getVoices: () => [{ name: "Helena", lang: "es-ES", voiceURI: "helena", default: true } as SpeechSynthesisVoice],
        cancel: vi.fn(),
        speak: vi.fn(),
      },
    });
    expect(speak("1", "```ts\nconst x = 1;\n```")).toBe("vacio");
  });

  it("speak recorta a 20.000 caracteres si excede el límite", () => {
    const speakMock = vi.fn();
    vi.stubGlobal("window", {
      speechSynthesis: {
        getVoices: () => [{ name: "Helena", lang: "es-ES", voiceURI: "helena", default: true } as SpeechSynthesisVoice],
        cancel: vi.fn(),
        speak: speakMock,
      },
    });
    // Simular SpeechSynthesisUtterance en global
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      text: string;
      lang = "";
      rate = 1;
      voice: SpeechSynthesisVoice | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    });

    const longText = ("Esta es una frase normal. " as string).repeat(1000);
    expect(longText.length).toBeGreaterThan(20_000);
    const res = speak("2", longText);
    expect(res).toBe("recortado");
    expect(speakMock).toHaveBeenCalled();
  });
});
