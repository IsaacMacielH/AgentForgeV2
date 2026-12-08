import { useCallback, useEffect, useMemo, useState } from "react";
import { ConversationPane } from "./ConversationPane";
import { miniToggle, send } from "./core";
import type { Command } from "./generated/Command";
import type { CommandResult } from "./generated/CommandResult";
import type { ModoPermisos } from "./generated/ModoPermisos";
import { IconOpenInNew } from "./icons";
import { confirmationFor, type PendingPermission } from "./permissions";
import { PermissionDialog } from "./PermissionDialog";
import {
  MINI_CONVERSATION_KEY,
  pickMiniConversation,
  recentMiniConversations,
} from "./miniChatView";
import { useCore } from "./useCore";
import { IconButton } from "./ui/IconButton";
import { Select } from "./ui/Select";

export function MiniChat() {
  const { state, loadThread, loadOlder } = useCore();

  const candidates = useMemo(
    () => recentMiniConversations(state.conversations),
    [state.conversations],
  );

  const [chosenId, setChosenId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(MINI_CONVERSATION_KEY);
    } catch {
      return null;
    }
  });

  const activeId = useMemo(
    () => pickMiniConversation(candidates, chosenId),
    [candidates, chosenId],
  );

  const chosen = useMemo(
    () => (activeId ? state.conversations.find((c) => c.conversacion.id === activeId) ?? null : null),
    [state.conversations, activeId],
  );

  const handleSelect = useCallback(
    (id: string) => {
      setChosenId(id);
      try {
        localStorage.setItem(MINI_CONVERSATION_KEY, id);
      } catch {
        /* sin almacenamiento */
      }
      void loadThread(id);
    },
    [loadThread],
  );

  useEffect(() => {
    if (activeId) {
      void loadThread(activeId);
    }
  }, [activeId, loadThread]);

  const handleReveal = useCallback(async () => {
    if (activeId) {
      await send({ type: "reveal", conversation: activeId });
      await miniToggle();
    }
  }, [activeId]);

  const run = useCallback(async (command: Command): Promise<CommandResult> => {
    return send(command);
  }, []);

  // También aquí un preajuste que pide confirmación se confirma en cada conversación.
  const [pendingPermission, setPendingPermission] = useState<PendingPermission | null>(null);
  const provider = chosen
    ? state.providers.find((known) => known.id === chosen.conversacion.agente)
    : undefined;

  const selectOptions = useMemo(
    () =>
      candidates.map((c) => ({
        value: c.conversacion.id,
        label: c.conversacion.titulo || "Conversación",
      })),
    [candidates],
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground select-none">
      <header className="flex h-[36px] shrink-0 items-center justify-between border-b border-border bg-card/60 px-2">
        <div className="min-w-0 flex-1 pr-2">
          {candidates.length > 0 && activeId && (
            <Select
              label="Conversación"
              testId="mini-select"
              options={selectOptions}
              value={activeId}
              onChange={handleSelect}
            />
          )}
        </div>
        <IconButton
          label="Abrir en la ventana principal"
          data-testid="mini-reveal"
          disabled={!activeId}
          onClick={handleReveal}
        >
          <IconOpenInNew className="size-4" />
        </IconButton>
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {candidates.length === 0 || !chosen ? (
          <div
            className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground"
            data-testid="mini-empty"
          >
            Abre una carpeta en la ventana principal para empezar.
          </div>
        ) : (
          <ConversationPane
            state={state}
            conversation={chosen}
            connected={state.connection.status === "connected"}
            run={run}
            select={handleSelect}
            loadThread={loadThread}
            loadOlder={loadOlder}
            onSettings={() => {}}
            onEditRoles={() => {}}
            onOpenTerminal={() => {}}
            onCloseTerminal={() => {}}
            onMode={(modo_permisos: ModoPermisos, preset: string | null, agent: string | null) => {
              if (!activeId) return;
              const pending = confirmationFor(provider, modo_permisos, preset, agent);
              if (pending) {
                setPendingPermission(pending);
                return;
              }
              void send({ type: "set_mode", conversation: activeId, mode: modo_permisos, confirmed: false, preset, session_agent: agent });
            }}
            onAddRoot={() => {}}
            onOpenFile={() => {}}
            onReview={() => {}}
            projects={[]}
            onNewIn={() => {}}
            onOpenFolder={() => {}}
            onMultiRun={async () => false}
            onShell={async () => false}
          />
        )}
      </main>
      {activeId && (
        <PermissionDialog
          pending={pendingPermission}
          onCancel={() => setPendingPermission(null)}
          onConfirm={(pending) => {
            setPendingPermission(null);
            void send({
              type: "set_mode",
              conversation: activeId,
              mode: pending.mode,
              confirmed: true,
              preset: pending.preset,
              session_agent: pending.agent,
            });
          }}
        />
      )}
    </div>
  );
}
