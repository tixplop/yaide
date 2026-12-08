import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, ouvrirPourEcrire } from "./aides.js";

// P-220 (« Exporter en HTML », options, fichier ouvert hors ligne) et P-221 (refus, annulation, attente, échec) : REQ-260.
const morceau = (type, donnees) => {
  const t = Buffer.concat([Buffer.from(type), donnees]);
  const tete = Buffer.alloc(4);
  tete.writeUInt32BE(donnees.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(t));
  return Buffer.concat([tete, t, crc]);
};
/** PNG gris `n` × `n`, opaque. */
function logo(n) {
  const brut = Buffer.alloc((n + 1) * n, 0x60);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0);
  ihdr.writeUInt32BE(n, 4);
  ihdr[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), morceau("IHDR", ihdr), morceau("IDAT", zlib.deflateSync(brut)), morceau("IEND", Buffer.alloc(0))]);
}
const PLAN = JSON.stringify({ version: 1, boxes: [{ id: "b1", x: 0, y: 0, width: 160, height: 80, shape: "rectangle", text: "Début" }], links: [], arrows: [] });

const depot = (source) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
  fs.writeFileSync(path.join(dossier, "docs", "notes.md"), source);
  fs.writeFileSync(path.join(dossier, "docs", "logo.png"), logo(160));
  fs.writeFileSync(path.join(dossier, "docs", "plan.jdiag"), PLAN);
  fs.writeFileSync(path.join(dossier, "docs", "suivi.jkbn"), JSON.stringify({ version: 1, columns: [{ id: "c1", name: "À faire" }, { id: "c2", name: "Fait" }], cards: [{ id: "k1", column: "c1", name: "Écrire", description: "", color: "none" }] }));
  fs.copyFileSync(path.join("tests", "classeurs", "calc.xlsx"), path.join(dossier, "docs", "calc.xlsx"));
  fs.writeFileSync(path.join(dossier, "docs", "vide.jkbn"), JSON.stringify({ version: 1, columns: [], cards: [] }));
  fs.mkdirSync(path.join(dossier, ".yaide"), { recursive: true });
  fs.writeFileSync(path.join(dossier, ".yaide", "markdown.json"), JSON.stringify({ clair: { titre1: { couleur: "#aa0000" } }, sombre: { titre1: { couleur: "#ff8800" } } }));
  return dossier;
};
const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });

async function ouvrirNotes(page, origine) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, origine, "mdp", { shell: false });
  await arbre(page).getByRole("treeitem", { name: nomLigne("docs") }).click();
  await ouvrirPourEcrire(page, "notes.md");
  const editeur = page.getByRole("textbox", { name: "Éditeur notes.md" });
  await expect(editeur).toBeFocused();
  return editeur;
}
/** Ctrl+P, `>html`, Entrée : le dialogue « Exporter en HTML ». */
async function ouvrirDialogue(page) {
  await page.keyboard.press("Control+p");
  await page.keyboard.type(">html");
  await expect(page.getByRole("option")).toHaveText(["Exporter en HTML"]);
  await page.keyboard.press("Enter");
  const dlg = page.getByRole("dialog", { name: "Exporter en HTML" });
  await expect(dlg).toBeVisible();
  return dlg;
}
const choisir = (dlg, [largeur, taille, theme]) =>
  Promise.all([dlg.getByLabel("Largeur du texte").selectOption({ label: largeur }), dlg.getByLabel("Taille du texte").selectOption({ label: taille }), dlg.getByLabel("Thème").selectOption({ label: theme })]);
async function exporter(page, dlg, nom) {
  const [telechargement] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Exporter" }).click()]);
  expect(telechargement.suggestedFilename()).toBe(nom);
  const fichier = path.join(process.env.TMPDIR ?? "/tmp", `export-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
  await telechargement.saveAs(fichier);
  return fichier;
}
/** Ouvre `fichier` seul dans une page neuve, toute requête vers le réseau refusée et comptée. */
async function ouvrirFichier(page, fichier, largeur = 1280) {
  const seule = await page.context().newPage();
  const requetes = [];
  seule.on("request", (r) => requetes.push(r.url()));
  await seule.route(/^https?:/, (route) => route.abort());
  await seule.setViewportSize({ width: largeur, height: 800 });
  await seule.goto(pathToFileURL(fichier).href);
  return { seule, requetes };
}
const mesures = (seule) =>
  seule.evaluate(() => {
    const r = document.querySelector("main").getBoundingClientRect();
    return {
      taille: getComputedStyle(document.querySelector("p")).fontSize,
      colonne: r.width,
      gauche: r.left,
      titre: getComputedStyle(document.querySelector("h1")).color,
      texte: getComputedStyle(document.querySelector("p")).color,
      fond: getComputedStyle(document.body).backgroundColor,
      schema: getComputedStyle(document.documentElement).colorScheme,
      defilement: document.documentElement.scrollWidth,
      fenetre: window.innerWidth,
    };
  });

test("REQ260_AC1_AC2_AC3_AC4_AC5_AC8_AC14_REQ261_AC8_REQ266_AC8_parcours_P220_export_en_html_avec_options", async ({ page }) => {
  const source = "# Titre\n\nDu **gras**.\n\n```mermaid\ngraph TD; A[Début] --> B[Fin]\n```\n\n![[logo.png]]\n\n![[plan.jdiag]]\n\n![[suivi.jkbn]]\n\n![[calc.xlsx:Stats]]\n\n![[vide.jkbn]]\n\n![[absent.jkbn]]\n\n![[absent.xlsx]]\n\n![[absent.png]]\n\n```mermaid\ngraph TD; A -->\n```\n\n[site](https://exemple.org)\n";
  const dossier = depot(source);
  const yaide = await lancerYaide({ dossier });
  try {
    const editeur = await ouvrirNotes(page, yaide.origine);
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Ligne non enregistrée");
    const onglet = page.getByRole("tab", { name: /^notes\.md/ });
    await expect(onglet).toHaveAttribute("data-modifie", "true");

    // AC-260-1 : une seule ligne, puis le dialogue avec les choix par défaut.
    const dlg = await ouvrirDialogue(page);
    await expect(dlg.getByLabel("Largeur du texte")).toHaveValue("moyenne");
    await expect(dlg.getByLabel("Taille du texte")).toHaveValue("normale");
    await expect(dlg.getByLabel("Thème")).toHaveValue("clair");

    // Choix par défaut, Yaide en thème sombre.
    const fichier = await exporter(page, dlg, "notes.html");
    await page.keyboard.type(" APRESEXPORT");
    await expect(editeur).toContainText("Ligne non enregistrée APRESEXPORT"); // le curseur est resté à la fin, le focus dans l'éditeur
    const html = fs.readFileSync(fichier, "utf8");
    // AC-260-2 et AC-260-5.
    expect(html).toContain("<title>notes.md</title>");
    expect(html).not.toMatch(/<script|<link/i);
    expect([...html.matchAll(/\bsrc="([^"]*)"/g)].every((m) => m[1].startsWith("data:"))).toBe(true);
    expect([...html.matchAll(/\bhref="([^"]*)"/g)].map((m) => m[1])).toEqual(["https://exemple.org"]);
    expect(html).toContain("Ligne non enregistrée"); // AC-260-8
    expect(html).not.toContain("APRESEXPORT");
    expect(html).toContain("![[absent.png]]");
    expect(html).toContain("![[vide.jkbn]]"); // AC-261-8 : rien à dessiner, la balise reste du texte
    expect(html).toContain("![[absent.jkbn]]");
    expect(html).toContain("![[absent.xlsx]]"); // AC-266-8
    expect(html).toContain("graph TD; A --&gt;");
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">'); // AC-260-14
    await expect(page.locator(".ya-toasts [role=alert]")).toHaveCount(0);

    const clair = await ouvrirFichier(page, fichier);
    expect(await clair.seule.locator("img").evaluateAll((l) => l.map((i) => [i.getAttribute("alt"), i.src.slice(0, 5)]))).toEqual([["Diagramme", "data:"], ["logo.png", "data:"], ["plan.jdiag", "data:"], ["suivi.jkbn", "data:"], ["calc.xlsx", "data:"]]);
    await expect(clair.seule.locator("h1")).toHaveText("Titre");
    await expect(clair.seule.locator("strong")).toHaveText("gras");
    await expect(clair.seule.locator("a")).toHaveAttribute("href", "https://exemple.org");
    expect(await clair.seule.locator("a").evaluate((a) => [a.hasAttribute("target"), a.hasAttribute("title")])).toEqual([false, false]);
    expect(await clair.seule.locator("body").innerText()).not.toMatch(/Yaide|Fermer|Annuler/);
    const m1 = await mesures(clair.seule);
    // AC-260-3 : 16 px, colonne de 50 em centrée ; AC-260-4 et AC-260-14 : thème clair, titre réglé, fond blanc.
    expect(m1).toMatchObject({ taille: "16px", colonne: 800, titre: "rgb(170, 0, 0)", texte: "rgb(31, 31, 31)", fond: "rgb(255, 255, 255)", schema: "light" });
    expect(Math.abs(m1.gauche - (1280 - 800) / 2)).toBeLessThanOrEqual(1);
    expect(clair.requetes).toEqual([pathToFileURL(fichier).href]);
    await clair.seule.close();
    // AC-260-8 : rien ne change dans Yaide.
    await expect(onglet).toHaveAttribute("data-modifie", "true");
    expect(fs.readFileSync(path.join(dossier, "docs", "notes.md"), "utf8")).toBe(source);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(editeur).toBeFocused();

    // Les choix de l'export précédent sont proposés ; « Étroite », « Petite », « Sombre ».
    const dlg2 = await ouvrirDialogue(page);
    await choisir(dlg2, ["Étroite", "Petite", "Sombre"]);
    const sombre = await ouvrirFichier(page, await exporter(page, dlg2, "notes.html"));
    const m2 = await mesures(sombre.seule);
    expect(m2).toMatchObject({ taille: "14px", colonne: 560, titre: "rgb(255, 136, 0)", fond: "rgb(31, 31, 31)", schema: "dark" });
    expect(m2.texte).not.toBe(m1.texte);
    expect(sombre.requetes).toHaveLength(1);
    // AC-261-8 : « Sombre », le kanban reste une image `data:` sur fond blanc.
    expect(await sombre.seule.locator("img").evaluateAll((l) => l.map((i) => [i.getAttribute("alt"), i.src.slice(0, 5)]))).toEqual([["Diagramme", "data:"], ["logo.png", "data:"], ["plan.jdiag", "data:"], ["suivi.jkbn", "data:"], ["calc.xlsx", "data:"]]);
    expect(await sombre.seule.locator('img[alt="suivi.jkbn"]').evaluate((i) => {
      const c = document.createElement("canvas");
      c.width = i.naturalWidth;
      c.height = i.naturalHeight;
      const g = c.getContext("2d");
      g.drawImage(i, 0, 0);
      return [...g.getImageData(2, 2, 1, 1).data];
    })).toEqual([255, 255, 255, 255]);
    // AC-266-8 : le classeur aussi, sur fond blanc.
    expect(await sombre.seule.locator('img[alt="calc.xlsx"]').evaluate((i) => {
      const c = document.createElement("canvas");
      c.width = i.naturalWidth;
      c.height = i.naturalHeight;
      const g = c.getContext("2d");
      g.drawImage(i, 0, 0);
      return [...g.getImageData(c.width - 4, c.height - 4, 1, 1).data];
    })).toEqual([255, 255, 255, 255]);
    await sombre.seule.close();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // « Pleine page », « Grande » : toute la fenêtre moins 32 px de chaque côté ; à 390 px, aucun défilement horizontal.
    const dlg3 = await ouvrirDialogue(page);
    await choisir(dlg3, ["Pleine page", "Grande", "Clair"]);
    const pleine = await exporter(page, dlg3, "notes.html");
    const large = await ouvrirFichier(page, pleine);
    const m3 = await mesures(large.seule);
    expect(m3).toMatchObject({ taille: "18px", colonne: 1280 - 64, gauche: 32 });
    await large.seule.close();
    const etroit = await ouvrirFichier(page, pleine, 390);
    const m4 = await mesures(etroit.seule);
    expect(m4.defilement).toBe(m4.fenetre);
    expect(m4.fenetre).toBe(390);
    await etroit.seule.close();
  } finally {
    await yaide.arreter();
  }
});

test("REQ260_AC9_AC10_AC11_AC12_parcours_P221_refus_annulation_attente_et_echec", async ({ page }) => {
  const dossier = depot("# Notes\n\n![[logo.png]]\n\n```mermaid\ngraph TD; A --> B\n```\n");
  const yaide = await lancerYaide({ dossier });
  try {
    const telechargements = [];
    page.on("download", (d) => telechargements.push(d.suggestedFilename()));
    // mermaid.js est retenu tant que le test ne le libère pas.
    let liberer;
    const porte = new Promise((r) => (liberer = r));
    await page.route("**/mermaid.js", async (route) => {
      await porte;
      await route.continue();
    });
    const editeur = await ouvrirNotes(page, yaide.origine);
    // AC-260-9 : un fichier de code n'a pas la commande.
    await arbre(page).getByRole("treeitem", { name: nomLigne("src") }).click();
    await ouvrirPourEcrire(page, "main.rs");
    await expect(page.getByRole("textbox", { name: "Éditeur main.rs" })).toBeFocused();
    await page.keyboard.press("Control+p");
    await page.keyboard.type(">html");
    await expect(page.getByText("Aucune commande trouvée.")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: /^notes\.md/ }).click();
    await page.getByRole("textbox", { name: "Éditeur notes.md" }).click();
    await page.keyboard.press("Control+Home");

    // AC-260-10 : la ligne est courante, « HTML » en gras ; Échap ferme sans rien télécharger, le focus est dans l'éditeur.
    await page.keyboard.press("Control+p");
    await page.keyboard.type(">html");
    const ligne = page.getByRole("option", { name: "Exporter en HTML" });
    await expect(ligne).toHaveAttribute("aria-selected", "true");
    await expect(ligne.locator("b")).toHaveText("HTML");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Exporter en HTML" })).toBeVisible();
    await expect(page.getByLabel("Largeur du texte")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(editeur).toBeFocused();
    expect(telechargements).toEqual([]);
    await page.keyboard.type("Z"); // le curseur est resté au début
    await expect(editeur).toContainText("Z# Notes");

    // AC-260-11 : mermaid est lent, le toast d'attente arrive ; un second « Exporter » ne télécharge rien de plus.
    const dlg = await ouvrirDialogue(page);
    await dlg.getByRole("button", { name: "Exporter" }).click();
    const attente = page.locator(".ya-toasts [role=status]");
    await expect(attente).toHaveText(/^Export de notes\.md en HTML…/);
    const second = await ouvrirDialogue(page);
    await second.getByRole("button", { name: "Exporter" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(telechargements).toEqual([]);
    liberer();
    await expect.poll(() => telechargements).toEqual(["notes.html"]);
    await expect(attente).toHaveCount(0);
    await expect(editeur).toBeFocused();

    // AC-260-12 : coupure pendant la lecture d'une image, rien n'est téléchargé.
    await page.route("**/apercu/**", (route) => route.abort());
    const dlg3 = await ouvrirDialogue(page);
    await dlg3.getByRole("button", { name: "Exporter" }).click();
    await expect(page.locator(".ya-toasts [role=alert]")).toHaveText(/^Export en HTML impossible : connexion perdue\. Réessayez au retour\./);
    await expect(editeur).toBeFocused();
    expect(telechargements).toEqual(["notes.html"]);
  } finally {
    await yaide.arreter();
  }
});
