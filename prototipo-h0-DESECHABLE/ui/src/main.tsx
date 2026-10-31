import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "./index.css";
import { App } from "./App";

if (import.meta.env.DEV) void import("./transcript/store").then((m) => ((window as unknown as { __transcript: unknown }).__transcript = m.transcript));

createRoot(document.getElementById("root")!).render(<App />);
