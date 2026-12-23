import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { deuxImages, depotExemple, fauxTelechargement, lancerYaide, nomLigne, ouvrirPourEcrire, ouvrirYaide } from "./aides.js";

// P-184 : un faux rust-analyzer, installé depuis un faux serveur de téléchargement, souligne, complète, documente et signale (REQ-224, REQ-225).
let yaide;
let telechargement;
test.afterEach(async () => {
  await yaide?.arreter();
  await telechargement?.fermer();
});

const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
const editeur = (page, nom) => page.getByRole("textbox", { name: `Éditeur ${nom}` });
const bulle = (page) => page.getByRole("tooltip");
const couleurDe = (page, token) =>
  page.evaluate((t) => {
    const d = document.createElement("i");
    d.style.color = `var(${t})`;
    document.body.append(d);
    const c = getComputedStyle(d).color;
    d.remove();
    return c;
  }, token);
const soulignement = (locator) => locator.evaluate((e) => ({ style: getComputedStyle(e).textDecorationStyle, couleur: getComputedStyle(e).textDecorationColor, ligne: getComputedStyle(e).textDecorationLine }));

test("REQ224_AC3_REQ229_AC1_REQ225_AC1_AC2_AC3_AC4_AC7_AC8_AC9_AC10_AC11_parcours_P184_installation_diagnostics_completion_survol_signature", async ({ page }) => {
  const dossier = depotExemple();
  fs.writeFileSync(path.join(dossier, "src", "main.rs"), "fn main() {\n    let a = 1;\n    let b = foo;\n    let c = bar;\n    let d = baz;\n    let e = qux;\n}\n");
  fs.writeFileSync(path.join(dossier, "notes.md"), "foo bar baz\n\nDeuxième ligne\n");
  fs.writeFileSync(path.join(dossier, "src", "outils.rs"), "// outils\n\npub fn outils() {\n    let vide = 1;\n}\n");
  telechargement = await fauxTelechargement({ pause: 50, retenir: true });
  await page.clock.install();
  // Les demandes de survol envoyées au serveur de langage, puis celles qui ont leur réponse.
  const survols = [];
  const repondus = new Set();
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => String(payload).includes('"textDocument/hover"') && survols.push(JSON.parse(payload).id));
    ws.on("framereceived", ({ payload }) => String(payload).includes('"result"') && repondus.add(JSON.parse(payload).id));
  });
  const survoler = async (cible) => {
    await cible.hover();
    await deuxImages(page);
    await page.clock.fastForward(350);
  };
  yaide = await lancerYaide({ dossier, lsp: false, env: telechargement.env });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await page.evaluate(() => {
    window.__pourcentages = [];
    new MutationObserver(() => {
      const t = document.querySelector(".ya-toast .message-progression")?.textContent.replace(/\D/g, "");
      if (t && window.__pourcentages.at(-1) !== Number(t)) window.__pourcentages.push(Number(t));
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  // Installation (AC-224-3) : toast d'attente avec un pourcentage qui augmente, puis « rust-analyzer est installé. ».
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
  await expect(editeur(page, "main.rs")).toBeFocused();
  const attente = page.getByRole("status").filter({ hasText: /^Installation de rust-analyzer…/ });
  await expect(attente).toBeVisible();
  // Une seconde page ouvre le même fichier pendant le téléchargement : ses toasts aussi, un seul téléchargement.
  const page2 = await page.context().newPage();
  await page2.goto(yaide.origine + "/"); // même contexte : la session est déjà ouverte
  await page2.getByRole("button", { name: "Nouveau shell" }).waitFor();
  await ligne(page2, "src").click();
  await ligne(page2, "main.rs").click();
  const attente2 = page2.getByRole("status").filter({ hasText: /^Installation de rust-analyzer…/ });
  await expect(attente2).toBeVisible();
  telechargement.liberer();
  await expect(page.getByRole("status").filter({ hasText: "rust-analyzer est installé." })).toBeVisible({ timeout: 20000 });
  await expect(page2.getByRole("status").filter({ hasText: "rust-analyzer est installé." })).toBeVisible({ timeout: 20000 });
  await expect(attente).toHaveCount(0);
  await expect(attente2).toHaveCount(0);
  await expect(page2.locator(".cm-lintRange-error")).toHaveText("foo");
  const pourcentages = await page.evaluate(() => window.__pourcentages);
  expect(pourcentages.length).toBeGreaterThanOrEqual(2);
  expect(pourcentages).toEqual([...pourcentages].sort((a, b) => a - b));
  expect(pourcentages.at(-1)).toBeGreaterThan(pourcentages[0]);
  for (const p of [page, page2]) {
    const journal = await p.evaluate(() => fetch("/api/journal").then((r) => r.json()));
    const messages = journal.lignes.map((l) => l.message);
    expect(messages.filter((m) => m === "Installation de rust-analyzer…")).toHaveLength(1);
    expect(messages.filter((m) => m === "rust-analyzer est installé.")).toHaveLength(1);
  }
  await page2.close();
  expect(telechargement.requetes).toHaveLength(1);

  // Diagnostics (AC-225-1, AC-225-7) : erreur rouge ondulée, avertissement jaune tireté, information et indication sans soulignement.
  const erreur = page.locator(".cm-lintRange-error");
  const avert = page.locator(".cm-lintRange-warning");
  await expect(erreur).toHaveText("foo");
  await expect(avert).toHaveText("bar");
  expect(await soulignement(erreur)).toEqual({ style: "wavy", couleur: await couleurDe(page, "--danger"), ligne: "underline" });
  expect(await soulignement(avert)).toEqual({ style: "dashed", couleur: await couleurDe(page, "--warning"), ligne: "underline" });
  await expect(page.locator(".cm-lintRange-info, .cm-lintRange-hint")).toHaveCount(0);

  // Bulles des diagnostics (AC-225-1, AC-225-8) : `role="tooltip"`, sans prendre le focus ; rien sur l'information ni l'indication.
  await survoler(erreur);
  await expect(bulle(page)).toHaveText(/^Erreur : cannot find value `foo` in this scope/);
  await expect(editeur(page, "main.rs")).toBeFocused();
  await survoler(avert);
  await expect(bulle(page)).toHaveText(/^Avertissement : unused variable: `bar`/);
  await expect(bulle(page)).toHaveCount(1);
  const dejaSurvoles = survols.length;
  await survoler(page.locator(".cm-line", { hasText: "baz" }).locator("span", { hasText: "baz" }).last());
  await expect.poll(() => survols.length > dejaSurvoles && repondus.has(survols.at(-1))).toBe(true);
  await deuxImages(page); // une bulle serait affichée
  await expect(bulle(page)).toHaveCount(0);

  // Survol d'un identifiant (AC-225-3) : documentation rendue, rien ne s'exécute.
  await survoler(erreur);
  await expect(bulle(page)).toHaveCount(1);
  await expect(bulle(page).locator(".ya-bulle-partie")).toHaveCount(2);
  await expect(bulle(page).locator(".ya-bulle-diagnostic")).toHaveText(/^Erreur : cannot find value `foo`/);
  await expect(bulle(page).locator(".ya-bulle-doc")).toContainText("Point d'entrée");
  await survoler(page.locator(".cm-line", { hasText: "fn main" }).getByText("main", { exact: true }));
  await expect(bulle(page)).toContainText("Point d'entrée");
  await expect(bulle(page).locator("strong")).toHaveText("riche");
  await expect(bulle(page).locator("script, img")).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwn)).toBeUndefined();

  // Panneau « Problèmes » (AC-229-1) : le rail porte 3 (foo, bar, et l'avertissement de `src/outils.rs`, non ouvert) ; clic → la liste ; Entrée sur l'avertissement → `src/outils.rs` à 4:9.
  const rail = page.getByRole("tab", { name: "Problèmes" });
  await expect(rail.locator(".ya-badge")).toHaveText("3");
  await rail.click();
  await expect(page.getByRole("heading", { name: "Problèmes" })).toBeVisible();
  const problemes = page.getByRole("listbox", { name: "Problèmes" });
  await expect(problemes.getByRole("option")).toHaveText([/cannot find value `foo`/, /unused variable: `bar`/, /unused variable: `vide`/]);
  await expect(problemes.getByRole("option").nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editeur(page, "outils.rs")).toBeFocused();
  await expect(page.getByRole("tab", { name: /outils\.rs/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("footer")).toContainText("Ln 4, Col 9");
  // Retour à main.rs et à Fichiers pour la suite du parcours.
  await page.getByRole("button", { name: "Fermer outils.rs" }).click();
  await page.getByRole("tab", { name: /main\.rs/ }).click();
  await page.getByRole("tab", { name: "Fichiers" }).click();

  // Complétion (AC-225-2, AC-225-9) : `x.` ouvre la liste, Bas puis Entrée insère ; Ctrl+Espace ailleurs ; Tab insère sans indenter ; Échap ferme.
  const code = editeur(page, "main.rs");
  await code.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("x.");
  const liste = page.getByRole("listbox", { name: "Complétions" });
  await expect(liste).toBeVisible();
  await expect(liste.getByRole("option")).toHaveText([/alpha/, /beta/]);
  await expect(code).toHaveAttribute("aria-activedescendant", /.+/);
  await page.clock.fastForward(200); // CodeMirror ignore Entrée et Tab dans les 75 ms qui suivent l'ouverture de la liste
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(liste).toHaveCount(0);
  await expect(page.locator(".cm-line").last()).toHaveText(/^x\.beta$/);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Space");
  await expect(liste).toBeVisible();
  await page.clock.fastForward(200); // CodeMirror ignore Tab et Entrée dans les 75 ms qui suivent l'ouverture de la liste
  await page.keyboard.press("Tab");
  await expect(liste).toHaveCount(0);
  await expect(page.locator(".cm-line").last()).toHaveText(/^alpha$/);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Space");
  await expect(liste).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(liste).toHaveCount(0);
  await expect(page.locator(".cm-line").last()).toHaveText(/^$/);

  // Aide à la signature (AC-225-4, AC-225-10) : paramètre en cours seul en 600 souligné.
  await page.keyboard.type("f(");
  const signature = page.locator(".cm-lsp-signature-tooltip");
  await expect(signature).toBeVisible();
  await expect(signature).toHaveAttribute("role", "tooltip");
  await expect(signature.locator(".cm-lsp-active-parameter")).toHaveText("a: i32");
  const actif = (loc) => loc.evaluate((e) => ({ graisse: getComputedStyle(e).fontWeight, ligne: getComputedStyle(e).textDecorationLine }));
  expect(await actif(signature.locator(".cm-lsp-active-parameter"))).toEqual({ graisse: "600", ligne: "underline" });
  expect(await signature.locator(".cm-lsp-signature").evaluate((e) => getComputedStyle(e).fontWeight)).not.toBe("600");
  await page.keyboard.type("1, ");
  await expect(signature.locator(".cm-lsp-active-parameter")).toHaveText("b: i32");

  // Liste vide publiée (AC-225-1) : plus de soulignement.
  await page.keyboard.press("Control+a");
  await page.keyboard.type("fn main() {}");
  await expect(page.locator(".cm-lintRange")).toHaveCount(0);

  // Un markdown n'a aucune aide (AC-225-11) : ni soulignement, ni liste, et Ctrl+clic pose un second curseur.
  await ouvrirPourEcrire(page, "notes.md");
  const notes = editeur(page, "notes.md");
  await expect(notes).toBeFocused();
  await expect(page.locator(".cm-lintRange")).toHaveCount(0);
  await page.keyboard.press("Control+Space");
  await page.clock.fastForward(400);
  await deuxImages(page);
  await expect(page.getByRole("listbox", { name: "Complétions" })).toHaveCount(0);
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);
  const deuxieme = notes.getByText("Deuxième ligne");
  const boite = await deuxieme.boundingBox();
  await page.keyboard.press("Control+Home");
  await page.keyboard.down("Control");
  await page.mouse.click(boite.x + 20, boite.y + boite.height / 2);
  await page.keyboard.up("Control");
  await expect(page.locator(".cm-cursorLayer .cm-cursor")).toHaveCount(2);
});

// P-185 : aller à la définition par F12 et par Ctrl+clic (REQ-226).
test("REQ226_AC1_AC2_AC6_REQ227_AC1_AC2_AC4_AC5_parcours_P185_F12_et_Ctrl_clic_vers_la_definition_puis_Maj_F12_references_dans_le_panneau_Recherche", async ({ page }) => {
  const dossier = depotExemple();
  const remplissage = "\n".repeat(200);
  fs.writeFileSync(path.join(dossier, "src", "main.rs"), `fn main() {\n    aide();\n    outils();\n}\n${remplissage}fn aide() {}\n${remplissage}`);
  fs.writeFileSync(path.join(dossier, "src", "outils.rs"), "// outils\n\npub fn outils() {}\n");
  telechargement = await fauxTelechargement({ pause: 0 });
  yaide = await lancerYaide({ dossier, lsp: false, env: telechargement.env });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
  const code = editeur(page, "main.rs");
  await expect(code).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "rust-analyzer est installé." })).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".cm-lintRange")).toHaveCount(0);
  const barre = page.locator("footer");

  // F12 sur l'appel de aide() : le curseur va à la définition, 200 lignes plus bas, dans le tiers central ; le focus reste dans l'éditeur.
  await page.locator(".cm-line", { hasText: "aide();" }).getByText("aide", { exact: true }).click();
  await expect(barre).toContainText(/Ln 2, Col \d/);
  await page.keyboard.press("F12");
  await expect(barre).toContainText("Ln 205, Col 4");
  await expect(code).toBeFocused();
  const tiers = () =>
    page.evaluate(() => {
      const cible = [...document.querySelectorAll(".cm-line")].find((l) => l.textContent === "fn aide() {}").getBoundingClientRect();
      let zone = document.querySelector(".cm-content");
      while (zone && !(/auto|scroll/.test(getComputedStyle(zone).overflowY) && zone.scrollHeight > zone.clientHeight)) zone = zone.parentElement;
      const vue = zone.getBoundingClientRect();
      return (cible.top + cible.height / 2 - vue.top) / vue.height;
    });
  await expect.poll(async () => (await tiers()) > 1 / 3 && (await tiers()) < 2 / 3).toBe(true);

  // Ctrl+clic sur l'appel : même chemin, un seul curseur ; le pointeur est `pointer` avec Ctrl enfoncé.
  await page.keyboard.press("Control+Home");
  const appel = code.getByText("aide", { exact: true }).first();
  await appel.scrollIntoViewIfNeeded();
  await page.keyboard.down("Control");
  await expect(page.locator(".cm-content")).toHaveCSS("cursor", "pointer");
  await appel.click({ modifiers: ["Control"] });
  await page.keyboard.up("Control");
  await expect(barre).toContainText("Ln 205, Col 4");
  await expect(page.locator(".cm-cursorLayer .cm-cursor")).toHaveCount(1);

  // Définition dans un autre fichier : `src/outils.rs` s'ouvre dans un onglet, le curseur sur la cible, le focus dans l'éditeur.
  await page.keyboard.press("Control+Home");
  await page.locator(".cm-line", { hasText: "outils();" }).getByText("outils", { exact: true }).click();
  await page.keyboard.press("F12");
  await expect(editeur(page, "outils.rs")).toBeFocused();
  await expect(page.getByRole("tab", { name: /outils\.rs/ })).toHaveAttribute("aria-selected", "true");
  await expect(barre).toContainText("Ln 3, Col 8");

  // Maj+F12 sur `outils` de main.rs (REQ-227) : le panneau Recherche s'ouvre (Fichiers était affiché), le focus va sur la première référence.
  await page.getByRole("tab", { name: /main\.rs/ }).click();
  await page.locator(".cm-line", { hasText: "outils();" }).getByText("outils", { exact: true }).click();
  await page.keyboard.press("Shift+F12");
  const titre = page.getByRole("heading", { name: "Références de outils" });
  await expect(titre).toBeVisible();
  await expect(titre.locator("code")).toHaveText("outils");
  await expect(page.getByText("3 références dans 2 fichiers")).toBeVisible();
  const options = page.getByRole("listbox", { name: "Références de outils" }).getByRole("option");
  await expect(options).toHaveCount(3);
  await expect(options.first()).toBeFocused();
  await expect(options.first()).toHaveAttribute("aria-selected", "true");

  // Bas, Bas, Entrée : la déclaration de `src/outils.rs` (3e référence, après le commentaire de la ligne 1) s'ouvre à sa ligne et sa colonne, le focus dans l'éditeur.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editeur(page, "outils.rs")).toBeFocused();
  await expect(barre).toContainText("Ln 3, Col 8");

  // Maj+F12 sur la ligne vide en fin de main.rs : titre seul, « Aucune référence. », le focus reste dans l'éditeur.
  await page.getByRole("tab", { name: /main\.rs/ }).click();
  await code.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Shift+F12");
  await expect(page.getByRole("heading", { name: "Références", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Aucune référence." })).toBeVisible();
  await expect(code).toBeFocused();
});

// P-185 étapes 3 à 5 : symboles du fichier (Ctrl+Maj+O), du projet (Ctrl+P puis #) et commandes du code (REQ-226, REQ-228).
test("REQ228_AC1_AC2_AC4_AC5_parcours_P185_Ctrl_Maj_O_ai_puis_Ctrl_P_diese_ai_puis_Ctrl_P_chevron_et_ses_commandes", async ({ page }) => {
  const dossier = depotExemple();
  fs.writeFileSync(path.join(dossier, "src", "main.rs"), `struct Options {\n}\n\nfn main() {\n    aide();\n}\n${"\n".repeat(200)}fn aide() {}\n${"\n".repeat(50)}`);
  fs.writeFileSync(path.join(dossier, "src", "outils.rs"), "// outils\n\npub fn aide_outils() {}\n");
  telechargement = await fauxTelechargement({ pause: 0 });
  yaide = await lancerYaide({ dossier, lsp: false, env: telechargement.env });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
  const code = editeur(page, "main.rs");
  await expect(code).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "rust-analyzer est installé." })).toBeVisible({ timeout: 20000 });
  const barre = page.locator("footer");
  const dialogue = page.getByRole("dialog", { name: "Ouvrir un fichier" });
  const champ = dialogue.getByRole("textbox", { name: "Chemin du fichier" });

  // Ctrl+Maj+O : `@`, les symboles du fichier avec leur sorte ; `ai` ne garde que ceux dont le nom le contient ; Entrée sur `aide` (ligne 207) : le curseur au début du nom, le focus dans l'éditeur.
  await page.keyboard.press("Control+Shift+O");
  await expect(champ).toHaveValue("@");
  const fichier = dialogue.getByRole("listbox", { name: "Symboles du fichier" });
  await expect(fichier.getByRole("option")).toHaveText([/Options\s*structure/, /main\s*fonction/, /aide\s*fonction/]);
  await champ.pressSequentially("ai");
  await expect(fichier.getByRole("option")).toHaveText([/main\s*fonction/, /aide\s*fonction/]);
  await expect(fichier.getByRole("option").first().locator("b")).toHaveText("ai");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialogue).toHaveCount(0);
  await expect(code).toBeFocused();
  await expect(barre).toContainText("Ln 207, Col 4");
  const tiers = () =>
    page.evaluate(() => {
      const cible = [...document.querySelectorAll(".cm-line")].find((l) => l.textContent === "fn aide() {}").getBoundingClientRect();
      let zone = document.querySelector(".cm-content");
      while (zone && !(/auto|scroll/.test(getComputedStyle(zone).overflowY) && zone.scrollHeight > zone.clientHeight)) zone = zone.parentElement;
      const vue = zone.getBoundingClientRect();
      return (cible.top + cible.height / 2 - vue.top) / vue.height;
    });
  await expect.poll(async () => (await tiers()) > 1 / 3 && (await tiers()) < 2 / 3).toBe(true);

  // Ctrl+P puis `#ai` : la requête part au serveur, les lignes montrent le fichier ; Entrée sur `aide_outils` ouvre src/outils.rs sur lui.
  await page.keyboard.press("Control+p");
  await champ.fill("#ai");
  const projet = dialogue.getByRole("listbox", { name: "Symboles du projet" });
  await expect(projet.getByRole("option")).toHaveText([/main\s*src\/main\.rs\s*fonction/, /aide\s*src\/main\.rs\s*fonction/, /aide_outils\s*src\/outils\.rs\s*fonction/]);
  await expect(projet.getByRole("option").nth(2).locator("b")).toHaveText("ai");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editeur(page, "outils.rs")).toBeFocused();
  await expect(page.getByRole("tab", { name: /outils\.rs/ })).toHaveAttribute("aria-selected", "true");
  await expect(barre).toContainText("Ln 3, Col 8");

  // Ctrl+P puis `>` : les quatre commandes du code, en dernier.
  await page.keyboard.press("Control+p");
  await champ.fill(">");
  const commandes = await dialogue.getByRole("option").allTextContents();
  expect(commandes.slice(-4).map((t) => t.trim())).toEqual(["Aller à la définition", "Aller à l'implémentation", "Aller au type", "Trouver toutes les références"]);
  await page.keyboard.press("Escape");
  await expect(dialogue).toHaveCount(0);
});

test("REQ290_AC8_AC9_AC11_AC13_AC15_parcours_P258_question_de_confiance_une_seule_refus_rechargement_puis_accord_et_relie_sans_rechargement", async ({ page }) => {
  const dossier = depotExemple();
  fs.writeFileSync(path.join(dossier, "src", "main.rs"), "fn main() {\n    let a = 1;\n    let b = 2;\n    let c = 3;\n    let d = 4;\n    let e = 5;\n}\n");
  fs.writeFileSync(path.join(dossier, "src", "lib.rs"), "pub fn lib() {}\n");
  fs.writeFileSync(path.join(dossier, "src", "autre.rs"), "pub fn autre() {}\n");
  fs.writeFileSync(path.join(dossier, "a.ts"), "export const a = 1;\n");
  yaide = await lancerYaide({ dossier, confiance: false });
  const trames = [];
  const navigations = [];
  page.on("websocket", (ws) => ws.url().includes("/api/lsp/ws") && ws.on("framereceived", (t) => trames.push(String(t.payload))));
  page.on("framenavigated", (f) => f === page.mainFrame() && navigations.push(f.url()));
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  const question = page.getByRole("alert").filter({ hasText: "Faites-vous confiance" });
  const refus = () => trames.filter((t) => t.includes('"confiance"')).length;
  const prets = () => trames.filter((t) => t.includes('"pret"')).length;

  // AC-290-8, AC-290-11 : main.rs, lib.rs et a.ts ouverts, une seule question, au texte exact, au-dessus du fil d'Ariane ; le focus reste dans l'éditeur.
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
  await ouvrirPourEcrire(page, "lib.rs");
  await ouvrirPourEcrire(page, "a.ts");
  await expect(question).toHaveCount(1);
  await expect(question).toHaveText(`Faites-vous confiance au projet ${fs.realpathSync(dossier)} ? Les aides au code (erreurs, complétion, définitions) passent par un serveur de langage, qui peut exécuter du code du projet. Sans votre accord, vos fichiers restent modifiables, sans ces aides.`);
  const boutons = page.locator(".ya-confiance button");
  await expect(boutons).toHaveText(["Pas maintenant", "Faire confiance"]);
  const q = await question.boundingBox();
  expect(q.y + q.height).toBeLessThanOrEqual((await page.locator(".ya-crumbs:visible").first().boundingBox()).y);
  await expect(editeur(page, "a.ts")).toBeFocused();
  await expect(page.getByRole("tab", { name: /main\.rs/ })).not.toContainText("!");
  await expect.poll(refus).toBeGreaterThanOrEqual(2); // chaque serveur est refusé, mais la page ne pose qu'une question

  // Pendant la question, main.rs se modifie et s'enregistre.
  await page.getByRole("tab", { name: /main\.rs/ }).click();
  await ouvrirPourEcrire(page, "main.rs");
  await expect(editeur(page, "main.rs")).toBeFocused();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("// modifié\n");
  await page.keyboard.press("Control+s");
  await expect.poll(() => fs.readFileSync(path.join(dossier, "src", "main.rs"), "utf8")).toMatch(/^\/\/ modifié\n/);
  await expect(question).toHaveCount(1);

  // AC-290-15 : 800 × 480, panneau, shells et agent repliés : la question entière, ses boutons et trois lignes de code sont visibles, sans défilement en largeur.
  await page.locator("aside.cadre-panneau").getByRole("button", { name: "Replier le panneau", exact: true }).click();
  const agent = page.getByRole("button", { name: "Replier l'agent" });
  if (await agent.count()) await agent.click();
  await page.setViewportSize({ width: 800, height: 480 });
  const vue = page.viewportSize();
  for (const b of [await question.boundingBox(), ...(await boutons.evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON())))]) {
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(vue.width);
    expect(b.y + b.height).toBeLessThanOrEqual(vue.height);
  }
  const visibles = await page.locator(".cm-line").evaluateAll((l, h) => l.filter((e) => e.getBoundingClientRect().bottom <= h && e.getBoundingClientRect().height > 0).length, vue.height);
  expect(visibles).toBeGreaterThanOrEqual(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  // AC-290-13, AC-290-9 : Tab depuis l'onglet actif atteint « Pas maintenant » ; Entrée : la question part, le focus est dans l'éditeur ; un autre .rs n'en pose pas.
  await page.getByRole("tab", { name: /main\.rs/ }).focus();
  await page.keyboard.press("Tab");
  await expect(boutons.nth(0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(boutons.nth(1)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(question).toHaveCount(0);
  await expect(editeur(page, "main.rs")).toBeFocused();
  const refusAvant = refus();
  await page.keyboard.press("Control+p");
  const ouverture = page.getByRole("dialog", { name: "Ouvrir un fichier" }).getByRole("textbox", { name: "Chemin du fichier" });
  await ouverture.fill("autre.rs");
  await expect(page.getByRole("dialog", { name: "Ouvrir un fichier" }).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(editeur(page, "autre.rs")).toBeVisible();
  await expect.poll(refus).toBeGreaterThan(refusAvant); // le serveur a refusé, sans nouvelle question
  await expect(question).toHaveCount(0);

  // Page rechargée : les onglets reviennent, la question aussi ; « Faire confiance » au clavier relie les onglets sans rechargement.
  await page.reload();
  await expect(question).toHaveCount(1);
  const avant = prets();
  const navs = navigations.length;
  await page.getByRole("tab", { name: /main\.rs/ }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(boutons.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toHaveCount(0);
  await expect(editeur(page, "main.rs")).toBeFocused();
  await expect.poll(prets).toBeGreaterThanOrEqual(avant + 2);
  expect(navigations.length).toBe(navs);
  expect(fs.statSync(path.join(path.dirname(dossier), "cfg", "yaide", "accords.json")).mode & 0o777).toBe(0o600);
});
