// Captures des chapitres 8 à 10 : « Les fichiers CSV en tableur », « Les whiteboards », « Les kanbans » (REQ-217, DEC-135).
import { clipHaut, ecrireFichier, reunir } from "./commun.mjs";

const CLIENTS = "nom,ville,montant\nAlice,Paris,12\nBob,Lyon,30\nChloé,Nantes,18\n";
const PLAN =
  '{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 60, "y": 60, "width": 160, "height": 80, "text": "Idée", "color": "blue"},\n    {"id": "b2", "x": 340, "y": 60, "width": 160, "height": 80, "text": "Maquette", "color": "yellow"},\n    {"id": "b3", "x": 620, "y": 60, "width": 160, "height": 80, "text": "Livraison", "color": "green"}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2"},\n    {"id": "l2", "from": "b2", "to": "b3", "text": "validé"}\n  ]\n}\n';
const SUIVI =
  '{\n  "version": 1,\n  "numbering": "T-{n}",\n  "columns": [\n    {"id": "col1", "name": "à faire"},\n    {"id": "col2", "name": "en cours"},\n    {"id": "col3", "name": "fait"}\n  ],\n  "lanes": [\n    {"id": "lane1", "name": "Équipe A"},\n    {"id": "lane2", "name": "Équipe B"}\n  ],\n  "cards": [\n    {"id": "card1", "number": 1, "column": "col1", "lane": "lane1", "name": "Écrire la doc", "description": "Partie 1\\nPartie 2", "color": "blue", "complexity": "M", "due": "2026-03-12"},\n    {"id": "card2", "number": 2, "column": "col3", "lane": "lane2", "name": "Relire"},\n    {"id": "card3", "number": 3, "column": "col2", "lane": "lane1", "name": "Tester", "complexity": "L"}\n  ]\n}\n';

export const tableur = {
  noms: ["tableur-grille", "tableur-recherche"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    ecrireFichier(yaide, "clients.csv", CLIENTS);
    await ouvrir();
    await page.getByRole("treeitem", { name: "clients.csv" }).dblclick();
    const grille = page.getByRole("grid", { name: "Tableur clients.csv" });
    await grille.waitFor();
    await ecrire("tableur-grille", grille);
    await page.getByRole("gridcell", { name: "Lyon" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+f");
    const panneau = page.locator("[aria-label^='Rechercher dans']");
    await panneau.waitFor();
    await page.keyboard.type("a");
    await ecrire("tableur-recherche", { clip: await boite(page, grille, panneau) });
  },
};

export const whiteboards = {
  noms: ["whiteboard-surface", "whiteboard-symboles"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    ecrireFichier(yaide, "plan.jdiag", PLAN);
    await ouvrir();
    await page.getByRole("treeitem", { name: "plan.jdiag" }).dblclick();
    const surface = page.getByRole("application", { name: "plan.jdiag" });
    await surface.waitFor();
    await page.getByRole("button", { name: "Tout afficher" }).click();
    await ecrire("whiteboard-surface", surface);
    await page.getByRole("button", { name: "Symboles", exact: true }).click();
    const dialogue = page.getByRole("dialog", { name: "Symboles" });
    await dialogue.waitFor();
    await ecrire("whiteboard-symboles", dialogue);
  },
};

export const kanbans = {
  noms: ["kanban-tableau", "kanban-edition", "kanban-nouvelle-carte"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    ecrireFichier(yaide, "suivi.jkbn", SUIVI);
    await ouvrir();
    await page.getByRole("treeitem", { name: "suivi.jkbn" }).dblclick();
    const tableau = page.getByRole("region", { name: "Kanban suivi.jkbn" });
    await tableau.waitFor();
    const mode = page.getByRole("button", { name: "Mode Édition" });
    await mode.waitFor();
    await ecrire("kanban-tableau", { clip: reunir(await mode.boundingBox(), await clipHaut(tableau, 400)) });
    await mode.click();
    await page.getByRole("textbox", { name: "Numérotation des cartes" }).waitFor();
    await ecrire("kanban-edition", { clip: reunir(await mode.boundingBox(), await clipHaut(tableau, 360)) });
    await mode.click();
    await page.getByRole("button", { name: "Ajouter une carte" }).first().click();
    const dialogue = page.getByRole("dialog", { name: "Nouvelle carte" });
    await dialogue.waitFor();
    await page.keyboard.type("Préparer la démo");
    await ecrire("kanban-nouvelle-carte", dialogue);
  },
};

/** Le rectangle qui réunit une zone et un panneau posé dessus (la grille et sa fenêtre de recherche). */
async function boite(page, zone, panneau) {
  return reunir(await zone.boundingBox(), await panneau.boundingBox());
}
