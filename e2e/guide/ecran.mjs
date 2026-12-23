// Captures du chapitre 2 « L'écran de Yaide » (REQ-217, DEC-135). L'écran entier n'est pris qu'ici et au plus 4 fois dans tout le guide.
export const noms = ["ecran-entier", "rail-et-panneau", "ouverture-rapide"];

export async function jouer({ page, ecrire, ouvrir }) {
  await ouvrir({ shell: true });
  await page.getByRole("treeitem", { name: "README.md" }).click();
  await page.getByRole("treeitem", { name: "README.md" }).press("Enter");
  await page.getByRole("tab", { name: "README.md" }).waitFor();
  await ecrire("ecran-entier", null);
  const rail = await page.locator(".cadre-rail").boundingBox();
  const panneau = await page.locator(".cadre-panneau").boundingBox();
  await ecrire("rail-et-panneau", { clip: { x: rail.x, y: rail.y, width: panneau.x + panneau.width - rail.x, height: Math.min(rail.height, 360) } });
  await page.keyboard.press("Control+p");
  await page.keyboard.type("r");
  await page.locator(".ya-palette").getByRole("option", { name: /README\.md/ }).waitFor();
  await ecrire("ouverture-rapide", page.locator(".ya-palette"));
}
