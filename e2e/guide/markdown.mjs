// Captures du chapitre 5 « Écrire en markdown » (REQ-217, DEC-135).
import { ecrireFichier, NOTES } from "./commun.mjs";
export const noms = ["hybride"];

export async function jouer({ page, yaide, ecrire, ouvrir }) {
  ecrireFichier(yaide, "notes.md", NOTES);
  await ouvrir();
  await page.getByRole("treeitem", { name: "notes.md" }).dblclick();
  await page.getByRole("toolbar", { name: "Mise en forme" }).waitFor();
  await page.locator(".ya-tableau-rendu, table").first().waitFor();
  const barre = await page.getByRole("toolbar", { name: "Mise en forme" }).boundingBox();
  const code = await page.getByRole("textbox", { name: "Éditeur notes.md" }).boundingBox();
  await ecrire("hybride", { clip: { x: barre.x, y: barre.y, width: Math.min(code.x + code.width - barre.x, 900), height: Math.min(code.y + code.height - barre.y, 360) } });
}
