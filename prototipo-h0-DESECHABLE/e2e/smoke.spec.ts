import { expect, test } from "@playwright/test";
import { spawn, execSync } from "node:child_process";
import { CDP, EXE, launch, sleep } from "./helpers";

// La aceptación del §8: Playwright abre la app, pulsa un botón y lee el resultado.
test("abre la app, pulsa Permitir y lee el resultado", async () => {
  const app = await launch();
  try {
    await app.page.click('[data-testid="open-conversation"]');
    await expect(app.page.getByTestId("permission-card")).toBeVisible();
    await app.page.click('[data-testid="perm-allow"]');
    await expect(app.page.getByTestId("perm-result")).toContainText("Permitiste");
    await expect(app.page.getByTestId("permission-card")).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("los mensajes llegan del núcleo por el pipe hasta la lista virtual", async () => {
  const app = await launch();
  try {
    const { page } = app;
    await page.click('[data-testid="open-conversation"]');
    await page.fill('[data-testid="composer-input"]', "/sim 10");
    await page.press('[data-testid="composer-input"]', "Enter");
    await expect(page.getByTestId("msg").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("composer-send")).toBeVisible({ timeout: 60_000 });
    expect(await page.getByTestId("msg").count()).toBeGreaterThan(0);
  } finally {
    await app.close();
  }
});

test("sin H0_CDP el puerto de depuración está cerrado", async () => {
  const env = { ...process.env };
  delete env.H0_CDP;
  const child = spawn(EXE, [], { env, stdio: "ignore" });
  try {
    await sleep(6_000);
    await expect(fetch(`${CDP}/json/version`)).rejects.toThrow();
  } finally {
    execSync(`taskkill /T /F /PID ${child.pid}`, { stdio: "ignore" });
    await sleep(1_500);
  }
});
