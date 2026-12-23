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
  await page.clock.install(); // les passes de la page (1,5 s) avancent par l'horloge, pas par l'attente
  const yaide = await lancerYaide({ dossier, intervalle: 200 });
  try {
    let retard = false;
    let liberer;
    const porte = new Promise((r) => (liberer = r));
    const lectures = []; // lectures des fichiers cités : route de l'aperçu (kanban, whiteboard, image) et route des classeurs
    page.on("request", (r) => (r.url().includes("/apercu/") || r.url().includes("/api/classeur?")) && lectures.push(r.url()));
    await page.route("**/apercu/**/suivi.jkbn", async (route) => {
      if (retard) await porte;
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
    const texteDe = async (zone, alt) => (await dessin(zone, alt).count()) === 0 ? "" : svgDe(dessin(zone, alt)).then((s) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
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
    const passe = async () => {
      let vue = false;
      const reponse = page.waitForResponse((r) => r.url().includes("/api/fichiers/empreintes")).then(() => (vue = true));
      // Le minuteur de la page n'existe qu'entre deux passes : on avance l'horloge jusqu'à ce qu'une passe réponde.
      while (!vue) {
        await page.clock.fastForward(1500);
        await Promise.race([reponse, page.waitForTimeout(20)]);
      }
    };
    const passages = async (n) => {
      for (let i = 0; i < n; i++) await passe();
    };
    // La valeur lue dans la page doit satisfaire `ok` au plus `max` passes après l'écriture (temps de la page : 1,5 s par passe, 5 s = 3 passes).
    const apresPasses = async (lire, ok, max, quoi) => {
      for (let i = 0; ; i++) {
        if (ok(await lire())) return;
        if (i >= max) throw new Error(`${quoi} : pas à jour ${max} passes (${max * 1.5} s) après l'écriture`);
        await passe();
      }
    };
    const contient = (texte) => (v) => v.includes(texte);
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
      await apresPasses(() => texteDe(zone, "suivi.jkbn"), contient("Tester"), 3, "kanban");
      await apresPasses(() => texteDe(zone, "plan.jdiag"), contient("Nouvelle"), 3, "whiteboard");
      await apresPasses(() => texteDe(zone, "calc.xlsx"), (v) => /\b10\b/.test(v), 3, "classeur");
      await apresPasses(() => largeur(dessin(zone, "logo.png")), (v) => v === 13, 3, "image");
    }

    // AC-281-2 : `ventes.csv` change, le graphique de Yaide est redessiné par le serveur puis par le document.
    ecrire("ventes.csv", csv(400));
    // Le redessin par le serveur est en temps réel (intervalle de 200 ms) ; le document le reprend dans le reste des 10 s, à 1,5 s par passe.
    const debutSvg = Date.now();
    await expect.poll(() => fs.readFileSync(path.join(dossier, "g/v.svg"), "utf8"), { timeout: 10000 }).toContain("400");
    const passesRestantes = Math.floor((10000 - (Date.now() - debutSvg)) / 1500); // le temps du serveur est pris sur les 10 s
    const texteSvg = (zone) => () => dessin(zone, "v.svg").evaluate((i) => fetch(i.src).then((r) => r.text()));
    await apresPasses(texteSvg(apercu), (v) => v !== premierGraphique, passesRestantes, "graphique de l'aperçu");
    await apresPasses(texteSvg(hybride), contient("400"), passesRestantes, "graphique du mode hybride");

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
    await page.clock.fastForward(300);
    const avantEtat = await etat();
    expect(avantEtat.apercu).toBeGreaterThan(300);
    expect(avantEtat.focus).toBe(true);
    const onglet = await page.getByRole("tab", { name: /guide\.md/ }).getAttribute("aria-label").catch(() => null);
    retard = true;
    ecrire("docs/suivi.jkbn", kanban(["Écrire", "Tester", "Lent"]));
    const lente = page.waitForRequest((r) => r.url().includes("/apercu/") && r.url().endsWith("suivi.jkbn"));
    await passe(); // la passe voit le changement
    await lente; // la lecture, retardée de 2 s, est en cours
    for (const zone of zones) {
      await expect(dessin(zone, "suivi.jkbn")).toHaveCount(1);
      const ancien = await texteDe(zone, "suivi.jkbn");
      expect(ancien).toContain("Tester");
      expect(ancien).not.toContain("Lent");
    }
    await expect(hybride).not.toContainText("![[suivi.jkbn]]");
    liberer();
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
    await apresPasses(() => dessin(apercu, "suivi.jkbn").count(), (v) => v === 0, 3, "balise supprimée");
    await expect(apercu).toContainText("![[suivi.jkbn]]");
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    ecrire("docs/suivi.jkbn", kanban(["Revenu"]));
    await apresPasses(() => texteDe(apercu, "suivi.jkbn"), contient("Revenu"), 5, "aperçu");
    await apresPasses(() => texteDe(hybride, "suivi.jkbn"), contient("Revenu"), 5, "mode hybride");
  } finally {
    await yaide.arreter();
  }
});
