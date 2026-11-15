import type { Horario } from "./generated/Horario";

export const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"] as const;

function formatHour(h: { hora: number; minuto: number }): string {
  return `${String(h.hora).padStart(2, "0")}:${String(h.minuto).padStart(2, "0")}`;
}

function formatHoursText(horas: { hora: number; minuto: number }[]): string {
  if (horas.length === 0) return "";
  const formatted = horas.map(formatHour);
  if (formatted.length === 1) return `a las ${formatted[0]}`;
  const allExceptLast = formatted.slice(0, -1);
  const last = formatted[formatted.length - 1];
  return `a las ${allExceptLast.join(", a las ")} y a las ${last}`;
}

function formatDays(dias: number[]): string {
  if (dias.length === 0) return "";
  const sorted = [...dias].sort((a, b) => a - b);
  const names = sorted.map((d) => WEEKDAYS[d] ?? "");
  if (names.length === 1) return `Los ${names[0]}`;
  const allExceptLast = names.slice(0, -1);
  const last = names[names.length - 1];
  return `Los ${allExceptLast.join(", ")} y ${last}`;
}

function toDatetimeLocal(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

/** El horario en palabras. */
export function describeSchedule(horario: Horario): string {
  switch (horario.tipo) {
    case "diario": {
      const hoursText = formatHoursText(horario.horas);
      return hoursText ? `Todos los días ${hoursText}` : "Todos los días";
    }
    case "semanal": {
      const daysText = formatDays(horario.dias);
      const hoursText = formatHoursText(horario.horas);
      if (daysText && hoursText) return `${daysText} ${hoursText}`;
      if (daysText) return daysText;
      return hoursText ? `Semanal ${hoursText}` : "Semanal";
    }
    case "una": {
      const d = new Date(horario.cuando_ms);
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const year = d.getFullYear();
      const hour = String(d.getHours()).padStart(2, "0");
      const minute = String(d.getMinutes()).padStart(2, "0");
      return `Una vez, el ${day}/${month}/${year} a las ${hour}:${minute}`;
    }
    case "cron":
      return `Cron: \`${horario.expresion}\``;
  }
}

/** El formulario del horario. */
export type ScheduleForm = {
  tipo: "diario" | "semanal" | "una" | "cron";
  /** Horas como texto «HH:MM», separadas por comas. */
  horas: string;
  /** Días marcados, de 0 (lunes) a 6. */
  dias: number[];
  /** Fecha y hora locales, como las da un `<input type="datetime-local">`. */
  cuando: string;
  cron: string;
};

export function toScheduleForm(horario: Horario): ScheduleForm {
  switch (horario.tipo) {
    case "diario":
      return {
        tipo: "diario",
        horas: horario.horas.map(formatHour).join(", "),
        dias: [],
        cuando: "",
        cron: "",
      };
    case "semanal":
      return {
        tipo: "semanal",
        horas: horario.horas.map(formatHour).join(", "),
        dias: [...horario.dias].sort((a, b) => a - b),
        cuando: "",
        cron: "",
      };
    case "una":
      return {
        tipo: "una",
        horas: "",
        dias: [],
        cuando: toDatetimeLocal(horario.cuando_ms),
        cron: "",
      };
    case "cron":
      return {
        tipo: "cron",
        horas: "",
        dias: [],
        cuando: "",
        cron: horario.expresion,
      };
  }
}

export function emptyScheduleForm(): ScheduleForm {
  return {
    tipo: "diario",
    horas: "09:00",
    dias: [],
    cuando: "",
    cron: "",
  };
}

/** Lee «9:00, 18:30» como horas del día. */
export function parseHours(text: string): { hora: number; minuto: number }[] | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(",");
  const result: { hora: number; minuto: number }[] = [];
  for (const part of parts) {
    const item = part.trim();
    if (!item) return null;
    const match = item.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const hora = parseInt(match[1], 10);
    const minuto = parseInt(match[2], 10);
    if (hora < 0 || hora > 23 || minuto < 0 || minuto > 59) return null;
    result.push({ hora, minuto });
  }
  return result.length > 0 ? result : null;
}

/** El horario, o el motivo por el que el formulario no vale. */
export function fromScheduleForm(
  form: ScheduleForm,
): { ok: true; horario: Horario } | { ok: false; error: string } {
  switch (form.tipo) {
    case "diario": {
      const horas = parseHours(form.horas);
      if (!horas || horas.length === 0) {
        return { ok: false, error: "el horario diario debe tener al menos una hora" };
      }
      return { ok: true, horario: { tipo: "diario", horas } };
    }
    case "semanal": {
      if (form.dias.length === 0) {
        return { ok: false, error: "el horario semanal debe tener al menos un día" };
      }
      const horas = parseHours(form.horas);
      if (!horas || horas.length === 0) {
        return { ok: false, error: "el horario semanal debe tener al menos una hora" };
      }
      return {
        ok: true,
        horario: {
          tipo: "semanal",
          dias: [...form.dias].sort((a, b) => a - b),
          horas,
        },
      };
    }
    case "una": {
      if (!form.cuando.trim()) {
        return { ok: false, error: "debes indicar una fecha y hora" };
      }
      const ms = new Date(form.cuando).getTime();
      if (isNaN(ms) || ms === 0) {
        return { ok: false, error: "la fecha y hora no son válidas" };
      }
      return { ok: true, horario: { tipo: "una", cuando_ms: ms } };
    }
    case "cron": {
      const cron = form.cron.trim();
      if (!cron) {
        return { ok: false, error: "debes indicar una expresión cron" };
      }
      const parts = cron.split(/\s+/);
      if (parts.length !== 5) {
        return {
          ok: false,
          error: `la expresión cron debe tener 5 campos, tiene ${parts.length}`,
        };
      }
      return { ok: true, horario: { tipo: "cron", expresion: cron } };
    }
  }
}
