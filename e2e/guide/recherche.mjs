// Captures du chapitre 6 « Rechercher et remplacer » (REQ-217, DEC-135).
import { clipHaut, ecrireFichier, NOTES } from "./commun.mjs";
export const noms = ["recherche-fichiers", "recherche-document"];

export async function jouer({ page, yaide, ecrire, ouvrir }) {
  ecrireFichier(yaide, "notes.md", NOTES);
  ecrireFichier(yaide, "docs/plan.md", "# Plan\n\nRelire le guide avant la fin.\n");
  await ouvrir();
  await page.getByRole("tab", { name: "Recherche" }).click();
  await page.getByRole("textbox", { name: "Rechercher" }).fill("guide");
  await page.keyboard.press("Enter");
  await page.getByRole("listbox", { name: "Résultats de la recherche" }).waitFor();
  await ecrire("recherche-fichiers", { clip: await clipHaut(page.locator(".cadre-panneau"), 260) });
  await page.getByRole("tab", { name: "Fichiers" }).click();
  await page.getByRole("treeitem", { name: "notes.md" }).dblclick();
  await page.getByRole("toolbar", { name: "Mise en forme" }).waitFor();
  await page.getByRole("textbox", { name: "Éditeur notes.md" }).click();
  await page.keyboard.press("Control+h");
  const panneau = page.locator("[aria-label^='Rechercher dans']");
  await panneau.waitFor();
  await page.getByRole("textbox", { name: "Rechercher dans le fichier" }).fill("tâche");
  await page.getByRole("textbox", { name: "Remplacer par" }).fill("mission");
  await ecrire("recherche-document", panneau);
}
