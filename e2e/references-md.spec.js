import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, ouvrirPourEcrire, logo } from "./aides.js";

// REQ-281 : un markdown ouvert suit les fichiers de ses balises `![[…]]`.
const kanban = (cartes) => JSON.stringify({ version: 1, columns: [{ id: "c1", name: "À faire" }], cards: cartes.map((nom, i) => ({ id: `k${i}`, column: "c1", name: nom, description: "", color: "none" })) }) + "\n";
const plan = (texte) => JSON.stringify({ version: 1, boxes: [{ id: "b1", x: 0, y: 0, width: 160, height: 80, shape: "rectangle", text: texte }], links: [], arrows: [] }) + "\n";
const classeur = (valeur) => {
  initSync({ module: fs.readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  const m = new Model("calc", "en", "UTC", "en");
  m.renameSheet(0, "Stats");
  m.setUserInput(0, 1, 1, "Total");
  m.setUserInput(0, 2, 2, String(valeur));
  m.evaluate();
  return Buffer.from(m.toXlsx());
};
const csv = (n) => `mois,ventes\njan,${n}\nfév,20\nmar,15\n`;
const FOND = Array.from({ length: 60 }, (_, i) => `Ligne ${i + 1} du guide.`).join("\n\n");
const GUIDE = `# Guide\n\n![[suivi.jkbn]]\n\n![[plan.jdiag]]\n\n![[calc.xlsx:Stats]]\n\n![[logo.png]]\n\n![[v.svg]]\n\nFin du guide.\n\n${FOND}\n`;

const svgDe = (img) => img.evaluate((i) => decodeURIComponent(i.src.replace(/^data:image\/svg\+xml;charset=utf-8,/, "")));
const largeur = (img) => img.evaluate((i) => i.naturalWidth);

test("REQ281_AC1_AC2_AC3_AC4_parcours_un_markdown_ouvert_suit_les_fichiers_de_ses_balises", async ({ page }) => {
  test.setTimeout(120000);
  const dossier = depotExemple();
  const ecrire = (nom, contenu) => {
    fs.mkdirSync(path.dirname(path.join(dossier, nom)), { recursive: true });
    fs.writeFileSync(path.join(dossier, nom), contenu);
  };
  ecrire("docs/guide.md", GUIDE);
  ecrire("docs/suivi.jkbn", kanban(["Écrire"]));
  ecrire("docs/plan.jdiag", plan("Début"));
  ecrire("docs/calc.xlsx", classeur(5));
  ecrire("docs/logo.png", logo(5));
  ecrire("ventes.csv", csv(10));
  const yaide = await lancerYaide({ dossier, intervalle: 200 });
  try {
    let retard = false;
    const lectures = []; // lectures des fichiers cités : route de l'aperçu (kanban, whiteboard, image) et route des classeurs
    page.on("request", (r) => (r.url().includes("/apercu/") || r.url().includes("/api/classeur?")) && lectures.push(r.url()));
    await page.route("**/apercu/**/suivi.jkbn", async (route) => {
      if (retard) await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    const reponse = await page.evaluate(async () => (await fetch("/api/graphique", { method: "POST", body: JSON.stringify({ chemin: "g/v.svg", parametres: { type: "line", series: [{ name: "ventes", file: "ventes.csv", range: "B2:B4" }] }, remplacer: false }) })).status);
    expect(reponse).toBe(200);
    await page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne("docs") }).click();
    await ouvrirPourEcrire(page, "guide.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const bascule = page.getByRole("button", { name: "Mode hybride" });
    if ((await bascule.getAttribute("aria-pressed")) !== "true") await bascule.click();
    const apercu = page.locator(".zone-code-apercu:visible");
    const hybride = page.locator(".cm-content:visible");
    const zones = [apercu, hybride];
    const dessin = (zone, alt) => zone.locator(`img[alt="${alt}"]`);
    const texteDe = (zone, alt) => svgDe(dessin(zone, alt)).then((s) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
    for (const zone of zones) {
      await expect.poll(() => largeur(dessin(zone, "suivi.jkbn"))).toBeGreaterThan(0);
      for (const alt of ["plan.jdiag", "calc.xlsx", "v.svg"]) await expect.poll(() => largeur(dessin(zone, alt))).toBeGreaterThan(0);
      await expect.poll(() => largeur(dessin(zone, "logo.png"))).toBe(5);
    }
    const premierGraphique = await dessin(apercu, "v.svg").evaluate((i) => fetch(i.src).then((r) => r.text()));

    // AC-281-4 : deux passages de la surveillance sans changement, puis un `touch` de chaque fichier cité (date seule) et deux passages de plus :
    // aucune lecture d'un fichier cité, mêmes éléments `img` (le composant de `vueEditeur` couvre la durée de 10 s).
    const alts = ["suivi.jkbn", "plan.jdiag", "calc.xlsx", "logo.png", "v.svg"];
    for (const zone of zones) for (const alt of alts) await dessin(zone, alt).evaluate((i) => (i.dataset.marque = "meme"));
    const passages = async (n) => {
      for (let i = 0; i < n; i++) await page.waitForResponse((r) => r.url().includes("/api/fichiers/empreintes"));
    };
    await passages(2);
    const avant = lectures.length;
    const maintenant = new Date();
    for (const nom of ["suivi.jkbn", "plan.jdiag", "calc.xlsx", "logo.png"]) fs.utimesSync(path.join(dossier, "docs", nom), maintenant, new Date(maintenant.getTime() + 5000));
    await passages(3);
    expect(lectures.slice(avant)).toEqual([]);
    for (const zone of zones) for (const alt of alts) await expect(dessin(zone, alt)).toHaveAttribute("data-marque", "meme");
    expect(await texteDe(apercu, "suivi.jkbn")).not.toContain("Tester");

    // AC-281-1 : un shell change les quatre fichiers ; en moins de 5 s l'aperçu et le mode hybride montrent le nouveau dessin.
    ecrire("docs/suivi.jkbn", kanban(["Écrire", "Tester"]));
    ecrire("docs/plan.jdiag", plan("Nouvelle"));
    ecrire("docs/calc.xlsx", classeur(10));
    ecrire("docs/logo.png", logo(13));
    for (const zone of zones) {
      await expect.poll(() => texteDe(zone, "suivi.jkbn"), { timeout: 5000 }).toContain("Tester");
      await expect.poll(() => texteDe(zone, "plan.jdiag"), { timeout: 5000 }).toContain("Nouvelle");
      await expect.poll(() => texteDe(zone, "calc.xlsx"), { timeout: 5000 }).toMatch(/\b10\b/);
      await expect.poll(() => largeur(dessin(zone, "logo.png")), { timeout: 5000 }).toBe(13);
    }

    // AC-281-2 : `ventes.csv` change, le graphique de Yaide est redessiné par le serveur puis par le document.
    ecrire("ventes.csv", csv(400));
    await expect
      .poll(() => dessin(apercu, "v.svg").evaluate((i) => fetch(i.src).then((r) => r.text())), { timeout: 10000 })
      .not.toBe(premierGraphique);
    await expect.poll(() => dessin(hybride, "v.svg").evaluate((i) => fetch(i.src).then((r) => r.text())), { timeout: 10000 }).toContain("400");

    // AC-281-3 : lecture retardée de 2 s : l'ancien dessin reste, puis le remplacement ne bouge ni défilement, ni curseur, ni sélection.
    const etat = () =>
      page.evaluate(() => {
        const v = document.querySelector(".zone-code").vue;
        const s = v.state.selection.main;
        return { de: s.from, a: s.to, apercu: document.querySelector(".zone-code-apercu").scrollTop, doc: v.state.doc.toString(), focus: document.activeElement?.closest(".cm-content") !== null };
      });
    await page.evaluate(() => {
      const v = document.querySelector(".zone-code").vue;
      const debut = v.state.doc.toString().indexOf("Fin du guide");
      v.dispatch({ selection: { anchor: debut, head: debut + 3 } });
      v.focus();
      const a = document.querySelector(".zone-code-apercu");
      a.scrollTop = Math.floor((a.scrollHeight - a.clientHeight) / 2);
      window.texteVu = false;
      new MutationObserver((l) => {
        if (l.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && (n.matches?.("span[data-image-md]") || n.querySelector?.("span[data-image-md]"))))) window.texteVu = true;
      }).observe(a, { childList: true, subtree: true });
    });
    await page.waitForTimeout(300);
    const avantEtat = await etat();
    expect(avantEtat.apercu).toBeGreaterThan(300);
    expect(avantEtat.focus).toBe(true);
    const onglet = await page.getByRole("tab", { name: /guide\.md/ }).getAttribute("aria-label").catch(() => null);
    retard = true;
    ecrire("docs/suivi.jkbn", kanban(["Écrire", "Tester", "Lent"]));
    await page.waitForTimeout(1200);
    for (const zone of zones) {
      await expect(dessin(zone, "suivi.jkbn")).toHaveCount(1);
      expect(await texteDe(zone, "suivi.jkbn")).not.toContain("Lent");
    }
    await expect(hybride).not.toContainText("![[suivi.jkbn]]");
    await expect.poll(() => texteDe(apercu, "suivi.jkbn"), { timeout: 6000 }).toContain("Lent");
    await expect.poll(() => texteDe(hybride, "suivi.jkbn"), { timeout: 6000 }).toContain("Lent");
    retard = false;
    expect(await page.evaluate(() => window.texteVu)).toBe(false);
    expect(await etat()).toEqual(avantEtat);
    await page.keyboard.press("Control+z");
    expect(await etat()).toEqual(avantEtat);
    expect(fs.readFileSync(path.join(dossier, "docs/guide.md"), "utf8")).toBe(GUIDE);
    expect(await page.getByRole("tab", { name: /guide\.md/ }).getAttribute("aria-label").catch(() => null)).toBe(onglet);

    // AC-281-4 : fichier supprimé, la balise revient en texte sans message ; recréé, il est de nouveau dessiné.
    fs.rmSync(path.join(dossier, "docs/suivi.jkbn"));
    await expect(dessin(apercu, "suivi.jkbn")).toHaveCount(0, { timeout: 5000 });
    await expect(apercu).toContainText("![[suivi.jkbn]]");
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    ecrire("docs/suivi.jkbn", kanban(["Revenu"]));
    await expect.poll(() => texteDe(apercu, "suivi.jkbn"), { timeout: 8000 }).toContain("Revenu");
    await expect.poll(() => texteDe(hybride, "suivi.jkbn"), { timeout: 8000 }).toContain("Revenu");
  } finally {
    await yaide.arreter();
  }
});
