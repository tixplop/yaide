import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { mkdirSync, mkdtempSync, writeFileSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { depotExemple, lancerYaide, ouvrirYaide, tailleStable } from "./aides.js";

let dossier;

test.beforeAll(async () => {
  mkdirSync(resolve(process.env.TMPDIR ?? ".test-data"), { recursive: true });
  dossier = mkdtempSync(resolve(process.env.TMPDIR ?? ".test-data", "terminal-"));
  writeFileSync(
    resolve(dossier, "entree.js"),
    `import { terminal } from ${JSON.stringify(resolve("web/src/ui/terminal.js"))};
import { cadre } from ${JSON.stringify(resolve("web/src/ui/cadre.js"))};
import { zoneCode } from ${JSON.stringify(resolve("web/src/ui/zone-code.js"))};
import { changerTheme } from ${JSON.stringify(resolve("web/src/ui/theme.js"))};
window.zoneCode = zoneCode;
window.changerTheme = changerTheme;
window.terminal = terminal;
window.cadre = cadre;
window.toucheDocument = [];
document.addEventListener("keydown", (e) => window.toucheDocument.push([e.key, e.ctrlKey, e.shiftKey]));`,
  );
  await build({ entryPoints: [resolve(dossier, "entree.js")], bundle: true, outfile: resolve(dossier, "page.js") });
  copyFileSync("web/src/ui/tokens.css", resolve(dossier, "tokens.css"));
  copyFileSync("web/src/ui/composants.css", resolve(dossier, "composants.css"));
  writeFileSync(
    resolve(dossier, "index.html"),
    `<!doctype html><html><head><link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="composants.css"><link rel="stylesheet" href="page.css"><style>#h{width:800px;height:300px}</style></head>
<body><div id="h"></div><script src="page.js"></script></body></html>`,
  );
});

async function ouvrir(page, options = {}) {
  await page.goto(pathToFileURL(resolve(dossier, "index.html")).href);
  await page.evaluate((options) => {
    window.envoyes = [];
    const flux = Object.assign(new EventTarget(), { send: (d) => window.envoyes.push(d) });
    window.flux = flux;
    document.getElementById("h").append(window.terminal({ flux, nom: "Shell 1", ...options }));
  }, options);
}

test("REQ019_AC7_ctrl_maj_f_n_envoie_rien_au_shell_mais_ctrl_s_et_ctrl_p_oui", async ({ page }) => {
  await ouvrir(page);
  await page.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press("Control+s");
  await page.keyboard.press("Control+p");
  await page.keyboard.press("Control+Shift+F");
  expect(await page.evaluate(() => window.envoyes)).toEqual(["\x13", "\x10"]);
  expect(await page.evaluate(() => window.toucheDocument.some(([k, c, s]) => k.toLowerCase() === "f" && c && s))).toBe(true);
});

test("REQ028_AC7_terminal_a_un_contour_de_focus_visible", async ({ page }) => {
  await ouvrir(page);
  const contour = () => page.locator(".terminal-zone").evaluate((e) => getComputedStyle(e).outlineStyle);
  expect(await contour()).toBe("none");
  await page.locator(".xterm-helper-textarea").focus();
  expect(await contour()).toBe("solid");
});

test("REQ028_AC3_fond_et_couleur_ansi_viennent_des_tokens", async ({ page }) => {
  await ouvrir(page);
  const attendu = (token) =>
    page.evaluate((t) => {
      const d = document.createElement("i");
      d.style.color = `var(${t})`;
      document.body.append(d);
      return getComputedStyle(d).color;
    }, token);
  await page.evaluate(() => window.flux.dispatchEvent(new MessageEvent("message", { data: "\x1b[31mrouge\x1b[0m" })));
  const span = page.locator(".terminal-zone .xterm-rows span", { hasText: "rouge" }).first();
  // Le terminal s'ajuste à sa zone après l'écriture : l'élément peut être remplacé, on relit.
  const rouge = await attendu("--git-deleted");
  await expect.poll(() => span.evaluate((e) => getComputedStyle(e).color)).toBe(rouge);
  expect(await page.locator(".terminal-zone .xterm-screen").evaluate((e) => getComputedStyle(e.closest(".xterm")).backgroundColor)).toBe(await attendu("--bg-000"));
});

test("REQ028_AC9_a_800_par_480_les_zones_du_cadre_ne_se_superposent_pas", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  await page.goto(pathToFileURL(resolve(dossier, "index.html")).href);
  await page.evaluate(() => {
    const t = (balise, texte) => Object.assign(document.createElement(balise), { textContent: texte });
    document.body.replaceChildren(
      window.cadre({ barreTitre: { projet: "haut" }, rail: { onglets: t("span", "rail") }, panneau: { titre: "Fichiers", corps: t("p", "corps") }, principal: { ongletsFichiers: t("div", "onglets"), code: t("div", "code"), shells: t("div", "shells") } }),
    );
  });
  const boite = async (sel) => page.locator(sel).first().boundingBox();
  const [haut, rail, panneau, principal] = await Promise.all([".cadre-barre", ".cadre-rail", ".cadre-panneau", ".cadre-principal"].map(boite));
  expect(rail.x + rail.width).toBeLessThanOrEqual(panneau.x + 1);
  expect(panneau.x + panneau.width).toBeLessThanOrEqual(principal.x + 1);
  expect(haut.y + haut.height).toBeLessThanOrEqual(rail.y + 1);
  expect(Math.round(haut.height)).toBe(35);
  expect(Math.round(rail.width)).toBe(48);
  expect(Math.round(panneau.width)).toBe(280);
  const code = await boite(".cadre-code");
  const shells = await boite(".cadre-shells");
  expect(code.y + code.height).toBeLessThanOrEqual(shells.y + 1);
  expect(Math.abs(shells.height / principal.height - 0.35)).toBeLessThan(0.02);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  await page.setViewportSize({ width: 700, height: 400 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(true);
});

test("REQ038_AC2_changer_de_theme_garde_le_texte_de_l_editeur_et_la_sortie_du_shell", async ({ page }) => {
  await ouvrir(page);
  await page.evaluate(() => document.getElementById("h").append(window.zoneCode({ contenu: "", nom: "a.txt" })));
  await page.locator(".cm-content").click();
  await page.keyboard.type("mon texte");
  await page.evaluate(() => window.flux.dispatchEvent(new MessageEvent("message", { data: "sortie du shell\r\n" })));
  await expect(page.locator(".terminal-zone")).toContainText("sortie du shell");
  const fonds = () => page.evaluate(() => [getComputedStyle(document.querySelector(".cm-editor")).backgroundColor, getComputedStyle(document.querySelector(".xterm")).backgroundColor]);
  const [edSombre, tmSombre] = await fonds();
  await page.evaluate(() => window.changerTheme("light"));
  await expect.poll(async () => (await fonds())[1]).not.toBe(tmSombre);
  expect((await fonds())[0]).not.toBe(edSombre);
  await expect(page.locator(".cm-content")).toHaveText("mon texte");
  await expect(page.locator(".terminal-zone")).toContainText("sortie du shell");
  await page.evaluate(() => window.changerTheme("dark"));
  await expect.poll(async () => (await fonds())[1]).toBe(tmSombre);
  await expect(page.locator(".cm-content")).toHaveText("mon texte");
  await expect(page.locator(".terminal-zone")).toContainText("sortie du shell");
});

test("REQ102_AC1_AC3_AC4_ctrl_c_copie_la_selection_en_texte_simple_et_ctrl_v_colle", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "presse-papiers réel : Chromium seul");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await ouvrir(page);
  await page.evaluate(() => window.flux.dispatchEvent(new MessageEvent("message", { data: "bonjour\r\n\x1b[31mrouge\x1b[0m" })));
  const rangees = page.locator(".terminal-zone .xterm-rows > div");
  await expect(rangees.nth(1)).toContainText("rouge");
  const h = await rangees.nth(0).boundingBox();
  const z = await page.locator(".terminal-zone .xterm-screen").boundingBox();
  await page.mouse.move(z.x + 1, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(z.x + z.width - 2, h.y + h.height * 1.5, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("Control+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("bonjour\nrouge");
  expect(await page.evaluate(() => window.envoyes)).toEqual([]);
  await page.evaluate(() => navigator.clipboard.writeText("echo collé\nls"));
  await page.keyboard.press("Control+v");
  const recu = await page.evaluate(() => window.envoyes.join(""));
  expect(recu.replace(/\r\n?|\n/g, "\n")).toBe("echo collé\nls");
  expect(recu).not.toContain("\x16");
});

// REQ-289 : la souris d'un terminal où un programme la capture.
const recevoir = (page, texte) => page.evaluate((d) => window.flux.dispatchEvent(new MessageEvent("message", { data: d })), texte);
const mode = (page) => page.evaluate(() => document.querySelector(".terminal").term.modes.mouseTrackingMode);
const selection = (page) => page.evaluate(() => document.querySelector(".terminal").term.getSelection());
async function grille(page) {
  const z = await page.locator(".terminal-zone .xterm-screen").boundingBox();
  const { cols, rows } = await page.evaluate(() => ({ cols: document.querySelector(".terminal").term.cols, rows: document.querySelector(".terminal").term.rows }));
  const l = z.width / cols;
  const h = z.height / rows;
  // Centre de la cellule (colonne, ligne) de rang 0 ; `code` : sa position 1 pour 1 dans les codes envoyés.
  return { x: (c) => z.x + (c + 0.5) * l, y: (r) => z.y + (r + 0.5) * h, bord: (c) => z.x + c * l + 1, code: (c, r) => `${c + 1};${r + 1}` };
}
async function preparer(page, sequences, options) {
  await ouvrir(page, options);
  await page.locator(".xterm-helper-textarea").focus();
  await recevoir(page, `${sequences}bonjour monde`);
  await expect(page.locator(".terminal-zone .xterm-rows > div").nth(0)).toContainText("bonjour monde");
  await expect.poll(() => mode(page)).not.toBe("none");
  await page.evaluate(() => (window.envoyes.length = 0));
}
const vider = (page) => page.evaluate(() => (window.envoyes.length = 0));
const envoyes = (page) => page.evaluate(() => window.envoyes);

test("REQ289_AC1_AC2_AC3_AC5_glisser_selectionne_le_clic_part_au_relachement_les_autres_gestes_inchanges", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "presse-papiers réel : Chromium seul");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await preparer(page, "\x1b[?1002h\x1b[?1006h");
  const g = await grille(page);
  // AC-289-1 : glisser sur « bonjour », Ctrl+C.
  await page.mouse.move(g.bord(0), g.y(0));
  await page.mouse.down();
  await page.mouse.move(g.bord(7), g.y(0), { steps: 5 });
  await page.mouse.up();
  expect(await selection(page)).toBe("bonjour");
  expect(await envoyes(page)).toEqual([]);
  await page.keyboard.press("Control+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("bonjour");
  expect(await envoyes(page)).toEqual([]);
  // AC-289-2 : clic simple loin de là, rien à l'appui, appui puis relâchement au relâchement.
  await page.mouse.move(g.x(20), g.y(5));
  await page.mouse.down();
  expect(await envoyes(page)).toEqual([]);
  await page.mouse.up();
  const p = g.code(20, 5);
  expect(await envoyes(page)).toEqual([`\x1b[<0;${p}M`, `\x1b[<0;${p}m`]);
  // AC-289-3 : double clic sur « bonjour », triple clic sur « monde » ; seul le premier clic part.
  await vider(page);
  await page.mouse.click(g.x(2), g.y(0), { clickCount: 2 });
  expect(await selection(page)).toBe("bonjour");
  expect(await envoyes(page)).toEqual([`\x1b[<0;${g.code(2, 0)}M`, `\x1b[<0;${g.code(2, 0)}m`]);
  await vider(page);
  await page.mouse.click(g.x(10), g.y(0), { clickCount: 3 });
  expect(await selection(page)).toBe("bonjour monde");
  expect(await envoyes(page)).toEqual([`\x1b[<0;${g.code(10, 0)}M`, `\x1b[<0;${g.code(10, 0)}m`]);
  // Double clic dans une zone vide : le programme ne reçoit que le premier clic.
  await vider(page);
  await page.mouse.click(g.x(30), g.y(8), { clickCount: 2 });
  expect(await envoyes(page)).toEqual([`\x1b[<0;${g.code(30, 8)}M`, `\x1b[<0;${g.code(30, 8)}m`]);
  // AC-289-5 : Maj+glisser sélectionne sans rien envoyer ; molette, clics droit, du milieu et Ctrl+clic comme avant.
  await vider(page);
  await page.keyboard.down("Shift");
  await page.mouse.move(g.bord(8), g.y(0));
  await page.mouse.down();
  await page.mouse.move(g.bord(13), g.y(0), { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect(await selection(page)).toBe("monde");
  expect(await envoyes(page)).toEqual([]);
  await page.mouse.move(g.x(20), g.y(3));
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await envoyes(page)).length).toBeGreaterThan(0);
  expect((await envoyes(page)).every((c) => c.startsWith(`\x1b[<65;`) && c.endsWith("M"))).toBe(true);
  for (const [bouton, code] of [["right", 2], ["middle", 1]]) {
    await vider(page);
    await page.mouse.move(g.x(22), g.y(6));
    await page.mouse.down({ button: bouton });
    expect(await envoyes(page)).toEqual([`\x1b[<${code};${g.code(22, 6)}M`]);
    await page.mouse.up({ button: bouton });
    // Le clic du milieu colle aussi la sélection primaire de Linux, comme avant : on ne regarde que les codes de la souris.
    expect((await envoyes(page)).slice(0, 2)).toEqual([`\x1b[<${code};${g.code(22, 6)}M`, `\x1b[<${code};${g.code(22, 6)}m`]);
  }
  await vider(page);
  await page.keyboard.down("Control");
  await page.mouse.move(g.x(24), g.y(7));
  await page.mouse.down();
  expect(await envoyes(page)).toEqual([`\x1b[<16;${g.code(24, 7)}M`]);
  await page.mouse.up();
  await page.keyboard.up("Control");
});

test("REQ289_AC4_la_selection_reste_quand_la_souris_bouge_sans_bouton_jusqu_au_clic", async ({ page }) => {
  await preparer(page, "\x1b[?1003h\x1b[?1006h");
  const g = await grille(page);
  await page.mouse.move(g.bord(0), g.y(0));
  await page.mouse.down();
  await page.mouse.move(g.bord(7), g.y(0), { steps: 5 });
  await page.mouse.up();
  expect(await selection(page)).toBe("bonjour");
  await vider(page);
  await page.mouse.move(g.x(30), g.y(6), { steps: 5 });
  await page.mouse.move(g.x(5), g.y(2), { steps: 5 });
  expect(await selection(page)).toBe("bonjour");
  expect(await envoyes(page)).toEqual([]);
  // Un clic simple retire la sélection : les mouvements repartent.
  await page.mouse.click(g.x(40), g.y(9));
  expect(await selection(page)).toBe("");
  await vider(page);
  await page.mouse.move(g.x(10), g.y(4), { steps: 3 });
  await expect.poll(async () => (await envoyes(page)).some((c) => c.startsWith("\x1b[<35;"))).toBe(true);
});

test("REQ289_AC6_session_claude_glisser_va_au_programme_et_ne_selectionne_rien", async ({ page }) => {
  await preparer(page, "\x1b[?1002h\x1b[?1006h", { codesClaude: true });
  const g = await grille(page);
  await page.mouse.move(g.bord(0), g.y(0));
  await page.mouse.down();
  await page.mouse.move(g.bord(7), g.y(0), { steps: 5 });
  await page.mouse.up();
  const recus = await envoyes(page);
  expect(recus[0]).toBe(`\x1b[<0;${g.code(0, 0)}M`);
  expect(recus.some((c) => c.startsWith("\x1b[<32;"))).toBe(true);
  expect(recus.at(-1)).toMatch(new RegExp(`^\\x1b\\[<0;\\d+;1m$`));
  expect(await selection(page)).toBe("");
});

test("REQ289_AC7_vrai_vi_glisser_puis_ctrl_c_copie_un_clic_deplace_le_curseur", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "presse-papiers réel : Chromium seul");
  const version = spawnSync("vi", ["--version"], { encoding: "utf8" });
  test.skip(version.error || !/VIM - Vi IMproved/.test(version.stdout), "vi absent ou différent de vim");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const dossier = depotExemple();
  const yaide = await lancerYaide({ dossier, shell: "/bin/sh" });
  try {
    writeFileSync(`${dossier}/vi.txt`, "premiere ligne\ndeuxieme ligne\ntroisieme ligne\n");
    await ouvrirYaide(page, yaide.origine);
    await tailleStable(page);
    const t = page.locator(".terminal:not(.xterm):visible");
    await t.locator(".xterm-helper-textarea").focus();
    await page.keyboard.type("vi vi.txt");
    await page.keyboard.press("Enter");
    const mode = () => t.evaluate((e) => e.term.modes.mouseTrackingMode);
    await expect.poll(mode).not.toBe("none");
    await expect(t.locator(".xterm-rows")).toContainText("troisieme ligne");
    const ecran = await t.locator(".xterm-screen").boundingBox();
    const dim = await t.evaluate((e) => ({ cols: e.term.cols, rows: e.term.rows }));
    const l = ecran.width / dim.cols;
    const h = ecran.height / dim.rows;
    const ligne = (texte) => t.evaluate((e, tx) => {
      const b = e.term.buffer.active;
      for (let i = 0; i < e.term.rows; i++) if (b.getLine(i).translateToString(true).startsWith(tx)) return i;
      return -1;
    }, texte);
    const r2 = await ligne("deuxieme");
    const r3 = await ligne("troisieme");
    expect(r2).toBeGreaterThanOrEqual(0);
    // Glisser sur « deuxieme » (colonnes 0 à 8), puis Ctrl+C.
    await page.mouse.move(ecran.x + 1, ecran.y + (r2 + 0.5) * h);
    await page.mouse.down();
    await page.mouse.move(ecran.x + 8 * l + l / 2, ecran.y + (r2 + 0.5) * h, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.press("Control+c");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("deuxieme");
    // Clic simple sur la troisième ligne, colonne 4 : le curseur de vi y va.
    await page.mouse.click(ecran.x + 4.5 * l, ecran.y + (r3 + 0.5) * h);
    await expect.poll(() => t.evaluate((e) => [e.term.buffer.active.cursorY, e.term.buffer.active.cursorX])).toEqual([r3, 4]);
  } finally {
    await yaide.arreter();
  }
});
