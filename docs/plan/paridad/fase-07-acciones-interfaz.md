# Fase 7. Acciones mapeadas en el compositor: interfaz

**Tarea:** `PP-07` · **Rama:** `task/PP-07-acciones-interfaz` · **Depende de:** `PP-02`, `PP-05`, `PP-06` · **Toca:** `ui/src`, `e2e`

## Objetivo

Hacer que elegir o enviar en el compositor comandos clasificados como `ControlLocal` (`/model`, `/permissions`, `/plan`, `/effort`, `/clear`, `/new`, `/rename`, `/fork`) o `RpcProveedor` (`/compact`, `/review`, `/undo`) abra el control correspondiente de AgentForge o dispare `run_provider_action` sin fricción.

## Tareas

### 1. Despachador puro de órdenes locales (`ui/src/providerCommands.ts` y `.test.ts`)

1. Define `resolveComposerSlashAction(input: string, providerId: string, commands: readonly ComandoProveedor[]): LocalSlashResolution`:
   - `"/model"` o `"/models"` (sin argumentos abre el selector de modelo; con `<id>` exacto de un modelo disponible del proveedor llama a `set_agent` con ese modelo).
   - `"/permissions"` → abre el selector de preajustes de permisos (botón `mode-select`, `PP-02`).
   - `"/plan"` en Codex u OpenCode → cambia al preajuste `plan` (`set_mode`).
   - `"/effort"` (sin argumento abre el selector de esfuerzo; con `<nivel>` válido del modelo actual llama a `set_agent` con ese esfuerzo).
   - `"/clear"` o `"/new"` → crea una conversación nueva en el mismo `espacio` con el mismo proveedor y modelo, y limpia el borrador.
   - `"/rename <título>"` → si trae `<título>`, renombra la conversación activa y limpia el campo; sin argumento, enfoca la edición del título de la conversación.
   - `"/fork"` → invoca la bifurcación local de conversación (`fork_conversation`, `OC-66..67`) desde el **último mensaje** cargado de `threads[conversation.id]`. Con el hilo vacío no llama al núcleo: muestra un toast («Aún no hay mensajes que bifurcar.»).
   - Si el comando coincide con `accion === "rpc_proveedor"`:
     - `compact [instrucciones]` → `{ type: "rpc", action: { kind: "compact", instructions } }`
     - `review [objetivo]` → `{ type: "rpc", action: { kind: "review", target } }`
     - `undo` → `{ type: "rpc", action: { kind: "undo_turn" } }`
   - Si el usuario eligió explícitamente la fila de **AgentForge** (`pickedCommand.source === "agent_forge"`), **nunca** intercepta como control local: deja que el núcleo expanda el comando guardado (`D1`).

### 2. Conexión en `Composer.tsx` y `ConversationPane.tsx`

1. Expón callbacks limpios o referencias de apertura sobre los selectores ya existentes del compositor (`openModelPicker`, `openPermissionPicker`, `openEffortPicker`, `onNewConversation`, `onRenameConversation`, `onForkConversation`).
2. Al pulsar `Enter` sobre una fila `ControlLocal` en `InlinePicker` (cuando no requiere argumento obligatorio) o al enviar el mensaje:
   - Ejecuta la acción local o `send({ type: "run_provider_action", conversation, action })`, limpia el campo de texto y muestra un `useToast` si el núcleo devuelve `result.type === "error"` (p. ej. `/compact` antes del primer turno).

### 3. Pruebas

- `ui/src/providerCommands.test.ts`: resolución de `/model`, `/model opus`, `/permissions`, `/effort high`, `/clear`, `/rename Nuevo nombre`, `/fork`, `/compact enfócate en tests` y respeto a `source === "agent_forge"`.
- `e2e/tests/acciones-compositor.spec.js`:
  1. Escribir `/model` y enviar abre el selector de modelos sin crear un turno.
  2. Escribir `/rename Mi hilo` cambia el título de la conversación y deja el compositor vacío.
  3. En Codex (`fake-agent`), tras un primer turno, `/compact` invoca `run_provider_action` y muestra la compactación sin mostrar `codex-unknown-slash`; `/review` muestra `"Revisión simulada: 0 fallos"`.

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e
npx --no-install playwright test tests\acciones-compositor.spec.js tests\comandos-proveedor.spec.js
```

## Hecho cuando

Todos los comandos de menú y RPCs mapeados funcionan desde el campo de texto igual que en las apps originales, sin gastar turnos innecesarios y con Vitest y Playwright en verde.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **`Tab` completa, `Enter` ejecuta:** en `InlinePicker`, `Tab` sobre una fila deja `"/nombre "` en el campo para escribir argumentos (`/model opus`, `/effort high`, `/rename Mi hilo`). `Enter` sobre una fila `ControlLocal` la ejecuta: sin argumentos, `/model`, `/effort` y `/rename` abren su selector o enfocan el título; con argumentos, se ejecutan al enviar.
2. **Costura del selector de permisos:** `/permissions` abre el `Menu` del botón `mode-select` de `PP-02`; no hay otro botón.
