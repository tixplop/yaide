import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { depotExemple, gardeContient, lancerYaide, nomLigne, ouvrirYaide, tailleStable, avancer, temoin, saisir, ouvrirPourEcrire } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

/** Dossier d'un faux `claude`, le script donné. */
function fauxClaude(script) {
  const bin = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "faux-claude-"));
  fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return bin;
}

const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
const onglet = (page, nom) => page.getByRole("tab", { name: nom, exact: typeof nom === "string" });
const boutonClaude = (page) => page.getByRole("button", { name: "Claude", exact: true });
const saisie = (page) => page.locator(".claude .xterm-helper-textarea");
const ecran = (page) => page.locator(".claude .xterm-rows");

test("REQ068_parcours_30_session_a_cote_du_code_REQ246_AC6", async ({ page }) => {
  await page.clock.install();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const dossier = depotExemple();
  const args = path.join(dossier, "src", "args.rs");
  fs.writeFileSync(args, "fn args() {}\n");
  // Le faux Claude attend une ligne, la note dans src/args.rs, puis laisse un shell.
  yaide = await lancerYaide({ dossier, claude: fauxClaude('read demande\necho "// $demande" >> src/args.rs\nprintf \'\\033]52;c;%s\\007\' "$(printf \'copié depuis Claude\' | base64)"\nexec /bin/sh') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "args.rs");
  await expect(page.getByRole("textbox", { name: "Éditeur args.rs" })).toBeFocused();

  // 1. Le bouton et son info-bulle.
  await expect(page.locator(".cadre-rail-droit").getByRole("button")).toHaveCount(6);
  const bulle = page.getByRole("tooltip");
  await boutonClaude(page).hover();
  await avancer(page, () => expect(bulle).toHaveText("Nouvelle session Claude", { timeout: 300 }));

  // 2. Un clic ouvre « Claude 1 », actif, le focus dans son terminal.
  await boutonClaude(page).click();
  await expect(onglet(page, "Claude 1")).toHaveAttribute("aria-selected", "true");
  await expect(saisie(page)).toBeFocused();
  await expect(page.locator(".cadre-etat")).not.toContainText("Rust");
  await expect(page.locator(".cadre-etat")).toHaveText(/^masterServeur : ConnectéYaide v\d+\.\d+\.\d+$/);

  // 3. Claude écrit dans args.rs ; l'onglet du fichier montre le nouveau contenu (AC-068-12).
  await expect(page.locator(".claude .terminal-attente")).toBeHidden(); // connecté : la frappe n'est plus perdue
  await page.keyboard.type("ajoute un test");
  await page.keyboard.press("Enter");
  await onglet(page, /^args\.rs/).click();
  await avancer(page, () => expect(page.getByRole("textbox", { name: "Éditeur args.rs" })).toContainText("// ajoute un test", { timeout: 300 }));

  // 3 bis. Le faux Claude a envoyé OSC 52 : le presse-papiers du navigateur le reçoit (AC-246-6).
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("copié depuis Claude");

  // 4. Ctrl+P part au terminal ; Ctrl+Maj+F sort le focus vers le rail.
  await onglet(page, "Claude 1").click();
  await expect(saisie(page)).toBeFocused();
  await page.keyboard.press("Control+p");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+F");
  await expect(page.getByRole("tab", { name: "Fichiers" })).toBeFocused();

  // 5. Le temps reprend son cours : la taille du terminal se règle sur des minuteries. La poignée du panneau change la largeur : le terminal transmet sa nouvelle taille (AC-068-6).
  await page.clock.resume();
  await onglet(page, "Claude 1").click();
  const avant = await tailleStable(page);
  const sep = await page.getByRole("separator", { name: "Largeur du panneau" }).boundingBox();
  const x = sep.x + sep.width / 2;
  await page.mouse.move(x, sep.y + 100);
  await page.mouse.down();
  await page.mouse.move(x + 40, sep.y + 100, { steps: 6 });
  await page.mouse.up();
  const apres = await tailleStable(page);
  expect(apres).not.toBe(avant);
  await saisie(page).focus();
  await page.keyboard.press("Control+u"); // efface le ^P resté sur la ligne
  await page.keyboard.type("stty size");
  await page.keyboard.press("Enter");
  await expect(ecran(page)).toContainText(apres);

  // 6. Rechargement : les deux onglets reviennent, le focus sur « Claude 1 ; Entrée y met le focus dans le terminal.
  await page.reload();
  await expect(onglet(page, "Claude 1")).toHaveAttribute("aria-selected", "true");
  await expect(onglet(page, /^args\.rs/)).toBeVisible();
  await expect(onglet(page, "Claude 1")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(saisie(page)).toBeFocused();

  // 7. `exit 0` : l'onglet se ferme, args.rs devient actif (AC-068-8, AC-068-16) :
  // editeur.test.js REQ068_AC16_fin_code_0_focus_selon_l_onglet_suivant, claude.test.js REQ068_AC15_code_0_fin_sans_message.
});

test("REQ068_parcours_31_erreur_puis_deux_sessions", async ({ page }) => {
  const dejaEchoue = temoin();
  yaide = await lancerYaide({
    claude: fauxClaude(`if [ ! -e "${dejaEchoue}" ]; then touch "${dejaEchoue}"; echo "Error: Claude Code requires Node.js version 18 or higher."; exit 1; fi\nexec /bin/sh`),
  });
  await page.setViewportSize({ width: 800, height: 480 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");

  // 1. Le premier lancement échoue : le message, le dernier affichage, l'onglet reste.
  await boutonClaude(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Claude Code s'est arrêté (code 1). Corrigez l'erreur ci-dessous, puis relancez Claude." })).toBeVisible();
  await expect(page.locator(".claude .xterm-rows")).toContainText("Claude Code requires Node.js version 18 or higher.");
  await expect(onglet(page, "Claude 1")).toBeVisible();

  // 2. La croix ferme l'onglet et le message.
  await page.getByRole("button", { name: "Fermer Claude 1" }).click();
  await expect(onglet(page, "Claude 1")).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "Claude Code s'est arrêté" })).toHaveCount(0);

  // 3. Deux sessions à 800 × 480 : « Claude 2 » actif, le rail droit entier dans la fenêtre.
  await boutonClaude(page).click();
  await expect(onglet(page, "Claude 1")).toBeVisible();
  await boutonClaude(page).click();
  await expect(onglet(page, "Claude 2")).toHaveAttribute("aria-selected", "true");
  const visible = page.locator(".claude:visible");
  await expect(visible.locator(".xterm-rows")).toContainText("$");
  await visible.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type("echo deux");
  await page.keyboard.press("Enter");
  await expect(visible.locator(".xterm-rows")).toContainText("deux");
  await onglet(page, "Claude 1").click();
  await expect(visible).toHaveCount(1);
  await expect(visible.locator(".xterm-rows")).not.toContainText("deux");
  await visible.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type("echo un");
  await page.keyboard.press("Enter");
  await expect(visible.locator(".xterm-rows")).toContainText("un");
  await onglet(page, "Claude 2").click();
  await expect(visible).toHaveCount(1);
  await expect(visible.locator(".xterm-rows")).toContainText("deux");
  await expect(visible.locator(".xterm-rows")).not.toContainText("echo un");
  await onglet(page, "main.rs").click();
  await expect(visible).toHaveCount(0);
  await expect(page.locator(".cm-editor:visible")).toHaveCount(1);
  await onglet(page, "Claude 2").click();
  const b = await boutonClaude(page).boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(480);
  expect(b.x + b.width).toBeLessThanOrEqual(800);

  // 4. Menu des onglets, « Fermer tous les onglets » (AC-068-8, AC-068-19) :
  // editeur.test.js REQ068_AC8_croix_suppr_et_menu_ferment_et_arretent, REQ068_AC19_fermer_tous_claude_d_abord_puis_sauvegarder.
});

test("REQ216_AC2_AC4_onglet_claude_repris_apres_sigterm_puis_sigkill", async ({ page }) => {
  const dossier = depotExemple();
  const note = temoin();
  // Le faux Claude garde sa conversation (`<uuid>.jsonl`) au premier lancement, note ses arguments et son dossier, puis ce qu'on lui tape.
  const claude = fauxClaude(
    `case "$1" in --session-id) mkdir -p "$HOME/.claude/projects/x"; : > "$HOME/.claude/projects/x/$2.jsonl";; esac
echo "$(pwd -P) $*" >> "${note}"
while read l; do echo "recu $l" >> "${note}"; done`,
  );
  yaide = await lancerYaide({ dossier, claude });
  await page.setViewportSize({ width: 1700, height: 1000 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ouvrirPourEcrire(page, "README.md");
  await boutonClaude(page).click();
  await expect(onglet(page, "Claude 1")).toHaveAttribute("aria-selected", "true");
  // « Claude 1 » dans le second groupe, nommé « revue ».
  const premier = page.locator(".cadre-groupe").first();
  const b = await premier.boundingBox();
  const barre = await premier.getByRole("tablist").boundingBox();
  await saisir(page, onglet(page, "Claude 1"));
  await page.mouse.move(b.x + b.width - 12, barre.y + barre.height + (b.y + b.height - barre.y - barre.height) / 2, { steps: 8 });
  await expect(premier.locator('[data-depot="droite"]')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".cadre-groupe")).toHaveCount(2);
  await onglet(page, "Claude 1").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Renommer l'onglet…" }).click();
  await page.getByRole("textbox", { name: "Nom de l'onglet" }).fill("revue");
  await page.keyboard.press("Enter");
  await gardeContient(page, "revue");
  const lancements = () => fs.readFileSync(note, "utf8").split("\n").filter((l) => l.includes("--"));
  await expect.poll(lancements).toHaveLength(1);
  const [, args] = lancements()[0].split(" ");
  expect(args).toBe("--session-id");
  const uuid = lancements()[0].split(" ")[2];
  const reel = fs.realpathSync(dossier);

  const verifier = async (n, mot) => {
    await page.reload();
    const second = page.locator(".cadre-groupe").nth(1);
    await expect(second.getByRole("tab", { name: "revue" })).toBeVisible();
    await expect(page.locator(".cadre-groupe").first().getByRole("tab", { name: "revue" })).toHaveCount(0);
    await expect.poll(lancements).toHaveLength(n);
    expect(lancements()[n - 1]).toBe(`${reel} --resume ${uuid}`);
    await second.getByRole("tab", { name: "revue" }).click();
    await expect(saisie(page)).toBeFocused();
    await expect(page.locator(".claude .terminal-attente")).toBeHidden();
    await page.keyboard.type(mot);
    await page.keyboard.press("Enter");
    await expect.poll(() => fs.readFileSync(note, "utf8")).toContain(`recu ${mot}`);
  };
  // AC-216-2 : arrêt par SIGTERM.
  yaide = await yaide.relancer();
  await verifier(2, "un");
  // AC-216-4 : arrêt par SIGKILL.
  await yaide.tuer();
  yaide = await yaide.relancer();
  await verifier(3, "deux");
});

const luminance = (rgb) => {
  const [r, g, b] = rgb.match(/\d+/g).slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test("REQ248_AC1_AC2_AC5_AC6_REQ249_AC1_AC2_AC3_AC4_AC5_AC6_parcours_209_210_theme_clair_de_claude_et_des_shells", async ({ page }) => {
  const dejaLance = temoin();
  yaide = await lancerYaide({ claude: fauxClaude(`if [ -e "${dejaLance}" ]; then echo "Error: Node.js"; exit 1; fi; touch "${dejaLance}"\nexec /bin/sh`) });
  // Chaque terminal Claude noté à son apparition : celui d'après rechargement doit naître clair.
  await page.addInitScript(() => {
    window.__themesNes = [];
    new MutationObserver(() => {
      for (const t of document.querySelectorAll(".claude > .terminal, .shells-corps > .terminal")) if (!t.__vu) { t.__vu = true; window.__themesNes.push(t.dataset.theme ?? "aucun"); }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ouvrirPourEcrire(page, "main.rs");
  await boutonClaude(page).click();
  const theme = page.getByRole("button", { name: "Thème clair de Claude" });
  const zone = page.locator('.claude .terminal-zone[aria-label="Claude 1"]');
  const couleur = (loc, prop) => loc.evaluate((e, p) => getComputedStyle(e)[p], prop);
  const SOMBRE = "rgb(24, 24, 24)";
  const CLAIR = "rgb(240, 240, 240)";

  // AC-248-1 : sombre au départ ; un clic passe le terminal en clair, le reste et le processus ne bougent pas.
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  expect(await couleur(zone, "backgroundColor")).toBe(SOMBRE);
  await saisie(page).focus();
  await page.keyboard.type("echo pid=[$$]");
  await page.keyboard.press("Enter");
  await expect(ecran(page)).toContainText(/pid=\[\d+\]/);
  const pid = (await ecran(page).innerText()).match(/pid=\[(\d+)\]/)[1];
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  await expect(theme).toBeFocused();
  expect(await couleur(zone, "backgroundColor")).toBe(CLAIR);
  await expect(ecran(page)).toContainText(`pid=[${pid}]`);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  expect(await couleur(arbre(page), "backgroundColor")).not.toBe(CLAIR);
  expect(await couleur(page.locator(".cadre-etat"), "backgroundColor")).toBe(SOMBRE);
  await saisie(page).focus();
  await page.keyboard.type("echo meme=[$$]");
  await page.keyboard.press("Enter");
  await expect(ecran(page)).toContainText(`meme=[${pid}]`);

  // AC-248-5 : `color-scheme` de la zone et de <html>, contraste du texte par défaut, info-bulle sombre.
  expect(await couleur(zone.locator("xpath=.."), "colorScheme")).toBe("light");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("dark");
  const texte = await ecran(page).evaluate((e) => getComputedStyle(e).color);
  expect(contraste(texte, CLAIR)).toBeGreaterThanOrEqual(4.5);
  await theme.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const bulle = page.getByRole("tooltip");
  await expect(bulle).toHaveText("Thème clair de Claude");
  expect(await couleur(bulle, "backgroundColor")).toBe("rgb(42, 42, 43)");

  // AC-248-6 : seul bouton à droite des onglets, contour de focus du thème clair, nom du terminal.
  await expect(page.locator(".onglets-droite:not(.ya-term-barre *) button")).toHaveCount(1);
  await saisie(page).focus();
  expect(await couleur(zone, "outlineColor")).toBe("rgb(0, 95, 184)");
  expect(await couleur(zone, "outlineWidth")).toBe("1px");

  // AC-249-1, AC-249-4, AC-249-5 : deux shells, `sleep 300` en cours dans le premier ; un clic les passe en clair, le reste ne bouge pas.
  const themeShells = page.getByRole("button", { name: "Thème clair des shells" });
  const zoneShell = (n) => page.locator(`.shells-corps .terminal-zone[aria-label="Shell ${n}"]`);
  const saisieShell = (n) => zoneShell(n).locator(".xterm-helper-textarea");
  await expect(themeShells).toHaveCount(0);
  const ongletsShell = page.getByRole("tab", { name: /^shell \d+$/ });
  await page.getByRole("button", { name: "Nouveau shell" }).click();
  await expect(ongletsShell).toHaveCount(1);
  await page.getByRole("button", { name: "Nouveau shell" }).click();
  await expect(ongletsShell).toHaveCount(2);
  const [nom1, nom2] = await ongletsShell.allTextContents();
  const [n1, n2] = [nom1, nom2].map((n) => Number(n.slice(6)));
  await onglet(page, nom1).click();
  await saisieShell(n1).focus();
  await page.keyboard.type("sleep 300 & echo sp=[$!]; wait");
  await page.keyboard.press("Enter");
  await expect(zoneShell(n1)).toContainText(/sp=\[\d+\]/);
  const sp = (await zoneShell(n1).innerText()).match(/sp=\[(\d+)\]/)[1];
  await expect(themeShells).toHaveAttribute("aria-pressed", "false");
  expect(await couleur(zoneShell(n1), "backgroundColor")).toBe(SOMBRE);
  await themeShells.click();
  await expect(themeShells).toHaveAttribute("aria-pressed", "true");
  await expect(themeShells).toBeFocused();
  for (const n of [n1, n2]) expect(await couleur(zoneShell(n), "backgroundColor")).toBe(CLAIR);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  expect(await couleur(page.locator(".ya-term-barre"), "backgroundColor")).toBe(SOMBRE);
  expect(await couleur(arbre(page), "backgroundColor")).not.toBe(CLAIR);
  expect(await couleur(page.locator(".claude:visible .terminal-zone"), "backgroundColor")).toBe(CLAIR);
  await expect(zoneShell(n1)).toContainText(`sp=[${sp}]`);
  await onglet(page, nom2).click();
  await saisieShell(n2).focus();
  await page.keyboard.type(`kill -0 ${sp} && echo vivant=ok`);
  await page.keyboard.press("Enter");
  await expect(zoneShell(n2)).toContainText("vivant=ok");
  // AC-249-5 : `color-scheme` de la zone et de <html>, contraste, info-bulle sombre.
  expect(await couleur(zoneShell(n2).locator("xpath=.."), "colorScheme")).toBe("light");
  const texteShell = await page.locator(".shells-corps .terminal:visible .xterm-rows").evaluate((e) => getComputedStyle(e).color);
  expect(contraste(texteShell, CLAIR)).toBeGreaterThanOrEqual(4.5);
  await themeShells.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const bulleShells = page.getByRole("tooltip");
  await expect(bulleShells).toHaveText("Thème clair des shells");
  expect(await couleur(bulleShells, "backgroundColor")).toBe("rgb(42, 42, 43)");
  // AC-249-4 : le bouton suit les onglets dans l'ordre de Tab, avant le terminal.
  await onglet(page, nom2).focus();
  await page.keyboard.press("Tab");
  await expect(themeShells).toBeFocused();

  // AC-248-2 : rechargé, le terminal naît clair, sans passer par le sombre.
  await page.reload();
  await expect(onglet(page, "Claude 1")).toHaveAttribute("aria-selected", "true");
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  expect(await couleur(zone, "backgroundColor")).toBe(CLAIR);
  // AC-249-2 : les shells reviennent en clair, sans passer par le sombre (Claude puis les deux shells).
  await expect(themeShells).toHaveAttribute("aria-pressed", "true");
  await expect(zoneShell(n1)).toBeAttached();
  await expect(zoneShell(n2)).toBeAttached();
  expect(await page.evaluate(() => window.__themesNes)).toEqual(expect.arrayContaining(["light"]));
  expect(await page.evaluate(() => window.__themesNes)).not.toContain("aucun");
  expect(await page.evaluate(() => window.__themesNes)).not.toContain("dark");
  for (const n of [n1, n2]) expect(await couleur(zoneShell(n), "backgroundColor")).toBe(CLAIR);
  // « Thème clair » de la barre de titre ne change pas le choix.
  await page.getByRole("button", { name: "Thème clair", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  await expect(themeShells).toHaveAttribute("aria-pressed", "true");
  expect(await couleur(zone, "backgroundColor")).toBe(CLAIR);
  for (const n of [n1, n2]) expect(await couleur(zoneShell(n), "backgroundColor")).toBe(CLAIR);
  await page.getByRole("button", { name: "Thème clair", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  for (const n of [n1, n2]) expect(await couleur(zoneShell(n), "backgroundColor")).toBe(CLAIR);

  // AC-248-6 : « Claude 2 » s'arrête avec le code 1 : message sur le fond sombre, le bouton reste, pressé.
  await boutonClaude(page).click();
  const alerte = page.getByRole("alert").filter({ hasText: "Claude Code s'est arrêté (code 1). Corrigez l'erreur ci-dessous, puis relancez Claude." });
  await expect(alerte).toBeVisible();
  await expect(alerte.locator("xpath=ancestor-or-self::*[@data-theme='light']")).toHaveCount(0);
  expect(await couleur(alerte, "colorScheme")).toBe("dark");
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".onglets-droite:not(.ya-term-barre *) button")).toHaveCount(1);
  // Un clic repasse tous les terminaux en sombre.
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  expect(await couleur(page.locator(".claude:visible .terminal-zone"), "backgroundColor")).toBe(SOMBRE);
  await onglet(page, "Claude 1").click();
  expect(await couleur(zone, "backgroundColor")).toBe(SOMBRE);

  // AC-249-3 et AC-249-6 : shells en clair, « Logs » actif ; console aux couleurs de Yaide, bouton entier et Tab vers « Sévérité ».
  await page.getByRole("button", { name: "Logs" }).click();
  await expect(onglet(page, "Logs")).toHaveAttribute("aria-selected", "true");
  await expect(themeShells).toBeVisible();
  expect(await couleur(page.locator(".shells-corps .ya-journal"), "backgroundColor")).not.toBe(CLAIR);
  await onglet(page, "Logs").focus();
  await page.keyboard.press("Tab");
  await expect(themeShells).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Sévérité")).toBeFocused();
  // 12 shells dans une zone étroite : le bouton reste entier, calé à droite, hors de la partie qui défile.
  await onglet(page, nom2).click();
  for (let i = 3; i <= 12; i++) {
    await page.getByRole("button", { name: "Nouveau shell" }).click();
    await expect(ongletsShell).toHaveCount(i);
  }
  const liste = page.locator(".ya-term-barre [role=tablist]");
  const mesures = async () => ({
    zone: await page.locator(".ya-term-barre").evaluate((e) => e.getBoundingClientRect().toJSON()),
    bouton: await themeShells.evaluate((e) => e.getBoundingClientRect().toJSON()),
    liste: await liste.evaluate((e) => ({ ...e.getBoundingClientRect().toJSON(), defile: e.scrollWidth > e.clientWidth })),
  });
  const m = await mesures();
  expect(m.liste.defile).toBe(true);
  expect(m.bouton.right).toBeLessThanOrEqual(m.zone.right);
  expect(m.bouton.left).toBeGreaterThanOrEqual(m.liste.right);
  expect(m.bouton.width).toBe(24);
  await expect(themeShells).toBeInViewport({ ratio: 1 });
  // Un shell réduit puis affiché par « Shells réduits » revient en clair, la barre garde le fond de Yaide.
  await page.getByRole("button", { name: "Réduire le shell" }).click();
  await page.getByRole("button", { name: "Shells réduits" }).click();
  await page.getByRole("menuitem").last().click();
  await expect(page.locator(".shells-corps .terminal:visible .terminal-zone")).toHaveCount(1);
  expect(await couleur(page.locator(".shells-corps .terminal:visible .terminal-zone"), "backgroundColor")).toBe(CLAIR);
  expect(await couleur(page.locator(".ya-term-barre"), "backgroundColor")).toBe(SOMBRE);
  // Un clic repasse tous les shells en sombre.
  await themeShells.click();
  await expect(themeShells).toHaveAttribute("aria-pressed", "false");
  expect(await couleur(page.locator(".shells-corps .terminal:visible .terminal-zone"), "backgroundColor")).toBe(SOMBRE);
});
