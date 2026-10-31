import { useState } from "react";
import { Sidebar, type SidebarVariant } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import type { Decision } from "./components/PermissionCard";
import { BrowserChrome, Canvas, TerminalChrome } from "./screens/Canvas";
import { Conversation, type PermissionResult } from "./screens/Conversation";
import { Home } from "./screens/Home";
import { CONVERSATION_TITLE } from "./fixtures";

export function App() {
  const [screen, setScreen] = useState<"home" | "conversation">("home");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [permission, setPermission] = useState<PermissionResult>(null);
  const [sent, setSent] = useState<string[]>([]);

  const panels = terminalOpen || browserOpen;
  const variant: SidebarVariant = screen === "home" ? "home" : panels ? "canvas" : "conversation";

  const send = (text: string) => {
    setSent((s) => [...s, text]);
    setScreen("conversation");
  };
  const decide = (decision: Decision) => setPermission({ decision });

  const conversation = (compact: boolean) => (
    <Conversation compact={compact} permission={permission} onDecide={decide} sent={sent} onSend={send} />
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
                browser={browserOpen ? <BrowserChrome /> : null}
                terminal={terminalOpen ? <TerminalChrome /> : null}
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
