import { useEffect, useState, useSyncExternalStore } from "react";
import { connect, send as sendCore, subscribe } from "./core";
import { loadConfig, reportOpening, runScenario } from "./escenario";
import { instalarInstrumentos } from "./instrumentos";
import { transcript } from "./transcript/store";
import { Sidebar, type SidebarVariant } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import type { Decision } from "./components/PermissionCard";
import { BrowserPanel } from "./browser/BrowserPanel";
import { Canvas, TerminalChrome } from "./screens/Canvas";
import { Conversation, type PermissionResult } from "./screens/Conversation";
import { Home } from "./screens/Home";
import { TerminalView } from "./terminal/Terminal";
import { CONVERSATION_TITLE } from "./fixtures";

export function startSim(count: number) {
  transcript.reset();
  void sendCore({ t: "sim_start", seed: 421, count, chars_por_delta: 64, hz: 30 });
}

export function App() {
  const [screen, setScreen] = useState<"home" | "conversation">("home");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [permission, setPermission] = useState<PermissionResult>(null);
  const [sent, setSent] = useState<string[]>([]);
  const [browserUrl, setBrowserUrl] = useState<string | undefined>(undefined);
  useSyncExternalStore(transcript.subscribe, transcript.getVersion);
  useEffect(() => {
    const quitar = subscribe(transcript.ingest);
    connect()
      .then(loadConfig)
      .then((cfg) => {
        if (cfg.test) instalarInstrumentos();
        if (cfg.t0) void reportOpening(cfg.t0);
        if (cfg.url) setBrowserUrl(cfg.url);
        if (cfg.escenario) {
          void runScenario(cfg, {
            conversation: () => setScreen("conversation"),
            terminal: () => setTerminalOpen(true),
            browser: () => setBrowserOpen(true),
          });
        }
      })
      .catch((e) => console.error("núcleo:", e));
    return quitar;
  }, []);


  const panels = terminalOpen || browserOpen;
  const variant: SidebarVariant = screen === "home" ? "home" : panels ? "canvas" : "conversation";

  const streamActive = transcript.msgs.length > 0;

  const send = (text: string) => {
    setScreen("conversation");
    // «/sim 300» lanza el streaming simulado, para probarlo a mano.
    const sim = /^\/sim\s+(\d+)$/.exec(text);
    if (sim) return startSim(Number(sim[1]));
    if (streamActive) transcript.addLocal(text);
    else setSent((s) => [...s, text]);
  };
  const stop = () => {
    void sendCore({ t: "sim_stop" });
    transcript.stop();
  };
  const decide = (decision: Decision) => setPermission({ decision });

  const conversation = (compact: boolean) => (
    <Conversation compact={compact} permission={permission} onDecide={decide} sent={sent} onSend={send} streamActive={streamActive} working={transcript.streaming || !streamActive} onStop={stop} />
  );

  return (
    <div className="flex h-full">
      {!collapsed && (
        <Sidebar
          variant={variant}
          pendingPermission={!permission}
          onHome={() => setScreen("home")}
          onConversation={() => setScreen("conversation")}
          onCollapse={() => setCollapsed(true)}
        />
      )}
      <main className="flex min-w-0 flex-1 flex-col bg-canvas">
        {screen === "home" ? (
          <>
            <Titlebar sidebarCollapsed={collapsed} onExpandSidebar={() => setCollapsed(false)} />
            <Home onSend={send} />
          </>
        ) : (
          <>
            <Titlebar
              title={CONVERSATION_TITLE}
              terminalOpen={terminalOpen}
              browserOpen={browserOpen}
              sidebarCollapsed={collapsed}
              onToggleTerminal={() => setTerminalOpen(!terminalOpen)}
              onToggleBrowser={() => setBrowserOpen(!browserOpen)}
              onExpandSidebar={() => setCollapsed(false)}
            />
            {panels ? (
              <Canvas
                chat={conversation(true)}
                browser={browserOpen ? <BrowserPanel url={browserUrl} onClose={() => setBrowserOpen(false)} /> : null}
                terminal={terminalOpen ? <TerminalChrome slot={<TerminalView />} /> : null}
              />
            ) : (
              conversation(false)
            )}
          </>
        )}
      </main>
    </div>
  );
}
