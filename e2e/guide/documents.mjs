// Captures des chapitres 8 à 10 : « Tableurs et graphiques » (CSV, classeurs et graphiques), « Les whiteboards », « Les kanbans » (REQ-217, DEC-135).
import fs from "node:fs";
import { ecrireFichier, reunir } from "./commun.mjs";

const CLIENTS = "nom,ville,montant\nAlice,Paris,12\nBob,Lyon,30\nChloé,Nantes,18\n";
const PLAN =
  '{\n  "version": 1,\n  "boxes": [\n    {"id": "b1", "x": 60, "y": 60, "width": 160, "height": 80, "text": "Idée", "color": "blue"},\n    {"id": "b2", "x": 340, "y": 60, "width": 160, "height": 80, "text": "Maquette", "color": "yellow"},\n    {"id": "b3", "x": 620, "y": 60, "width": 160, "height": 80, "text": "Livraison", "color": "green"}\n  ],\n  "links": [\n    {"id": "l1", "from": "b1", "to": "b2"},\n    {"id": "l2", "from": "b2", "to": "b3", "text": "validé"}\n  ]\n}\n';
const SUIVI =
  '{\n  "version": 1,\n  "numbering": "T-{n}",\n  "columns": [\n    {"id": "col1", "name": "à faire"},\n    {"id": "col2", "name": "en cours"},\n    {"id": "col3", "name": "fait"}\n  ],\n  "lanes": [\n    {"id": "lane1", "name": "Équipe A"},\n    {"id": "lane2", "name": "Équipe B"}\n  ],\n  "cards": [\n    {"id": "card1", "number": 1, "column": "col1", "lane": "lane1", "name": "Écrire la doc", "description": "Partie 1\\nPartie 2", "color": "blue", "complexity": "M", "due": "2026-03-12"},\n    {"id": "card2", "number": 2, "column": "col3", "lane": "lane2", "name": "Relire"},\n    {"id": "card3", "number": 3, "column": "col2", "lane": "lane1", "name": "Tester", "complexity": "L"}\n  ]\n}\n';

export const tableur = {
  noms: ["tableur-grille", "tableur-recherche", "classeur-grille", "graphique-dialogue"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    ecrireFichier(yaide, "clients.csv", CLIENTS);
    ecrireFichier(yaide, "calc.xlsx", fs.readFileSync("tests/classeurs/calc.xlsx"));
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
    // Un classeur dans son onglet (REQ-262).
    await page.keyboard.press("Escape");
    await page.getByRole("treeitem", { name: "calc.xlsx" }).dblclick();
    await page.getByRole("grid", { name: "Feuille Stats de calc.xlsx" }).waitFor();
    await page.getByRole("gridcell", { name: "8" }).first().click();
    await ecrire("classeur-grille");
    // « Créer un graphique… » depuis une plage du classeur (REQ-273).
    const cellule = (colonne, ligne) => page.getByRole("grid").locator(`[role="row"][aria-rowindex="${ligne}"] [role="gridcell"][aria-colindex="${colonne}"]`);
    await cellule(2, 2).click();
    await cellule(3, 4).click({ modifiers: ["Shift"] });
    await cellule(3, 3).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Créer un graphique…" }).click();
    const graphique = page.getByRole("dialog", { name: "Créer un graphique" });
    await graphique.waitFor();
    await ecrire("graphique-dialogue", graphique);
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
    // Jusqu'au bas de la dernière swimlane, avec son fond.
    const fond = tableau.locator(".ya-kanban-fond").last();
    const bas = async (marge) => {
      const b = await fond.boundingBox();
      return b.y + b.height + marge;
    };
    const t = await tableau.boundingBox();
    const onglet = await page.getByRole("tab", { name: /suivi\.jkbn/ }).boundingBox();
    const haut = reunir(onglet, await mode.boundingBox());
    await ecrire("kanban-tableau", { clip: reunir(haut, { x: t.x, y: t.y, width: t.width, height: (await bas(8)) - t.y }) });
    await mode.click();
    await page.getByRole("textbox", { name: "Numérotation des cartes" }).waitFor();
    // Jusqu'à la dernière colonne : « Ajouter une colonne », au-delà, serait coupé.
    const colonne = await tableau.locator(".ya-kanban-bloc-tete").last().boundingBox();
    const e = await tableau.boundingBox();
    await ecrire("kanban-edition", { clip: { x: e.x, y: e.y, width: colonne.x + colonne.width + 12 - e.x, height: (await bas(2)) - e.y } });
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
