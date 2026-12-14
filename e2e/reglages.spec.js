import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { lancerRelais } from "./relais.js";
import { couleurCalculee, svgIcone } from "../web/src/icone-onglet.js";
import { depotExemple, lancerYaide, gardeContient, nomLigne, ouvrirYaide, avancer, fauxGithub, ouvrirPourEcrire } from "./aides.js";

let yaide;
test.afterEach(() => yaide?.arreter());

test("REQ069_AC2_AC4_AC7_replis_imposes_au_rechargement", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, ".yaide"));
  const fichier = path.join(dossier, ".yaide", "interface.json");
  fs.writeFileSync(fichier, '{ "replis": { "panneau": true } }\n');
  yaide = await lancerYaide({ dossier });
  const panneau = page.locator("aside.cadre-panneau");
  const entete = page.locator("header");
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await expect(panneau).toBeHidden();
  await expect(entete.getByRole("button", { name: "Déplier le panneau", exact: true })).toBeVisible();
  // La restauration des replis finit en posant le focus sur « Ouvrir un fichier » : avant, elle referait le repli imposé sur un clic trop tôt.
  await expect(page.locator(".editeur-code button").first()).toBeFocused();

  // AC-069-5 : déplié à la main, de nouveau replié au rechargement.
  await entete.getByRole("button", { name: "Déplier le panneau", exact: true }).click();
  await expect(panneau).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Nouveau shell" })).toBeVisible();
  await expect(panneau).toBeHidden();

  // AC-069-4 : deux shells, zone repliée au rechargement.
  fs.writeFileSync(fichier, '{ "replis": { "shells": true } }\n');
  await page.reload();
  await page.getByRole("button", { name: "Nouveau shell" }).click();
  await page.getByRole("tab", { name: "shell 1", exact: true }).waitFor();
  await page.getByRole("button", { name: "Nouveau shell" }).click();
  await page.getByRole("tab", { name: "shell 2", exact: true }).waitFor();
  await page.reload();
  await expect(entete.getByRole("button", { name: "Déplier les shells", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^shell \d+$/ })).toHaveCount(0);
  await entete.getByRole("button", { name: "Déplier les shells", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^shell \d+$/ })).toHaveCount(2);

  // AC-069-7 : modifié dans l'éditeur, rien ne change avant le rechargement.
  await entete.getByRole("button", { name: "Ouverture rapide" }).click();
  const champ = page.getByRole("textbox", { name: "Chemin du fichier" });
  await champ.fill(".yaide/interface.json");
  await expect(page.getByRole("listbox", { name: "Fichiers proposés" })).toBeVisible(); // la liste des chemins est chargée
  await champ.press("Enter");
  await page.locator(".cm-content:visible").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type('{ "replis": { "shells": false, "panneau": false } }');
  await page.keyboard.press("Control+s");
  await expect.poll(() => fs.readFileSync(fichier, "utf8")).toContain('"panneau": false');
  await expect(panneau).toBeHidden();
  await expect(page.getByRole("tab", { name: /^shell \d+$/ })).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole("button", { name: "Nouveau shell" })).toBeVisible();
  await expect(panneau).toBeVisible();
});

/** Dossier d'un faux `claude` qui laisse un shell. */
function fauxClaude() {
  const bin = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "faux-claude-"));
  fs.writeFileSync(path.join(bin, "claude"), "#!/bin/sh\nexec /bin/sh\n", { mode: 0o755 });
  return bin;
}

const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });
const enteteBouton = (page, nom) => page.locator("header").getByRole("button", { name: nom, exact: true });

/** Attend que le brouillon gardé n'ait plus de texte non enregistré (écrit 200 ms après un changement). */
const brouillonVide = (page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((ok) => {
            const d = indexedDB.open("yaide", 1);
            d.onsuccess = () => {
              const r = d.result.transaction("cles").objectStore("cles").get("onglets");
              r.onsuccess = () => ok((r.result?.liste ?? []).some((g) => typeof g.texte === "string"));
            };
          }),
      ),
    )
    .toBe(false);

test("REQ070_AC4_AC9_AC18_parcours_32_alleger_avec_faute_de_frappe", async ({ page }) => {
  const dossier = depotExemple();
  yaide = await lancerYaide({ dossier, claude: fauxClaude() });
  const fichier = path.join(dossier, ".yaide", "interface.json");
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine);
  await expect(page.locator(".terminal:visible .terminal-attente")).toBeHidden();
  await page.locator(".terminal:visible .xterm-helper-textarea").focus();
  await page.keyboard.type("sleep 300 & echo PID=$! FIN$((1+1))");
  await page.keyboard.press("Enter");
  const ecranShell = page.locator(".terminal:visible .xterm-rows");
  await expect(ecranShell).toContainText("FIN2");
  const pid = Number((await ecranShell.innerText()).match(/PID=(\d+) FIN2/)[1]);
  const vivant = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  // 1. Le fichier avec la faute de frappe, enregistré : rien ne change.
  await bouton(page, "Nouveau dossier").click();
  await page.getByLabel("Chemin").fill(".yaide");
  await page.keyboard.press("Enter");
  await bouton(page, "Nouveau fichier").click();
  await page.getByLabel("Chemin").fill(".yaide/interface.json");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Éditeur interface.json" })).toBeFocused();
  const faute = '{ "fonctions": { "gti": false, "recherche": false, "shells": false, "agents": false, "claude": false } }';
  await page.keyboard.type(faute);
  await page.keyboard.press("Control+s");
  await expect.poll(() => fs.readFileSync(fichier, "utf8")).toContain('"gti"');
  await expect(page.getByRole("tab", { name: "Recherche", exact: true })).toBeVisible();
  await expect(bouton(page, "Nouveau shell")).toBeVisible();
  await brouillonVide(page);

  // 2. Rechargement : bandeau, interface entière, le focus ne va pas sur le bandeau.
  await page.reload();
  await expect(bouton(page, "Nouveau shell")).toBeVisible();
  const bandeau = page.getByRole("alert").filter({ hasText: ".yaide/interface.json est illisible. Corrigez-le, puis rechargez la page." });
  await expect(bandeau).toBeVisible();
  await expect(bandeau.getByRole("button", { name: "Fermer", exact: true })).toBeVisible();
  for (const nom of ["Fichiers", "Recherche", "Git"]) await expect(page.getByRole("tab", { name: nom, exact: true })).toBeVisible();
  await expect(page.locator(".cadre-rail-droit").getByRole("button")).toHaveCount(6);
  await expect(page.getByRole("textbox", { name: "Éditeur interface.json" })).toBeFocused();

  // 3. Corrigé et enregistré : rien ne change avant le rechargement.
  await expect(page.locator(".cm-content:visible")).toContainText('"gti"');
  await expect(page.getByRole("button", { name: "Prendre celle du disque" })).toHaveCount(0);
  await page.keyboard.press("Control+a");
  await page.keyboard.type(faute.replace("gti", "git"));
  await page.keyboard.press("Control+s");
  await expect.poll(() => fs.readFileSync(fichier, "utf8")).toContain('"git"');
  await expect(bandeau).toBeVisible();
  await expect(page.getByRole("tab", { name: "Recherche", exact: true })).toBeVisible();

  // 4. Rechargement : plus de bandeau, Fichiers seul, pas de rail droit, aucune requête des fonctions éteintes.
  const requetes = [];
  // Seules comptent les requêtes de la nouvelle page : une requête de l'ancienne, partie pendant le rechargement, n'en est pas une.
  let nouvellePage = false;
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) nouvellePage = true;
  });
  page.on("request", (r) => {
    if (nouvellePage && /\/api\/(git\/|shells)/.test(new URL(r.url()).pathname)) requetes.push(r.url());
  });
  await page.reload();
  await expect(page.getByRole("tab", { name: "Fichiers", exact: true })).toBeVisible();
  await expect(bandeau).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Panneaux" }).getByRole("tab")).toHaveCount(2);
  await expect(page.getByRole("group", { name: "Shells" })).toHaveCount(0);
  await expect(page.locator(".cadre-rail-droit")).toHaveCount(0);
  expect((await page.locator("main").boundingBox()).x + (await page.locator("main").boundingBox()).width).toBe(1280);
  await expect(enteteBouton(page, "Replier le panneau")).toBeVisible();
  await expect(enteteBouton(page, "Thème clair")).toBeVisible();
  await expect(enteteBouton(page, "Déconnexion")).toBeVisible();
  await expect(enteteBouton(page, "Arrêter Yaide")).toBeVisible();
  await expect(page.locator("header").getByRole("button", { name: /shells/ })).toHaveCount(0);
  expect(vivant()).toBe(true); // AC-070-4
  expect(requetes).toEqual([]); // AC-070-1, AC-070-3

  // 5. Ordre de Tab, touches R, G, A sans effet, palette sans commande.
  await enteteBouton(page, "Ouverture rapide").focus();
  for (const nom of ["Guide utilisateur", "Replier le panneau", "Thème clair", "Déconnexion", "Arrêter Yaide"]) {
    await page.keyboard.press("Tab");
    await expect(enteteBouton(page, nom)).toBeFocused();
  }
  await page.keyboard.press("Tab");
  const fichiers = page.getByRole("tab", { name: "Fichiers", exact: true });
  await expect(fichiers).toBeFocused();
  let n = 0;
  const separateur = page.getByRole("separator", { name: "Largeur du panneau" });
  for (; n < 20; n++) {
    await page.keyboard.press("Tab");
    if (await separateur.evaluate((e) => e === document.activeElement)) break;
    expect(await page.evaluate(() => !!document.activeElement.closest("aside.cadre-panneau"))).toBe(true);
  }
  await expect(separateur).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement.closest(".cadre-onglets"))).toBe(true);
  for (let i = 0; i < 6 && !(await page.evaluate(() => !!document.activeElement.closest(".cadre-code"))); i++) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement.closest(".cadre-code"))).toBe(true);
  await fichiers.focus();
  for (const touche of ["r", "g", "a"]) await page.keyboard.press(touche);
  await expect(fichiers).toBeFocused();
  await expect(fichiers).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /^(Recherche|Git)$/ })).toHaveCount(0);
  await page.keyboard.press("Control+p");
  await page.keyboard.type(">");
  // L'onglet actif est interface.json (JSON) : « Formater le document » s'ajoute (REQ-118) puis « Exporter en PDF » (REQ-177), aucune commande des fonctions éteintes.
  await expect(page.getByRole("option")).toHaveCount(6);
  await expect(page.getByRole("option", { name: "Environnements" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Exporter en PDF" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Configuration" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Formater le document" })).toBeVisible();
  await page.keyboard.type("prov");
  await expect(page.getByText("Aucune commande trouvée.")).toBeVisible();
  await page.keyboard.press("Escape");

  // 6. Ouvrir, modifier et enregistrer un fichier marche toujours (AC-070-8).
  await page.getByRole("treeitem", { name: nomLigne("src") }).click();
  await ouvrirPourEcrire(page, "main.rs");
  await expect(page.getByRole("textbox", { name: "Éditeur main.rs" })).toBeFocused();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("// note\n");
  await page.keyboard.press("Control+s");
  await expect.poll(() => fs.readFileSync(path.join(dossier, "src", "main.rs"), "utf8")).toContain("// note");

  // 7. Sans `"shells": false`, le shell 1 revient avec son affichage récent (AC-070-9).
  fs.writeFileSync(fichier, '{ "fonctions": { "git": false, "recherche": false, "agents": false, "claude": false } }\n');
  await page.reload();
  await expect(page.getByRole("group", { name: "Shells" }).getByRole("button")).toHaveCount(4);
  await expect(enteteBouton(page, "Replier les shells")).toBeVisible();
  await expect(page.getByRole("tab", { name: "shell 1", exact: true })).toBeVisible();
  await expect(page.locator(".terminal:visible .xterm-rows")).toContainText("FIN2");
  expect(vivant()).toBe(true);
  process.kill(pid);
});

test("REQ070_AC10_AC14_parcours_33_claude_seul_a_800_par_480", async ({ page }) => {
  await page.clock.install();
  const dossier = depotExemple();
  yaide = await lancerYaide({ dossier, claude: fauxClaude() });
  const fichier = path.join(dossier, ".yaide", "interface.json");
  await page.setViewportSize({ width: 800, height: 480 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await page.getByRole("tab", { name: "Git", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Git", exact: true })).toHaveAttribute("aria-selected", "true");
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  const ecrire = (fonctions) => fs.writeFileSync(fichier, JSON.stringify({ replis: { agent: false }, fonctions }) + "\n");
  ecrire({ git: false, agents: false });
  await page.reload();
  await expect(bouton(page, "Claude")).toBeVisible();

  // 1. Fichiers, Claude seul tout en haut, pas de colonne de l'agent, rails à 48 px sans défilement.
  await expect(page.getByRole("tab", { name: "Fichiers", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Git", exact: true })).toHaveCount(0);
  await expect(page.locator("aside.cadre-panneau")).toBeVisible();
  await expect(page.locator(".cadre-rail-droit").getByRole("button")).toHaveCount(1);
  await expect(page.locator("aside.cadre-agent")).toBeHidden();
  const mesures = () =>
    page.evaluate(() => {
      const r = (s) => document.querySelector(s);
      const b = (e) => e.getBoundingClientRect();
      const de = document.documentElement;
      return {
        gauche: [b(r(".cadre-rail")).width, r(".cadre-rail").scrollHeight - r(".cadre-rail").clientHeight],
        droit: [b(r(".cadre-rail-droit")).width, r(".cadre-rail-droit").scrollHeight - r(".cadre-rail-droit").clientHeight],
        hauteurs: [...new Set([...document.querySelectorAll(".cadre-rail [role=tab], .cadre-rail button, .cadre-rail-droit button")].map((e) => b(e).height))],
        page: [de.scrollHeight - innerHeight, de.scrollWidth - innerWidth],
      };
    });
  await expect.poll(mesures).toEqual({ gauche: [48, 0], droit: [48, 0], hauteurs: [48], page: [0, 0] });
  const haut = (await bouton(page, "Claude").boundingBox()).y;
  const rail = (await page.locator(".cadre-rail-droit").boundingBox()).y;

  // 2. Info-bulle, A sans effet, clic.
  await bouton(page, "Claude").hover();
  await avancer(page, () => expect(page.getByRole("tooltip")).toHaveText("Nouvelle session Claude", { timeout: 300 }));
  await bouton(page, "Claude").focus();
  await page.keyboard.press("a");
  await expect(page.locator("aside.cadre-agent")).toBeHidden();
  await expect(page.getByRole("tab", { name: "Fichiers", exact: true })).toHaveAttribute("aria-selected", "true");
  await bouton(page, "Claude").click();
  await expect(page.getByRole("tab", { name: "Claude 1", exact: true })).toHaveAttribute("aria-selected", "true");

  await page.clock.resume();
  await gardeContient(page, "\"claude\":true");

  // 3. Agents réactivés : boutons en haut, Claude 8 px plus bas, colonne dépliée, panneau replié.
  ecrire({ git: false });
  await page.reload();
  await expect(bouton(page, "Agents")).toBeVisible();
  const ag = await bouton(page, "Agent").boundingBox();
  const ags = await bouton(page, "Agents").boundingBox();
  const cl = await bouton(page, "Claude").boundingBox();
  expect(ag.y - (await page.locator(".cadre-rail-droit").boundingBox()).y).toBe(haut - rail);
  expect(cl.y - (ags.y + ags.height)).toBe(8);
  await expect(page.locator("aside.cadre-agent")).toBeVisible();
  await expect(page.locator("aside.cadre-agent")).toHaveAccessibleName("Agents");
  await expect(page.locator("aside.cadre-panneau")).toBeHidden();
  await expect(page.getByRole("tab", { name: "Claude 1", exact: true })).toBeVisible();
});

test("REQ070_AC12_AC15_chaque_fonction_desactivee_seule_rails_entiers_et_ouverture_rapide_centree", async ({ page }) => {
  const dossier = depotExemple();
  yaide = await lancerYaide({ dossier, claude: fauxClaude() });
  const fichier = path.join(dossier, ".yaide", "interface.json");
  await page.setViewportSize({ width: 800, height: 480 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  const mesures = () =>
    page.evaluate(() => {
      const r = (s) => document.querySelector(s);
      const de = document.documentElement;
      const rails = [".cadre-rail", ".cadre-rail-droit"].map((s) => r(s)).filter(Boolean);
      return {
        defilement: rails.map((e) => e.scrollHeight - e.clientHeight),
        hauteurs: [...new Set([...document.querySelectorAll(".cadre-rail [role=tab], .cadre-rail button, .cadre-rail-droit button")].map((e) => e.getBoundingClientRect().height))],
        page: [de.scrollHeight - innerHeight, de.scrollWidth - innerWidth],
      };
    });
  for (const fonction of ["recherche", "git", "shells", "agents", "claude"]) {
    fs.writeFileSync(fichier, JSON.stringify({ fonctions: { [fonction]: false } }) + "\n");
    await page.reload();
    await expect(page.getByRole("tab", { name: "Fichiers", exact: true })).toBeVisible();
    const m = await mesures();
    expect(m.defilement.every((d) => d === 0), fonction).toBe(true);
    expect(m.hauteurs, fonction).toEqual([48]);
    expect(m.page, fonction).toEqual([0, 0]);
  }

  // AC-070-15 : shells désactivés, « Ouverture rapide » reste au centre de la fenêtre.
  fs.writeFileSync(fichier, JSON.stringify({ fonctions: { shells: false } }) + "\n");
  for (const largeur of [800, 1280]) {
    await page.setViewportSize({ width: largeur, height: 800 });
    await page.reload();
    await expect(enteteBouton(page, "Ouverture rapide")).toBeVisible();
    const noms = await page.locator("header button").evaluateAll((l) => l.map((b) => b.getAttribute("aria-label")));
    expect(noms.slice(-5)).toEqual(["Guide utilisateur", "Replier le panneau", "Thème clair", "Déconnexion", "Arrêter Yaide"]);
    const b = await enteteBouton(page, "Ouverture rapide").boundingBox();
    expect(Math.abs(b.x + b.width / 2 - largeur / 2)).toBeLessThanOrEqual(2);
  }
});

const dialoguePrefs = (page) => page.getByRole("dialog", { name: "Configuration" });
const SAVED = "Préférences enregistrées. Rechargez la page pour les appliquer.";
const REFUS = "Saisissez une couleur au format #rrggbb, ou laissez le champ vide.";

/** Le SVG de `link[rel="icon"]` et son fond. */
async function icone(page) {
  const href = await page.locator('link[rel="icon"]').getAttribute("href");
  const svg = decodeURIComponent(href.slice(href.indexOf(",") + 1));
  return { svg, fond: svg.match(/<rect[^>]* fill="([^"]+)"/)[1] };
}
const cheminProjet = (page) => page.evaluate(() => fetch("/api/info").then((r) => r.json())).then((i) => i.chemin);

test("REQ071_AC5_AC19_AC21_REQ250_AC3_AC4_AC6_parcours_34_regler_sans_json", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, ".yaide"));
  const fichier = path.join(dossier, ".yaide", "interface.json");
  fs.writeFileSync(fichier, '{ "fonctions": { "agents": false, "shells": false } }\n');
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(yaide.origine + "/");
  // P-211, AC-250-6 : avant la connexion, l'icône garde le bleu.
  expect((await icone(page)).fond).toBe("#0078d4");
  await page.getByLabel("Mot de passe").fill("mdp");
  await page.keyboard.press("Enter");
  await page.getByRole("treeitem", { name: nomLigne("src") }).click();

  // P-211, AC-250-3 : sans couleur dans le fichier, l'icône prend la couleur calculée du chemin, avec le même glyphe.
  const chemin = await cheminProjet(page);
  const calculee = couleurCalculee(chemin);
  expect(calculee).not.toBe("#0078d4");
  expect((await icone(page)).svg).toBe(svgIcone(calculee));

  await ouvrirPourEcrire(page, "main.rs");
  await expect(page.getByRole("textbox", { name: "Éditeur main.rs" })).toBeFocused();
  await expect(page.locator(".cadre-rail-droit")).toHaveCount(0);

  // 1-2. Ctrl+P, `>` : « Configuration » en premier ; Entrée ouvre le dialogue.
  // Le serveur de langage de main.rs se relie après l'ouverture : on rouvre la liste jusqu'à y voir ses quatre commandes (REQ-226), en dernier.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+p");
    await page.keyboard.type(">");
    await expect(page.getByRole("option")).toHaveCount(9, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await expect(page.getByRole("option").nth(5)).toHaveText("Aller à la définition");
  await expect(page.getByRole("option", { name: "Environnements" })).toBeVisible();
  await page.keyboard.press("Enter");
  const dlg = dialoguePrefs(page);
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel("Panneau de gauche")).toBeFocused();
  for (const nom of ["Panneau de gauche", "Zone des shells", "Colonne de l'agent"]) await expect(dlg.getByLabel(nom)).toHaveValue("Comme la dernière fois");
  for (const [nom, coche] of [["Recherche", true], ["Git", true], ["Shells", false], ["Agents", false], ["Claude", true]]) {
    await expect(dlg.getByRole("checkbox", { name: nom, exact: true })).toBeChecked({ checked: coche });
  }

  // P-211 étape 2, AC-071-21 : champ vide, texte indicatif « calculée », pastille et aide sur la couleur calculée ; il est dans la partie visible à 1280 × 800.
  const champ = dlg.getByLabel("Couleur de l'onglet", { exact: true });
  await expect(champ).toHaveValue("");
  await expect(champ).toHaveAttribute("placeholder", "calculée");
  await expect(dlg.getByLabel("Choisir : Couleur de l'onglet")).toHaveValue(calculee);
  await expect(dlg.getByText(`Le fond de l'icône de l'onglet, pour reconnaître ce projet. Vide : la couleur calculée, ${calculee}.`)).toBeVisible();
  await expect(champ).toBeInViewport({ ratio: 1 });

  // 3. Replié, puis Shells et Agents cochées au clavier.
  await dlg.getByLabel("Panneau de gauche").selectOption("Replié");
  await dlg.getByRole("checkbox", { name: "Shells", exact: true }).focus();
  await page.keyboard.press("Space");
  await dlg.getByRole("checkbox", { name: "Agents", exact: true }).focus();
  await page.keyboard.press("Space");
  await expect(dlg.getByRole("checkbox", { name: "Shells", exact: true })).toBeChecked();
  await expect(dlg.getByRole("checkbox", { name: "Agents", exact: true })).toBeChecked();

  // P-211 étape 3 : couleur choisie en majuscules.
  await champ.fill("#2E7D32");

  // 4. Enregistrer : le fichier, le message, le focus ; l'interface ne change pas.
  await dlg.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(dlg.getByRole("status")).toHaveText(SAVED);
  await expect(dlg.getByRole("button", { name: "Enregistrer", exact: true })).toBeFocused();
  expect(fs.readFileSync(fichier, "utf8")).toBe('{\n  "replis": {\n    "panneau": true\n  },\n  "couleur": "#2e7d32"\n}\n');
  expect((await icone(page)).svg).toBe(svgIcone(calculee)); // l'icône ne change qu'au rechargement
  await expect(page.locator("aside.cadre-panneau")).toBeVisible();
  await expect(page.locator(".cadre-rail-droit")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nouveau shell" })).toHaveCount(0);

  // 5. Échap rend le focus à l'éditeur ; au rechargement, l'interface suit le fichier.
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Éditeur main.rs" })).toBeFocused();
  // Rechargement (AC-071-5, AC-071-8) : l'interface suit le fichier. Prouvé par les parcours gardés de ce fichier :
  // panneau replié par le fichier (REQ069_AC2_AC4_AC7), boutons Agent et Agents revenus (parcours 33, étape 3),
  // zone des shells revenue (parcours 32, étape 7) ; et par principale.test.js REQ070_AC5_AC19_REQ071_AC1_AC8.
  // P-211 étape 4, AC-071-19, AC-250-4 : au rechargement, le fond de l'icône est la couleur du fichier, le même glyphe.
  await page.reload();
  await expect(page.getByRole("button", { name: "Déconnexion" })).toBeVisible();
  expect((await icone(page)).svg).toBe(svgIcone("#2e7d32"));
  // AC-250-6 : après la déconnexion, l'écran de connexion garde le bleu malgré la couleur du fichier.
  await page.getByRole("button", { name: "Déconnexion" }).click();
  await expect(page.getByLabel("Mot de passe")).toBeVisible();
  expect((await icone(page)).fond).toBe("#0078d4");
});

test("REQ071_AC16_AC21_parcours_35_illisible_puis_coupure_a_800_par_480", async ({ page }) => {
  await page.clock.install();
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, ".yaide"));
  const fichier = path.join(dossier, ".yaide", "interface.json");
  const illisible = '{ "fonctions": { "gti": false } }\n';
  fs.writeFileSync(fichier, illisible);
  yaide = await lancerYaide({ dossier });
  const relais = await lancerRelais(yaide.port);
  try {
    await page.setViewportSize({ width: 800, height: 480 });
    await ouvrirYaide(page, relais.origine, "mdp", { shell: false });
    const bandeauCoupure = page.getByRole("alert").filter({ hasText: "Connexion perdue. Modifications gardées." });

    // 1-2. Ctrl+P, `>conf`, Entrée : alerte du fichier illisible, valeurs par défaut.
    await page.keyboard.press("Control+p");
    await page.keyboard.type(">conf");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    const dlg = dialoguePrefs(page);
    await expect(dlg.getByRole("alert")).toHaveText(".yaide/interface.json est illisible. « Enregistrer » le remplacera par ces réglages.");
    await expect(dlg.getByLabel("Panneau de gauche")).toBeFocused();
    await expect(dlg.getByRole("checkbox", { checked: true })).toHaveCount(5);

    // P-212 : couleur refusée, rien n'écrit ; le message est sous le champ, dans la partie visible à 800 × 480, le focus reste sur « Enregistrer ».
    const couleur = dlg.getByLabel("Couleur de l'onglet", { exact: true });
    await couleur.fill("vert");
    await dlg.getByRole("button", { name: "Enregistrer", exact: true }).click();
    const refusCouleur = dlg.getByRole("alert").filter({ hasText: REFUS });
    await expect(refusCouleur).toHaveText(REFUS);
    await expect(refusCouleur).toBeInViewport({ ratio: 1 });
    await expect(couleur).toBeInViewport({ ratio: 1 });
    await expect(couleur).toHaveAttribute("aria-invalid", "true");
    await expect(dlg.getByRole("button", { name: "Enregistrer", exact: true })).toBeFocused();
    expect(fs.readFileSync(fichier, "utf8")).toBe(illisible);
    await couleur.fill("");
    await expect(refusCouleur).toHaveCount(0);

    // 3. Git décochée, coupure, Enregistrer : message visible sans défiler, fichier inchangé.
    await dlg.getByRole("checkbox", { name: "Git", exact: true }).uncheck();
    relais.couper();
    await avancer(page, () => expect(bandeauCoupure).toBeVisible({ timeout: 300 }));
    await dlg.getByRole("button", { name: "Enregistrer", exact: true }).click();
    const refus = dlg.getByRole("alert").filter({ hasText: "Connexion perdue. Réessayez au retour." });
    await expect(refus).toBeVisible();
    await expect(refus).toBeInViewport({ ratio: 1 });
    // AC-071-16 : le message est sous le champ « Couleur de l'onglet », qui reste visible.
    await expect(couleur).toBeInViewport({ ratio: 1 });
    expect((await couleur.boundingBox()).y).toBeLessThan((await refus.boundingBox()).y);
    await expect(dlg.getByRole("alert").filter({ hasText: "est illisible" })).toBeVisible();
    await expect(dlg.getByRole("checkbox", { name: "Git", exact: true })).not.toBeChecked();
    expect(fs.readFileSync(fichier, "utf8")).toBe(illisible);
    // Le dialogue entier tient dans la fenêtre (AC-071-12).
    const boite = await dlg.boundingBox();
    expect(boite.x).toBeGreaterThanOrEqual(0);
    expect(boite.y).toBeGreaterThanOrEqual(0);
    expect(boite.x + boite.width).toBeLessThanOrEqual(800);
    expect(boite.y + boite.height).toBeLessThanOrEqual(480);

    // 4. Retour : Enregistrer, fichier, rechargement.
    relais.retablir();
    await avancer(page, () => expect(bandeauCoupure).toHaveCount(0, { timeout: 300 }));
    await dlg.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(dlg.getByRole("status")).toHaveText(SAVED);
    await expect(dlg.getByRole("alert")).toHaveCount(0);
    expect(fs.readFileSync(fichier, "utf8")).toBe('{\n  "fonctions": {\n    "git": false\n  }\n}\n');
    // Rechargement : plus de bandeau, Git absent. Prouvé par le parcours 32, étape 4 (bandeau disparu, Fichiers seul).
  } finally {
    relais.fermer();
  }
});

const MCP = "Brancher Claude et opencode lancés par Yaide";

test("REQ071_AC22_AC24_parcours_222_case_mcp_au_clavier_a_1280_par_800", async ({ page }) => {
  const dossier = depotExemple();
  const fichier = path.join(dossier, ".yaide", "interface.json");
  yaide = await lancerYaide({ dossier });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await page.keyboard.press("Control+p");
  await page.keyboard.type(">conf");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  const dlg = dialoguePrefs(page);
  await expect(dlg.getByLabel("Panneau de gauche")).toBeFocused();
  await expect(dlg.getByRole("checkbox", { name: MCP, exact: true })).not.toBeChecked();
  for (let i = 0; i < 9; i++) await page.keyboard.press("Tab");
  const caseMcp = dlg.getByRole("checkbox", { name: MCP, exact: true });
  await expect(caseMcp).toBeFocused();
  await expect(caseMcp).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Space");
  await expect(caseMcp).toBeChecked();
  await page.keyboard.press("Space");
  await expect(caseMcp).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(caseMcp).toBeChecked();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dlg.getByRole("button", { name: "Enregistrer", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dlg.getByRole("status")).toHaveText(SAVED);
  expect(fs.readFileSync(fichier, "utf8")).toBe('{\n  "mcpYaide": true\n}\n');
});

test("REQ071_AC16_AC22_parcours_223_case_mcp_decochee_coupure_a_800_par_480", async ({ page }) => {
  await page.clock.install();
  const dossier = depotExemple();
  const fichier = path.join(dossier, ".yaide", "interface.json");
  yaide = await lancerYaide({ dossier });
  const relais = await lancerRelais(yaide.port);
  try {
    await page.setViewportSize({ width: 800, height: 480 });
    await ouvrirYaide(page, relais.origine, "mdp", { shell: false });
    const bandeauCoupure = page.getByRole("alert").filter({ hasText: "Connexion perdue. Modifications gardées." });
    await page.keyboard.press("Control+p");
    await page.keyboard.type(">conf");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    const dlg = dialoguePrefs(page);
    const caseMcp = dlg.getByRole("checkbox", { name: MCP, exact: true });
    await expect(caseMcp).not.toBeChecked();
    await caseMcp.focus();
    relais.couper();
    await avancer(page, () => expect(bandeauCoupure).toBeVisible({ timeout: 300 }));
    await dlg.getByRole("button", { name: "Enregistrer", exact: true }).click();
    const refus = dlg.getByRole("alert").filter({ hasText: "Connexion perdue. Réessayez au retour." });
    await expect(refus).toBeVisible();
    await expect(refus).toBeInViewport({ ratio: 1 });
    await expect(caseMcp).not.toBeChecked();
    expect(fs.existsSync(fichier)).toBe(false);
    relais.retablir();
    await avancer(page, () => expect(bandeauCoupure).toHaveCount(0, { timeout: 300 }));
    await dlg.getByRole("button", { name: "Enregistrer", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(dlg.getByRole("status")).toHaveText(SAVED);
    expect(fs.readFileSync(fichier, "utf8")).toBe("{}\n");
  } finally {
    relais.fermer();
  }
});

test("REQ172_AC6_AC7_AC8_AC9_parcours_134_toasts_a_800_par_480_puis_1280_par_800", async ({ page }) => {
  const dossier = depotExemple();
  // Quatre fichiers binaires aux noms de 74 caractères : chaque refus fait un toast de 120 caractères.
  const noms = [1, 2, 3, 4].map((n) => `b${n}-`.padEnd(74, "x"));
  for (const nom of noms) fs.writeFileSync(path.join(dossier, nom), Buffer.from([0, 1, 2, 0]));
  const github = await fauxGithub();
  yaide = await lancerYaide({ dossier, releases: github.url });
  try {
    await page.setViewportSize({ width: 800, height: 480 });
    await ouvrirYaide(page, yaide.origine);
    const toasts = page.locator(".ya-toast");
    const boite = (sel) => page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().toJSON());
    for (const nom of noms) await page.getByRole("treeitem", { name: nomLigne(nom) }).click();
    await expect(toasts).toHaveCount(4);
    for (const nom of noms) await expect(toasts.filter({ hasText: nom })).toHaveText(new RegExp(`^${nom} est un fichier binaire\\. Yaide ne l'ouvre pas\\.`));

    // AC-172-7 : dans la fenêtre, au-dessus de la barre d'état, à gauche du rail droit, sans défilement de la page.
    const petit = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const etat = r(".cadre-etat");
      const rail = r(".cadre-rail-droit");
      return {
        boites: [...document.querySelectorAll(".ya-toast")].map((e) => e.getBoundingClientRect().toJSON()),
        etatHaut: etat.top,
        railGauche: rail.left,
        defile: document.documentElement.scrollHeight - innerHeight,
        large: innerWidth,
      };
    });
    expect(petit.boites).toHaveLength(4);
    for (const b of petit.boites) {
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.bottom).toBeLessThanOrEqual(petit.etatHaut);
      expect(b.right).toBeLessThanOrEqual(petit.railGauche);
    }
    expect(petit.defile).toBe(0);

    // AC-172-9 : 1280 × 800.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(toasts).toHaveCount(4);
    const grand = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const t = [...document.querySelectorAll(".ya-toast")];
      return {
        largeurs: t.map((e) => e.getBoundingClientRect().width),
        bas: Math.max(...t.map((e) => e.getBoundingClientRect().bottom)),
        droite: Math.max(...t.map((e) => e.getBoundingClientRect().right)),
        etatHaut: r(".cadre-etat").top,
        railGauche: r(".cadre-rail-droit").left,
        styles: t.map((e) => [getComputedStyle(e).animationName, getComputedStyle(e).transitionDuration]),
      };
    });
    for (const l of grand.largeurs) expect(l).toBe(360);
    expect(grand.etatHaut - grand.bas).toBe(12);
    expect(grand.railGauche - grand.droite).toBe(12);
    for (const st of grand.styles) expect(st).toEqual(["none", "0s"]);
    const apres = { code: await boite(".cadre-code"), shells: await boite(".cadre-shells") };
    // Les tailles de l'éditeur et des shells à 1280 × 800 sont celles d'avant l'arrivée des toasts : on les relit sans toast.
    await page.evaluate(() => document.querySelectorAll(".ya-toast button[aria-label='Fermer']").forEach((b) => b.click()));
    await expect(toasts).toHaveCount(0);
    const sans = { code: await boite(".cadre-code"), shells: await boite(".cadre-shells") };
    expect(apres).toEqual(sans);
    for (const nom of noms) await page.getByRole("treeitem", { name: nomLigne(nom) }).click();
    await expect(toasts).toHaveCount(4);

    // AC-172-6 : Tab depuis le rail droit → « Mettre à jour » → les quatre « Fermer », du plus ancien au plus récent.
    const maj = page.locator(".cadre-etat").getByRole("button", { name: "Mettre à jour" });
    await expect(maj).toBeVisible();
    await page.locator(".cadre-rail-droit button").last().focus();
    // « Logs » (AC-187-4) puis « Processus » (AC-287-7) viennent après le rail droit et avant « Mettre à jour ».
    await page.keyboard.press("Tab");
    await expect(page.locator("footer button.ya-logs")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("footer .ya-processus-btn")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(maj).toBeFocused();
    // Le bouton de la version est le dernier arrêt de la barre d'état (AC-241-8).
    await page.keyboard.press("Tab");
    await expect(page.locator("footer .ya-version")).toBeFocused();
    for (const nom of noms) {
      await page.keyboard.press("Tab");
      const f = await page.evaluate(() => {
        const a = document.activeElement;
        return { nom: a.getAttribute("aria-label"), dans: Boolean(a.closest(".ya-toast")), texte: document.getElementById(a.getAttribute("aria-describedby"))?.textContent };
      });
      expect(f.nom).toBe("Fermer");
      expect(f.dans).toBe(true);
      expect(f.texte).toContain(nom);
    }

    // AC-172-8 : un dialogue ouvert reste au-dessus des toasts.
    await page.keyboard.press("Control+p");
    const dialogue = page.getByRole("dialog", { name: "Ouvrir un fichier" });
    await expect(dialogue).toBeVisible();
    expect(await dialogue.evaluate((d) => d.matches(":modal"))).toBe(true);
    expect(await page.evaluate(() => {
      const t = document.querySelector(".ya-toast").getBoundingClientRect();
      return Boolean(document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2)?.closest("dialog"));
    })).toBe(true);
    await page.keyboard.press("Escape");

    // AC-172-9 : sans rail droit, le bord droit des toasts est à 12 px du bord de la fenêtre.
    fs.mkdirSync(path.join(dossier, ".yaide"), { recursive: true });
    fs.writeFileSync(path.join(dossier, ".yaide", "interface.json"), '{ "fonctions": { "agents": false } }\n');
    await page.reload();
    await page.getByRole("button", { name: "Nouveau shell" }).waitFor();
    await page.getByRole("treeitem", { name: nomLigne(noms[0]) }).click();
    await expect(toasts).toHaveCount(1);
    expect(await page.locator(".cadre-rail-droit").count()).toBe(0);
    expect(await toasts.first().evaluate((e) => innerWidth - e.getBoundingClientRect().right)).toBe(12);
  } finally {
    github.fermer();
  }
});
