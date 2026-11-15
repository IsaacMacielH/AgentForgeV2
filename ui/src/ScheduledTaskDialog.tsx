import { type JSX, useState } from "react";
import { send } from "./core";
import type { ModoPermisos } from "./generated/ModoPermisos";
import type { ProgramadaId } from "./generated/ProgramadaId";
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { TareaProgramada } from "./generated/TareaProgramada";
import { MODES } from "./permissions";
import type { Project } from "./projects";
import {
  describeSchedule,
  emptyScheduleForm,
  fromScheduleForm,
  toScheduleForm,
  WEEKDAYS,
} from "./schedule";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, inputClass } from "./ui/Field";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";

const area =
  "block w-full resize-y rounded-xl border border-card-border bg-onyx-well px-3 py-2 text-base text-foreground placeholder:text-placeholder outline-none enabled:hover:border-glass-border";

export function ScheduledTaskDialog(props: {
  initialTask: TareaProgramada | null;
  projects: Project[];
  providers: ProviderInfo[];
  onClose: () => void;
}): JSX.Element {
  const { initialTask, projects, providers, onClose } = props;

  const [nombre, setNombre] = useState(initialTask?.nombre ?? "");
  const [espacio, setEspacio] = useState(
    initialTask?.espacio ?? projects[0]?.espacio.id ?? "",
  );
  const [texto, setTexto] = useState(initialTask?.texto ?? "");
  const [agente, setAgente] = useState(
    initialTask?.agente ?? providers[0]?.id ?? "claude",
  );
  const [modelo, setModelo] = useState(initialTask?.modelo ?? "");
  const [modo, setModo] = useState<ModoPermisos>(
    initialTask?.modo && initialTask.modo !== "acceso_total"
      ? initialTask.modo
      : "preguntar",
  );

  const initialForm = initialTask
    ? toScheduleForm(initialTask.horario)
    : emptyScheduleForm();
  const [kind, setKind] = useState<"diario" | "semanal" | "una" | "cron">(
    initialForm.tipo,
  );
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const currentProvider = providers.find((p) => p.id === agente);
  const agentOptions = providers.map((p) => ({ value: p.id, label: p.nombre }));
  const modelOptions = [
    { value: "", label: "El predeterminado" },
    ...(currentProvider?.modelos ?? []).map((m) => ({
      value: m.id,
      label: m.nombre,
    })),
  ];
  const modeOptions = MODES.filter((m) => m.value !== "acceso_total").map((m) => ({
    value: m.value,
    label: m.label,
  }));

  const currentParsed = fromScheduleForm({ ...form, tipo: kind });
  const preview = currentParsed.ok ? describeSchedule(currentParsed.horario) : null;

  const onSave = async () => {
    setError(null);
    const parsed = fromScheduleForm({ ...form, tipo: kind });
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (!nombre.trim()) {
      setError("debes indicar un nombre");
      return;
    }
    if (!texto.trim()) {
      setError("debes indicar un encargo");
      return;
    }
    if (!espacio) {
      setError("debes seleccionar un proyecto");
      return;
    }

    setSaving(true);
    const tareaToSave: TareaProgramada = {
      id: initialTask?.id ?? ("" as ProgramadaId),
      nombre: nombre.trim(),
      espacio,
      texto: texto.trim(),
      agente,
      modelo: modelo ? modelo : null,
      modo,
      horario: parsed.horario,
      activa: initialTask?.activa ?? true,
      proxima_ms: initialTask?.proxima_ms ?? null,
      ultima: initialTask?.ultima ?? null,
    };

    const result = await send({
      type: "save_scheduled_task",
      tarea: tareaToSave,
    });
    setSaving(false);

    if (result.type === "error") {
      setError(result.message);
      return;
    }
    onClose();
  };

  return (
    <Dialog
      testId="scheduled-dialog"
      title={initialTask ? "Editar tarea programada" : "Nueva tarea programada"}
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button size="md" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="md"
            variant="primary"
            data-testid="scheduled-save"
            disabled={saving}
            onClick={() => void onSave()}
          >
            Guardar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nombre">
          <input
            type="text"
            className={inputClass}
            data-testid="scheduled-name"
            value={nombre}
            onChange={(e) => {
              setNombre(e.target.value);
              setError(null);
            }}
          />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="text-base text-foreground">Proyecto</span>
          <Select
            label="Proyecto"
            testId="scheduled-project"
            value={espacio}
            onChange={(next) => {
              setEspacio(next);
              setError(null);
            }}
            options={projects.map((p) => ({
              value: p.espacio.id,
              label: p.espacio.nombre,
            }))}
          />
        </div>

        <Field label="Encargo">
          <textarea
            rows={6}
            className={area}
            data-testid="scheduled-text"
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              setError(null);
            }}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-base text-foreground">CLI</span>
            <Select
              label="CLI"
              testId="scheduled-agent"
              value={agente}
              onChange={(next) => {
                setAgente(next);
                setModelo("");
                setError(null);
              }}
              options={agentOptions}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-base text-foreground">Modelo</span>
            <Select
              label="Modelo"
              testId="scheduled-model"
              value={modelo}
              onChange={(next) => {
                setModelo(next);
                setError(null);
              }}
              options={modelOptions}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-base text-foreground">Permisos</span>
          <Select
            label="Permisos"
            testId="scheduled-mode"
            value={modo}
            onChange={(next) => {
              setModo(next as ModoPermisos);
              setError(null);
            }}
            options={modeOptions}
          />
          <p className="text-sm text-muted-foreground">
            {modo === "preguntar"
              ? "Si necesita permiso, la tarjeta te esperará en el Inbox."
              : "Trabajará sin preguntarte dentro de lo que ese modo permite."}
          </p>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-card-border p-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-base text-foreground">Horario</span>
            <Segmented
              label="Horario"
              testId="scheduled-kind"
              value={kind}
              onChange={(next) => {
                setKind(next);
                setError(null);
              }}
              options={[
                { value: "diario", label: "Cada día" },
                { value: "semanal", label: "Cada semana" },
                { value: "una", label: "Una vez" },
                { value: "cron", label: "Cron" },
              ]}
            />
          </div>

          {kind === "diario" && (
            <Field label="Horas" hint="Separadas por comas: 09:00, 18:30">
              <input
                type="text"
                className={inputClass}
                data-testid="scheduled-hours"
                value={form.horas}
                onChange={(e) => {
                  setForm({ ...form, horas: e.target.value });
                  setError(null);
                }}
              />
            </Field>
          )}

          {kind === "semanal" && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-sm text-foreground">Días de la semana</span>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((dia, index) => {
                    const checked = form.dias.includes(index);
                    return (
                      <label
                        key={dia}
                        className="flex cursor-default items-center gap-1.5 text-sm text-foreground"
                      >
                        <input
                          type="checkbox"
                          data-testid={`scheduled-day-${index}`}
                          checked={checked}
                          onChange={(e) => {
                            const nextDias = e.target.checked
                              ? [...form.dias, index]
                              : form.dias.filter((d) => d !== index);
                            setForm({ ...form, dias: nextDias });
                            setError(null);
                          }}
                        />
                        {dia}
                      </label>
                    );
                  })}
                </div>
              </div>
              <Field label="Horas" hint="Separadas por comas: 09:00, 18:30">
                <input
                  type="text"
                  className={inputClass}
                  data-testid="scheduled-hours"
                  value={form.horas}
                  onChange={(e) => {
                    setForm({ ...form, horas: e.target.value });
                    setError(null);
                  }}
                />
              </Field>
            </div>
          )}

          {kind === "una" && (
            <Field label="Fecha y hora">
              <input
                type="datetime-local"
                className={inputClass}
                data-testid="scheduled-when"
                value={form.cuando}
                onChange={(e) => {
                  setForm({ ...form, cuando: e.target.value });
                  setError(null);
                }}
              />
            </Field>
          )}

          {kind === "cron" && (
            <Field
              label="Expresión cron"
              hint="Cinco campos: minuto, hora, día del mes, mes y día de la semana. Por ejemplo `0 9 * * 1-5`"
            >
              <input
                type="text"
                className={`${inputClass} font-mono`}
                data-testid="scheduled-cron"
                value={form.cron}
                onChange={(e) => {
                  setForm({ ...form, cron: e.target.value });
                  setError(null);
                }}
              />
            </Field>
          )}

          {preview && (
            <p className="text-sm text-muted-foreground">{preview}</p>
          )}
        </div>

        {error && (
          <p
            data-testid="scheduled-error"
            role="alert"
            className="text-sm text-error"
          >
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
