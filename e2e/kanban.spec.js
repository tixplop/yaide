import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, avancer, ouvrirPourEcrire } from "./aides.js";
import { lancerRelais } from "./relais.js";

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
    await expect(page.getByRole("button", { name: "Mode Édition" })).toHaveAttribute("aria-pressed", "true");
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
    const mode = page.getByRole("button", { name: "Mode Édition" });
    await mode.focus();
    await page.keyboard.press("Enter");
    await expect(mode).toHaveAttribute("aria-pressed", "false");
    await expect(mode).toBeFocused();
    await page.keyboard.press("Space");
    await expect(mode).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Space");
    await expect(mode).toHaveAttribute("aria-pressed", "false");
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
    await page.keyboard.press("Control+s");
    await expect.poll(() => JSON.parse(fs.readFileSync(fichier, "utf8")).cards.find((c) => c.id === "card1")?.lane).toBe("lane2"); // `?.` : `expect.poll` ne réessaie pas une exception, et la sauvegarde automatique peut être en retard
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

// P-178 : cartes avec échéance et complexité, dialogue d'une carte, traits entre colonnes et fonds de swimlanes.
test.describe("P-178", () => {
  test.use({ locale: "fr-FR", timezoneId: "Pacific/Honolulu" });

  test("REQ212_AC10_REQ218_AC4_AC7_AC9_REQ219_AC1_AC2_AC3_AC4_REQ220_AC1_AC3_parcours_P178_cartes_dialogue_traits_et_fonds_mesures", async ({ page }) => {
    const dossier = depotExemple();
    fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
    const colonnes = [{ id: "col1", name: "à faire" }, { id: "col2", name: "En cours" }, { id: "col3", name: "Fait" }];
    const lanes = [{ id: "lane1", name: "Équipe A" }, { id: "lane2", name: "Équipe B" }];
    const carte = (id, name, extra) => ({ id, column: "col1", name, description: "", color: "blue", ...extra });
    const cards = [
      { ...carte("card1", "Écrire la doc", { complexity: "M", due: "2026-03-12" }), lane: "lane1" },
      { ...carte("card2", "Relire", { color: "none" }), lane: "lane1" },
    ];
    const ecrire = (nom, doc) => fs.writeFileSync(path.join(dossier, "docs", nom), JSON.stringify({ version: 1, ...doc }, null, 2) + "\n");
    ecrire("suivi.jkbn", { columns: colonnes, lanes, cards });
    const nomLong = "Reprendre toute la partie sur les déclencheurs, avec les captures de la vue Agents et du workflow d'exemple, puis la relire";
    ecrire("long.jkbn", { columns: colonnes, cards: [{ id: "card1", column: "col1", name: nomLong, complexity: "XXL", due: "2026-11-30" }] });
    fs.writeFileSync(path.join(dossier, "docs", "a.md"), "# A\n");
    fs.writeFileSync(path.join(dossier, "docs", "casse.jkbn"), "{");
    ecrire("vide.jkbn", { columns: [{ id: "col1", name: "" }], cards: [] });
    ecrire("sans.jkbn", { columns: colonnes, cards: cards.map((c) => ({ ...c, lane: undefined })) });
    const yaide = await lancerYaide({ dossier });
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
      await ligne(page, "docs").click();
      await ligne(page, "suivi.jkbn").dblclick();
      await expect(page.getByRole("button", { name: "Mode Édition" })).toHaveAttribute("aria-pressed", "false");
      const rect = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; });

      // REQ-220 AC-1, AC-3 : titres « À faire » (nom enregistré `à faire`), 16 / 22 px, 600, centrés ; nom de swimlane à 11 px.
      const titre = page.locator(".ya-kanban-tete:visible").first();
      await expect(titre).toHaveText("À faire");
      await expect(titre).toHaveAttribute("title", "À faire");
      expect(await titre.evaluate((e) => e.tagName)).toBe("H3");
      const styleTitre = await titre.evaluate((e) => { const s = getComputedStyle(e); return { taille: s.fontSize, ligne: s.lineHeight, graisse: s.fontWeight, align: s.textAlign }; });
      expect(styleTitre).toEqual({ taille: "16px", ligne: "22px", graisse: "600", align: "center" });
      expect(await page.locator(".ya-kanban-bande h3").first().evaluate((e) => getComputedStyle(e).fontSize)).toBe("11px");
      const centres = await page.locator(".ya-kanban-tete:visible").evaluateAll((l) => l.map((h) => { const r = document.createRange(); r.selectNodeContents(h); const t = r.getBoundingClientRect(); const c = h.getBoundingClientRect(); return Math.abs(t.x + t.width / 2 - (c.x + c.width / 2)); }));
      centres.forEach((d) => expect(d).toBeLessThanOrEqual(1));

      // AC-218-4 : sur la ligne du bas, « M » dans le coin en bas à droite, badge à sa gauche ; hauteurs.
      const doc = page.getByRole("button", { name: "Écrire la doc" });
      const relire = page.getByRole("button", { name: "Relire" });
      const cd = await rect(doc);
      const cr = await rect(relire);
      const badge = doc.locator(".ya-kanban-echeance");
      const taille = doc.locator(".ya-kanban-complexite");
      await expect(badge).toHaveText("12/03/2026");
      await expect(taille).toHaveText("M");
      await expect(badge).toHaveAttribute("aria-hidden", "true");
      await expect(taille).toHaveAttribute("aria-hidden", "true");
      const intérieur = await doc.evaluate((e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { droite: r.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth), bas: r.bottom - parseFloat(s.paddingBottom) - parseFloat(s.borderBottomWidth) }; });
      const b = await rect(badge);
      const m = await rect(taille);
      const nom = await rect(doc.locator(".ya-kanban-carte-nom"));
      expect(b.y).toBeGreaterThanOrEqual(nom.b);
      expect(Math.abs(m.r - intérieur.droite)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.b - intérieur.bas)).toBeLessThanOrEqual(1);
      expect(b.r).toBeLessThanOrEqual(m.x);
      expect(Math.abs(b.y + b.h / 2 - (m.y + m.h / 2))).toBeLessThanOrEqual(1);
      // La ligne du bas porte le badge et « M » ; elle est au bas du contenu de la carte, sur 18 px.
      const bas = await rect(doc.locator(".ya-kanban-bas"));
      expect(bas.h).toBe(18);
      expect(Math.abs(bas.b - intérieur.bas)).toBeLessThanOrEqual(1);
      expect(b.y).toBeGreaterThanOrEqual(bas.y - 1);
      expect(b.b).toBeLessThanOrEqual(bas.b + 1);
      expect(cr.h).toBe(32);
      expect(cd.w).toBe(cr.w);
      expect(cd.h - cr.h).toBeGreaterThanOrEqual(20);
      expect(cd.h - cr.h).toBeLessThanOrEqual(24);
      await expect(relire.locator(".ya-kanban-echeance, .ya-kanban-complexite")).toHaveCount(0);

      // AC-219-2 : traits d'un pixel entre les colonnes, avec swimlanes.
      const traits = async () => {
        const g = await rect(page.locator(".ya-kanban-grille:visible"));
        const lesTraits = page.locator(".ya-kanban-trait:visible");
        const t = [];
        for (let i = 0; i < (await lesTraits.count()); i++) t.push(await rect(lesTraits.nth(i)));
        const cases = page.locator(".ya-kanban-grille:visible .ya-kanban-bloc");
        const bas = Math.max(...(await cases.evaluateAll((l) => l.map((e) => e.getBoundingClientRect().bottom))));
        return { g, t, bas };
      };
      const verifierTraits = async (suffixe) => {
        const { g, t, bas } = await traits();
        expect(t).toHaveLength(2);
        const gauche = await rect(page.locator(`[role=group][aria-label="à faire${suffixe}"]`));
        const milieu = await rect(page.locator(`[role=group][aria-label="En cours${suffixe}"]`));
        const droite = await rect(page.locator(`[role=group][aria-label="Fait${suffixe}"]`));
        t.forEach((x) => {
          expect(x.w).toBe(1);
          expect(Math.abs(x.y - g.y)).toBeLessThanOrEqual(1);
          expect(Math.abs(x.b - bas), JSON.stringify({ x, g, bas })).toBeLessThanOrEqual(1);
        });
        expect(t[0].x).toBeGreaterThanOrEqual(gauche.r);
        expect(t[0].x + 1).toBeLessThanOrEqual(milieu.x);
        expect(t[1].x).toBeGreaterThanOrEqual(milieu.r);
        expect(t[1].x + 1).toBeLessThanOrEqual(droite.x);
        await expect(page.locator(".ya-kanban-trait[aria-hidden=true]:visible")).toHaveCount(2);
        return g;
      };
      await verifierTraits(", Équipe A");

      // REQ-220 AC-1, AC-3 : en Édition, champ « Nom de la colonne 1 » tel qu'enregistré, 16 px, 600, centré ; nom de 60 caractères coupé par « … » dans les deux modes.
      await page.getByRole("button", { name: "Mode Édition" }).click();
      const champ1 = page.getByRole("textbox", { name: "Nom de la colonne 1" });
      await expect(champ1).toHaveValue("à faire");
      expect(await champ1.evaluate((e) => { const s = getComputedStyle(e); return { taille: s.fontSize, graisse: s.fontWeight, align: s.textAlign }; })).toEqual({ taille: "16px", graisse: "600", align: "center" });
      const champ3 = page.getByRole("textbox", { name: "Nom de la colonne 3" });
      await champ3.fill("n".repeat(60));
      expect(await champ3.evaluate((e) => { e.blur(); const s = getComputedStyle(e); return { coupe: e.scrollWidth > e.clientWidth, points: s.textOverflow }; })).toEqual({ coupe: true, points: "ellipsis" });
      await page.getByRole("button", { name: "Mode Édition" }).click();
      const long60 = page.locator(".ya-kanban-tete:visible").nth(2);
      await expect(long60).toHaveText("N" + "n".repeat(59));
      expect(await long60.evaluate((e) => { const s = getComputedStyle(e); return { coupe: e.scrollWidth > e.clientWidth, points: s.textOverflow, espace: s.whiteSpace, h: e.getBoundingClientRect().height }; })).toEqual({ coupe: true, points: "ellipsis", espace: "nowrap", h: 28 });
      await page.getByRole("button", { name: "Mode Édition" }).click();
      await champ3.fill("Fait");
      await page.getByRole("button", { name: "Mode Édition" }).click();

      // AC-219-3 et AC-219-4 : fonds calculés et contraste du nom, dans les deux thèmes.
      const lire = () => page.evaluate(() => {
        const css = (e, p) => getComputedStyle(e)[p];
        const sonde = (v) => { const d = document.createElement("div"); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
        const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        const fonds = [...document.querySelectorAll(".ya-kanban-fond")];
        const fond = css(fonds[0], "backgroundColor");
        const nom = [...document.querySelectorAll(".ya-kanban-bande h3")].find((h) => h.textContent.trim().toLowerCase() === "équipe a");
        return {
          fonds: fonds.map((f) => css(f, "backgroundColor")),
          cachés: fonds.map((f) => f.getAttribute("aria-hidden")),
          zone: sonde("--bg-200"),
          contraste: contraste(css(nom, "color"), fond),
        };
      });
      const attendus = { dark: "rgb(37, 40, 45)", light: "rgb(240, 243, 247)" };
      for (const theme of ["dark", "light"]) {
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        const v = await lire();
        expect(v.fonds).toEqual([attendus[theme], attendus[theme]]);
        expect(v.cachés).toEqual(["true", "true"]);
        expect(v.fonds[0]).not.toBe(v.zone);
        expect(v.contraste).toBeGreaterThanOrEqual(4.5);
      }
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));

      // AC-219-2 et AC-219-4 en Édition : « Ajouter une swimlane » sous le dernier fond, aucun trait ne le traverse.
      await page.getByRole("button", { name: "Mode Édition" }).click();
      await verifierTraits(", Équipe A");
      const ajout = await rect(page.getByRole("button", { name: "Ajouter une swimlane" }));
      const fonds = page.locator(".ya-kanban-fond");
      const dernierFond = await rect(fonds.last());
      expect(ajout.y).toBeGreaterThanOrEqual(dernierFond.b);
      const tr = page.locator(".ya-kanban-trait:visible");
      for (let i = 0; i < (await tr.count()); i++) expect((await rect(tr.nth(i))).b).toBeLessThanOrEqual(ajout.y);

      // Sans swimlane : traits, aucun fond, en Édition puis en Utilisation.
      await ligne(page, "sans.jkbn").dblclick();
      await expect(page.getByRole("tab", { name: "sans.jkbn" })).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(".ya-kanban-fond:visible")).toHaveCount(0);
      for (let i = 0; i < 2; i++) {
        await page.getByRole("button", { name: "Mode Édition" }).click();
        await verifierTraits("");
      }
      await expect(page.getByRole("button", { name: "Mode Édition" })).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator(".ya-kanban-trait:visible")).toHaveCount(2);

      // REQ-220 AC-3 : colonne au nom vide, « Sans nom » centré dans les deux modes.
      await ligne(page, "vide.jkbn").dblclick();
      await expect(page.getByRole("tab", { name: "vide.jkbn" })).toHaveAttribute("aria-selected", "true");
      const sansNom = page.locator(".ya-kanban-tete:visible");
      await expect(sansNom).toHaveText("Sans nom");
      expect(await sansNom.evaluate((h) => getComputedStyle(h).textAlign)).toBe("center");
      expect(await sansNom.evaluate((h) => { const r = document.createRange(); r.selectNodeContents(h); const t = r.getBoundingClientRect(); const c = h.getBoundingClientRect(); return Math.abs(t.x + t.width / 2 - (c.x + c.width / 2)); })).toBeLessThanOrEqual(1);
      await page.getByRole("button", { name: "Mode Édition" }).click();
      const champVide = page.getByRole("textbox", { name: "Nom de la colonne 1" });
      await expect(champVide).toHaveValue("");
      await expect(champVide).toHaveAttribute("placeholder", "Sans nom");
      expect(await champVide.evaluate((e) => getComputedStyle(e).textAlign)).toBe("center");
      await champVide.fill("à faire");
      await page.getByRole("button", { name: "Mode Édition" }).click();
      await expect(page.locator(".ya-kanban-tete:visible")).toHaveText("À faire");

      // AC-218-9 : nom de trois lignes terminé par « … », puis badge et « XXL » entiers sur une seule ligne.
      await ligne(page, "long.jkbn").dblclick();
      await expect(page.getByRole("tab", { name: "long.jkbn" })).toHaveAttribute("aria-selected", "true");
      const longue = page.locator(".ya-kanban-carte:visible").first();
      const lnom = longue.locator(".ya-kanban-carte-nom");
      const ln = await lnom.evaluate((e) => ({ h: e.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(e).lineHeight), tronque: e.scrollHeight > e.clientHeight }));
      expect(ln.h).toBe(3 * ln.lh);
      expect(ln.tronque).toBe(true);
      const lb = await rect(longue.locator(".ya-kanban-echeance"));
      const lm = await rect(longue.locator(".ya-kanban-complexite"));
      await expect(longue.locator(".ya-kanban-echeance")).toHaveText("30/11/2026");
      await expect(longue.locator(".ya-kanban-complexite")).toHaveText("XXL");
      expect(lb.h).toBe(18);
      expect(lb.r).toBeLessThanOrEqual(lm.x);
      expect(Math.abs(lb.y + lb.h / 2 - (lm.y + lm.h / 2))).toBeLessThanOrEqual(1);
      expect(lm.h).toBeLessThanOrEqual(18);
      const entiers = await longue.evaluate((c) => [...c.querySelectorAll(".ya-kanban-echeance, .ya-kanban-complexite")].map((e) => e.scrollWidth <= e.clientWidth));
      expect(entiers).toEqual([true, true]);
      const lc = await rect(longue);
      const case1 = await rect(page.locator('[role=group][aria-label="à faire"]:visible'));
      expect(lc.x).toBeGreaterThanOrEqual(case1.x);
      expect(lc.r).toBeLessThanOrEqual(case1.r);
      expect(lc.w).toBeGreaterThanOrEqual(case1.w - 24);

      // AC-212-10 : groupe de 320 px, « Mode Édition » entier à droite des onglets qui défilent, présent selon l'onglet actif.
      await ligne(page, "a.md").dblclick();
      await ligne(page, "casse.jkbn").dblclick();
      const groupe = page.locator(".cadre-groupe").filter({ has: page.getByRole("tab", { name: "a.md" }) });
      await groupe.evaluate((g) => { g.style.flex = "0 0 320px"; g.style.width = "320px"; g.style.maxWidth = "320px"; });
      const modeBtn = groupe.getByRole("button", { name: "Mode Édition" });
      await expect(modeBtn).toHaveCount(0);
      await page.getByRole("tab", { name: "a.md" }).click();
      await expect(modeBtn).toHaveCount(0);
      await page.getByRole("tab", { name: "suivi.jkbn" }).click();
      await expect(modeBtn).toHaveCount(1);
      await expect(modeBtn).toHaveAttribute("aria-pressed", "true");
      const rg = await rect(groupe);
      expect(rg.w).toBeLessThanOrEqual(321);
      const rb = await rect(modeBtn);
      const rt = await rect(groupe.getByRole("tablist"));
      expect(rb.w).toBe(24);
      expect(rb.h).toBe(24);
      expect(rb.x).toBeGreaterThanOrEqual(rg.x);
      expect(rb.r).toBeLessThanOrEqual(rg.r + 1);
      expect(rt.w).toBeLessThanOrEqual(rg.w);
      // Les onglets défilent : on va au bout, le bouton reste entier, à droite et touché par le pointeur.
      const liste = groupe.getByRole("tablist");
      expect(await liste.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
      await liste.evaluate((e) => { e.scrollLeft = e.scrollWidth; });
      const apresDefil = await rect(modeBtn);
      expect(apresDefil.x).toBeGreaterThanOrEqual(rg.x);
      expect(apresDefil.r).toBeLessThanOrEqual(rg.r + 1);
      expect(Math.abs(apresDefil.x - rb.x)).toBeLessThanOrEqual(1);
      expect(await modeBtn.evaluate((e) => { const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e === h || e.contains(h); })).toBe(true);
      const ombre = async () => { await page.mouse.move(0, 0); return modeBtn.evaluate((e) => getComputedStyle(e).boxShadow); };
      expect(await ombre()).not.toBe("none");
      await modeBtn.click();
      await expect(modeBtn).toHaveAttribute("aria-pressed", "false");
      expect(await ombre()).toBe("none");
      await page.getByRole("tab", { name: "casse.jkbn" }).click();
      await expect(modeBtn).toHaveCount(0);
      await page.getByRole("tab", { name: "suivi.jkbn" }).click();
      await expect(modeBtn).toHaveAttribute("aria-pressed", "false");
      await modeBtn.click();
      await expect(modeBtn).toHaveAttribute("aria-pressed", "true");

      // Dialogue (AC-219-1, AC-218-7) sur le premier kanban.
      await page.getByRole("tab", { name: "suivi.jkbn" }).click();
      await page.getByRole("button", { name: "Mode Édition" }).click();
      await page.getByRole("button", { name: "Ajouter une carte dans Fait, Équipe B" }).click();
      const dlg = page.getByRole("dialog", { name: "Nouvelle carte" });
      const description = dlg.getByRole("textbox", { name: "Description" });
      const mesure = () => description.evaluate((e) => ({ ch: e.clientHeight, sh: e.scrollHeight, lh: parseFloat(getComputedStyle(e).lineHeight) }));
      const avant = await rect(dlg);
      const vide = await mesure();
      expect(vide.ch).toBeGreaterThanOrEqual(6 * vide.lh);
      await description.fill(["1", "2", "3", "4", "5", "6"].join("\n"));
      const six = await mesure();
      expect(six.sh).toBeLessThanOrEqual(six.ch);
      await description.fill(Array.from({ length: 10 }, (_, i) => String(i + 1)).join("\n"));
      const dix = await mesure();
      expect(dix.sh).toBeGreaterThan(dix.ch);
      expect(dix.ch).toBe(six.ch);
      const apres = await rect(dlg);
      expect(apres.w).toBe(avant.w);
      expect(apres.h).toBe(avant.h);

      // AC-218-7 : `20/03` saisi pour de vrai, `validity.badInput` réel.
      await dlg.getByRole("textbox", { name: "Nom" }).fill("Tester");
      const echeance = dlg.getByRole("textbox", { name: "Échéance" });
      // Jour et mois sans l'année : « 03/03 » est incomplet quel que soit l'ordre des parties (jj/mm ou mm/jj) que le navigateur de test choisit.
      await echeance.focus();
      await page.keyboard.type("0303");
      expect(await echeance.evaluate((e) => e.validity.badInput)).toBe(true);
      await dlg.getByRole("button", { name: "Créer" }).click();
      await expect(dlg.getByRole("alert")).toHaveText("Date incomplète ou impossible. Videz le champ ou corrigez-la.");
      await expect(echeance).toHaveAttribute("aria-invalid", "true");
      await expect(echeance).toBeFocused();
      await expect(page.getByRole("button", { name: "Tester" })).toHaveCount(0);
      await dlg.getByRole("button", { name: "Vider l'échéance" }).click();
      await expect(dlg.getByRole("alert")).toHaveCount(0);
      await expect(echeance).not.toHaveAttribute("aria-invalid", "true");
      await expect(echeance).toBeFocused();
      await expect(dlg.getByRole("button", { name: "Vider l'échéance" })).toBeDisabled();
      await dlg.getByRole("textbox", { name: "Nom" }).fill("");
      await echeance.focus();
      await page.keyboard.type("0303");
      await dlg.getByRole("button", { name: "Créer" }).click();
      await expect(dlg.getByRole("alert")).toHaveText("Donnez un nom à la carte.");
      await expect(dlg.getByRole("textbox", { name: "Nom" })).toBeFocused();
      await dlg.getByRole("textbox", { name: "Nom" }).fill("Tester");
      await dlg.getByRole("button", { name: "Vider l'échéance" }).click();
      await dlg.getByRole("button", { name: "Créer" }).click();
      await expect(dlg).toHaveCount(0);
      await page.keyboard.press("Control+s");
      await expect.poll(() => JSON.parse(fs.readFileSync(path.join(dossier, "docs/suivi.jkbn"), "utf8")).cards.at(-1)).toMatchObject({ name: "Tester", column: "col3", lane: "lane2" });
      const dernier = JSON.parse(fs.readFileSync(path.join(dossier, "docs/suivi.jkbn"), "utf8")).cards.at(-1);
      expect(dernier.due).toBeUndefined();
    } finally {
      await yaide.arreter();
    }
  });
});

// P-183 : numérotation des cartes, réglée en mode Édition.
test("REQ222_AC2_AC7_AC9_REQ218_AC10_AC11_REQ222_AC8_parcours_P183_modele_tape_identifiants_champ_et_styles_mesures", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
  const colonnes = [{ id: "col1", name: "À faire" }, { id: "col2", name: "Fait" }];
  const cards = [
    { id: "card1", column: "col1", name: "Écrire la doc", description: "", color: "blue", complexity: "M", due: "2026-03-12" },
    { id: "card2", column: "col2", name: "Relire" },
  ];
  const fichier = path.join(dossier, "docs/suivi.jkbn");
  fs.writeFileSync(fichier, JSON.stringify({ version: 1, columns: colonnes, cards }, null, 2) + "\n");
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "docs").click();
    await ligne(page, "suivi.jkbn").dblclick();
    const rect = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; });
    const doc = page.getByRole("button", { name: "Écrire la doc" });
    const relire = page.getByRole("button", { name: "Relire" });
    const avantDoc = await rect(doc);
    const avantRelire = await rect(relire);
    const mode = page.getByRole("button", { name: "Mode Édition" });
    await expect(mode).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("textbox", { name: "Numérotation des cartes" })).toHaveCount(0);

    // P-183 étape 1 : le champ du mode Édition, sous l'aide, au-dessus de la première tête, premier arrêt de Tab.
    await mode.click();
    const champ = page.getByRole("textbox", { name: "Numérotation des cartes" });
    await expect(champ).toHaveValue("");
    await expect(champ).not.toHaveAttribute("placeholder", /.*/);
    await expect(champ).toHaveAccessibleDescription("{n} est remplacé par le numéro de la carte. Vide : pas de numéro.");
    const cc = await rect(champ);
    expect(cc.w).toBe(240);
    expect((await rect(page.locator(".ya-kanban-aide"))).b).toBeLessThanOrEqual(cc.y);
    expect(cc.b).toBeLessThanOrEqual((await rect(page.locator(".ya-kanban-tete:visible").first())).y);
    await mode.focus();
    await page.keyboard.press("Tab");
    await expect(champ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("textbox", { name: "Nom de la colonne 1" })).toBeFocused();
    await champ.focus();
    await page.keyboard.type("T-{n}");
    await expect(page.locator(".ya-kanban-identifiant:visible")).toHaveText(["T-1", "T-2"]);

    // Étape 4 : champ vidé puis Tab : il reste vide, aucun message, aucun identifiant.
    await champ.fill("");
    await page.keyboard.press("Tab");
    await expect(champ).toHaveValue("");
    await expect(page.locator(".ya-kanban").getByRole("alert")).toHaveCount(0);
    await expect(page.locator(".ya-kanban-identifiant")).toHaveCount(0);
    await champ.fill("T-{n}");
    await mode.click();

    // Étape 3 : Utilisation, styles calculés, hauteurs, description accessible.
    const ident = doc.locator(".ya-kanban-identifiant");
    await expect(ident).toHaveText("T-1");
    await expect(relire.locator(".ya-kanban-identifiant")).toHaveText("T-2");
    await expect(ident).toHaveAttribute("aria-hidden", "true");
    await expect(ident).toHaveAttribute("title", "T-1");
    const style = (loc) => loc.evaluate((e) => { const s = getComputedStyle(e); return { taille: s.fontSize, graisse: Number(s.fontWeight), blanc: s.whiteSpace }; });
    expect(await style(ident)).toEqual({ taille: "12px", graisse: 700, blanc: "nowrap" });
    const m = doc.locator(".ya-kanban-complexite");
    expect(await style(m)).toMatchObject({ taille: "11px", graisse: 700 });
    expect((await style(doc.locator(".ya-kanban-carte-nom"))).taille).toBe("13px");
    const badge = doc.locator(".ya-kanban-echeance");
    const rb = await rect(badge);
    const rm = await rect(m);
    expect(Math.abs(rb.y + rb.h / 2 - (rm.y + rm.h / 2))).toBeLessThanOrEqual(1);
    const apresDoc = await rect(doc);
    const apresRelire = await rect(relire);
    expect(apresDoc.w).toBe(avantDoc.w);
    expect(apresRelire.w).toBe(avantRelire.w);
    expect(apresDoc.h - avantDoc.h).toBe(18);
    expect(apresRelire.h - avantRelire.h).toBe(18);
    expect((await rect(ident)).b).toBeLessThanOrEqual((await rect(doc.locator(".ya-kanban-carte-nom"))).y);
    await expect(doc).toHaveAccessibleName("Écrire la doc");
    await expect(doc).toHaveAccessibleDescription(/^Identifiant : T-1 Couleur : Bleu Complexité : M Échéance : 12\/03\/2026 Entrée : modifier la carte\. Maj et flèches : la déplacer\.$/);

    // Ctrl+S : le fichier sur le disque.
    await doc.focus();
    await page.keyboard.press("Control+s");
    await expect.poll(() => JSON.parse(fs.readFileSync(fichier, "utf8")).numbering).toBe("T-{n}");
    const ecrit = JSON.parse(fs.readFileSync(fichier, "utf8"));
    expect(ecrit.cards.map((c) => c.number)).toEqual([1, 2]);

    // AC-222-8 : modèle `{n}` suivi de 60 caractères : une ligne, coupée par « … », largeur gardée.
    await mode.click();
    const long = "{n}" + "x".repeat(60);
    await champ.fill(long);
    await mode.click();
    const entier = "1" + "x".repeat(60);
    await expect(ident).toHaveAttribute("title", entier);
    expect(await ident.evaluate((e) => { const s = getComputedStyle(e); return { coupe: e.scrollWidth > e.clientWidth, points: s.textOverflow, h: e.getBoundingClientRect().height }; })).toMatchObject({ coupe: true, points: "ellipsis" });
    expect((await rect(doc)).w).toBe(avantDoc.w);
    expect((await rect(doc)).h).toBe(apresDoc.h);
  } finally {
    await yaide.arreter();
  }
});

// P-268 : avancer un kanban sans jamais taper Ctrl+S, puis pendant une coupure.
test("REQ295_AC1_AC4_AC5_AC14_parcours_P268_kanban_ecrit_seul_fermeture_rechargement_et_coupure", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
  const carte = (id, number, column, lane, name) => ({ id, number, column, lane, name });
  const fichier = path.join(dossier, "docs/suivi.jkbn");
  fs.writeFileSync(
    fichier,
    JSON.stringify({
      version: 1,
      numbering: "T-{n}",
      columns: [{ id: "col1", name: "À faire" }, { id: "col2", name: "En cours" }, { id: "col3", name: "Fait" }],
      lanes: [{ id: "lane1", name: "Équipe A" }, { id: "lane2", name: "Équipe B" }],
      cards: [carte("card1", 1, "col1", "lane1", "Écrire la doc"), carte("card2", 2, "col3", "lane2", "Relire"), carte("card3", 3, "col1", "lane1", "Tester")],
    }, null, 2) + "\n",
  );
  const place = (id) => {
    const c = JSON.parse(fs.readFileSync(fichier, "utf8")).cards.find((x) => x.id === id);
    return [c.column, c.lane];
  };
  const yaide = await lancerYaide({ dossier });
  const relais = await lancerRelais(yaide.port);
  try {
    await page.clock.install();
    await page.setViewportSize({ width: 1280, height: 800 });
    const dialogues = []; // dialogues natifs du navigateur (`beforeunload`)
    page.on("dialog", (d) => (dialogues.push(d.type()), d.accept()));
    await ouvrirYaide(page, relais.origine, "mdp", { shell: false });
    await ligne(page, "docs").click();
    await ligne(page, "suivi.jkbn").click();

    // Le fichier n'est pas suivi par git : « nouveau » suit le nom ; « non sauvegardé » (le point) finit le nom.
    const onglet = page.getByRole("tab", { name: /^suivi\.jkbn(, nouveau)?$/ });
    const enAttente = page.getByRole("tab", { name: /^suivi\.jkbn(, nouveau)?, non sauvegardé$/ });
    const croix = page.getByRole("button", { name: "Fermer suivi.jkbn" });
    const dans = (colonne, equipe, nom) => page.getByRole("group", { name: `${colonne}, ${equipe}`, exact: true }).getByRole("button", { name: nom, exact: true });
    const messages = page.locator(".ya-toast").filter({ hasText: /\S/ });

    // Étape 1 : le glisser s'écrit en moins de 1 s, sans point ni message, la carte garde le focus.
    await page.getByRole("button", { name: "Tester", exact: true }).dragTo(page.getByRole("group", { name: "En cours, Équipe A", exact: true }));
    await expect.poll(() => place("card3"), { timeout: 1000 }).toEqual(["col2", "lane1"]);
    await expect(dans("En cours", "Équipe A", "Tester")).toBeFocused();
    await expect(onglet).toBeVisible();
    await expect(messages).toHaveCount(0);

    // Étape 2 : un changement puis la croix aussitôt : aucun dialogue, le fichier l'a ; réouvert, le tableau est à jour.
    await dans("À faire", "Équipe A", "Écrire la doc").focus();
    await page.keyboard.press("Shift+ArrowDown");
    await croix.click();
    await expect(page.getByRole("tab", { name: /suivi\.jkbn/ })).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => place("card1")).toEqual(["col1", "lane2"]);
    await ligne(page, "suivi.jkbn").click();
    await expect(dans("En cours", "Équipe A", "Tester")).toBeVisible();
    await expect(dans("À faire", "Équipe B", "Écrire la doc")).toBeVisible();

    // Entre les étapes 2 et 3 : une carte déplacée puis la page rechargée aussitôt.
    await dans("À faire", "Équipe B", "Écrire la doc").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await page.reload();
    await expect(dans("À faire", "Équipe A", "Écrire la doc")).toBeVisible();
    await expect.poll(() => place("card1")).toEqual(["col1", "lane1"]);
    await expect(onglet).toBeVisible();
    await expect(page.getByText("a changé sur le disque")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(dialogues).toEqual([]);

    // Étape 3 : coupure, puis Maj+Droite : point sur l'onglet, bandeau, focus gardé, rien sur le disque.
    const bandeau = page.getByRole("alert").filter({ hasText: "Connexion perdue." });
    relais.couper();
    await avancer(page, () => expect(bandeau).toBeVisible({ timeout: 300 }));
    await dans("En cours", "Équipe A", "Tester").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(enAttente).toBeVisible();
    await expect(bandeau).toContainText("Connexion perdue. Modifications gardées. suivi.jkbn sera sauvegardé au retour.");
    await expect(dans("Fait", "Équipe A", "Tester")).toBeFocused();
    await expect(page.getByText("Sauvegarde impossible")).toHaveCount(0);
    expect(place("card3")).toEqual(["col2", "lane1"]);

    // Étape 4 : fermer demande confirmation ; « Annuler » garde l'onglet.
    await croix.click();
    const question = page.getByRole("dialog", { name: "Sauvegarder suivi.jkbn ?" });
    await question.getByRole("button", { name: "Annuler" }).click();
    await expect(question).toHaveCount(0);
    await expect(enAttente).toBeVisible();

    // Étape 5 : la connexion revient : le fichier s'écrit seul, le bandeau et le point partent.
    relais.retablir();
    await avancer(page, () => expect(bandeau).toHaveCount(0, { timeout: 300 }));
    await expect.poll(() => place("card3")).toEqual(["col3", "lane1"]);
    await expect(onglet).toBeVisible();
    await expect(enAttente).toHaveCount(0);
  } finally {
    relais.fermer();
    await yaide.arreter();
  }
});

// Yaide remplacé pendant une coupure (T-769) : le relais coupe, puis la sonde reçoit une autre empreinte de page.
test("REQ297_AC1_AC3_yaide_remplace_pendant_une_coupure_la_page_se_recharge_une_fois_sans_rien_perdre", async ({ page }) => {
  const dossier = depotExemple();
  const fichier = path.join(dossier, "suivi.jkbn");
  fs.writeFileSync(fichier, JSON.stringify({ version: 1, columns: [{ id: "col1", name: "À faire" }, { id: "col2", name: "Fait" }], cards: [{ id: "card1", name: "Tester", column: "col1" }] }, null, 2) + "\n");
  const source = path.join(dossier, "src/main.rs");
  const origine = fs.readFileSync(source, "utf8");
  const yaide = await lancerYaide({ dossier });
  const relais = await lancerRelais(yaide.port);
  try {
    await page.clock.install();
    const dialogues = [];
    page.on("dialog", (d) => (dialogues.push(d.type()), d.accept()));
    await ouvrirYaide(page, relais.origine, "mdp", { shell: false });
    await ligne(page, "src").click();
    await ouvrirPourEcrire(page, "main.rs");
    const code = page.getByRole("textbox", { name: "Éditeur main.rs" });
    await expect(code).toBeFocused();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("// en cours");
    const aSauvegarder = page.getByRole("tab", { name: /^main\.rs.*, non sauvegardé$/ });
    await expect(aSauvegarder).toBeVisible();
    await ligne(page, "suivi.jkbn").click();
    const carte = (colonne) => page.getByRole("group", { name: colonne, exact: true }).getByRole("button", { name: "Tester", exact: true });
    await expect(carte("À faire")).toBeVisible();

    const bandeau = page.getByRole("alert").filter({ hasText: "Connexion perdue." });
    relais.couper();
    await avancer(page, () => expect(bandeau).toBeVisible({ timeout: 300 }));
    await carte("À faire").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(carte("Fait")).toBeVisible();

    // La route part dès la navigation : la page rechargée lit la vraie empreinte.
    let navigations = 0;
    await page.route("**/api/session", async (route) => {
      try {
        const reponse = await route.fetch();
        await route.fulfill({ response: reponse, headers: { ...reponse.headers(), "x-yaide-page": "autre" } });
      } catch {
        await route.abort().catch(() => {}); // coupure encore là, ou route retirée entre-temps
      }
    });
    page.on("framenavigated", (cadre) => {
      if (cadre !== page.mainFrame()) return;
      navigations += 1;
      void page.unroute("**/api/session");
    });
    relais.retablir();
    const recharge = page.waitForEvent("load");
    await avancer(page, () => expect(navigations).toBe(1), { limite: 5000 });
    await recharge;

    await expect(aSauvegarder).toBeVisible();
    await expect(page.getByRole("tab", { name: /^suivi\.jkbn/ })).toHaveAttribute("aria-selected", "true");
    await expect(carte("Fait")).toBeVisible();
    await expect.poll(() => JSON.parse(fs.readFileSync(fichier, "utf8")).cards[0].column).toBe("col2");
    await page.getByRole("tab", { name: /^main\.rs/ }).click();
    await expect(code).toContainText("// en cours");
    expect(fs.readFileSync(source, "utf8")).toBe(origine);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(dialogues).toEqual([]);
    await page.clock.fastForward(10000);
    expect(navigations).toBe(1);
  } finally {
    relais.fermer();
    await yaide.arreter();
  }
});

// P-270 puis P-273 : supprimer « Relire » après s'être ravisé, puis la retrouver par Ctrl+Z.
test("REQ296_AC1_AC4_AC8_AC10_REQ213_AC4_AC10_parcours_P270_P273_supprimer_une_carte_puis_annuler_et_retablir", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
  const fichier = path.join(dossier, "docs/suivi.jkbn");
  const description = "Vérifier les liens.\nPuis relire le guide.";
  fs.writeFileSync(
    fichier,
    JSON.stringify({
      version: 1,
      numbering: "T-{n}",
      columns: [{ id: "col1", name: "À faire" }, { id: "col2", name: "En cours" }, { id: "col3", name: "Fait" }],
      lanes: [{ id: "lane1", name: "Équipe A" }, { id: "lane2", name: "Équipe B" }],
      cards: [
        { id: "card1", number: 1, column: "col1", lane: "lane1", name: "Écrire la doc", color: "blue" },
        { id: "card2", number: 2, column: "col3", lane: "lane2", name: "Relire", description },
      ],
    }, null, 2) + "\n",
  );
  const lu = () => JSON.parse(fs.readFileSync(fichier, "utf8"));
  const colonne = (id) => expect.poll(() => lu().cards.find((c) => c.id === id)?.column);
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "docs").click();
    await ligne(page, "suivi.jkbn").dblclick();
    const zone = page.getByRole("region", { name: "Kanban suivi.jkbn" });
    const annonce = zone.getByRole("status").last();
    const onglet = page.getByRole("tab", { name: /^suivi\.jkbn(, nouveau)?$/ }); // sans « non sauvegardé » : pas de point
    const caseDe = (nom) => page.getByRole("group", { name: nom, exact: true });
    const relire = caseDe("Fait, Équipe B").getByRole("button", { name: "Relire", exact: true });
    const ajouter = page.getByRole("button", { name: "Ajouter une carte dans Fait, Équipe B" });
    const mode = page.getByRole("button", { name: "Mode Édition" });

    // P-270 : la question n'a que son titre et ses deux boutons ; Échap la ferme seule.
    await relire.dblclick();
    const fiche = page.getByRole("dialog", { name: "Modifier la carte" });
    const retirer = fiche.getByRole("button", { name: "Supprimer la carte" });
    await retirer.click();
    const question = page.getByRole("dialog", { name: "Supprimer la carte « Relire » ?" });
    await expect(question).toHaveText("Supprimer la carte « Relire » ?AnnulerSupprimer");
    await expect(question).toHaveAccessibleDescription("");
    await expect(question.getByRole("button", { name: "Annuler" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(retirer).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(relire).toHaveCount(0);
    await expect(ajouter).toBeFocused();
    await expect.poll(() => lu().cards.map((c) => c.id)).toEqual(["card1"]);
    await expect(onglet).toBeVisible();

    // P-273 étapes 1 et 2 : la carte revient avec son numéro et sa description, dans l'onglet et le fichier.
    await page.keyboard.press("Control+z");
    await expect(relire).toBeVisible();
    await expect(relire.locator(".ya-kanban-identifiant")).toHaveText("T-2");
    await expect(annonce).toHaveText("Modification annulée.");
    await expect(ajouter).toBeFocused();
    await expect.poll(() => lu().cards.find((c) => c.id === "card2")).toMatchObject({ number: 2, column: "col3", lane: "lane2", name: "Relire", description });
    await page.keyboard.press("Control+y");
    await expect(relire).toHaveCount(0);
    await expect(annonce).toHaveText("Modification rétablie.");
    await expect.poll(() => lu().cards.map((c) => c.id)).toEqual(["card1"]);
    await page.keyboard.press("Control+z");
    await expect(relire).toBeVisible();

    // Étapes 3 et 4 : en Édition, une colonne ajoutée puis retirée ; ensuite, plus rien à annuler.
    await mode.click();
    await page.getByRole("button", { name: "Ajouter une colonne" }).click();
    await expect(page.getByRole("textbox", { name: "Nom de la colonne 4" })).toBeFocused();
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("textbox", { name: "Nom de la colonne 4" })).toHaveCount(0);
    await expect(mode).toHaveAttribute("aria-pressed", "true");
    await expect(zone).toBeFocused();
    await page.keyboard.press("Control+z");
    await expect(annonce).toHaveText("Rien à annuler.");
    await mode.click();

    // AC-296-1 : un glisser réel, annulé, rétabli puis annulé encore, après chaque écriture.
    const doc = page.getByRole("button", { name: "Écrire la doc", exact: true });
    const depart = caseDe("À faire, Équipe A").getByRole("button", { name: "Écrire la doc", exact: true });
    const arrivee = caseDe("Fait, Équipe A").getByRole("button", { name: "Écrire la doc", exact: true });
    await doc.dragTo(caseDe("Fait, Équipe A"));
    await colonne("card1").toBe("col3");
    await page.keyboard.press("Control+z");
    await expect(depart).toBeVisible();
    await colonne("card1").toBe("col1");
    await page.keyboard.press("Control+y");
    await expect(arrivee).toBeVisible();
    await colonne("card1").toBe("col3");
    await page.keyboard.press("Control+z");
    await expect(depart).toBeVisible();
    await colonne("card1").toBe("col1");

    // AC-296-10 : Maj+Droite puis Ctrl+Z, la carte garde le focus ; « Mode Édition » le garde aussi.
    await depart.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Control+z");
    await expect(depart).toBeFocused();
    await page.keyboard.press("Shift+ArrowRight");
    await mode.click();
    await expect(mode).toBeFocused();
    await page.keyboard.press("Control+z");
    await expect(depart).toBeVisible();
    await expect(mode).toBeFocused();
    await expect(mode).toHaveAttribute("aria-pressed", "true");

    // AC-296-4 : pendant la frappe, Ctrl+Z défait le texte tapé, pas le déplacement d'avant ; le champ quitté, un seul pas.
    await page.keyboard.press("Control+y");
    const enCours = caseDe("En cours, Équipe A").getByRole("button", { name: "Écrire la doc", exact: true });
    await expect(enCours).toBeVisible();
    const nom = page.getByRole("textbox", { name: "Nom de la colonne 3" });
    await nom.focus();
    await page.keyboard.press("End");
    await page.keyboard.type("s");
    await expect(nom).toHaveValue("Faits");
    await page.keyboard.press("Control+z");
    await expect(nom).toHaveValue("Fait");
    await expect(enCours).toBeVisible();
    await nom.fill("Terminé");
    await page.keyboard.press("Tab");
    await expect.poll(() => lu().columns[2].name).toBe("Terminé");
    await page.keyboard.press("Control+z");
    await expect(nom).toHaveValue("Fait");
    await expect(enCours).toBeVisible();
    await expect.poll(() => lu().columns[2].name).toBe("Fait");

    // AC-296-8 : sur un tableau plus large et plus haut que l'onglet, Ctrl+Z ne défile pas.
    await mode.click();
    await page.setViewportSize({ width: 800, height: 480 });
    await zone.evaluate((e) => {
      e.focus({ preventScroll: true });
      e.scrollLeft = 120;
      e.scrollTop = 10;
    });
    const defilement = () => zone.evaluate((e) => [e.scrollLeft, e.scrollTop]);
    expect(await defilement()).toEqual([120, 10]);
    await page.keyboard.press("Control+z"); // le déplacement, hors de la vue à gauche
    await expect(depart).toBeAttached();
    await expect(annonce).toHaveText("Modification annulée.");
    expect(await defilement()).toEqual([120, 10]);
    await expect(zone).toBeFocused();
  } finally {
    await yaide.arreter();
  }
});
