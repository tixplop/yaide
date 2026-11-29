// Captures du chapitre 2 « L'écran de Yaide » (REQ-217, DEC-135). L'écran entier n'est pris qu'ici et au plus 4 fois dans tout le guide.
export const noms = ["ecran-entier", "rail-et-panneau", "ouverture-rapide"];

export async function jouer({ page, yaide, ecrire }) {
  await page.goto(yaide.origine + "/");
  await page.getByLabel("Mot de passe").fill("mdp");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Nouveau shell" }).waitFor();
  await page.getByRole("button", { name: "Nouveau shell" }).click();
  await page.getByRole("tab", { name: /^shell \d+$/ }).first().waitFor();
  await page.getByRole("treeitem", { name: "README.md" }).dblclick();
  await page.getByRole("tab", { name: "README.md" }).waitFor();
  await ecrire("ecran-entier", null);
  const rail = await page.locator(".cadre-rail").boundingBox();
  const panneau = await page.locator(".cadre-panneau").boundingBox();
  await ecrire("rail-et-panneau", { clip: { x: rail.x, y: rail.y, width: panneau.x + panneau.width - rail.x, height: Math.min(rail.height, 360) } });
  await page.keyboard.press("Control+p");
  await page.locator(".ya-palette").waitFor();
  await ecrire("ouverture-rapide", page.locator(".ya-palette"));
}
