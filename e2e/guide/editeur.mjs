// Captures du chapitre 4 « L'éditeur et ses onglets » (REQ-217, DEC-135).
import { ecrireFichier } from "./commun.mjs";
export const noms = ["onglets", "menu-onglet"];

export async function jouer({ page, yaide, ecrire, ouvrir }) {
  ecrireFichier(yaide, "src/lib.rs", "pub fn salut() {}\n");
  await ouvrir();
  for (const nom of ["README.md", "main.rs"]) {
    if (nom === "main.rs") await page.getByRole("treeitem", { name: "src" }).click();
    await page.getByRole("treeitem", { name: nom }).dblclick();
    await page.getByRole("tab", { name: nom }).waitFor();
  }
  await page.getByRole("treeitem", { name: "lib.rs" }).dblclick();
  await page.getByRole("tab", { name: "lib.rs" }).waitFor();
  await page.getByRole("textbox", { name: "Éditeur lib.rs" }).click();
  await page.keyboard.type("// ");
  const barre = page.getByRole("tablist", { name: "Fichiers ouverts" });
  await ecrire("onglets", barre);
  await page.getByRole("tab", { name: "main.rs" }).click({ button: "right" });
  const menu = page.getByRole("menu").first();
  await menu.waitFor();
  await ecrire("menu-onglet", menu);
}
