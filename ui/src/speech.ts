// Lectura en voz alta con la API de síntesis de voz del navegador (Windows).
// Se leen las respuestas del agente sin bloques de código, marcas de markdown ni imágenes.
import { useSyncExternalStore } from "react";

export type SpeechPrefs = { voice: string | null; rate: number };

export const DEFAULT_SPEECH: SpeechPrefs = { voice: null, rate: 1 };
export const MAX_SPEECH_CHARS = 20_000;

const SPEECH_KEY = "af.voz";
const prefListeners = new Set<() => void>();
let currentPrefs: SpeechPrefs | null = null;

/** Lo que se lee de un Markdown: sin bloques de código, sin marcas y sin imágenes. */
export function speakable(markdown: string): string {
  let text = markdown;

  // 1. Un bloque cercado por tres acentos graves o tres virgulillas se quita entero, con sus líneas de cierre.
  text = text.replace(/(?:```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$))/g, "");

  // 2. Una imagen ![texto](url) se quita entera; un enlace [texto](url) deja solo texto.
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

  // 3. El código en línea pierde los acentos graves y conserva lo de dentro.
  text = text.replace(/`+([^`]+)`+/g, "$1");
  text = text.replace(/`/g, "");

  // 4. Los encabezados pierden #{1,6} y el espacio que los sigue.
  text = text.replace(/^[\t ]*#{1,6}[\t ]+/gm, "");

  // 5. Las citas pierden > y el espacio que lo sigue.
  text = text.replace(/^[\t ]*>+[\t ]?/gm, "");

  // 6. Una lista pierde - , * , +  o 1.  al principio de cada línea.
  text = text.replace(/^[\t ]*(?:[-*+]|\d+\.)[\t ]+/gm, "");

  // 7. Una tabla cambia cada | por  ·  y se quita la línea de guiones y dos puntos (|---|---|).
  text = text.replace(/^[\t ]*\|?[\t ]*:?-{1,}:?[\t ]*(?:\|[\t ]*:?-{1,}:?[\t ]*)+\|?[\t ]*$/gm, "");
  text = text.replace(/\|/g, " · ");

  // 8. Se quitan **, __, ~~, * y _ sueltos, y las etiquetas HTML (<…> de hasta 200 caracteres).
  text = text.replace(/<[^>]{1,200}>/g, "");
  text = text.replace(/\*\*|__|~~/g, "");
  text = text.replace(/[*_]/g, "");

  // 9. Los espacios y saltos se juntan en uno solo y se recorta el resultado.
  return text.replace(/\s+/g, " ").trim();
}

/** Trozos de hasta `max` caracteres (200 por omisión), cortando en fin de frase. */
export function phrases(text: string, max = 200): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  // 1. Parte en frases después de ., !, ? o … seguidos de espacio o del final,
  // y después de ; y : seguidos de espacio. El signo se queda en su frase.
  const rawSentences: string[] = [];
  let start = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const isPunctuationEnd = ch === "." || ch === "!" || ch === "?" || ch === "…";
    const isPunctuationPause = ch === ";" || ch === ":";

    const isNextSpace = i + 1 < trimmed.length && /\s/.test(trimmed[i + 1]);
    const isEnd = i === trimmed.length - 1;

    if ((isPunctuationEnd && (isNextSpace || isEnd)) || (isPunctuationPause && isNextSpace)) {
      const sentence = trimmed.slice(start, i + 1).trim();
      if (sentence) rawSentences.push(sentence);
      let next = i + 1;
      while (next < trimmed.length && /\s/.test(trimmed[next])) {
        next++;
      }
      start = next;
      i = next - 1;
    }
  }
  if (start < trimmed.length) {
    const sentence = trimmed.slice(start).trim();
    if (sentence) rawSentences.push(sentence);
  }

  // 2. Una frase de más de `max` caracteres se parte por el último espacio que quepa;
  // si no hay ninguno, se corta en `max` caracteres contados como puntos de código (no se rompe un emoji).
  const units: string[] = [];
  for (const sentence of rawSentences) {
    let remaining = Array.from(sentence);
    while (remaining.length > max) {
      const sliceToSearch = remaining.slice(0, max + 1);
      const lastSpace = sliceToSearch.lastIndexOf(" ");
      if (lastSpace > 0) {
        const chunk = remaining.slice(0, lastSpace).join("").trim();
        if (chunk) units.push(chunk);
        let nextIndex = lastSpace + 1;
        while (nextIndex < remaining.length && remaining[nextIndex] === " ") {
          nextIndex++;
        }
        remaining = remaining.slice(nextIndex);
      } else {
        const chunk = remaining.slice(0, max).join("").trim();
        if (chunk) units.push(chunk);
        remaining = remaining.slice(max);
      }
    }
    const finalChunk = remaining.join("").trim();
    if (finalChunk) units.push(finalChunk);
  }

  // 3. Las frases se van acumulando en un trozo mientras quepan con un espacio entre ellas;
  // al pasar, empieza otro.
  // 4. No devuelve trozos vacíos ni con solo espacios.
  const chunks: string[] = [];
  let current = "";
  for (const unit of units) {
    if (!unit) continue;
    if (!current) {
      current = unit;
    } else {
      const candidate = `${current} ${unit}`;
      if (Array.from(candidate).length <= max) {
        current = candidate;
      } else {
        chunks.push(current);
        current = unit;
      }
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

/** Lee y valida `af.voz`; lo que no vale cae a `DEFAULT_SPEECH`. */
export function loadSpeech(): SpeechPrefs {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_SPEECH };
    const raw = localStorage.getItem(SPEECH_KEY);
    if (!raw) return { ...DEFAULT_SPEECH };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_SPEECH };
    const voice = typeof parsed.voice === "string" ? parsed.voice : null;
    let rate =
      typeof parsed.rate === "number" && !Number.isNaN(parsed.rate) ? parsed.rate : DEFAULT_SPEECH.rate;
    if (rate < 0.5) rate = 0.5;
    if (rate > 2) rate = 2;
    return { voice, rate };
  } catch {
    return { ...DEFAULT_SPEECH };
  }
}

export function saveSpeech(prefs: SpeechPrefs): void {
  let rate =
    typeof prefs.rate === "number" && !Number.isNaN(prefs.rate) ? prefs.rate : DEFAULT_SPEECH.rate;
  if (rate < 0.5) rate = 0.5;
  if (rate > 2) rate = 2;
  const clean: SpeechPrefs = {
    voice: typeof prefs.voice === "string" ? prefs.voice : null,
    rate,
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SPEECH_KEY, JSON.stringify(clean));
    }
  } catch {
    /* sin almacenamiento */
  }
  currentPrefs = clean;
  for (const listener of prefListeners) listener();
}

export function useSpeechPrefs(): SpeechPrefs {
  return useSyncExternalStore(
    (listener) => {
      prefListeners.add(listener);
      return () => prefListeners.delete(listener);
    },
    () => {
      currentPrefs ??= loadSpeech();
      return currentPrefs;
    },
  );
}

/** Las voces del sistema. Vacío si WebView2 no trae ninguna. */
export function voices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return [];
  }
  return window.speechSynthesis.getVoices() ?? [];
}

/** Si esta ventana puede hablar. */
export function canSpeak(): boolean {
  return voices().length > 0;
}

export type SpeakResult = "leyendo" | "sin-voces" | "vacio" | "recortado";

let currentSpeaking: string | null = null;
let currentSession = 0;
const speakingListeners = new Set<() => void>();

function setSpeaking(id: string | null) {
  currentSpeaking = id;
  for (const listener of speakingListeners) listener();
}

/** La respuesta que suena, o `null`. */
export function useSpeaking(): string | null {
  return useSyncExternalStore(
    (listener) => {
      speakingListeners.add(listener);
      return () => speakingListeners.delete(listener);
    },
    () => currentSpeaking,
  );
}

/** Detiene la lectura en curso. */
export function stopSpeaking(): void {
  currentSession++;
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  setSpeaking(null);
}

/** Lee `text` como la respuesta `id`. Cancela lo que estuviera sonando. */
export function speak(id: string, text: string): SpeakResult {
  if (!canSpeak()) {
    return "sin-voces";
  }

  const rawClean = speakable(text);
  if (!rawClean) {
    return "vacio";
  }

  let finalSpeechText = rawClean;
  let result: SpeakResult = "leyendo";

  if (Array.from(finalSpeechText).length > MAX_SPEECH_CHARS) {
    const chars = Array.from(finalSpeechText).slice(0, MAX_SPEECH_CHARS);
    const sub = chars.join("");
    const lastDot = sub.lastIndexOf(".");
    const lastQuestion = sub.lastIndexOf("?");
    const lastBreak = Math.max(lastDot, lastQuestion);
    if (lastBreak > 0) {
      finalSpeechText = sub.slice(0, lastBreak + 1).trim();
    } else {
      finalSpeechText = sub.trim();
    }
    result = "recortado";
  }

  stopSpeaking();
  const session = ++currentSession;
  setSpeaking(id);

  const chunks = phrases(finalSpeechText);
  if (chunks.length === 0) {
    setSpeaking(null);
    return "vacio";
  }

  const allVoices = voices();
  const prefs = loadSpeech();
  let chosenVoice: SpeechSynthesisVoice | null = null;
  if (prefs.voice) {
    chosenVoice = allVoices.find((v) => v.voiceURI === prefs.voice) ?? null;
  }
  if (!chosenVoice) {
    chosenVoice = allVoices.find((v) => v.lang.toLowerCase().startsWith("es")) ?? null;
  }
  if (!chosenVoice) {
    chosenVoice = allVoices.find((v) => v.default) ?? allVoices[0] ?? null;
  }

  const rate = Math.min(2, Math.max(0.5, prefs.rate));

  chunks.forEach((chunk, index) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.lang = "es-ES";
    if (chosenVoice) utterance.voice = chosenVoice;
    utterance.rate = rate;

    const isLast = index === chunks.length - 1;
    utterance.onend = () => {
      if (session === currentSession && isLast) {
        setSpeaking(null);
      }
    };
    utterance.onerror = () => {
      if (session === currentSession) {
        setSpeaking(null);
      }
    };
    window.speechSynthesis.speak(utterance);
  });

  return result;
}
