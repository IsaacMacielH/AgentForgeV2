import { type JSX, useEffect, useState } from "react";
import { send } from "./core";
import type { AmbitoSkill } from "./generated/AmbitoSkill";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { Espacio } from "./generated/Espacio";
import type { Skill } from "./generated/Skill";
import type { SkillCatalogItem } from "./generated/SkillCatalogItem";
import type { SkillDraft } from "./generated/SkillDraft";
import { IconEdit, IconPlus, IconTrash } from "./icons";
import { Group } from "./Settings";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Select, type SelectOption } from "./ui/Select";
import { useToast } from "./ui/Toast";

const areaClass =
  "mt-1 block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border disabled:cursor-not-allowed disabled:opacity-50";

const CATALOG_STORAGE_KEY = "af.skills.catalogo";
const CATALOG_HISTORY_LIMIT = 5;

function loadCatalogHistory(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const saved = JSON.parse(localStorage.getItem(CATALOG_STORAGE_KEY) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, CATALOG_HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

function saveCatalogHistory(url: string) {
  try {
    if (typeof localStorage === "undefined") return;
    const clean = url.trim();
    if (!clean) return;
    const current = loadCatalogHistory().filter((item) => item !== clean);
    localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify([clean, ...current].slice(0, CATALOG_HISTORY_LIMIT)));
  } catch {}
}

function SkillEditorForm({
  draft,
  isNew,
  espacio,
  disabled,
  error,
  onChange,
  onSave,
  onCancel,
}: {
  draft: SkillDraft;
  isNew: boolean;
  espacio: string | null;
  disabled: boolean;
  error: string | null;
  onChange: (updated: SkillDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const ambitoOptions: SelectOption<AmbitoSkill>[] =
    espacio !== null && espacio !== ""
      ? [
          { value: "global", label: "Global" },
          { value: "proyecto", label: "Proyecto" },
        ]
      : [{ value: "global", label: "Global" }];

  return (
    <form
      data-testid="skill-editor"
      className="space-y-3 rounded-xl border border-card-border bg-background p-4 text-base"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Field label="Nombre">
        {isNew ? (
          <TextInput
            data-testid="skill-name"
            value={draft.nombre}
            onChange={(e) => onChange({ ...draft, nombre: e.target.value })}
            placeholder="nombre-de-la-skill"
            disabled={disabled}
            required
          />
        ) : (
          <div className="py-1">
            <span data-testid="skill-name" className="font-mono text-base text-foreground">
              {draft.nombre}
            </span>
          </div>
        )}
      </Field>

      <Field label="Descripción">
        <TextInput
          data-testid="skill-description"
          value={draft.descripcion}
          onChange={(e) => onChange({ ...draft, descripcion: e.target.value })}
          placeholder="Para qué sirve esta skill"
          disabled={disabled}
          required
        />
      </Field>

      <Field label="Instrucciones">
        <textarea
          data-testid="skill-instructions"
          rows={10}
          value={draft.instrucciones}
          placeholder="Instrucciones que se adjuntan a un mensaje con $nombre…"
          onChange={(e) => onChange({ ...draft, instrucciones: e.target.value })}
          className={areaClass}
          disabled={disabled}
        />
      </Field>

      <div className="flex flex-col gap-1.5">
        <span className="text-base text-foreground">Ámbito</span>
        <div className="-ml-2.5">
          <Select<AmbitoSkill>
            label="Ámbito"
            testId="skill-ambito"
            value={draft.ambito}
            onChange={(ambito) => onChange({ ...draft, ambito })}
            disabled={disabled || !isNew}
            options={ambitoOptions}
          />
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-1">
        <Button variant="ghost" data-testid="skill-cancel" onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          type="submit"
          variant="primary"
          data-testid="skill-save"
          disabled={disabled || draft.nombre.trim() === "" || draft.descripcion.trim() === ""}
        >
          Guardar
        </Button>
      </div>
    </form>
  );
}

export function SkillsSettings(props: {
  espacios: Espacio[];
  disabled: boolean;
  save: (command: Command) => Promise<CommandResult>;
}): JSX.Element {
  const { espacios, disabled, save } = props;
  const toast = useToast();

  const [espacio, setEspacio] = useState<string | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [editor, setEditor] = useState<SkillDraft | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [editorProblem, setEditorProblem] = useState<string | null>(null);
  const [borrando, setBorrando] = useState<Skill | null>(null);
  const [confirmReplace, setConfirmReplace] = useState<SkillDraft | null>(null);
  const [version, setVersion] = useState(0);

  const [catalogUrl, setCatalogUrl] = useState("");
  const [catalogHistory, setCatalogHistory] = useState<string[]>(() => loadCatalogHistory());
  const [buscando, setBuscando] = useState(false);
  const [catalogFolder, setCatalogFolder] = useState<string | null>(null);
  const [catalogSkills, setCatalogSkills] = useState<SkillCatalogItem[] | null>(null);
  const [selectedSkills, setSelectedSkills] = useState<Set<string>>(new Set());
  const [catalogProblem, setCatalogProblem] = useState<string | null>(null);
  const [confirmCatalogReplace, setConfirmCatalogReplace] = useState<string[] | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setProblem(null);
    void send({ type: "list_skills", espacio }).then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.type === "skills") {
        setSkills(result.skills);
      } else if (result.type === "error") {
        setProblem(result.message);
      }
    });
    return () => {
      active = false;
    };
  }, [espacio, version]);

  const validEspacios = espacios.filter((e) => Boolean(e.carpeta_identidad));

  const scopeOptions: SelectOption<string>[] = [
    { value: "", label: "Solo globales" },
    ...validEspacios.map((e) => ({ value: e.id, label: e.nombre })),
  ];

  const onNewSkill = () => {
    setEditorProblem(null);
    setIsNew(true);
    setEditor({
      nombre: "",
      descripcion: "",
      instrucciones: "",
      ambito: espacio ? "proyecto" : "global",
    });
  };

  const onStartEdit = async (skill: Skill) => {
    setEditorProblem(null);
    const result = await send({
      type: "read_skill",
      espacio,
      nombre: skill.nombre,
      ambito: skill.ambito,
    });
    if (result.type === "skill_text") {
      setIsNew(false);
      setEditor({
        nombre: skill.nombre,
        descripcion: skill.descripcion,
        instrucciones: result.texto,
        ambito: skill.ambito,
      });
    } else if (result.type === "error") {
      toast({ title: result.message, tone: "error" });
    }
  };

  const executeSave = async (draft: SkillDraft) => {
    setEditorProblem(null);
    const result = await save({
      type: "save_skill",
      espacio,
      skill: draft,
    });
    if (result.type === "error") {
      setEditorProblem(result.message);
    } else {
      setEditor(null);
      setVersion((v) => v + 1);
    }
  };

  const handleSaveAttempt = () => {
    if (!editor) return;
    const trimmedName = editor.nombre.trim();
    if (isNew && skills.some((s) => s.nombre === trimmedName && s.ambito === editor.ambito)) {
      setConfirmReplace(editor);
      return;
    }
    void executeSave(editor);
  };

  const confirmDelete = async () => {
    if (!borrando) return;
    const target = borrando;
    setBorrando(null);
    const result = await send({
      type: "delete_skill",
      espacio,
      nombre: target.nombre,
      ambito: target.ambito,
    });
    if (result.type === "error") {
      toast({ title: result.message, tone: "error" });
    } else {
      setVersion((v) => v + 1);
    }
  };

  const handlePreview = async () => {
    const url = catalogUrl.trim();
    if (!url) return;
    saveCatalogHistory(url);
    setCatalogHistory(loadCatalogHistory());
    setBuscando(true);
    setCatalogProblem(null);
    setCatalogSkills(null);
    setCatalogFolder(null);
    setSelectedSkills(new Set());

    const result = await send({
      type: "preview_skill_catalog",
      url,
    });
    setBuscando(false);

    if (result.type === "skill_catalog") {
      setCatalogFolder(result.carpeta);
      setCatalogSkills(result.skills);
      setSelectedSkills(new Set(result.skills.map((s) => s.nombre)));
    } else if (result.type === "error") {
      setCatalogProblem(result.message);
    }
  };

  const handleInstall = async (sobrescribir = false) => {
    if (!catalogFolder) return;
    const elegidas = catalogSkills
      ? catalogSkills.filter((s) => selectedSkills.has(s.nombre)).map((s) => s.nombre)
      : [];
    if (elegidas.length === 0) return;

    setInstalling(true);
    setCatalogProblem(null);
    const result = await send({
      type: "install_skills",
      carpeta: catalogFolder,
      nombres: elegidas,
      sobrescribir,
    });
    setInstalling(false);

    if (result.type === "done") {
      toast({ title: `Instaladas ${elegidas.length} skills.` });
      setVersion((v) => v + 1);
      setCatalogSkills(null);
      setCatalogFolder(null);
      setSelectedSkills(new Set());
      setConfirmCatalogReplace(null);
    } else if (result.type === "error") {
      if (!sobrescribir && result.message.includes("ya existen")) {
        setConfirmCatalogReplace(elegidas);
      } else {
        setCatalogProblem(result.message);
      }
    }
  };

  return (
    <section id="settings-skills" data-testid="skills-settings" aria-label="Skills">
      <p className="mt-6 text-compact text-muted-foreground">
        Se adjuntan a un mensaje con $nombre.
      </p>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="-ml-2.5">
          <Select
            label="Ámbito"
            testId="skills-scope"
            value={espacio ?? ""}
            onChange={(val) => {
              setEspacio(val === "" ? null : val);
              setEditor(null);
            }}
            disabled={disabled}
            options={scopeOptions}
          />
        </div>
        <Button
          variant="secondary"
          data-testid="skill-new"
          icon={<IconPlus />}
          disabled={disabled}
          onClick={onNewSkill}
        >
          Nueva skill
        </Button>
      </div>

      {editor && isNew && (
        <div className="mt-4">
          <SkillEditorForm
            draft={editor}
            isNew={isNew}
            espacio={espacio}
            disabled={disabled}
            error={editorProblem}
            onChange={setEditor}
            onSave={handleSaveAttempt}
            onCancel={() => setEditor(null)}
          />
        </div>
      )}

      <div className="mt-4 rounded-xl border border-card-border">
        {skills.length > 0 && (
          <ul data-testid="skills-list" className="divide-y divide-border">
            {skills.map((skill) => {
              const isEditingThis =
                editor !== null &&
                !isNew &&
                editor.nombre === skill.nombre &&
                editor.ambito === skill.ambito;

              return (
                <li
                  key={`${skill.ambito}-${skill.nombre}`}
                  data-testid="skill-row"
                  data-skill={skill.nombre}
                  className="px-4 py-3"
                >
                  <div className="flex items-center gap-2 text-base">
                    <span className="font-mono font-medium text-foreground">{skill.nombre}</span>
                    <span className="min-w-0 flex-1 truncate text-compact text-muted-foreground">
                      {skill.descripcion}
                    </span>
                    <span className="rounded px-1.5 py-0.5 text-xs font-medium bg-secondary text-secondary-foreground">
                      {skill.ambito === "proyecto" ? "Proyecto" : "Global"}
                    </span>
                    <IconButton
                      data-testid="skill-edit"
                      label={`Editar ${skill.nombre}`}
                      size={24}
                      disabled={disabled}
                      onClick={() => void onStartEdit(skill)}
                    >
                      <IconEdit />
                    </IconButton>
                    <IconButton
                      data-testid="skill-delete"
                      label={`Borrar ${skill.nombre}`}
                      size={24}
                      disabled={disabled}
                      onClick={() => setBorrando(skill)}
                      className="enabled:hover:text-error"
                    >
                      <IconTrash />
                    </IconButton>
                  </div>
                  {isEditingThis && (
                    <div className="mt-3">
                      <SkillEditorForm
                        draft={editor}
                        isNew={isNew}
                        espacio={espacio}
                        disabled={disabled}
                        error={editorProblem}
                        onChange={setEditor}
                        onSave={handleSaveAttempt}
                        onCancel={() => setEditor(null)}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {loading && (
          <p className="py-6 text-center text-compact text-muted-foreground">Cargando…</p>
        )}

        {!loading && problem && (
          <p role="alert" className="py-4 text-center text-sm text-error">
            {problem}
          </p>
        )}

        {!loading && !problem && skills.length === 0 && (
          <p className="py-6 text-center text-compact text-muted-foreground">
            Todavía no hay skills. Crea una para adjuntarla a un mensaje con $nombre.
          </p>
        )}
      </div>

      <Group title="Instalar desde un repositorio">
        <div className="p-4 space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handlePreview();
            }}
            className="flex items-end gap-2"
          >
            <div className="flex-1">
              <Field label="Dirección del repositorio">
                <TextInput
                  data-testid="catalog-url"
                  placeholder="https://github.com/usuario/skills"
                  value={catalogUrl}
                  onChange={(e) => setCatalogUrl(e.target.value)}
                  disabled={disabled || buscando || installing}
                  list="catalog-urls"
                />
              </Field>
              <datalist id="catalog-urls">
                {catalogHistory.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>
            <Button
              variant="secondary"
              data-testid="catalog-preview"
              disabled={disabled || buscando || installing || catalogUrl.trim() === ""}
              type="submit"
            >
              Buscar skills
            </Button>
          </form>

          {buscando && (
            <p className="py-2 text-center text-compact text-muted-foreground shimmer">
              Clonando y leyendo…
            </p>
          )}

          {catalogProblem && (
            <p role="alert" className="text-sm text-error">
              {catalogProblem}
            </p>
          )}

          {!buscando && catalogSkills !== null && catalogSkills.length === 0 && (
            <p className="py-2 text-center text-compact text-muted-foreground">
              Ese repositorio no tiene ninguna carpeta con SKILL.md.
            </p>
          )}
        </div>

        {catalogSkills && catalogSkills.length > 0 && (
          <div className="p-4 space-y-3">
            <div
              data-testid="catalog-warning"
              role="alert"
              className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
            >
              Son instrucciones de otra persona: el agente las obedecerá. Revísalas antes de usarlas.
            </div>

            <div
              data-testid="catalog-list"
              className="divide-y divide-border rounded-xl border border-card-border"
            >
              {catalogSkills.map((item) => (
                <label
                  key={item.nombre}
                  className="flex items-center gap-3 px-4 py-3 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    data-testid="catalog-pick"
                    checked={selectedSkills.has(item.nombre)}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setSelectedSkills((prev) => {
                        const next = new Set(prev);
                        if (checked) {
                          next.add(item.nombre);
                        } else {
                          next.delete(item.nombre);
                        }
                        return next;
                      });
                    }}
                    className="size-4 rounded border-card-border"
                  />
                  <span className="font-mono font-medium text-foreground">{item.nombre}</span>
                  <span className="min-w-0 flex-1 truncate text-compact text-muted-foreground">
                    {item.descripcion}
                  </span>
                </label>
              ))}
            </div>

            <div className="flex justify-end">
              <Button
                variant="primary"
                data-testid="catalog-install"
                disabled={disabled || installing || selectedSkills.size === 0}
                onClick={() => void handleInstall(false)}
              >
                Instalar las elegidas
              </Button>
            </div>
          </div>
        )}
      </Group>

      {confirmCatalogReplace && (
        <Dialog
          title="¿Reemplazarla?"
          description="Ya tienes una skill con ese nombre. ¿Reemplazarla?"
          onClose={() => setConfirmCatalogReplace(null)}
          footer={
            <div className="flex justify-end gap-1">
              <Button variant="ghost" onClick={() => setConfirmCatalogReplace(null)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  void handleInstall(true);
                }}
              >
                Reemplazar
              </Button>
            </div>
          }
        />
      )}

      {confirmReplace && (
        <Dialog
          title="¿Reemplazarla?"
          description="Ya existe una skill con ese nombre. ¿Reemplazarla?"
          onClose={() => setConfirmReplace(null)}
          footer={
            <div className="flex justify-end gap-1">
              <Button variant="ghost" onClick={() => setConfirmReplace(null)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const target = confirmReplace;
                  setConfirmReplace(null);
                  void executeSave(target);
                }}
              >
                Reemplazar
              </Button>
            </div>
          }
        />
      )}

      {borrando && (
        <Dialog
          title={`¿Borrar ${borrando.nombre}?`}
          description="No se puede deshacer."
          onClose={() => setBorrando(null)}
          footer={
            <div className="flex justify-end gap-1">
              <Button variant="ghost" onClick={() => setBorrando(null)}>
                Cancelar
              </Button>
              <Button
                variant="destructive"
                data-testid="skill-delete-confirm"
                onClick={() => void confirmDelete()}
              >
                Borrar
              </Button>
            </div>
          }
        />
      )}
    </section>
  );
}
