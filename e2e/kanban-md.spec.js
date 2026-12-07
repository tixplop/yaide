import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, ouvrirPourEcrire } from "./aides.js";

// P-225 : un kanban `![[suivi.jkbn]]` dans l'aperçu et le mode hybride d'un markdown (REQ-261).
const ligne = (page, nom) => page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne(nom) });
const proche = (a, b, marge = 1) => expect(Math.abs(a - b)).toBeLessThanOrEqual(marge);
const ECRIT = "# Guide\n\n![[suivi.jkbn]]\n\nFin du guide.\n";

const colonnes = [{ id: "col1", name: "à faire" }, { id: "col2", name: "Fait" }];
const lanes = [{ id: "lane1", name: "Équipe A" }, { id: "lane2", name: "Équipe B" }];
const cartes = [
  { id: "card1", number: 1, column: "col1", lane: "lane1", name: "Écrire la doc", description: "Partie 1\nPartie 2", color: "blue", complexity: "M", due: "2026-03-12" },
  { id: "card2", number: 2, column: "col2", lane: "lane2", name: "Relire", description: "", color: "none" },
];
const kanban = (doc) => JSON.stringify({ version: 1, ...doc }, null, 2) + "\n";
const SUIVI = kanban({ numbering: "T-{n}", columns: colonnes, lanes, cards: cartes });
const PIEGE = kanban({ columns: [{ id: "c1", name: "A" }], cards: [{ id: "k1", column: "c1", name: "<script>alert(1)</script>", description: "", color: "none" }, { id: "k2", column: "c1", name: '<img src="https://exemple.org/x.png">', description: "", color: "none" }] });
const HUIT = kanban({ columns: Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `Col ${i}` })), cards: [] });
const UNE = kanban({ columns: [{ id: "c1", name: "Seule" }], cards: [] });
const NEUF = kanban({ columns: [{ id: "c1", name: "À faire" }, { id: "c2", name: "Fait" }], cards: [] });
const LONG = kanban({ columns: [{ id: "c1", name: "À faire" }], cards: [{ id: "k1", column: "c1", name: "mot ".repeat(75).trim(), description: "", color: "none" }] });

// Le SVG `data:` d'une image, en texte.
const svgDe = (img) => img.evaluate((i) => decodeURIComponent(i.src.replace(/^data:image\/svg\+xml;charset=utf-8,/, "")));
const naturel = (img) => img.evaluate((i) => [i.naturalWidth, i.naturalHeight]);

test("REQ261_AC1_AC2_AC3_AC4_AC5_AC6_AC9_AC10_AC11_parcours_P225_kanban_dans_l_apercu_et_le_mode_hybride", async ({ page }) => {
  const dossier = depotExemple();
  const ecrire = (nom, texte) => {
    fs.mkdirSync(path.dirname(path.join(dossier, nom)), { recursive: true });
    fs.writeFileSync(path.join(dossier, nom), texte);
  };
  ecrire("kanbans/suivi.jkbn", SUIVI);
  ecrire("majuscules/MAJ.JKBN", SUIVI);
  ecrire("docs/guide.md", ECRIT);
  ecrire("docs/variantes.md", "![[kanbans/suivi.jkbn]]\n\n![[../kanbans/suivi.jkbn]]\n\n![[MAJ.JKBN]]\n");
  ecrire("voisinage-long/local.md", "![[suivi.jkbn]]\n");
  ecrire("voisinage-long/suivi.jkbn", NEUF);
  ecrire("docs/piege.jkbn", PIEGE);
  ecrire("docs/piege.md", "![[piege.jkbn]]\n");
  ecrire("docs/huit.jkbn", HUIT);
  ecrire("docs/une.jkbn", UNE);
  ecrire("docs/long.jkbn", LONG);
  ecrire("docs/neuf.jkbn", NEUF);
  ecrire("docs/vide.jkbn", kanban({ columns: [], cards: [] }));
  ecrire("docs/casse.jkbn", '{"cards": 3}');
  ecrire("docs/larges.md", "# Larges\n\n![[huit.jkbn]]\n\n![[une.jkbn]]\n\n![[neuf.jkbn]]\n\n![[long.jkbn]]\n");
  const rien = "![[vide.jkbn]]\n\n![[casse.jkbn]]\n\n![[absent.jkbn]]\n\n![[suivi.jkbn|300]]\n\n`![[suivi.jkbn]]`\n";
  ecrire("docs/rien.md", rien);
  ecrire("docs/lent.jkbn", NEUF);
  ecrire("docs/lent.md", "![[lent.jkbn]]\n");
  const yaide = await lancerYaide({ dossier });
  try {
    const autres = [];
    const dialogues = [];
    let lectures = 0;
    page.on("request", (r) => {
      if (new URL(r.url()).origin !== yaide.origine && !r.url().startsWith("data:")) autres.push(r.url());
      if (r.url().includes("/apercu/")) lectures++;
    });
    page.on("dialog", (d) => dialogues.push(d.message()));
    await page.route("**/apercu/**/lent.jkbn", async (route) => {
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.evaluate(() => (window.marque = "meme-page"));
    await ligne(page, "docs").click();

    // AC-261-1, AC-261-2, AC-261-11 : aperçu seul de variantes.md (trois chemins), puis local.md (le `suivi.jkbn` du dossier d'abord).
    await ouvrirPourEcrire(page, "variantes.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const apercu = page.locator(".zone-code-apercu:visible");
    for (const alt of ["kanbans/suivi.jkbn", "../kanbans/suivi.jkbn", "MAJ.JKBN"]) {
      const img = apercu.locator(`img[alt="${alt}"]`);
      await expect.poll(() => naturel(img)).toEqual([588, 344]);
    }
    await expect(apercu).not.toContainText("![[");
    const svg = await svgDe(apercu.locator('img[alt="kanbans/suivi.jkbn"]'));
    await ligne(page, "voisinage-long").click();
    await ouvrirPourEcrire(page, "local.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const local = page.locator(".zone-code-apercu:visible").locator('img[alt="suivi.jkbn"]');
    await expect.poll(() => naturel(local).then((n) => n[0])).toBe(588);
    expect((await naturel(local))[1]).toBeLessThan(300); // le suivi.jkbn de voisinage-long/ (sans carte), pas celui de kanbans/

    // Dessin de kanbans/suivi.jkbn : fond blanc en thème sombre, couleurs claires, ni bouton ni aide.
    const lu = await page.evaluate((s) => {
      const d = document.createElement("div");
      d.style.cssText = "position:fixed;left:0;top:0;opacity:0;pointer-events:none";
      d.innerHTML = s;
      document.body.append(d);
      const rgb = (c) => c.match(/\d+/g).map(Number);
      const fond = (texte) => {
        let e = [...d.querySelectorAll("*")].filter((x) => x.children.length === 0 && x.textContent.trim().includes(texte)).at(-1);
        while (e && getComputedStyle(e).backgroundColor === "rgba(0, 0, 0, 0)") e = e.parentElement;
        return e ? rgb(getComputedStyle(e).backgroundColor) : null;
      };
      const r = {
        fond: getComputedStyle(d.querySelector("rect") ?? d).fill,
        doc: fond("Écrire la doc"),
        relire: fond("Relire"),
        texte: d.textContent.replace(/\s+/g, " "),
      };
      d.remove();
      return r;
    }, svg);
    expect(lu.fond).toBe("rgb(255, 255, 255)");
    expect(lu.doc[2]).toBeGreaterThan(lu.doc[0] + 10); // bleu clair
    expect(lu.relire).toEqual([255, 255, 255]); // sans couleur
    for (const t of ["À faire", "Fait", "Équipe A", "Équipe B", "Écrire la doc", "Relire", "T-1", "T-2", "12/03/2026", "M"]) expect(lu.texte).toContain(t);
    for (const t of ["Ajouter une carte", "Mode Édition", "Mode Utilisation"]) expect(lu.texte).not.toContain(t);

    // AC-261-6 : noms piégés lus tels quels, rien ne s'exécute.
    await ouvrirPourEcrire(page, "piege.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const piege = page.locator(".zone-code-apercu:visible").locator('img[alt="piege.jkbn"]');
    await expect.poll(() => naturel(piege)).not.toEqual([0, 0]);
    const texte = await page.evaluate((s) => new DOMParser().parseFromString(s, "image/svg+xml").documentElement.textContent, await svgDe(piege));
    expect(texte).toContain("<script>alert(1)</script>");
    expect(texte).toContain('<img src="https://exemple.org/x.png">');

    // AC-261-9, AC-261-11 : larges.md en aperçu seul, puis avec le mode hybride.
    await ouvrirPourEcrire(page, "larges.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const bascule = page.getByRole("button", { name: "Mode hybride" });
    if ((await bascule.getAttribute("aria-pressed")) !== "true") await bascule.click();
    const dessin = (zone, alt) => zone.locator(`img[alt="${alt}"]`);
    const zones = [page.locator(".zone-code-apercu:visible"), page.locator(".cm-content:visible")];
    const defilements = [page.locator(".zone-code-apercu:visible"), page.locator(".cm-scroller:visible")];
    const largeurTexte = (img) => img.evaluate((i) => { const p = i.closest(".cm-line") ?? i.parentElement; const s = getComputedStyle(p); return p.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); });
    for (const [i, zone] of zones.entries()) {
      const huit = dessin(zone, "huit.jkbn");
      await expect.poll(() => naturel(huit).then((n) => n[0])).toBe(2292);
      const [, hn] = await naturel(huit);
      const b = await huit.boundingBox();
      proche(b.width, await largeurTexte(huit));
      proche(b.height, (b.width * hn) / 2292);
      expect(await defilements[i].evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      const une = dessin(zone, "une.jkbn");
      await expect.poll(() => naturel(une).then((n) => n[0])).toBe(32 + 272);
      const bu = await une.boundingBox();
      proche(bu.width, 304);
      // `neuf.jkbn` : deux titres, deux cases vides, aucun message.
      const neuf = dessin(zone, "neuf.jkbn");
      await expect.poll(() => naturel(neuf).then((n) => n[0])).toBe(32 + 2 * 272 + 12);
      expect(await svgDe(neuf)).not.toContain("Aucune carte");
      // Nom de 300 caractères : trois lignes de nom, 68 px, coupé par « … » (aperçu : dessin vu à sa taille).
      const long = dessin(zone, "long.jkbn");
      await expect.poll(() => naturel(long).then((n) => n[0])).toBe(304);
      const mesure = await page.evaluate((s) => {
        const d = document.createElement("div");
        d.style.cssText = "position:fixed;left:0;top:0;opacity:0;pointer-events:none";
        d.innerHTML = s;
        document.body.append(d);
        const nom = [...d.querySelectorAll("*")].filter((x) => x.children.length === 0 && x.textContent.startsWith("mot mot")).at(-1);
        let carte = nom;
        while (carte && getComputedStyle(carte).borderTopWidth === "0px") carte = carte.parentElement;
        const r = { nom: nom.getBoundingClientRect().height, carte: carte.getBoundingClientRect().height, coupe: nom.scrollHeight > nom.clientHeight };
        d.remove();
        return r;
      }, await svgDe(long));
      expect(mesure.nom).toBe(54);
      expect(mesure.carte).toBe(68);
      expect(mesure.coupe).toBe(true); // line-clamp : le texte dépasse les trois lignes, « … » en fin de la troisième
    }

    // AC-261-3 : texte exact de la balise, dans l'aperçu comme dans l'éditeur.
    const lus = ["vide.jkbn", "casse.jkbn"].map((n) => page.waitForResponse((r) => r.url().includes("/apercu/") && r.url().endsWith(n)));
    await ouvrirPourEcrire(page, "rien.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    await expect(page.locator(".zone-code-apercu:visible")).toContainText("![[suivi.jkbn|300]]");
    await expect(page.locator(".cm-content:visible")).toContainText("![[absent.jkbn]]");
    await Promise.all(lus);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
    for (const zone of zones) {
      await expect(zone.locator("img.ya-image-md")).toHaveCount(0);
      expect((await zone.innerText()).split(/\s+/).join(" ")).toContain("![[vide.jkbn]] ![[casse.jkbn]] ![[absent.jkbn]] ![[suivi.jkbn|300]] ![[suivi.jkbn]]");
    }

    // AC-261-10 : lecture retardée de 2 s : la balise en texte, puis le dessin.
    await ouvrirPourEcrire(page, "lent.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const lent = page.locator(".zone-code-apercu:visible");
    await expect(lent).toContainText("![[lent.jkbn]]");
    await expect(lent.locator("img.ya-image-md")).toHaveCount(0);
    await expect(lent).not.toContainText("Chargement");
    const imgLent = lent.locator('img[alt="lent.jkbn"]');
    await expect(imgLent).toHaveCount(1, { timeout: 8000 });
    await expect(lent).not.toContainText("![[");
    expect(await imgLent.evaluate((i) => { const s = getComputedStyle(i); return [s.borderTopWidth, s.boxShadow, s.outlineStyle]; })).toEqual(["0px", "none", "none"]);

    // AC-261-4, AC-261-9 : guide.md en hybride (curseur ligne 1) ; aperçu et hybride montrent le dessin.
    await ouvrirPourEcrire(page, "guide.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const hybride = page.locator(".cm-content:visible");
    const lignes = hybride.locator(".cm-line");
    const etat = page.getByText(/Ln \d+, Col \d+/);
    const imgH = lignes.locator('img[alt="suivi.jkbn"]');
    const imgA = page.locator(".zone-code-apercu:visible").locator('img[alt="suivi.jkbn"]');
    await expect(imgH).toHaveCount(1);
    await expect(imgA).toHaveCount(1);
    await expect.poll(() => naturel(imgH)).toEqual([588, 344]);
    await expect.poll(() => naturel(imgA)).toEqual([588, 344]);
    const srcSombre = await imgH.getAttribute("src");
    for (const img of [imgH, imgA]) {
      expect(await img.evaluate((i) => [i.draggable, i.hasAttribute("title"), i.hasAttribute("tabindex")])).toEqual([false, false, false]);
      expect(await img.evaluate((i) => getComputedStyle(i).borderTopWidth)).toBe("0px");
    }
    expect(await imgH.evaluate((i) => getComputedStyle(i).cursor)).toBe("text");
    // AC-261-11 : thème clair de Yaide, document relu au retour sur l'onglet (donc redessiné) : la même image.
    await page.getByRole("button", { name: "Thème clair", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("tab", { name: /^rien\.md/ }).click();
    const relu = page.waitForResponse((r) => r.url().includes("/apercu/") && r.url().includes("suivi.jkbn"));
    await page.getByRole("tab", { name: /^guide\.md/ }).click();
    await relu;
    await expect.poll(() => naturel(imgH)).toEqual([588, 344]);
    expect(await imgH.getAttribute("src")).toBe(srcSombre);
    expect(await imgA.getAttribute("src")).toBe(srcSombre);
    await page.getByRole("button", { name: "Thème clair", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Ctrl+S à l'octet près, même `img` et aucune requête pendant la frappe sur une autre ligne.
    await imgH.evaluate((i) => (i.dataset.marque = "meme"));
    const avant = lectures;
    await lignes.last().click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Plus");
    await expect(imgH).toHaveAttribute("data-marque", "meme");
    expect(lectures).toBe(avant);
    await page.keyboard.press("Control+s");
    await expect.poll(() => fs.readFileSync(path.join(dossier, "docs/guide.md"), "utf8")).toBe(ECRIT + "Plus");

    // Curseur sur la ligne 3 au clavier : la balise en texte ; clic sur le dessin : curseur au début de la balise, aucun onglet ouvert.
    await page.keyboard.press("Control+Home");
    await expect(imgH).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(lignes.nth(2)).toHaveText("![[suivi.jkbn]]");
    await expect(imgH).toHaveCount(0);
    await page.keyboard.press("ArrowUp");
    await expect(imgH).toHaveCount(1);
    const onglets = await page.getByRole("tab").count();
    await imgH.click();
    await expect(lignes.nth(2)).toHaveText("![[suivi.jkbn]]");
    await expect(etat).toHaveText("Ln 3, Col 1");
    await expect(page.getByRole("tab")).toHaveCount(onglets);

    // AC-261-5 : « Tester » ajoutée dans l'onglet du kanban : absente du document avant Ctrl+S, présente après, sans recharger.
    await page.keyboard.press("ArrowUp");
    await ligne(page, "kanbans").click();
    await ligne(page, "suivi.jkbn").first().dblclick();
    await page.getByRole("button", { name: "Ajouter une carte dans Fait, Équipe B" }).click();
    const dlg = page.getByRole("dialog", { name: "Nouvelle carte" });
    await dlg.getByRole("textbox", { name: "Nom" }).fill("Tester");
    await dlg.getByRole("button", { name: "Créer" }).click();
    await expect(dlg).toHaveCount(0);
    await page.getByRole("tab", { name: /^local\.md|^variantes\.md/ }).first().click();
    const variante = page.locator(".zone-code-apercu:visible").locator('img[alt="kanbans/suivi.jkbn"]');
    await expect(variante).toBeVisible();
    expect(await svgDe(variante)).not.toContain("Tester");
    await page.getByRole("tab", { name: /^suivi\.jkbn/ }).click();
    await page.keyboard.press("Control+s");
    await expect.poll(() => fs.readFileSync(path.join(dossier, "kanbans/suivi.jkbn"), "utf8")).toContain("Tester");
    await page.getByRole("tab", { name: /^variantes\.md/ }).click();
    await expect.poll(async () => svgDe(variante)).toContain("Tester");
    expect(await page.evaluate(() => window.marque)).toBe("meme-page");
    expect(dialogues).toEqual([]);
    expect(autres).toEqual([]);
  } finally {
    await yaide.arreter();
  }
});
