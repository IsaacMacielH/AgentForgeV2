import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { MiniChat } from "./MiniChat";
import "./index.css";
import { startMotion } from "./theme/motion";
import { startShortcuts } from "./shortcuts";
import { startTheme } from "./theme/theme";
import { ToastProvider } from "./ui/Toast";

// Sin el menú del navegador («Actualizar», «Guardar como», «Imprimir»…). Solo se deja el de los campos de
// texto, que es el que sirve para cortar, copiar y pegar.
document.addEventListener("contextmenu", (event) => {
  const target = event.target;
  const editable =
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea") !== null);
  if (!editable) event.preventDefault();
});

startTheme(document.documentElement);
startShortcuts();
startMotion(document.documentElement);

const isMini = new URLSearchParams(location.search).has("mini");

const root = document.getElementById("root");
if (!root) throw new Error("falta #root");
createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      {isMini ? <MiniChat /> : <App />}
    </ToastProvider>
  </StrictMode>,
);
