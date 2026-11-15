// OC-74: skills: `$` en el compositor.
// OC-75: skills: Ajustes.
// OC-76: skills: catálogo desde Git.
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as base, test } from "@playwright/test";
import { Entorno, openConversation, openSettings } from "../harness.js";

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

test("una_skill_se_crea_desde_ajustes_y_aparece_con_el_dolar", async () => {
  const { page } = await entorno.open();

  await openSettings(page, "skills");
  await page.getByTestId("skill-new").click();
  await page.getByTestId("skill-name").fill("revision");
  await page.getByTestId("skill-description").fill("Revisa cambios");
  await page.getByTestId("skill-instructions").fill("USA SOLO MAYÚSCULAS.");
  await page.getByTestId("skill-save").click();

  const row = page.getByTestId("skill-row");
  await expect(row).toBeVisible();
  await expect(row).toContainText("revision");
  await expect(row).toContainText("Revisa cambios");
  await expect(row).toContainText("Global");

  await page.getByTestId("close-settings").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  await openConversation(page);

  const input = page.getByTestId("composer-input");
  await input.click();
  await input.pressSequentially("$rev");

  const picker = page.getByTestId("inline-picker");
  await expect(picker).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Skills" })).toBeVisible();
  const option = page.getByTestId("inline-option").filter({ hasText: "revision" });
  await expect(option).toHaveCount(1);
});

test("una_skill_se_borra_con_confirmacion", async () => {
  const skillDir = join(entorno.dir, "skills", "revision");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: revision\ndescription: Revisa cambios\n---\nUSA SOLO MAYÚSCULAS.\n",
    "utf8",
  );

  const { page } = await entorno.open();

  await openSettings(page, "skills");
  const row = page.getByTestId("skill-row");
  await expect(row).toBeVisible();
  await expect(row).toContainText("revision");

  await page.getByTestId("skill-delete").click();

  const confirmBtn = page.getByRole("button", { name: "Borrar", exact: true });
  await expect(confirmBtn).toBeVisible();
  await confirmBtn.click();

  await expect(page.getByTestId("skill-row")).toHaveCount(0);
  await expect(
    page.getByText("Todavía no hay skills. Crea una para adjuntarla a un mensaje con $nombre."),
  ).toBeVisible();
});

test("las skills de un catalogo se previsualizan y se pueden instalar", async () => {
  const catDir = join(entorno.dir, "catalogo");
  mkdirSync(join(catDir, "skills", "mi-skill"), { recursive: true });
  writeFileSync(
    join(catDir, "skills", "mi-skill", "SKILL.md"),
    "---\nname: mi-skill\ndescription: Skill del catálogo\n---\nInstrucciones desde Git.\n",
    "utf8",
  );
  execSync("git init -b main", { cwd: catDir, stdio: "ignore" });
  execSync('git config user.name "Tester"', { cwd: catDir, stdio: "ignore" });
  execSync('git config user.email "test@example.com"', { cwd: catDir, stdio: "ignore" });
  execSync("git add .", { cwd: catDir, stdio: "ignore" });
  execSync('git commit -m "primera"', { cwd: catDir, stdio: "ignore" });

  const catUrl = catDir.replace(/\\/g, "/");

  const { page } = await entorno.open();
  await openSettings(page, "skills");

  await page.getByTestId("catalog-url").fill(catUrl);
  await page.getByTestId("catalog-preview").click();

  const warning = page.getByTestId("catalog-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(
    "Son instrucciones de otra persona: el agente las obedecerá. Revísalas antes de usarlas.",
  );

  const list = page.getByTestId("catalog-list");
  await expect(list).toBeVisible();
  await expect(list).toContainText("mi-skill");
  await expect(list).toContainText("Skill del catálogo");

  const pick = page.getByTestId("catalog-pick");
  await expect(pick).toBeChecked();

  await page.getByTestId("catalog-install").click();

  const row = page.getByTestId("skill-row").filter({ hasText: "mi-skill" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("mi-skill");
  await expect(row).toContainText("Global");
});
