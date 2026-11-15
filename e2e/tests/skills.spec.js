// OC-74: skills: `$` en el compositor.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation } from "../harness.js";

const expect = base.configure({ timeout: 30_000 });

let entorno;

test.beforeEach(() => {
  entorno = new Entorno();
});

test.afterEach(() => {
  entorno.dispose();
});

test("elegir una skill en el compositor adjunta sus instrucciones al mensaje", async () => {
  // Escribe un SKILL.md en <datos>/skills/revision/SKILL.md antes de abrir el Entorno
  const skillDir = join(entorno.dir, "skills", "revision");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: revision\ndescription: Revisa cambios con ojo crítico\n---\nUSA SOLO MAYÚSCULAS.\n",
    "utf8",
  );

  const { page } = await entorno.open();
  await openConversation(page);

  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("$rev");

  const picker = page.getByTestId("inline-picker");
  await expect(picker).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Skills" })).toBeVisible();
  const option = page.getByTestId("inline-option").filter({ hasText: "revision" });
  await expect(option).toHaveCount(1);

  await input.press("Enter");
  await expect(input).toHaveValue("$revision ");
  await expect(picker).toHaveCount(0);

  // Esperar el frame del requestAnimationFrame del cursor
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  await input.pressSequentially("eco");
  await expect(input).toHaveValue("$revision eco");

  await input.press("Enter");

  // El mensaje del usuario en el transcript sigue siendo $revision eco
  await expect(page.getByTestId("message-user")).toHaveText("$revision eco");

  // Esperar a que el turno termine y comprobar que la respuesta del agente contiene las instrucciones
  const current = page.locator('[data-testid="conversation"][aria-current="true"]');
  await expect(current).toHaveAttribute("data-turn", "idle", { timeout: 30_000 });

  const transcript = page.getByTestId("transcript");
  await expect(transcript).toContainText("<instrucciones-adjuntas>");
  await expect(transcript).toContainText("USA SOLO MAYÚSCULAS.");
  await expect(transcript).toContainText("## revision (skill global)");
});
