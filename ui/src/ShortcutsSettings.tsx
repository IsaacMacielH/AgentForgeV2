// Ajustes → Atajos: la lista del registro (shortcuts.ts), por grupos y con un campo para filtrarla. De solo
// lectura: los atajos no se reasignan (decisión del dueño, 2026-11-12).
import { useState } from "react";
import { chordLabel, GROUPS, SHORTCUTS, type Shortcut } from "./shortcuts";
import { TextInput } from "./ui/Field";
import { Kbd } from "./ui/Kbd";

/** Sin tildes ni mayúsculas, para que «atras» encuentre «Atrás». */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function ShortcutsSettings() {
  const [query, setQuery] = useState("");
  const wanted = fold(query.trim());
  const shown = (SHORTCUTS as readonly Shortcut[]).filter(
    (entry) => wanted === "" || fold(entry.label).includes(wanted) || entry.chords.some((chord) => fold(chordLabel(chord)).includes(wanted)),
  );
  return (
    <>
      <div className="mt-6">
        <TextInput
          aria-label="Buscar un atajo"
          placeholder="Buscar un atajo"
          data-testid="shortcuts-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {shown.length === 0 && (
        <p className="mt-6 text-base text-secondary-foreground" data-testid="shortcuts-empty">
          Ningún atajo coincide.
        </p>
      )}
      {GROUPS.map((group) => {
        const rows = shown.filter((entry) => entry.group === group);
        if (rows.length === 0) return null;
        return (
          <section key={group} className="mt-8 first:mt-6">
            <h4 className="axes-ui mb-3 text-base font-semibold text-foreground">{group}</h4>
            <dl className="divide-y divide-border rounded-xl border border-card-border">
              {rows.map((entry) => (
                <div key={entry.id} data-testid="shortcut-row" data-shortcut={entry.id} className="flex min-h-11 items-center gap-4 px-4 py-2">
                  <dt className="min-w-0 flex-1 text-base text-foreground">{entry.label}</dt>
                  <dd className="flex shrink-0 flex-wrap justify-end gap-x-3 gap-y-1">
                    {entry.chords.map((chord) => (
                      <Kbd
                        key={chordLabel(chord)}
                        keys={chordLabel(chord)}
                        className="rounded-md bg-secondary px-1.5 py-0.5 text-secondary-foreground"
                      />
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </>
  );
}
