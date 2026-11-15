import { type JSX, useEffect, useState } from "react";
import { send } from "./core";
import type { AmbitoSkill } from "./generated/AmbitoSkill";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { Espacio } from "./generated/Espacio";
import type { Skill } from "./generated/Skill";
import type { SkillDraft } from "./generated/SkillDraft";
import { IconEdit, IconPlus, IconTrash } from "./icons";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Select, type SelectOption } from "./ui/Select";
import { useToast } from "./ui/Toast";

const areaClass =
  "mt-1 block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border disabled:cursor-not-allowed disabled:opacity-50";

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
