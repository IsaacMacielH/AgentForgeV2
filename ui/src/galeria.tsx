// Galería de los componentes base (fase 3 del rediseño): cada uno en sus estados, para verlos y medirlos
// (e2e/capturas-ag4.mjs). Solo se sirve en desarrollo: `npm --prefix ui run dev` y /galeria.html.
import { StrictMode, type ReactNode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import {
  IconArchive,
  IconCopy,
  IconEdit,
  IconFolder,
  IconLock,
  IconMore,
  IconPin,
  IconPlus,
  IconSearch,
  IconSettings,
  IconSplit,
  IconTerminal,
  IconTrash,
} from "./icons";
import { startMotion } from "./theme/motion";
import { applyTheme } from "./theme/theme";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field, TextInput } from "./ui/Field";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";
import { Menu, type MenuItem } from "./ui/Menu";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { Tabs } from "./ui/Tabs";
import { ToastProvider, useToast } from "./ui/Toast";
import { Tooltip } from "./ui/Tooltip";

applyTheme(document.documentElement);
startMotion(document.documentElement);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium tracking-[-0.18px] text-muted-foreground">{title}</h2>
      <div className="flex flex-wrap items-start gap-3">{children}</div>
    </section>
  );
}

function MenuDemo() {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(true);
  const [sort, setSort] = useState("activity");
  const button = useRef<HTMLButtonElement>(null);
  const items: MenuItem[] = [
    { kind: "heading", label: "Conversación" },
    { kind: "action", label: "Renombrar", testId: "m-rename", icon: <IconEdit />, onAction: () => {} },
    { kind: "check", label: "Fijada", testId: "m-pin", icon: <IconPin />, checked: pinned, onToggle: () => setPinned(!pinned) },
    {
      kind: "flyout",
      label: "Copiar",
      testId: "m-copy",
      icon: <IconCopy />,
      options: [
        { label: "Nombre", testId: "m-copy-name", onAction: () => {} },
        { label: "Carpeta de trabajo", testId: "m-copy-folder", onAction: () => {}, shortcut: "Ctrl + Mayús + C" },
      ],
    },
    {
      kind: "submenu",
      label: "Ordenar",
      testId: "m-sort",
      options: [
        { label: "Última actividad", value: "activity", checked: sort === "activity", onSelect: () => setSort("activity") },
        { label: "Título (A–Z)", value: "title", checked: sort === "title", onSelect: () => setSort("title") },
      ],
    },
    { kind: "action", label: "Dividir a la derecha", testId: "m-split", icon: <IconSplit />, shortcut: "Ctrl + D", onAction: () => {} },
    { kind: "action", label: "Mover a otro proyecto", testId: "m-move", icon: <IconFolder />, disabled: true, onAction: () => {} },
    { kind: "separator" },
    { kind: "action", label: "Archivar", testId: "m-archive", icon: <IconArchive />, shortcut: "Ctrl + Alt + A", onAction: () => {} },
    { kind: "action", label: "Eliminar", testId: "m-delete", icon: <IconTrash />, destructive: true, onAction: () => {} },
  ];
  return (
    <>
      <IconButton
        ref={button}
        label="Más opciones"
        aria-haspopup="menu"
        aria-expanded={open}
        data-galeria="menu-trigger"
        onClick={() => setOpen(!open)}
      >
        <IconMore />
      </IconButton>
      {open && <Menu label="Opciones de la conversación" anchorRef={button} width={240} items={items} onClose={() => setOpen(false)} />}
    </>
  );
}

function Galeria() {
  const toast = useToast();
  const [switchOn, setSwitchOn] = useState(true);
  const [switchOff, setSwitchOff] = useState(false);
  const [segment, setSegment] = useState<"system" | "light" | "dark">("dark");
  const [mode, setMode] = useState("default");
  const [tab, setTab] = useState("terminal");
  const [tabs, setTabs] = useState([
    { id: "review", label: "Cambios", closable: true },
    { id: "terminal", label: "Terminal", icon: <IconTerminal />, closable: true },
    { id: "browser", label: "Navegador", closable: true },
  ]);
  const [dialog, setDialog] = useState(false);

  return (
    <main className="flex min-h-full flex-col gap-8 overflow-y-auto bg-background p-8" style={{ height: "100%" }}>
      <h1 className="text-3xl font-medium tracking-[-0.36px]">Componentes base</h1>

      <Section title="Botones">
        <Button variant="primary" data-galeria="button-primary">
          Enviar
        </Button>
        <Button variant="secondary" data-galeria="button-secondary" icon={<IconPlus />}>
          Nueva conversación
        </Button>
        <Button variant="ghost" data-galeria="button-ghost">
          Cancelar
        </Button>
        <Button variant="destructive" data-galeria="button-destructive" icon={<IconTrash />}>
          Eliminar
        </Button>
        <Button variant="secondary" disabled data-galeria="button-disabled">
          Deshabilitado
        </Button>
        <Button variant="primary" size="md" data-galeria="button-md">
          Guardar
        </Button>
      </Section>

      <Section title="Botones de icono (20, 24 y 28 px) y tooltip">
        <IconButton label="Ajustes" size={20} data-galeria="icon-20">
          <IconSettings size={14} />
        </IconButton>
        <IconButton label="Archivar" size={24} data-galeria="icon-24">
          <IconArchive />
        </IconButton>
        <IconButton label="Buscar" shortcut="Ctrl + K" size={28} data-galeria="icon-28">
          <IconSearch />
        </IconButton>
        <IconButton label="Más opciones" aria-expanded data-galeria="icon-open">
          <IconMore />
        </IconButton>
        <IconButton label="Sin conexión" disabled data-galeria="icon-disabled">
          <IconLock />
        </IconButton>
        <Tooltip content="Un tooltip" shortcut="Ctrl + B">
          <span tabIndex={0} data-galeria="tooltip-trigger" className="rounded-full px-2 text-base text-secondary-foreground">
            Pasa el ratón
          </span>
        </Tooltip>
        <Kbd keys="Ctrl + Mayús + P" />
      </Section>

      <Section title="Menú y desplegable">
        <MenuDemo />
        <Select
          label="Permisos"
          icon={<IconLock />}
          value={mode}
          onChange={setMode}
          testId="select"
          options={[
            { value: "review", label: "Pedir revisión" },
            { value: "default", label: "Por defecto" },
            { value: "auto", label: "Automático" },
          ]}
        />
      </Section>

      <Section title="Interruptor y grupo segmentado">
        <Switch checked={switchOn} onChange={setSwitchOn} label="Activado" data-galeria="switch-on" />
        <Switch checked={switchOff} onChange={setSwitchOff} label="Desactivado" data-galeria="switch-off" />
        <Switch checked disabled onChange={() => {}} label="Deshabilitado" data-galeria="switch-disabled" />
        <Segmented
          label="Tema"
          testId="segmented"
          value={segment}
          onChange={setSegment}
          options={[
            { value: "system", label: "Sistema" },
            { value: "light", label: "Claro", disabled: true },
            { value: "dark", label: "Oscuro" },
          ]}
        />
      </Section>

      <Section title="Campos">
        <div className="w-64">
          <Field label="Nombre del rol" hint="Lo ve el orquestador.">
            <TextInput placeholder="QA" data-galeria="input" />
          </Field>
        </div>
        <div className="w-64">
          <Field label="Carpeta" error="La carpeta no existe.">
            <TextInput defaultValue="C:\nada" data-galeria="input-error" />
          </Field>
        </div>
        <div className="w-64">
          <Field label="Versión">
            <TextInput value="0.1.0" disabled readOnly data-galeria="input-disabled" />
          </Field>
        </div>
      </Section>

      <Section title="Pestañas">
        <Tabs
          label="Paneles"
          testId="tabs"
          tabs={tabs}
          value={tab}
          onChange={setTab}
          onClose={(id) => {
            const next = tabs.filter((item) => item.id !== id);
            setTabs(next);
            if (id === tab && next[0]) setTab(next[0].id);
          }}
        />
      </Section>

      <Section title="Diálogo y avisos">
        <Button variant="secondary" data-galeria="dialog-open" onClick={() => setDialog(true)}>
          Abrir diálogo
        </Button>
        <Button variant="secondary" data-galeria="toast-open" onClick={() => toast({ title: "Copiado al portapapeles" })}>
          Aviso
        </Button>
        <Button
          variant="secondary"
          data-galeria="toast-error"
          onClick={() =>
            toast({
              title: "No se pudo arrancar el núcleo",
              description: "El puerto está en uso.",
              tone: "error",
              duration: null,
              action: { label: "Reintentar", onAction: () => {} },
            })
          }
        >
          Aviso de error
        </Button>
      </Section>

      {dialog && (
        <Dialog
          title="¿Eliminar «Prueba de formato»?"
          description="Se borran la conversación y todos sus mensajes, y no se puede deshacer."
          testId="dialog"
          onClose={() => setDialog(false)}
          footer={
            <>
              <Button variant="ghost" data-autofocus="" onClick={() => setDialog(false)}>
                Cancelar
              </Button>
              <Button variant="destructive" onClick={() => setDialog(false)}>
                Eliminar
              </Button>
            </>
          }
        >
          <Field label="Escribe el nombre para confirmar">
            <TextInput />
          </Field>
        </Dialog>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("falta #root");
createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <Galeria />
    </ToastProvider>
  </StrictMode>,
);
