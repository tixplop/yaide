// Captures du chapitre 3 « Les fichiers du projet » (REQ-217, DEC-135).
import { clipHaut, ecrireFichier } from "./commun.mjs";
export const noms = ["arbre-fichiers", "menu-arbre"];

export async function jouer({ page, yaide, ecrire, ouvrir }) {
  ecrireFichier(yaide, "docs/notes.md", "# Notes\n");
  ecrireFichier(yaide, "docs/plan.md", "# Plan\n");
  await ouvrir();
  await page.getByRole("treeitem", { name: "docs" }).click();
  await page.getByRole("treeitem", { name: "notes.md" }).waitFor();
  const panneau = page.locator(".cadre-panneau");
  await ecrire("arbre-fichiers", { clip: await clipHaut(panneau, 240) });
  await page.getByRole("treeitem", { name: "notes.md" }).click({ button: "right" });
  const menu = page.getByRole("menu").first();
  await menu.waitFor();
  await ecrire("menu-arbre", menu);
}
