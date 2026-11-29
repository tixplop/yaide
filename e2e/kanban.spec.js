import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne } from "./aides.js";

// P-172 : créer un kanban depuis le menu de l'arborescence, le remplir et déplacer une carte.
const ligne = (page, nom) => page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne(nom) });

test("REQ209_AC1_REQ213_AC5_parcours_P172_nouveau_kanban_colonnes_swimlanes_cartes_et_glisser_deposer_reel", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
  fs.writeFileSync(path.join(dossier, "docs/a.md"), "# A\n");
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    // Étapes 1 et 2 : le menu, le dialogue, le fichier créé.
    await ligne(page, "docs").click();
    await ligne(page, "a.md").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Nouveau…" }).click();
    await page.getByRole("menuitem", { name: "Nouveau kanban" }).click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau kanban" });
    await expect(dialogue.getByRole("textbox", { name: "Chemin" })).toHaveValue("docs/");
    await page.keyboard.type("suivi");
    await page.keyboard.press("Enter");
    const fichier = path.join(dossier, "docs/suivi.jkbn");
    await expect.poll(() => (fs.existsSync(fichier) ? fs.readFileSync(fichier, "utf8") : null)).toBe('{\n  "version": 1,\n  "columns": [],\n  "cards": []\n}\n');
    await expect(ligne(page, "suivi.jkbn")).toBeVisible();
    await expect(page.getByRole("tab", { name: "suivi.jkbn" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "suivi.jkbn" })).not.toHaveAttribute("data-modifie", /.*/);
    await expect(page.getByRole("button", { name: "Édition" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Mode Édition : créez et nommez les colonnes et les swimlanes.")).toBeVisible();
    // Étapes 3 et 4 : deux colonnes et deux swimlanes.
    await expect(page.getByRole("button", { name: "Ajouter une colonne" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Nom de la colonne 1" })).toBeFocused();
    await page.keyboard.type("À faire");
    await page.getByRole("button", { name: "Ajouter une colonne" }).click();
    await page.keyboard.type("Fait");
    await page.getByRole("button", { name: "Ajouter une swimlane" }).click();
    await page.keyboard.type("Équipe A");
    await page.getByRole("button", { name: "Ajouter une swimlane" }).click();
    await page.keyboard.type("Équipe B");
    // Étapes 5 et 6 : Utilisation, deux cartes.
    await page.getByRole("button", { name: "Utilisation" }).click();
    await page.getByRole("button", { name: "Ajouter une carte dans À faire, Équipe A" }).click();
    await page.keyboard.type("Écrire la doc");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Ajouter une carte dans Fait, Équipe B" }).click();
    await page.keyboard.type("Relire");
    await page.keyboard.press("Enter");
    // Étape 7 : glisser réel de « Écrire la doc » au-dessus de « Relire ».
    const doc = page.getByRole("button", { name: "Écrire la doc" });
    const relire = page.getByRole("button", { name: "Relire" });
    const de = await doc.boundingBox();
    const vers = await relire.boundingBox();
    await page.mouse.move(de.x + de.width / 2, de.y + de.height / 2);
    await page.mouse.down();
    await page.mouse.move(de.x + de.width / 2 + 10, de.y + de.height / 2 + 10, { steps: 3 });
    await page.mouse.move(vers.x + vers.width / 2, vers.y + vers.height / 4, { steps: 10 });
    await page.mouse.move(vers.x + vers.width / 2 + 2, vers.y + vers.height / 4 + 1, { steps: 3 }); // un dernier `dragover` sur la case visée
    await expect(page.locator(".ya-kanban-insertion")).toHaveCount(1);
    await page.mouse.up();
    await expect(page.locator('[role=group][aria-label="Fait, Équipe B"]').getByRole("button", { name: /^(Écrire la doc|Relire)$/ })).toHaveText(["Écrire la doc", "Relire"]);
    await expect(page.getByRole("tab", { name: "suivi.jkbn" })).toHaveAttribute("data-modifie", /.*/);
    await page.keyboard.press("Control+s");
    await expect(page.getByRole("tab", { name: "suivi.jkbn" })).not.toHaveAttribute("data-modifie", /.*/);
    const doc2 = JSON.parse(fs.readFileSync(fichier, "utf8"));
    expect(doc2.columns.map((c) => c.name)).toEqual(["À faire", "Fait"]);
    expect(doc2.lanes.map((l) => l.name)).toEqual(["Équipe A", "Équipe B"]);
    expect(doc2.cards.map((c) => [c.id, c.name, c.column, c.lane])).toEqual([
      ["card1", "Écrire la doc", "col2", "lane2"],
      ["card2", "Relire", "col2", "lane2"],
    ]);
  } finally {
    await yaide.arreter();
  }
});
