import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerRelais } from "./relais.js";
import { depotExemple, lancerYaide, ouvrirYaide, nomLigne, ouvrirPourEcrire, avancer, retarder } from "./aides.js";

let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

async function ouvrir(page, preparer = () => {}, avecShell = false) {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "tests"));
  fs.writeFileSync(path.join(dossier, "tests", "main.rs"), "// tests\n");
  fs.writeFileSync(path.join(dossier, "a.txt"), "a");
  fs.writeFileSync(path.join(dossier, "x.zzz"), "inconnu");
  preparer(dossier);
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: avecShell });
  await expect(arbre(page)).toBeVisible();
  return dossier;
}
const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
const onglet = (page, nom) => page.getByRole("tab", { name: nom });
const editeur = (page, nom) => page.getByRole("textbox", { name: `Éditeur ${nom}` });
const ouvrirMain = async (page) => {
  if ((await ligne(page, "src").getAttribute("aria-expanded")) !== "true") await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
  await expect(editeur(page, "main.rs")).toBeFocused();
};
/** Ferme les onglets de fichiers ouverts (les modifiés sont abandonnés, le disque ne change pas), pour qu'une étape reparte sans onglet. */
const fermerTout = async (page) => {
  const onglets = page.getByRole("tablist", { name: "Fichiers ouverts" }).getByRole("tab");
  while ((await onglets.count()) > 0) {
    const premier = onglets.first();
    const modifie = (await premier.getAttribute("data-modifie")) !== null;
    await premier.focus();
    await page.keyboard.press("Delete");
    if (modifie) await page.getByRole("dialog").getByRole("button", { name: "Abandonner" }).click();
  }
  await expect.poll(async () => (await gardes(page)).length).toBe(0);
};
/** Liste des onglets gardée dans IndexedDB par le navigateur. */
const gardes = (page) =>
  page.evaluate(
    () =>
      new Promise((ok) => {
        const d = indexedDB.open("yaide", 1);
        d.onsuccess = () => {
          const r = d.result.transaction("cles").objectStore("cles").get("onglets");
          r.onsuccess = () => ok(r.result?.liste ?? []);
        };
      }),
  );
const couleurDe = (page, selecteur) => page.locator(selecteur).first().evaluate((e) => getComputedStyle(e).color);
const taper = async (page, nom, texte) => {
  await editeur(page, nom).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(texte);
};

test("REQ008_AC1_AC2_AC6_REQ014_AC5_AC7_REQ013_AC6_groupe_avec_shell_ouverture_fermeture_et_ctrl_s", async ({ page }) => {
  const dossier = await ouvrir(page, undefined, true);
  await test.step("REQ008_AC1_et_AC2_et_AC6_ouvrir_un_fichier_sans_doublon_focus_dans_l_editeur", async () => {
    await expect(page.getByText("Aucun fichier ouvert.")).toBeVisible();
    await ouvrirMain(page);
    await expect(onglet(page, "main.rs")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".cm-content")).toContainText('println!("salut")');
    await ligne(page, "a.txt").click();
    await expect(onglet(page, "a.txt")).toHaveAttribute("aria-selected", "true");
    await ouvrirPourEcrire(page, "main.rs");
    await expect(onglet(page, "main.rs")).toHaveAttribute("aria-selected", "true");
    await expect(editeur(page, "main.rs")).toBeFocused();
    await expect(page.getByRole("tab")).toHaveCount(2 + 4 + 1); // fichiers + rail gauche (Fichiers, Recherche, Git, Problèmes ; l'agent est dans le rail droit) + shell 1
  });
  await test.step("REQ014_AC5_et_AC7_onglet_non_modifie_se_ferme_sans_question_puis_droite_sinon_gauche", async () => {
    await fermerTout(page);
    await ligne(page, "a.txt").click();
    await ligne(page, "README.md").click();
    await ligne(page, "x.zzz").click();
    await onglet(page, "README.md").click();
    await page.getByRole("button", { name: "Fermer README.md" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(onglet(page, "x.zzz")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Fermer x.zzz" }).click();
    await expect(onglet(page, "a.txt")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Fermer a.txt" }).click();
    await expect(page.getByText("Aucun fichier ouvert.")).toBeVisible();
  });
  await test.step("REQ013_AC6_ctrl_s_hors_de_l_editeur_sauvegarde_sans_dialogue_du_navigateur_et_dans_un_shell_va_au_shell", async () => {
    await fermerTout(page);
    const fichier = path.join(dossier, "a.txt");
    await page.evaluate(() => {
      window.__prevenus = [];
      window.addEventListener("keydown", (e) => {
        if (e.ctrlKey && e.key === "s") window.__prevenus.push(e.defaultPrevented);
      });
    });
    const prevenus = () => page.evaluate(() => window.__prevenus);
    await ligne(page, "a.txt").click();
    await taper(page, "a.txt", "b");
    await ligne(page, "a.txt").focus();
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "a.txt")).toHaveAccessibleName("a.txt, nouveau");
    expect(fs.readFileSync(fichier, "utf8")).toBe("ab");
    expect(await prevenus()).toEqual([true]);
    await taper(page, "a.txt", "c");
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "a.txt")).toHaveAccessibleName("a.txt, nouveau");
    expect(await prevenus()).toEqual([true, true]);
    await taper(page, "a.txt", "d");
    await page.locator(".terminal textarea").first().focus();
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Control+q"); // Ctrl+S a gelé la sortie du terminal : le shell l'a bien reçu
    await page.keyboard.type("echo fini$((1+1))\n");
    await expect(page.locator(".terminal").first()).toContainText("fini2");
    expect(await prevenus()).toEqual([true, true]);
    expect(fs.readFileSync(fichier, "utf8")).toBe("abc");
    await expect(onglet(page, /non sauvegardé/)).toBeVisible();
  });
});

test("REQ011_AC1_AC3_AC7_AC8_REQ012_AC1_AC3_AC4_AC5_groupe_apercu_coloration_homonymes_et_tabulation", async ({ page }) => {
  await ouvrir(page, (d) => fs.writeFileSync(path.join(d, "notes.md"), "# Notes\n"));
  await test.step("REQ012_AC1_et_AC3_et_AC4_et_AC5_apercu_markdown_propre_a_chaque_onglet", async () => {
    await ligne(page, "README.md").click();
    const bouton = page.getByRole("button", { name: "Aperçu", exact: true });
    await expect(bouton).toHaveAttribute("aria-pressed", "false");
    await expect(bouton).toHaveCSS("box-shadow", "none");
    await bouton.click();
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(bouton).not.toHaveCSS("box-shadow", "none");
    await taper(page, "README.md", "\n# Mon titre");
    await expect(page.getByRole("region", { name: "Aperçu" }).getByRole("heading", { name: "Mon titre" })).toBeVisible();
    await ligne(page, "notes.md").click();
    await expect(bouton).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("region", { name: "Aperçu" })).toHaveCount(0);
    await ligne(page, "a.txt").click();
    await expect(bouton).toHaveCount(0);
    await ouvrirMain(page);
    await expect(bouton).toHaveCount(0);
    await onglet(page, /^README\.md/).click();
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    // L'onglet README.md est modifié : on l'écrit pour que l'étape suivante puisse fermer les onglets sans question.
    await editeur(page, "README.md").click();
    await page.keyboard.press("Control+s");
    await expect(onglet(page, /non sauvegardé/)).toHaveCount(0);
  });
  await test.step("REQ011_AC1_et_AC3_coloration_rust_et_texte_simple_sans_erreur", async () => {
    await fermerTout(page);
    await ouvrirMain(page);
    const couleur = (txt) => page.locator(".cm-line span", { hasText: txt }).first().evaluate((e) => getComputedStyle(e).color);
    const base = await page.locator(".cm-line").first().evaluate((e) => getComputedStyle(e).color);
    expect(await couleur("fn")).not.toBe(base);
    const erreurs = [];
    page.on("pageerror", (e) => erreurs.push(e));
    await ouvrirPourEcrire(page, "x.zzz");
    await expect(editeur(page, "x.zzz")).toBeFocused();
    await expect(page.locator(".cm-content:visible")).toContainText("inconnu");
    expect(erreurs).toEqual([]);
  });
  await test.step("REQ011_AC8_deux_main_rs_le_dossier_parent_suit_le_nom", async () => {
    await fermerTout(page);
    await ouvrirMain(page);
    await ligne(page, "tests").click();
    await expect(ligne(page, "main.rs")).toHaveCount(2);
    await arbre(page).getByRole("treeitem", { name: nomLigne("main.rs") }).last().click();
    await expect(onglet(page, "main.rs · src")).toHaveAttribute("title", "src/main.rs");
    await expect(onglet(page, "main.rs · tests")).toHaveAttribute("title", "tests/main.rs");
    const attendu = await page.evaluate(() => {
      const i = document.createElement("i");
      i.style.color = "var(--ink-muted)";
      document.body.append(i);
      return getComputedStyle(i).color;
    });
    expect(await couleurDe(page, ".onglet-detail")).toBe(attendu);
  });
  await test.step("REQ011_AC7_tab_indente_dans_l_editeur", async () => {
    await fermerTout(page);
    await ouvrirPourEcrire(page, "x.zzz");
    await expect(editeur(page, "x.zzz")).toBeFocused();
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Tab");
    await expect.poll(() => page.locator(".cm-content:visible .cm-line").first().evaluate((e) => e.textContent)).toMatch(/^\s+inconnu$/);
  });
});

test("REQ011_AC4_AC5_AC6_REQ013_AC1_AC2_AC3_AC4_AC5_REQ014_groupe_onglets_sauvegarde_et_echecs_d_ecriture", async ({ page }) => {
  const dossier = await ouvrir(page);
  await test.step("REQ011_AC4_et_AC5_et_AC6_onglets_texte_non_sauvegarde_vide_et_clavier", async () => {
    await expect(page.getByRole("button", { name: "Ouvrir un fichier" })).toBeVisible();
    await ouvrirMain(page);
    await taper(page, "main.rs", "// ajout");
    await ligne(page, "a.txt").click();
    await expect(page.locator(".cm-content:visible")).toContainText("a");
    await expect(page.locator(".cm-content:visible")).not.toContainText("// ajout");
    await onglet(page, /^main\.rs/).click();
    await expect(page.locator(".cm-content:visible")).toContainText("// ajout");
    const barre = page.getByRole("tablist", { name: "Fichiers ouverts" });
    await expect(barre).toBeVisible();
    await expect(onglet(page, /^main\.rs/)).toHaveAttribute("title", "src/main.rs");
    await onglet(page, /^main\.rs/).focus();
    await page.keyboard.press("ArrowRight");
    await expect(onglet(page, "a.txt")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(onglet(page, /^main\.rs/)).toHaveAttribute("aria-selected", "true");
    await onglet(page, "a.txt").focus();
    await page.keyboard.press("Enter");
    await expect(editeur(page, "a.txt")).toBeFocused();
    await onglet(page, "a.txt").focus();
    await page.keyboard.press("Delete");
    await expect(onglet(page, "a.txt")).toHaveCount(0);
  });
  await test.step("REQ013_AC1_et_AC2_et_AC4_point_apres_frappe_ecriture_seulement_au_ctrl_s", async () => {
    await fermerTout(page);
    const fichier = path.join(dossier, "src", "main.rs");
    const avant = fs.readFileSync(fichier, "utf8");
    await ouvrirMain(page);
    await taper(page, "main.rs", "// salut");
    await expect(onglet(page, /non sauvegardé/)).toHaveAccessibleName("main.rs, non sauvegardé");
    await expect(page.locator("[role=tab][data-modifie]")).toHaveCount(1);
    // Au repos, le point remplace la croix ; au survol, la croix revient et le point disparaît.
    const cellule = page.locator(".onglet-cellule", { has: page.locator("[role=tab][data-modifie]") });
    const etat = () => cellule.evaluate((c) => ({ croix: getComputedStyle(c.querySelector(".bouton-enveloppe")).opacity, point: getComputedStyle(c, "::after").display }));
    await page.mouse.move(0, 0);
    expect(await etat()).toEqual({ croix: "0", point: "block" });
    await cellule.hover();
    expect(await etat()).toEqual({ croix: "1", point: "none" });
    await expect.poll(async () => (await gardes(page)).some((o) => o.texte !== undefined)).toBe(true);
    expect(fs.readFileSync(fichier, "utf8")).toBe(avant);
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "main.rs")).toHaveAccessibleName("main.rs, modifié");
    expect(fs.readFileSync(fichier, "utf8")).toBe(avant + "// salut");
  });
  await test.step("REQ013_deux_ctrl_s_rapproches_n_affichent_pas_d_echec", async () => {
    await fermerTout(page);
    await ligne(page, "a.txt").click();
    await taper(page, "a.txt", "b");
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "a.txt")).toHaveAccessibleName("a.txt, nouveau");
    expect(fs.readFileSync(path.join(dossier, "a.txt"), "utf8")).toBe("ab");
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    await taper(page, "a.txt", "c");
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "a.txt")).toHaveAccessibleName("a.txt, nouveau");
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  });
  await test.step("REQ013_AC3_et_AC5_ecriture_impossible_message_et_le_point_reste", async () => {
    await fermerTout(page);
    await ouvrirMain(page);
    await taper(page, "main.rs", "x");
    fs.chmodSync(path.join(dossier, "src", "main.rs"), 0o444);
    await page.keyboard.press("Control+s");
    const alerte = page.getByRole("alert").filter({ hasText: "Sauvegarde impossible pour main.rs :" });
    await expect(alerte).toBeVisible();
    await expect(alerte).toContainText("Vos modifications sont gardées.");
    await expect(onglet(page, /non sauvegardé/)).toBeVisible();
    fs.chmodSync(path.join(dossier, "src", "main.rs"), 0o644);
    await page.keyboard.press("Control+s");
    await expect(onglet(page, "main.rs")).toHaveAccessibleName("main.rs, modifié");
    await expect(alerte).toHaveCount(0);
  });
  await test.step("REQ014_echec_de_sauvegarde_dans_le_dialogue_le_laisse_ouvert_avec_le_message", async () => {
    await fermerTout(page);
    await ouvrirMain(page);
    await taper(page, "main.rs", "x");
    fs.chmodSync(path.join(dossier, "src", "main.rs"), 0o444);
    await page.getByRole("button", { name: "Fermer main.rs" }).click();
    const dlg = page.getByRole("dialog", { name: "Sauvegarder main.rs ?" });
    await dlg.getByRole("button", { name: "Sauvegarder" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Sauvegarde impossible pour main.rs :");
    await expect(dlg.getByRole("button", { name: "Sauvegarder" })).toBeEnabled();
    await expect(onglet(page, /non sauvegardé/)).toBeVisible();
    fs.chmodSync(path.join(dossier, "src", "main.rs"), 0o644);
    await dlg.getByRole("button", { name: "Sauvegarder" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(onglet(page, /main\.rs/)).toHaveCount(0);
  });
});

test("REQ058_AC1_AC2_AC5_AC6_AC8_AC9_AC11_AC12_AC13_AC14_AC15_AC16_AC18_AC19_AC21_AC22_AC25_AC26_REQ029_AC3_REQ102_AC9_parcours_P022", async ({ page, context, browserName }) => {
  await page.clock.install();
  const dossier = await ouvrir(page, (d) => {
    fs.mkdirSync(path.join(d, "site", "img"), { recursive: true });
    fs.mkdirSync(path.join(d, "site", "docs"));
    fs.writeFileSync(path.join(d, "site", "img", "logo.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    fs.writeFileSync(path.join(d, "site", "style.css"), "body { font-family: sans-serif }\nh1 { color: rgb(255, 0, 0) }\n");
    fs.writeFileSync(path.join(d, "site", "externe.css"), "#externe { color: rgb(0, 128, 0) }\n");
    fs.writeFileSync(path.join(d, "site", "app.js"), 'document.getElementById("etat").textContent = "Prêt";\ndocument.getElementById("f").addEventListener("submit", (e) => {\n  e.preventDefault();\n  document.getElementById("etat").textContent = "Envoyé";\n});\n');
    fs.writeFileSync(path.join(d, "site", "lib.js"), 'export const lire = (d) => d.message;\n');
    fs.writeFileSync(path.join(d, "site", "main.js"), 'import { lire } from "./lib.js";\nfetch("donnees.json").then((r) => r.json()).then((d) => { document.getElementById("donnees").textContent = lire(d); });\n');
    fs.writeFileSync(path.join(d, "site", "donnees.json"), '{"message":"Texte de donnees.json"}');
    fs.writeFileSync(path.join(d, "site", "docs", "guide.html"), '<!DOCTYPE html>\n<link rel="stylesheet" href="../style.css">\n<h1>Guide</h1>\n<img src="../img/logo.png" alt="">\n');
    fs.writeFileSync(path.join(d, "site", "autre.html"), "<p>Sans style</p>\n");
    fs.writeFileSync(path.join(d, "site", "page.htm"), "");
    fs.writeFileSync(path.join(d, "site", "colle.txt"), "");
  });
  const relais = await lancerRelais(yaide.port);
  const pages = [];
  const dialogues = [];
  const externes = [];
  context.on("page", (p) => pages.push(p));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(relais.origine) && !r.url().startsWith(yaide.origine + "/")) externes.push({ url: r.url(), duCadre: r.frame() !== page.mainFrame() });
  });
  page.on("dialog", (d) => dialogues.push(d.message()));
  try {
    await page.goto(relais.origine + "/");
    await expect(arbre(page)).toBeVisible();
    const jeton = (await page.evaluate(() => fetch("/api/apercu").then((r) => r.json()))).jeton;
    const adresseDirecte = `https://localhost:${yaide.port}/apercu/${jeton}/site/externe.css`;
    const securite =
      "const s = document.getElementById('securite'); const l = [];\n" +
      "const essai = (n, f) => { try { l.push(n + ': ' + f()); } catch { l.push(n + ': refusé'); } };\n" +
      "essai('parent.document', () => (parent.document.querySelector('[role=tree]') ? 'lu' : 'rien'));\n" +
      "essai('document.cookie', () => (document.cookie, 'lu'));\n" +
      "essai('window.open', () => (window.open('about:blank') ? 'ouverte' : 'bloquée'));\n" +
      "const api = (n, u, o) => fetch(u, o).then((r) => l.push(n + ': ' + (r.ok ? 'accepté' : 'refusé')), () => l.push(n + ': refusé'));\n" +
      "api('POST creer', '/api/fichiers/creer?chemin=pirate.txt', { method: 'POST' }).then(() => api('GET fichiers', '/api/fichiers')).then(() => { s.textContent = l.join(' ; '); });\n";
    const index = [
      "<!DOCTYPE html>",
      '<html lang="fr"><head><meta charset="utf-8"><title>Compteur</title>',
      '<link rel="stylesheet" href="style.css">',
      `<link rel="stylesheet" href="${adresseDirecte}">`,
      "<style>h2 { color: rgb(255, 0, 0) } .note { background: rgb(255, 224, 138) }</style>",
      "</head><body>",
      "<h1>Compteur de lignes</h1>",
      "<h2>Sous-titre</h2>",
      '<img id="logo" src="img/logo.png" alt="Logo">',
      '<p class="note">Une note</p>',
      '<p id="externe">Feuille externe</p>',
      '<p>État : <span id="etat"></span></p>',
      '<p id="donnees"></p>',
      '<p id="script"></p>',
      '<p><a href="#bas">Aller en bas</a> <a href="docs/guide.html">Lire le guide</a> <a href="autre.html">Autre page</a> <a href="autre.html" target="_blank">Dans un nouvel onglet</a> <a href="autre.html" target="_top">Tout en haut</a></p>',
      '<form id="f"><label>Courriel <input name="courriel" type="email"></label> <button>S\'inscrire</button></form>',
      '<div style="height: 2000px"></div>',
      '<p id="bas">Fin</p>',
      '<p id="securite"></p>',
      '<script>document.getElementById("script").textContent = "Script de la page";</script>',
      '<script>alert("bonjour")</script>',
      `<script>${securite}</script>`,
      '<script src="app.js"></script>',
      '<script type="module" src="main.js"></script>',
      "</body></html>",
    ];
    fs.writeFileSync(path.join(dossier, "site", "index.html"), index.join("\n") + "\n");
    const ligneH1 = index.findIndex((l) => l.startsWith("<h1>"));
    const urlAvant = page.url();
    const cadre = () => page.locator('iframe[title="Aperçu"]:visible');
    const vue = () => cadre().contentFrame();
    const bouton = page.getByRole("button", { name: "Aperçu", exact: true });
    const hybride = page.getByRole("button", { name: "Mode hybride", exact: true });
    const defilement = () => vue().locator("html").evaluate(() => window.scrollY);
    const lignesCode = () => page.locator(".cm-line:visible");

    await ligne(page, "site").click();
    await expect(ligne(page, "index.html")).toBeVisible();

    // 1. Ouverture : la page et ses fichiers, le focus dans l'éditeur (AC-058-6, 11, 12, 13, 15, 2, 8).
    await ligne(page, "style.css").click();
    await expect(bouton).toHaveCount(0);
    await ligne(page, "page.htm").click();
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toHaveAttribute("aria-pressed", "false");
    await hybride.click();
    await editeur(page, "page.htm").click();
    await page.keyboard.type("<h1>Titre</h1>");
    await page.keyboard.press("Control+s");
    await expect(vue().getByRole("heading", { name: "Titre" })).toBeVisible();
    await ligne(page, "index.html").click();
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".cm-editor:visible")).toHaveCount(0);
    await expect(vue().getByRole("heading", { name: "Compteur de lignes" })).toHaveCSS("color", "rgb(255, 0, 0)");
    await expect(vue().getByRole("heading", { name: "Sous-titre" })).toHaveCSS("color", "rgb(255, 0, 0)");
    await expect(vue().locator(".note")).toHaveCSS("background-color", "rgb(255, 224, 138)");
    await expect(vue().locator("#externe")).toHaveCSS("color", "rgb(0, 128, 0)");
    await expect(vue().locator("#etat")).toHaveText("Prêt");
    await expect(vue().locator("#donnees")).toHaveText("Texte de donnees.json");
    await expect(vue().locator("#script")).toHaveText("Script de la page");
    expect(await vue().locator("#logo").evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
    await expect(cadre()).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(ligne(page, "index.html")).toBeFocused(); // AC-008-10 : le clic laisse le focus sur la ligne
    expect(await cadre().evaluate((f) => f.ownerDocument.activeElement === f)).toBe(false);
    await expect(page.locator("footer")).toContainText("Ln 1, Col 1");
    expect(dialogues).toEqual([]);
    // Largeurs (AC-058-21, AC-058-22) : page seule sur toute la largeur, puis moitié-moitié en mode hybride.
    const zone = page.locator(".zone-code:not([hidden])");
    const largeurs = async () => [(await zone.boundingBox()).width, (await cadre().boundingBox()).width];
    const [zl, cl] = await largeurs();
    expect(Math.abs(zl - cl)).toBeLessThanOrEqual(1);
    await hybride.click();
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await expect(bouton).toHaveAttribute("aria-pressed", "false");
    await expect(hybride).toBeFocused();
    const ed = await page.locator(".cm-editor:visible").boundingBox();
    expect(Math.abs(ed.width - (await cadre().boundingBox()).width)).toBeLessThanOrEqual(1);
    await bouton.click();
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".cm-editor:visible")).toHaveCount(0);
    await bouton.click();
    await expect(cadre()).toHaveCount(0);
    expect((await page.locator(".cm-editor:visible").boundingBox()).width).toBeGreaterThan(zl - 2);
    await hybride.click();
    await expect(cadre()).toBeVisible();
    // Tab, Entrée et Espace (AC-058-26) : depuis l'onglet, vers « Mode hybride » puis « Aperçu ».
    await bouton.click();
    await bouton.click();
    await expect(hybride).toHaveAttribute("aria-pressed", "false");
    await onglet(page, /^index\.html/).focus();
    await page.keyboard.press("Tab");
    await expect(hybride).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(bouton).toBeFocused();
    await hybride.focus();
    await page.keyboard.press("Enter");
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toBeFocused();
    await expect(page.locator(".cm-editor:visible")).toHaveCount(1);
    await expect(cadre()).toBeVisible();
    expect(await hybride.evaluate((b) => {
      const c = getComputedStyle(b);
      return (c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0) || c.boxShadow !== "none";
    })).toBe(true);
    await bouton.focus();
    await page.keyboard.press("Space");
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(bouton).toBeFocused();
    await hybride.click();
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await expect(vue().locator("#etat")).toHaveText("Prêt");

    // 2. Frappe sans Ctrl+S : l'aperçu montre le fichier enregistré.
    // La mise en page se stabilise après le passage en mode hybride : on attend que la page soit défilable.
    await expect.poll(() => vue().locator("html").evaluate((e) => e.scrollHeight - innerHeight)).toBeGreaterThan(100);
    // Deux images d'attente : la page prévient l'éditeur de son défilement à l'image suivant l'événement.
    await vue().locator("body").evaluate(async () => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    const bas = await defilement();
    expect(bas).toBeGreaterThan(100);
    await lignesCode().nth(ligneH1).click();
    await page.keyboard.press("End");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.type(" !");
    await expect(onglet(page, /^index\.html.*non sauvegardé/)).toBeVisible();
    await expect(vue().getByRole("heading", { name: "Compteur de lignes", exact: true })).toBeVisible();

    // 3. Ctrl+S : texte nouveau, même défilement, focus dans l'éditeur (AC-058-1, AC-058-9).
    await page.keyboard.press("Control+s");
    await expect(vue().getByRole("heading", { name: "Compteur de lignes !" })).toBeAttached();
    await expect.poll(async () => Math.abs((await defilement()) - bas) <= 1).toBe(true);
    await expect(editeur(page, "index.html")).toBeFocused();
    expect(await cadre().evaluate((f) => f.ownerDocument.activeElement === f)).toBe(false);

    // 4. Formulaire.
    await vue().getByLabel("Courriel").fill("marie@exemple.org");
    await vue().getByRole("button", { name: "S'inscrire" }).click();
    await expect(vue().locator("#etat")).toHaveText("Envoyé");

    // 5. Liens (AC-058-5).
    await vue().locator("body").evaluate(() => window.scrollTo(0, 0));
    await vue().getByRole("link", { name: "Aller en bas" }).click();
    await expect.poll(defilement).toBeGreaterThan(100);
    await vue().getByRole("link", { name: "Dans un nouvel onglet" }).click();
    await vue().getByRole("link", { name: "Tout en haut" }).click();
    await vue().getByRole("link", { name: "Lire le guide" }).click();
    await expect(vue().getByRole("heading", { name: "Guide" })).toHaveCSS("color", "rgb(255, 0, 0)");
    await expect(onglet(page, /^index\.html/)).toHaveAttribute("aria-selected", "true");
    expect(pages).toHaveLength(0);
    expect(page.url()).toBe(urlAvant);

    // 6. Deux clics sur « Mode hybride » : la page de l'onglet (AC-058-19).
    await hybride.click();
    await expect(cadre()).toHaveCount(0);
    await hybride.click();
    await expect(vue().getByRole("heading", { name: "Compteur de lignes !" })).toBeVisible();
    await expect(vue().locator("#etat")).toHaveText("Prêt");

    // 7. Autre onglet : style.css passé au bleu (AC-058-14).
    await onglet(page, /^style\.css/).click();
    await expect(bouton).toHaveCount(0);
    await editeur(page, "style.css").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("h1 { color: rgb(0, 0, 255) }");
    await page.keyboard.press("Control+s");
    await expect(onglet(page, /^style\.css/)).not.toHaveAccessibleName(/non sauvegardé/);
    await onglet(page, /^index\.html/).click();
    await expect(vue().getByRole("heading", { name: "Compteur de lignes !" })).toHaveCSS("color", "rgb(0, 0, 255)");

    // Page sans style, dans les deux thèmes (AC-058-8).
    await vue().getByRole("link", { name: "Autre page" }).click();
    const texte = vue().getByText("Sans style");
    await expect(texte).toHaveCSS("color", "rgb(0, 0, 0)");
    await expect(cadre()).toHaveCSS("background-color", "rgb(255, 255, 255)");
    const style = () => texte.evaluate((e) => JSON.stringify(getComputedStyle(e)));
    const avant = await style();
    await page.getByRole("button", { name: "Thème clair", exact: true }).click();
    await expect(page.getByRole("button", { name: "Thème clair", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(texte).toHaveCSS("color", "rgb(0, 0, 0)");
    await expect(cadre()).toHaveCSS("background-color", "rgb(255, 255, 255)");
    expect(await style()).toBe(avant);
    await hybride.click();
    await hybride.click();
    await expect(vue().locator("#etat")).toHaveText("Prêt");

    // Sécurité de la page dans le cadre (AC-058-16).
    const refus = "parent.document: refusé ; document.cookie: refusé ; window.open: bloquée ; POST creer: refusé ; GET fichiers: refusé";
    await expect(vue().locator("#securite")).toHaveText(refus);
    expect(fs.existsSync(path.join(dossier, "pirate.txt"))).toBe(false);
    // La même page ouverte seule, dans le même contexte (session valide).
    const seule = await context.newPage();
    await seule.goto(`${relais.origine}/apercu/${jeton}/site/index.html`);
    await expect(seule.locator("#securite")).toHaveText(refus.replace("parent.document: refusé", "parent.document: rien"));
    expect(fs.existsSync(path.join(dossier, "pirate.txt"))).toBe(false);
    await seule.close();
    pages.splice(pages.indexOf(seule), 1);
    // AC-029-3 : la seule requête hors de Yaide est la feuille liée par la page, émise par le cadre.
    expect([...new Set(externes.map((r) => r.url))]).toEqual([adresseDirecte]);
    expect(externes.every((r) => r.duCadre)).toBe(true);
    expect(dialogues).toEqual([]);

    // 8 (coupure : la page reste, le texte écrit au retour, AC-058-1) retiré : web/src/ui/apercu-html.test.js REQ058_AC1_recharge_apres_sauvegarde_pas_pendant_la_frappe_ni_la_coupure, web/src/vues/editeur.test.js REQ058_AC1_AC14_sauvegarde_recharge_les_apercus_html_de_la_page ; l'alerte « sera sauvegardé au retour » : e2e/coupure.spec.js REQ015_AC3_AC5_AC7_ctrl_s_pendant_la_coupure_est_execute_au_retour.
    // 2. Copie de l'aperçu HTML avec son style (AC-102-9), Chromium seul : presse-papiers réel.
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      fs.writeFileSync(path.join(dossier, "site", "autre.html"), "<style>p{color:rgb(200,0,0)}</style><p><b>gras</b> et <i>penché</i></p>\n");
      await ligne(page, "autre.html").click();
      const paragraphe = vue().locator("p", { hasText: "penché" });
      await expect(paragraphe).toHaveText("gras et penché");
      await paragraphe.click({ clickCount: 3 });
      await page.keyboard.press("Control+c");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("gras et penché");
      const html = await page.evaluate(async () => {
        const item = (await navigator.clipboard.read()).find((x) => x.types.includes("text/html"));
        return item ? await (await item.getType("text/html")).text() : null;
      });
      expect(html).not.toBeNull();
      for (const attendu of ["<b", "<i", "gras", "penché", "rgb(200, 0, 0)"]) expect(html).toContain(attendu);
      // Coller dans l'éditeur : texte seul (AC-102-11).
      await ouvrirPourEcrire(page, "colle.txt");
      await editeur(page, "colle.txt").click();
      await page.keyboard.press("Control+v");
      await expect(editeur(page, "colle.txt")).toHaveText("gras et penché");
    }
    expect(dialogues).toEqual([]);
    expect(pages).toHaveLength(0);
  } finally {
    relais.fermer();
  }
});

test("REQ014_REQ014_AC1_AC2_AC3_AC4_AC6_REQ009_AC2_AC8_REQ010_AC3_groupe_dialogue_de_fermeture_renommer_et_creer", async ({ page }) => {
  const dossier = await ouvrir(page);
  await test.step("REQ014_sauvegarder_dans_le_dialogue_pendant_une_ecriture_en_cours_n_perd_aucun_texte", async () => {
    let liberer;
    const retenu = new Promise((r) => (liberer = r));
    let retenues = 0;
    await page.route("**/api/fichier?*", async (route) => {
      if (route.request().method() === "PUT" && retenues++ === 0) await retenu;
      await route.continue();
    });
    await ouvrirPourEcrire(page, "a.txt");
    await expect(editeur(page, "a.txt")).toBeFocused();
    await taper(page, "a.txt", "b");
    await page.keyboard.press("Control+s"); // écriture de « ab », retenue
    await expect.poll(() => retenues).toBe(1);
    await page.keyboard.type("c");
    await page.getByRole("button", { name: "Fermer a.txt" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sauvegarder" }).click();
    await page.waitForTimeout(300); // le dialogue doit rester : l'écriture en cours n'est pas finie
    await expect(page.getByRole("dialog")).toBeVisible();
    liberer();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(onglet(page, /a\.txt/)).toHaveCount(0);
    expect(fs.readFileSync(path.join(dossier, "a.txt"), "utf8")).toBe("abc");
  });
  await test.step("REQ014_AC1_et_AC2_et_AC6_fermer_un_onglet_modifie_puis_sauvegarder", async () => {
    await ouvrirMain(page);
    await taper(page, "main.rs", "// fin");
    await page.getByRole("button", { name: "Fermer main.rs" }).click();
    const dlg = page.getByRole("dialog", { name: "Sauvegarder main.rs ?" });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("Ce fichier a des modifications non sauvegardées.");
    await expect(dlg.getByRole("button")).toHaveText(["Annuler", "Abandonner", "Sauvegarder"]);
    await expect(dlg.getByRole("button", { name: "Sauvegarder" })).toBeFocused();
    await dlg.getByRole("button", { name: "Sauvegarder" }).click();
    await expect(onglet(page, /main\.rs/)).toHaveCount(0);
    expect(fs.readFileSync(path.join(dossier, "src", "main.rs"), "utf8")).toContain("// fin");
  });
  await test.step("REQ014_AC4_et_AC6_annuler_ou_echap_garde_l_onglet_et_son_texte", async () => {
    await fermerTout(page);
    await ouvrirMain(page);
    await taper(page, "main.rs", "// garde");
    await page.getByRole("button", { name: "Fermer main.rs" }).click();
    await page.getByRole("button", { name: "Annuler" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(onglet(page, /non sauvegardé/)).toBeVisible();
    await onglet(page, /non sauvegardé/).focus();
    await page.keyboard.press("Delete");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".cm-content:visible")).toContainText("// garde");
  });
  await test.step("REQ009_AC2_et_REQ010_AC3_onglet_renomme_puis_ferme_a_la_suppression", async () => {
    await fermerTout(page);
    await ligne(page, "a.txt").click();
    await expect(onglet(page, "a.txt")).toBeVisible();
    await ligne(page, "a.txt").focus();
    await page.keyboard.press("F2");
    await page.getByLabel("Nouveau chemin").fill("b.txt");
    await page.keyboard.press("Enter");
    await expect(onglet(page, "b.txt")).toBeVisible();
    await expect(onglet(page, "a.txt")).toHaveCount(0);
    await expect(editeur(page, "b.txt")).toBeVisible();
    await ligne(page, "b.txt").focus();
    await page.keyboard.press("Delete");
    await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
    await expect(onglet(page, "b.txt")).toHaveCount(0);
    await expect(page.getByText("Aucun fichier ouvert.")).toBeVisible();
  });
  await test.step("REQ009_AC8_un_fichier_cree_depuis_le_panneau_s_ouvre_dans_un_onglet", async () => {
    await fermerTout(page);
    await page.getByRole("button", { name: "Nouveau fichier" }).click();
    await page.getByLabel("Chemin").fill("neuf.txt");
    await page.keyboard.press("Enter");
    await expect(onglet(page, "neuf.txt")).toHaveAttribute("aria-selected", "true");
    await expect(editeur(page, "neuf.txt")).toBeFocused();
  });
  await test.step("REQ014_AC3_abandonner_ne_touche_pas_au_disque_et_le_texte_n_est_pas_restaure", async () => {
    await fermerTout(page);
    const avant = fs.readFileSync(path.join(dossier, "src", "main.rs"), "utf8");
    await ouvrirMain(page);
    await taper(page, "main.rs", "// perdu");
    await page.getByRole("button", { name: "Fermer main.rs" }).click();
    await page.getByRole("button", { name: "Abandonner" }).click();
    await expect(onglet(page, /main\.rs/)).toHaveCount(0);
    expect(fs.readFileSync(path.join(dossier, "src", "main.rs"), "utf8")).toBe(avant);
    await expect.poll(async () => (await gardes(page)).length).toBe(0);
    await page.reload();
    await expect(page.getByText("Aucun fichier ouvert.")).toBeVisible();
    await ligne(page, "src").click();
    await ligne(page, "main.rs").click();
    await expect(page.locator(".cm-content:visible")).toContainText("println");
    await expect(page.locator(".cm-content:visible")).not.toContainText("// perdu");
  });
});

test("REQ018_AC1_REQ018_les_onglets_et_l_onglet_actif_reviennent_apres_rechargement_puis_un_fichier_disparu_n_est_pas_rouvert", async ({ page }) => {
  const dossier = await ouvrir(page);
  await ouvrirMain(page);
  await ligne(page, "README.md").click();
  await ligne(page, "a.txt").click();
  await onglet(page, "README.md").click();
  await taper(page, "README.md", "garde moi");
  await expect.poll(async () => (await gardes(page)).find((o) => o.chemin === "README.md")?.texte).toContain("garde moi");
  await page.reload();
  await expect(onglet(page, /^README\.md.*non sauvegardé/)).toHaveAttribute("aria-selected", "true");
  await expect(onglet(page, "main.rs")).toBeVisible();
  await expect(onglet(page, "a.txt")).toBeVisible();
  await expect(page.locator(".cm-content:visible")).toContainText("garde moi");
  await test.step("REQ018_un_fichier_disparu_n_est_pas_rouvert", async () => {
    await fermerTout(page);
    await ligne(page, "a.txt").click();
    await expect(onglet(page, "a.txt")).toHaveAttribute("aria-selected", "true");
    await ligne(page, "README.md").click();
    await expect.poll(async () => (await gardes(page)).map((o) => o.chemin)).toEqual(["a.txt", "README.md"]);
    fs.rmSync(path.join(dossier, "a.txt"));
    await page.reload();
    await expect(onglet(page, "README.md")).toBeVisible();
    await expect(onglet(page, "a.txt")).toHaveCount(0);
  });
});

test("REQ008_AC7_AC8_REQ031_AC1_groupe_lectures_tardives_et_icone_de_fermeture", async ({ page }) => {
  await ouvrir(page);
  await test.step("REQ008_AC7_une_lecture_tardive_ne_reprend_ni_l_onglet_actif_ni_le_focus", async () => {
    await ligne(page, "README.md").click();
    await expect(onglet(page, "README.md")).toHaveAttribute("aria-selected", "true");
    const liberer = await retarder(page, "a.txt");
    await ligne(page, "a.txt").click();
    await onglet(page, "README.md").click();
    liberer();
    await expect(onglet(page, "a.txt")).toBeVisible();
    await expect(editeur(page, "README.md")).toBeFocused();
    await expect(page.locator(".cm-content:visible")).toHaveCount(1);
    await taper(page, "README.md", "bien ici");
    await expect(onglet(page, /^README\.md/)).toHaveAttribute("aria-selected", "true");
    await expect(editeur(page, "README.md")).toContainText("bien ici");
    await onglet(page, "a.txt").click();
    await expect(page.locator(".cm-content:visible")).toHaveText("a");
  });
  await test.step("REQ008_AC8_le_dernier_geste_l_emporte_sur_une_lecture_precedente", async () => {
    await fermerTout(page);
    await ligne(page, "x.zzz").click();
    await expect(onglet(page, "x.zzz")).toHaveAttribute("aria-selected", "true");
    const liberer = await retarder(page, "README.md");
    await ligne(page, "README.md").click();
    await ligne(page, "a.txt").click();
    await expect(onglet(page, "a.txt")).toHaveAttribute("aria-selected", "true");
    await expect(ligne(page, "a.txt")).toBeFocused(); // AC-008-8 : le focus reste sur la ligne du dernier clic
    liberer();
    await expect(onglet(page, "README.md")).toBeVisible();
    await expect(onglet(page, "a.txt")).toHaveAttribute("aria-selected", "true");
    await expect(ligne(page, "a.txt")).toBeFocused();
  });
  await test.step("REQ031_AC1_fermer_un_onglet_de_texte_par_une_icone_sans_title", async () => {
    await fermerTout(page);
    await ouvrirMain(page);
    const fermer = page.getByRole("button", { name: "Fermer main.rs" });
    await expect(fermer).toBeVisible();
    await expect(fermer).toHaveText("");
    await expect(fermer).not.toHaveAttribute("title", /.*/);
    await expect(onglet(page, /^main\.rs/)).toHaveAttribute("title", "src/main.rs");
  });
});

test("V002_chargement_pendant_la_lecture_et_pendant_la_restauration_jamais_aucun_fichier_ouvert", async ({ page }) => {
  await ouvrir(page);
  // La route retient la réponse tant que le test n'a pas vu « Chargement… ».
  let liberer = () => {};
  let retenue = Promise.resolve();
  const retenir = () => (retenue = new Promise((r) => (liberer = r)));
  // Les réglages d'interface et de couleurs sont lus avant la vue : seule la lecture des fichiers ouverts est retenue.
  await page.route("**/api/fichier?*", async (route) => {
    const u = route.request().url();
    if (u.includes("interface.json") || u.includes("markdown.json")) return route.continue();
    await retenue;
    await route.continue();
  });
  retenir();
  await ligne(page, "a.txt").click();
  await expect(page.getByText("Chargement…").last()).toBeVisible();
  await expect(page.getByText("Aucun fichier ouvert.")).toHaveCount(0);
  liberer();
  await expect(onglet(page, "a.txt")).toBeVisible();
  await expect(page.getByText("Chargement…")).toHaveCount(0);
  // Un onglet est déjà actif : le chargement d'un second fichier s'affiche quand même.
  retenir();
  await ligne(page, "README.md").click();
  await expect(page.getByText("Chargement…").last()).toBeVisible();
  liberer();
  await expect(onglet(page, "README.md")).toBeVisible();
  await expect(page.getByText("Chargement…")).toHaveCount(0);
  await expect.poll(async () => (await gardes(page)).length).toBe(2);
  retenir();
  await page.reload();
  await expect(page.getByText("Chargement…").last()).toBeVisible();
  await expect(page.getByText("Aucun fichier ouvert.")).toHaveCount(0);
  liberer();
  await expect(onglet(page, "a.txt")).toBeVisible();
});

test("REQ031_AC3_le_bundle_de_production_garde_les_notices_Lucide_et_Feather", () => {
  const bundle = fs.readFileSync("web/dist/main.js", "utf8");
  expect(bundle).toContain("ISC License");
  expect(bundle).toContain("Copyright (c) 2026 Lucide Icons and Contributors");
  expect(bundle).toContain("The MIT License (MIT)");
  expect(bundle).toContain("Copyright (c) 2013-present Cole Bemis");
});


test("REQ061_parcours_P024_fermer_des_onglets_d_un_coup", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "DEC-037 : Chromium seul");
  await ouvrir(page, (d) => fs.appendFileSync(path.join(d, "README.md"), "\nmodifié sur le disque\n"), true);
  const ong = (nom) => page.getByRole("tab", { name: new RegExp(`^${nom.replace(".", "\\.")}(,|$)`) });
  await ouvrirMain(page);
  await taper(page, "main.rs", "X");
  await ligne(page, "README.md").click();
  await ligne(page, "a.txt").click();
  await taper(page, "a.txt", "Y");
  // L'onglet de diff de README.md (modifié sur le disque) est ouvert depuis le panneau Git.
  await page.getByRole("tab", { name: "Git", exact: true }).click();
  await page.getByRole("listbox", { name: "Changements" }).getByRole("option").filter({ hasText: "README.md" }).click();
  await expect(page.getByRole("tab", { name: "README.md (diff)" })).toBeVisible();
  const nbShells = await page.getByRole("tab", { name: /shell/i }).count();
  const menu = page.getByRole("menu", { name: "Actions sur README.md" });
  // 1. Clic droit : le menu du navigateur ne s'ouvre pas, le menu de Yaide est au pointeur.
  const cible = await ong("README.md").boundingBox();
  await page.evaluate(() => {
    window.__prevenu = null;
    document.addEventListener("contextmenu", (e) => (window.__prevenu = e.defaultPrevented), { once: true });
  });
  await ong("README.md").click({ button: "right", position: { x: 20, y: 10 } });
  await expect(menu).toBeVisible();
  expect(await page.evaluate(() => window.__prevenu)).toBe(true);
  await expect(ong("README.md")).toHaveAttribute("aria-selected", "true");
  await expect(menu.getByRole("menuitem")).toHaveText(["Renommer l'onglet…", "Fermer les autres onglets", "Fermer tous les onglets"]);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  const m1 = await menu.boundingBox();
  expect(Math.abs(m1.x - (cible.x + 20))).toBeLessThanOrEqual(2);
  expect(Math.abs(m1.y - (cible.y + 10))).toBeLessThanOrEqual(2);
  // 2. Échap : le menu se ferme, le focus revient à l'onglet.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(ong("README.md")).toBeFocused();
  // 3. Maj+F10 : le menu s'ouvre sous l'onglet ; Bas, Entrée sur « Fermer tous les onglets ».
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  const o = await ong("README.md").boundingBox();
  const m2 = await menu.boundingBox();
  expect(Math.abs(m2.y - (o.y + o.height + 4))).toBeLessThanOrEqual(2);
  expect(Math.abs(m2.x - o.x)).toBeLessThanOrEqual(2);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const dlgMain = page.getByRole("dialog", { name: "Sauvegarder main.rs ?" });
  await expect(dlgMain).toBeVisible();
  await expect(ong("main.rs")).toHaveAttribute("aria-selected", "true");
  await expect(dlgMain.getByRole("button", { name: "Sauvegarder" })).toBeFocused();
  // 4. Échap : la série s'arrête.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(ong("README.md")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "README.md (diff)" })).toHaveCount(0);
  await expect(ong("a.txt")).toBeVisible();
  await expect(ong("main.rs")).toHaveAttribute("aria-selected", "true");
  await expect(editeur(page, "main.rs")).toBeFocused();
  // 5 et 6 (Fermer les autres onglets, Abandonner, Sauvegarder, un seul onglet, « Aucun fichier ouvert. ») : AC-061-2 à AC-061-7 et AC-061-12, editeur.test.js ; l'écriture et l'abandon : REQ014, ci-dessus.
  expect(await page.getByRole("tab", { name: /shell/i }).count()).toBe(nbShells);
});

test("REQ062_parcours_P025_P026", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "DEC-037 : Chromium seul");
  await page.clock.install();
  const readme = [
    "# projet", "", "Un outil en ligne de commande pour saluer, avec une longue phrase qui passe à la ligne dans l'éditeur quand il est mis en forme, sous un seul numéro.",
    "Voir la [documentation](https://exemple.org/doc) avant de commencer.", "", "```rust", "fn main() {}", "```", "", "## Lancer", "", "`projet` salue.", "",
    "## Options", "", "> Les options sont facultatives.", "", "", "- `--fort` : salue en ~~majuscules~~ capitales.", "- `--bas` : salue bas.", "", "---", "",
    "| a | b |", "|---|---|", "| 1 | 2 |", "", "![Capture](docs/capture.png)", "",
  ].join("\n");
  const dossier = await ouvrir(page, (d) => fs.writeFileSync(path.join(d, "README.md"), readme));
  const relais = await lancerRelais(yaide.port);
  try {
    await page.goto(relais.origine + "/");
    await expect(arbre(page)).toBeVisible();
    const requetes = [];
    page.on("request", (r) => requetes.push(r.url()));
    const lignes = page.locator(".cm-content:visible .cm-line");
    const hybride = page.getByRole("button", { name: "Mode hybride", exact: true });
    const apercu = page.getByRole("button", { name: "Aperçu", exact: true });

    // P-025
    await ligne(page, "README.md").click();
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await hybride.click();
    await expect(hybride).toHaveAttribute("aria-pressed", "false");
    await hybride.click();
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toBeFocused();
    // Un seul contrôle du contour (AC-012-5) : le bouton pressé a un fond ou un contour que l'autre n'a pas.
    expect(await hybride.evaluate((b) => getComputedStyle(b).borderTopWidth + getComputedStyle(b).boxShadow)).not.toBe(await apercu.evaluate((b) => getComputedStyle(b).borderTopWidth + getComputedStyle(b).boxShadow));
    await expect(lignes.nth(0)).toHaveText("# projet");
    await lignes.nth(18).click({ position: { x: 600, y: 5 } });
    await expect(lignes.nth(18)).toHaveText("- `--fort` : salue en ~~majuscules~~ capitales.");
    await expect(lignes.nth(0)).toHaveText("projet");
    await expect(page.locator("footer")).toContainText("Ln 19, Col 48");
    // Tableau rendu et clôtures vides (REQ-063), curseur ailleurs.
    await expect(lignes.nth(5)).toHaveText("");
    await expect(lignes.nth(7)).toHaveText("");
    await expect(page.locator(".cm-hy-tableau:visible table th")).toHaveText(["a", "b"]);
    const avant = requetes.length;
    await lignes.nth(3).locator(".cm-hy-lien").click();
    await expect(lignes.nth(3)).toHaveText("Voir la [documentation](https://exemple.org/doc) avant de commencer.");
    expect(requetes.length).toBe(avant);
    await apercu.click();
    await lignes.nth(18).click({ position: { x: 20, y: 5 } });
    await page.keyboard.press("End");
    await page.keyboard.type(" et vite");
    const zoneApercu = page.getByRole("region", { name: "Aperçu" });
    await expect(zoneApercu).toContainText("capitales. et vite");
    await expect(lignes.nth(18)).toContainText("capitales. et vite");
    await ligne(page, "src").click();
    await ligne(page, "main.rs").click();
    await expect(hybride).toHaveCount(0);
    await expect(apercu).toHaveCount(0);
    await gardeContientHybride(page);
    await page.reload();
    await onglet(page, /^README\.md/).click();
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await expect(apercu).toHaveAttribute("aria-pressed", "true");
    await expect(lignes.nth(0)).toHaveClass(/cm-hy-titre1/);
    await expect(lignes.nth(9)).toHaveText("Lancer");

    // P-026
    await page.getByRole("button", { name: "Nouveau fichier" }).click();
    await page.getByLabel("Chemin").fill("notes.md");
    await page.keyboard.press("Enter");
    await expect(editeur(page, "notes.md")).toBeFocused();
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    relais.couper();
    await avancer(page, () => expect(page.getByRole("alert").filter({ hasText: "Connexion perdue. Modifications gardées." })).toBeVisible({ timeout: 300 }));
    await editeur(page, "notes.md").click();
    await page.keyboard.type("## À faire");
    await page.keyboard.press("Enter");
    await expect(lignes.nth(0)).toHaveText("À faire");
    await page.keyboard.type("- **relire le README");
    await page.keyboard.press("Enter");
    await expect(lignes.nth(1)).toHaveText("•**relire le README");
    await expect(lignes.nth(1).locator(".cm-hy-gras")).toHaveCount(0);
    await page.keyboard.press("Control+s");
    await expect(page.getByRole("alert").filter({ hasText: "notes.md sera sauvegardé au retour." })).toBeVisible();
    relais.retablir();
    await avancer(page, () => expect(page.getByRole("alert").filter({ hasText: "Connexion perdue" })).toHaveCount(0, { timeout: 300 }));
    await expect.poll(() => fs.existsSync(path.join(dossier, "notes.md"))).toBe(true);
    await expect.poll(() => fs.readFileSync(path.join(dossier, "notes.md"), "utf8")).toBe("## À faire\n- **relire le README\n- "); // « - » : la puce continuée par l'éditeur, texte source inchangé
  } finally {
    relais.fermer();
  }
});
test("REQ063_parcours_P027_REQ153_AC1_AC2_AC3_AC5_AC6_AC9_AC10_AC11_AC12_AC13_P113", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "DEC-037 : Chromium seul");
  await page.clock.install();
  const lignesSource = [
    "# projet", "", "Un outil en ligne de commande pour saluer.", "", "## Lancer", "", "Exemple :",
    "```rust", "fn main() {", "    println!(\"salut\");", "}", "```", "", "## Options", "",
    "> Les options sont facultatives.", "", "- `--nom` : le nom.", "- `--fort` : en capitales.", "", "---", "",
    "| Option   | Défaut | Effet                        |",
    "| -------- | ------ | ---------------------------- |",
    "| `--nom`  | aucun  | Salue ce nom.                |",
    "| `--fort` | non    | Salue en **capitales**.      |",
    "| `--aide` | -      | Affiche l'[aide](https://exemple.org/aide). |",
    "", "![Capture](docs/capture.png)",
  ];
  const source = lignesSource.join("\n") + "\n";
  const attendu = source.replace("| non    |", "| oui    |");
  const dossier = await ouvrir(page, (d) => {
    fs.writeFileSync(path.join(d, "README.md"), source);
    fs.mkdirSync(path.join(d, "docs"));
    fs.writeFileSync(path.join(d, "docs", "etapes.md"), "# Étapes\n\n| Étape |\n| ----- |\n| Lire |\n| Lancer |\n");
  });
  const relais = await lancerRelais(yaide.port);
  try {
    await page.goto(relais.origine + "/");
    await expect(arbre(page)).toBeVisible();
    const requetes = [];
    page.on("request", (r) => /\/polices\//.test(r.url()) || requetes.push(r.url()));
    page.on("popup", () => requetes.push("popup"));
    const rienOuvert = () => expect(requetes.filter((u) => u === "popup" || u.includes("exemple.org"))).toEqual([]);
    const lignes = page.locator(".cm-content:visible .cm-line");
    const tableau = page.locator(".cm-hy-tableau:visible");
    const pied = page.locator("footer");
    const contenu = () => page.locator(".zone-code:visible").first().evaluate((e) => e.contenu());
    const saisie = page.locator(".cm-hy-tableau:visible .ya-cellule-saisie");
    const editeurFocus = () => page.evaluate(() => document.activeElement?.classList.contains("cm-content"));
    await ligne(page, "README.md").click();
    await expect(page.getByRole("button", { name: "Mode hybride", exact: true })).toHaveAttribute("aria-pressed", "true");
    // Étape 1 : clôtures vides, tableau rendu à la place des lignes 23 à 27.
    await expect(lignes.nth(0)).toHaveText("# projet");
    await expect(lignes.nth(7)).toHaveText("");
    await expect(lignes.nth(11)).toHaveText("");
    await expect(tableau.locator("tr")).toHaveCount(4);
    await expect(tableau.locator("th")).toHaveText(["Option", "Défaut", "Effet"]);
    await expect(tableau.locator("strong")).toHaveText("capitales");
    await expect(pied).toContainText("Ln 1, Col 1");
    // Étape 2 : clic juste après « non » (AC-153-1) : saisie, le tableau reste rendu, le curseur de l'éditeur n'a pas bougé.
    requetes.length = 0;
    const cellule = tableau.getByRole("cell", { name: "non", exact: true });
    const boite = await cellule.boundingBox();
    const hautAvant = (await tableau.boundingBox()).y;
    await page.mouse.click(boite.x + 2 * boite.width / 3 + 6, boite.y + boite.height / 2);
    await expect(saisie).toHaveText("non");
    await expect(saisie).toBeFocused();
    expect(await saisie.evaluate(() => { const s = document.getSelection(); return [s.anchorOffset, s.isCollapsed]; })).toEqual([3, true]);
    await expect(tableau).toHaveCount(1);
    expect(await tableau.evaluate((e) => /\||---/.test(e.textContent))).toBe(false);
    expect(Math.abs((await tableau.boundingBox()).y - hautAvant)).toBeLessThanOrEqual(1);
    await expect(lignes.nth(0)).toHaveText("# projet");
    await expect(pied).toContainText("Ln 1, Col 1");
    await rienOuvert();
    // Étape 3 : coupure, Retour arrière trois fois, « oui », Entrée (AC-153-2) ; le fichier du disque n'a pas changé.
    relais.couper();
    await avancer(page, () => expect(page.getByRole("alert").filter({ hasText: "Connexion perdue. Modifications gardées." })).toBeVisible({ timeout: 300 }));
    for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
    await page.keyboard.type("oui");
    await page.keyboard.press("Enter");
    await expect(saisie).toHaveCount(0);
    await expect(tableau.getByRole("cell", { name: "oui", exact: true })).toBeVisible();
    await expect(onglet(page, /^README\.md.*non sauvegardé/)).toBeVisible();
    expect(await contenu()).toBe(attendu);
    expect(fs.readFileSync(path.join(dossier, "README.md"), "utf8")).toBe(source);
    // Étape 4 : cellule avec marques (AC-153-3), puis Échap : le texte d'avant revient, le document est intact (AC-153-5).
    await tableau.getByRole("cell", { name: "Salue en capitales.", exact: true }).click();
    await expect(saisie).toHaveText("Salue en **capitales**.");
    await expect(tableau.locator("strong")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(saisie).toHaveCount(0);
    await expect(tableau.locator("strong")).toHaveText("capitales");
    expect(await contenu()).toBe(attendu);
    // Étape 5 : clôtures au clic sur « main », puis de nouveau vides.
    await lignes.nth(8).getByText("main", { exact: true }).click();
    await expect(lignes.nth(7)).toHaveText("```rust");
    await expect(lignes.nth(11)).toHaveText("```");
    await expect(tableau).toBeVisible();
    await lignes.nth(0).click();
    await expect(lignes.nth(7)).toHaveText("");
    await expect(lignes.nth(11)).toHaveText("");
    // Étape 6 : clic sur « aide » (AC-153-13), rien ne s'ouvre ; Échap ; Bas depuis la ligne 22 montre le tableau en texte.
    requetes.length = 0;
    await tableau.locator("a", { hasText: /^aide$/ }).click();
    await expect(saisie).toHaveText("Affiche l'[aide](https://exemple.org/aide).");
    await expect(tableau).toHaveCount(1);
    await rienOuvert();
    await page.keyboard.press("Escape");
    await expect(saisie).toHaveCount(0);
    await lignes.nth(21).click();
    await page.keyboard.press("ArrowDown");
    await expect(pied).toContainText("Ln 23");
    await expect(tableau).toHaveCount(0);
    await expect(lignes.nth(22)).toHaveText(lignesSource[22]);
    await expect(lignes.nth(26)).toContainText("--aide");
    await expect(lignes.nth(22)).toHaveClass(/cm-hy-mono/);
    await lignes.nth(0).click();
    await page.keyboard.press("Control+Home");
    await expect(tableau.locator("tr")).toHaveCount(4);
    // Étape 7 : aperçu ensemble, mêmes cellules rendues, puis Ctrl+S au retour (AC-153-2).
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const zoneApercu = page.getByRole("region", { name: "Aperçu" });
    await expect(zoneApercu.getByRole("cell", { name: "oui", exact: true })).toBeVisible();
    await expect(tableau.getByRole("cell", { name: "oui", exact: true })).toBeVisible();
    const grasEditeur = await tableau.locator("th").first().evaluate((e) => getComputedStyle(e).fontWeight);
    expect(await zoneApercu.locator("th").first().evaluate((e) => getComputedStyle(e).fontWeight)).toBe(grasEditeur);
    relais.retablir();
    await avancer(page, () => expect(page.getByRole("alert").filter({ hasText: "Connexion perdue" })).toHaveCount(0, { timeout: 300 }));
    await page.keyboard.press("Control+s");
    await expect.poll(() => fs.readFileSync(path.join(dossier, "README.md"), "utf8")).toBe(attendu);

    // P-113, étape 1 : survol de la bordure entre `--fort` et `--aide` (AC-153-9).
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    await expect(zoneApercu).toHaveCount(0);
    await expect(onglet(page, /^README\.md.*non sauvegardé/)).toHaveCount(0);
    const rang = (i) => tableau.locator("tbody tr").nth(i);
    const bas = await rang(1).locator("td").nth(2).boundingBox();
    const haut = await rang(2).locator("td").nth(2).boundingBox();
    const by = (bas.y + bas.height + haut.y) / 2;
    await page.mouse.move(bas.x + 20, by - 40);
    await page.mouse.move(bas.x + 20, by, { steps: 4 });
    const inserer = tableau.getByRole("button", { name: "Insérer une ligne" });
    await expect(inserer).toBeVisible();
    const ib = await inserer.boundingBox();
    expect(Math.abs(ib.y + ib.height / 2 - by)).toBeLessThanOrEqual(3);
    await expect(tableau.locator(".ya-tableau-filet-h")).toHaveCount(1);
    await avancer(page, () => expect(page.getByRole("tooltip")).toHaveText("Insérer une ligne", { timeout: 300 }));
    // Étape 2 : clic, rangée vide entre `--fort` et `--aide`, première cellule en saisie.
    await expect(page.locator(".cm-lineNumbers .cm-gutterElement").filter({ hasText: /^28$/ })).toHaveCount(1);
    await expect(page.locator(".cm-lineNumbers .cm-gutterElement").filter({ hasText: /^31$/ })).toHaveCount(0);
    await inserer.click();
    await expect(tableau.locator("tr")).toHaveCount(5);
    await expect(saisie).toHaveCount(1);
    await expect(saisie).toBeFocused();
    await expect(saisie).toHaveText("");
    await expect(rang(2).locator(".ya-cellule-saisie")).toHaveCount(1);
    await expect(page.locator(".cm-lineNumbers .cm-gutterElement").filter({ hasText: /^28$/ })).toHaveCount(0);
    await expect(page.locator(".cm-lineNumbers .cm-gutterElement").filter({ hasText: /^31$/ })).toHaveCount(1);
    await expect(onglet(page, /^README\.md.*non sauvegardé/)).toBeVisible();
    // Étape 3 : Tab valide et passe à la cellule suivante ; Entrée valide la dernière (AC-153-6).
    await page.keyboard.type("`--court`");
    await page.keyboard.press("Tab");
    await expect(saisie).toHaveCount(1);
    await page.keyboard.type("non");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Salue en un mot.");
    await page.keyboard.press("Enter");
    await expect(saisie).toHaveCount(0);
    await expect(rang(2).locator("code")).toHaveText("--court");
    await expect(rang(2).locator("td")).toHaveText(["--court", "non", "Salue en un mot."]);
    const apresSaisies = await contenu();
    expect(apresSaisies.split("\n").filter((l) => l.includes("`--court`") && l.includes("Salue en un mot.")).length).toBe(1);
    // Étape 4 : pointeur sur l'en-tête « Défaut », puis sur le disque (AC-153-10) ; colonne encadrée.
    const tete = await tableau.locator("th").nth(1).boundingBox();
    await page.mouse.move(tete.x + tete.width / 2, tete.y + tete.height / 2, { steps: 4 });
    const supprimer = tableau.getByRole("button", { name: "Supprimer la colonne" });
    await expect(supprimer).toBeVisible();
    await supprimer.hover();
    await expect(tableau.locator(".ya-tableau-cadre")).toHaveCount(1);
    const cadre = await tableau.locator(".ya-tableau-cadre").boundingBox();
    expect(Math.abs(cadre.x - tete.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(cadre.width - tete.width)).toBeLessThanOrEqual(3);
    await avancer(page, () => expect(page.getByRole("tooltip")).toHaveText("Supprimer la colonne", { timeout: 300 }));
    // Étape 5 : clic, la colonne disparaît ; le focus revient dans l'éditeur.
    await supprimer.click();
    await expect(tableau.locator("th")).toHaveText(["Option", "Effet"]);
    expect(await editeurFocus()).toBe(true);
    await expect(pied).toContainText("Ln 1, Col 1");
    const sansColonne = await contenu();
    expect(sansColonne).not.toContain("Défaut");
    // Étape 6 : Ctrl+Z rend la colonne, à l'octet près (AC-153-12) ; Ctrl+Z encore défait la saisie ; Ctrl+Y deux fois ; Ctrl+S.
    await page.keyboard.press("Control+z");
    await expect(tableau.locator("th")).toHaveText(["Option", "Défaut", "Effet"]);
    expect(await contenu()).toBe(apresSaisies);
    await page.keyboard.press("Control+z");
    await expect(tableau.locator("tr")).toHaveCount(5);
    expect(await contenu()).not.toContain("Salue en un mot.");
    await page.keyboard.press("Control+y");
    await page.keyboard.press("Control+y");
    await expect(tableau.locator("th")).toHaveText(["Option", "Effet"]);
    expect(await contenu()).toBe(sansColonne);
    await page.keyboard.press("Control+s");
    await expect(onglet(page, /^README\.md.*non sauvegardé/)).toHaveCount(0);
    await expect.poll(() => fs.readFileSync(path.join(dossier, "README.md"), "utf8")).toBe(sansColonne);
    // Étape 7 : une seule colonne ne se supprime pas ; une rangée a son disque « Supprimer la ligne » sur le bord droit (AC-153-10, AC-153-11).
    await ligne(page, "docs").click();
    await ligne(page, "etapes.md").click();
    await expect(tableau.locator("th")).toHaveText(["Étape"]);
    const un = await tableau.locator("th").boundingBox();
    await page.mouse.move(un.x + un.width / 2, un.y + un.height / 2, { steps: 4 });
    await expect(tableau.getByRole("button", { name: "Supprimer la colonne" })).toHaveCount(0);
    await expect(tableau.getByRole("button", { name: "Supprimer la ligne" })).toHaveCount(0);
    const tb = await tableau.locator("table").boundingBox();
    const r1 = await tableau.locator("tbody tr").first().locator("td").boundingBox();
    await page.mouse.move(r1.x + r1.width / 2, r1.y + r1.height / 2, { steps: 4 });
    const supLigne = tableau.getByRole("button", { name: "Supprimer la ligne" });
    await expect(supLigne).toBeVisible();
    const sb = await supLigne.boundingBox();
    expect(Math.abs(sb.x + sb.width / 2 - (tb.x + tb.width))).toBeLessThanOrEqual(3);
    expect(Math.abs(sb.y + sb.height / 2 - (r1.y + r1.height / 2))).toBeLessThanOrEqual(3);
  } finally {
    relais.fermer();
  }
});
const gardeContientHybride = (page) => expect.poll(async () => (await gardes(page)).find((g) => g.chemin === "README.md")?.hybride).toBe(true);

test("REQ118_AC1_AC5_AC8_AC11_parcours_87", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "DEC-037 : Chromium seul");
  const json = '{"nom":"compteur","version":2,"options":{"recursif":true,"extensions":[".rs",".toml"]},"exclus":[]}';
  const xml = "<plan><etape>Lire le code</etape><etape>Lancer les tests</plan>";
  const dossier = await ouvrir(page, (d) => {
    fs.mkdirSync(path.join(d, "donnees"));
    fs.writeFileSync(path.join(d, "donnees", "reglages.json"), json);
    fs.writeFileSync(path.join(d, "donnees", "plan.xml"), xml);
  });
  const disque = path.join(dossier, "donnees", "reglages.json");
  const palette = page.getByRole("dialog");
  const commande = async (texte) => {
    await page.keyboard.press("Control+p");
    await page.keyboard.type(texte);
  };
  await ligne(page, "donnees").click();
  await ligne(page, "plan.xml").click();
  await ouvrirPourEcrire(page, "reglages.json");
  await ouvrirMain(page);
  await onglet(page, "reglages.json").click();
  await expect(editeur(page, "reglages.json")).toBeFocused();

  // Étapes 1 et 2.
  await commande(">");
  const options = palette.getByRole("option");
  await expect(options).toHaveText(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier", "Formater le document", "Exporter en PDF"]);
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.type("form");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette).toHaveCount(0);
  const lignes = page.locator(".cm-content:visible .cm-line");
  await expect(lignes).toHaveCount(13); // 12 lignes et la ligne vide finale
  await expect(lignes.nth(0)).toHaveText("{");
  await expect(lignes.nth(1)).toHaveText('  "nom": "compteur",');
  await expect(onglet(page, /^reglages\.json.*non sauvegardé/)).toBeVisible();
  await expect(editeur(page, "reglages.json")).toBeFocused();
  await expect(page.locator("footer")).toContainText("Ln 1, Col 1");
  expect(fs.readFileSync(disque, "utf8")).toBe(json);

  // Étape 3.
  await page.keyboard.press("Control+z");
  await expect(lignes).toHaveCount(1);
  await expect(lignes.first()).toHaveText(json);
  await commande(">form");
  await page.keyboard.press("Enter");
  await expect(lignes).toHaveCount(13);
  await page.keyboard.press("Control+s");
  await expect(onglet(page, /^reglages\.json.*non sauvegardé/)).toHaveCount(0);
  expect(fs.readFileSync(disque, "utf8")).toBe(
    '{\n  "nom": "compteur",\n  "version": 2,\n  "options": {\n    "recursif": true,\n    "extensions": [\n      ".rs",\n      ".toml"\n    ]\n  },\n  "exclus": []\n}\n',
  );

  // Étape 4.
  await onglet(page, "plan.xml").click();
  await commande(">form");
  await page.keyboard.press("Enter");
  const alerte = page.getByRole("alert").filter({ hasText: "Formatage impossible : ce XML n'est pas valide." });
  await expect(alerte).toBeVisible();
  await expect(alerte.getByRole("button", { name: "Fermer" })).toBeVisible();
  await expect(lignes).toHaveCount(1);
  await expect(lignes.first()).toHaveText(xml);
  await expect(onglet(page, "plan.xml")).toBeVisible();
  await expect(editeur(page, "plan.xml")).toBeFocused();

  // Étape 5.
  await page.keyboard.press("Control+End");
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("</etape>");
  await commande(">form");
  await page.keyboard.press("Enter");
  await expect(alerte).toHaveCount(0);
  await expect(lignes).toHaveText(["<plan>", "  <etape>Lire le code</etape>", "  <etape>Lancer les tests</etape>", "</plan>", ""]);

  // Étape 6.
  await onglet(page, "main.rs").click();
  await commande(">form");
  await expect(palette).toContainText("Aucune commande trouvée.");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  // Le serveur de langage de main.rs se relie après l'ouverture : on rouvre la liste jusqu'à y voir ses quatre commandes (REQ-226), en dernier.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await commande(">");
    await expect(options).toHaveText(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier", "Exporter en PDF", "Aller à la définition", "Aller à l'implémentation", "Aller au type", "Trouver toutes les références"], { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await page.keyboard.press("Escape");
  await expect(editeur(page, "main.rs")).toBeFocused();
});
