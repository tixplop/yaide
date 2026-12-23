// Captures du chapitre 11 « Les shells » (REQ-217, DEC-135).
export const noms = ["shell-rail", "shell-zone", "shell-reduits", "processus"];

export async function jouer({ page, ecrire, ouvrir }) {
  await ouvrir({ shell: true });
  await page.getByRole("button", { name: "Nouveau shell", exact: true }).click();
  await page.getByRole("tab", { name: "shell 2", exact: true }).waitFor();
  await page.locator(".shells .terminal:visible .terminal-attente").waitFor({ state: "hidden" });
  await page.keyboard.type("echo Bonjour depuis le shell 2");
  await page.keyboard.press("Enter");
  await page.locator(".shells .terminal:visible .xterm-rows").getByText("Bonjour depuis le shell 2").last().waitFor();
  await ecrire("shell-rail", page.locator(".cadre-rail-commandes"));
  await ecrire("shell-zone", page.locator(".shells"));
  await page.getByRole("button", { name: "Réduire le shell" }).click();
  await page.getByRole("button", { name: "Shells réduits" }).click();
  const menu = page.getByRole("menu", { name: "Shells réduits" });
  await menu.waitFor();
  const b = await page.getByRole("button", { name: "Shells réduits" }).boundingBox();
  const m = await menu.boundingBox();
  await ecrire("shell-reduits", { clip: { x: b.x - 4, y: Math.min(b.y, m.y) - 4, width: m.x + m.width - b.x + 8, height: Math.max(b.height, m.height) + 8 } });
  await page.keyboard.press("Escape");
  // « shell 1 », resté affiché, lance un programme que l'onglet « Processus » montre avec les shells.
  await page.locator(".shells .terminal:visible .xterm-helper-textarea").focus();
  await page.keyboard.type("sleep 300");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Processus", exact: true }).click();
  const rangee = page.getByRole("grid", { name: "Processus" }).getByRole("row").filter({ hasText: "sleep 300" });
  await rangee.click();
  await page.mouse.move(0, 0);
  await ecrire("processus", page.locator(".shells"));
}
