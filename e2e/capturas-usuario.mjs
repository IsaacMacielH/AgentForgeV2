// Capturas de la documentación de usuario (H10-06), con la app de verdad y fake-agent: sin tokens.
// Recorre cada pantalla y deja las imágenes en docs/usuario/capturas/.
//
// Antes: `powershell -File e2e\compilar.ps1`.
//
// node capturas-usuario.mjs
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as base } from "@playwright/test";
import { Entorno, requestClose, say } from "./harness.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const SALIDA = resolve(AQUI, "../docs/usuario/capturas");
const expect = base.configure({ timeout: 30_000 });
const espera = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(SALIDA, { recursive: true });

const PAGINA = `<!doctype html><html><head><title>Mi proyecto</title>
<style>body{font-family:system-ui;margin:40px;background:#fafafa}button{padding:8px 16px}</style></head>
<body><h1>Mi proyecto en localhost</h1><p>Una página local de ejemplo.</p><button>Enviar</button></body></html>`;

/** La ventana entera, con el navegador incluido: `PrintWindow` con PW_RENDERFULLCONTENT. */
function ventanaEntera(pid, archivo) {
  const ruta = join(SALIDA, archivo).replaceAll("'", "''");
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Captura {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
# Sin esto, con el escalado de Windows el rectángulo sale más pequeño que la ventana y la recorta.
[void][Captura]::SetProcessDPIAware()
$h = (Get-Process -Id ${pid}).MainWindowHandle
$r = New-Object Captura+RECT
[void][Captura]::GetWindowRect($h, [ref]$r)
$b = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
$g = [System.Drawing.Graphics]::FromImage($b)
$dc = $g.GetHdc(); [void][Captura]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc)
$b.Save('${ruta}', [System.Drawing.Imaging.ImageFormat]::Png)`,
    ],
    { stdio: "ignore" },
  );
}

const servidor = createServer((_, response) => {
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(PAGINA);
});
await new Promise((done) => servidor.listen(0, "127.0.0.1", done));
const origen = `http://127.0.0.1:${servidor.address().port}/`;

const entorno = new Entorno();
// La terminal de las capturas es la de verdad (PowerShell), no la de fake-agent.
const original = entorno.env.bind(entorno);
entorno.env = (port) => {
  const env = { ...original(port) };
  delete env.AF_SHELL;
  delete env.AF_SHELL_ARGS;
  return env;
};
// Una carpeta con instrucciones y hooks, para que salga su aviso.
mkdirSync(join(entorno.carpeta, ".claude"));
writeFileSync(join(entorno.carpeta, "CLAUDE.md"), "Responde en español.");
writeFileSync(
  join(entorno.carpeta, ".claude", "settings.json"),
  JSON.stringify({ hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "echo hola" }] }] } }),
);
const hechas = [];
const foto = async (page, archivo) => {
  await espera(400);
  await page.screenshot({ path: join(SALIDA, archivo) });
  hechas.push(archivo);
};
try {
  const ventana = await entorno.open();
  const { page } = ventana;

  await foto(page, "01-inicio.png");

  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await expect(page.getByTestId("repo-config-notice")).toBeVisible();
  await foto(page, "02-carpeta-con-configuracion.png");
  await page.getByTestId("repo-config-skip").click();

  await say(page, "tool");
  await expect(page.getByTestId("part-text").last()).toBeVisible();
  await espera(1500);
  await foto(page, "03-conversacion.png");

  await page.getByTestId("agent-picker").click();
  await expect(page.getByTestId("agent-panel")).toBeVisible();
  await foto(page, "04-elegir-agente.png");
  await page.keyboard.press("Escape");

  await page.getByTestId("work-mode").click();
  await expect(page.getByTestId("work-mode-panel")).toBeVisible();
  await foto(page, "05-directo-u-orquestar.png");
  await page.keyboard.press("Escape");

  await say(page, "edit nota.txt");
  await expect(page.getByTestId("approval-card")).toBeVisible();
  await foto(page, "06-tarjeta-de-permiso.png");
  await page.getByTestId("approval-allow").click();
  await expect(page.getByTestId("approval-card")).toBeHidden();

  // El Inbox: una petición de otra conversación.
  await page.getByTestId("new-conversation").click();
  await expect(page.getByTestId("conversation")).toHaveCount(2);
  await say(page, "edit otra.txt");
  await expect(page.getByTestId("approval-card")).toBeVisible();
  await page.getByTestId("conversation").nth(1).click();
  await expect(page.getByTestId("inbox")).toBeVisible();
  await foto(page, "07-inbox.png");
  await page.getByTestId("inbox-deny").click();

  await page.getByTestId("open-terminal").click();
  await expect(page.getByTestId("terminal")).toBeVisible({ timeout: 60_000 });
  await espera(1500);
  await foto(page, "08-terminal.png");

  await page.getByTestId("open-files").click();
  await expect(page.getByTestId("files-panel")).toBeVisible();
  await foto(page, "09-archivos.png");

  await page.getByTestId("open-browser").click();
  await expect(page.getByTestId("browser")).toBeVisible();
  await page.getByTestId("browser-address").fill(origen);
  await page.getByTestId("browser-address").press("Enter");
  await expect(page.getByTestId("browser-state")).toHaveText("Mi proyecto");
  await espera(1500);
  ventanaEntera(ventana.child.pid, "10-navegador.png");
  hechas.push("10-navegador.png");
  // Las capturas por CDP no ven la página del navegador: se cierra para que no salga en blanco.
  await page.getByRole("button", { name: "Cerrar Navegador" }).click();
  await expect(page.getByTestId("browser")).toHaveCount(0);

  await say(page, "auth-error");
  await expect(page.getByTestId("turn-problem")).toBeVisible();
  await foto(page, "11-error-con-boton.png");

  await page.getByTestId("mode-select").selectOption("acceso_total");
  await expect(page.getByTestId("full-access-dialog")).toBeVisible();
  await foto(page, "12-acceso-total.png");
  await page.getByTestId("full-access-cancel").click();

  await page.getByTestId("open-settings").click();
  await expect(page.getByTestId("settings")).toBeVisible();
  await foto(page, "13-ajustes.png");
  await page.getByTestId("coverage").scrollIntoViewIfNeeded();
  await foto(page, "14-ajustes-cobertura.png");
  await page.getByTestId("versions").scrollIntoViewIfNeeded();
  await foto(page, "15-ajustes-proveedores-y-version.png");
  await page.getByTestId("close-settings").click();

  // El diálogo de cierre solo sale con trabajo en curso.
  await say(page, "slow");
  await expect(page.getByTestId("working")).toBeVisible();
  requestClose(ventana.child.pid);
  await expect(page.getByTestId("close-dialog")).toBeVisible();
  await foto(page, "16-cerrar-la-ventana.png");
  await page.getByTestId("close-stop").click();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  console.log(`capturas: ${hechas.join(", ")}`);
  entorno.dispose();
  servidor.close();
}
