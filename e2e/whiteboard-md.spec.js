import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, ouvrirPourEcrire, ecrireClasseurLarge, logo } from "./aides.js";

// P-140 (whiteboard dans l'aperçu d'un markdown) puis P-141 (réduction à la largeur, export en PDF) : REQ-179.
const ligne = (page, nom) => page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne(nom) });
const proche = (a, b, marge = 1) => expect(Math.abs(a - b)).toBeLessThanOrEqual(marge);

const boite = (id, x, y, text, extra = {}) => ({ id, x, y, width: 160, height: 80, shape: "rectangle", text, ...extra });
const jdiag = (boxes, links = [], arrows = []) => JSON.stringify({ version: 1, boxes, links, arrows }, null, 2) + "\n";
const PIEGE = '<script>alert(1)</script><img src="https://exemple.org/x.png">';
const PLAN = jdiag(
  [
    boite("b1", 0, 0, "Début", { color: "blue", spans: [{ start: 0, end: 2, bold: true }] }),
    boite("b2", 300, 100, "Fin", { shape: "rounded", color: "green", spans: [{ start: 1, end: 3, color: "red" }] }),
    boite("b3", 0, 250, "Base", { width: 100, height: 100, shape: "database" }),
    boite("b4", 200, 260, "", { width: 16, height: 16, shape: "dot" }),
    boite("b5", 200, 320, "", { width: 120, height: 8, shape: "bar" }),
    boite("b6", 500, 0, PIEGE, { width: 200, height: 120, shape: "text" }),
  ],
  [{ id: "l1", from: "b1", to: "b2", text: "suite" }],
  [{ id: "f1", x1: 350, y1: 300, x2: 450, y2: 380 }],
);
const DEUX = (x2, y2) => jdiag([boite("b1", 0, 0, "A", { width: 100, height: 60 }), boite("b2", x2, y2, "B", { width: 100, height: 60 })]);

const texteDuPdf = (pdf) => [...pdf.matchAll(/<([0-9a-f]+)>/g)].map((m) => Buffer.from(m[1], "hex").toString("latin1")).join("");

// Le SVG `data:` d'une image de l'aperçu, en texte.
const svgDe = (img) => img.evaluate((i) => decodeURIComponent(i.src.replace(/^data:image\/svg\+xml;charset=utf-8,/, "")));

// La définition passée à pdfmake est gardée dans `window.definitionPdf`.
const espionnerPdf = (page) =>
  page.addInitScript(() => {
    let reel;
    Object.defineProperty(window, "yaidePdf", {
      configurable: true,
      get: () => reel,
      set: (v) => {
        reel = { ...v, produire: (definition, nom) => ((window.definitionPdf = definition), v.produire(definition, nom)) };
      },
    });
  });

// « Exporter en PDF » par la palette de commandes ; rend le chemin du fichier téléchargé.
async function exporterPdf(page, dossier) {
  await page.keyboard.press("Control+p");
  await page.keyboard.type(">pdf");
  await expect(page.getByRole("option")).toHaveText(["Exporter en PDF"]);
  await page.keyboard.press("Enter");
  const [telechargement] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog", { name: "Exporter en PDF" }).getByRole("button", { name: "Exporter" }).click()]);
  const fichier = path.join(process.env.TMPDIR ?? dossier, `notes-${Date.now()}.pdf`);
  await telechargement.saveAs(fichier);
  return fichier;
}

// Les images de la définition du PDF, avec la taille naturelle de leur PNG.
const imagesDuPdf = (page) =>
  page.evaluate(async () => {
    const r = [];
    const vus = new Set();
    const parcourir = (n) => {
      if (!n || typeof n !== "object" || vus.has(n)) return;
      vus.add(n);
      if (Array.isArray(n)) return n.forEach(parcourir);
      if (n.image) return r.push({ largeur: n.width, hauteur: n.height, image: n.image });
      Object.values(n).forEach(parcourir);
    };
    parcourir(window.definitionPdf.content);
    // Taille naturelle du PNG de chaque image, pour vérifier les proportions.
    return Promise.all(
      r.map(async ({ largeur, hauteur, image }) => {
        const img = new Image();
        img.src = image;
        await img.decode();
        return { largeur, hauteur, image, naturelle: [img.naturalWidth, img.naturalHeight] };
      }),
    );
  });

test("REQ179_AC1_AC2_AC5_AC6_parcours_P140_REQ179_AC7_AC8_REQ261_AC7_REQ266_AC8_parcours_P141_whiteboard_dans_le_markdown_et_le_pdf", async ({ page }) => {
  const dossier = depotExemple();
  const ecrire = (nom, texte) => {
    fs.mkdirSync(path.dirname(path.join(dossier, nom)), { recursive: true });
    fs.writeFileSync(path.join(dossier, nom), texte);
  };
  ecrire("schemas/plan.jdiag", PLAN);
  ecrire("docs/guide.md", "# Guide\n\n![[plan.jdiag]]\n\n![[schemas/plan.jdiag]]\n");
  ecrire("docs/clair.md", "![[plan.jdiag]]\n");
  ecrire("docs/grand.jdiag", DEUX(3900, 2940));
  ecrire("docs/petit.jdiag", DEUX(100, 0));
  ecrire("docs/grand.md", "# Grand\n\n![[grand.jdiag]]\n\n![[petit.jdiag]]\n");
  ecrire("docs/pdf.jdiag", jdiag([boite("b1", 0, 0, "Début", { width: 100, height: 60 }), boite("b2", 268, 108, "Fin", { width: 100, height: 60 })], [{ id: "l1", from: "b1", to: "b2", text: "" }]));
  ecrire("docs/large.jdiag", DEUX(1500, 0));
  ecrire("docs/vide.jdiag", jdiag([]));
  const kanban = (n, cartes) => JSON.stringify({ version: 1, columns: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `Col ${i}` })), cards: cartes }) + "\n";
  ecrire("docs/suivi.jkbn", kanban(2, [{ id: "k1", column: "c0", name: "Écrire", description: "", color: "none" }]));
  ecrire("docs/huit.jkbn", kanban(8, []));
  ecrire("docs/vide.jkbn", kanban(0, []));
  ecrire("docs/logo.png", logo(160));
  fs.copyFileSync(path.join("tests", "classeurs", "calc.xlsx"), path.join(dossier, "docs", "calc.xlsx"));
  ecrireClasseurLarge(path.join(dossier, "docs", "large.xlsx"));
  ecrire("docs/notes.md", "# Notes\n\n![[pdf.jdiag]]\n\n```mermaid\ngraph TD; A[Début] --> B[Fin]\n```\n\n![[logo.png]]\n\n![[large.jdiag]]\n\n![[vide.jdiag]]\n\n![[absent.jdiag]]\n\n![[suivi.jkbn]]\n\n![[huit.jkbn]]\n\n![[vide.jkbn]]\n\n![[absent.jkbn]]\n\n![[calc.xlsx:Stats]]\n\n![[large.xlsx]]\n\n![[absent.xlsx]]\n");
  const yaide = await lancerYaide({ dossier });
  try {
    const autres = [];
    const dialogues = [];
    page.on("request", (r) => new URL(r.url()).origin !== yaide.origine && !r.url().startsWith("data:") && autres.push(r.url()));
    page.on("dialog", (d) => dialogues.push(d.message()));
    await espionnerPdf(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.evaluate(() => localStorage.setItem("yaide-theme-whiteboard", "dark"));
    await page.evaluate(() => (window.marque = "meme-page"));

    // P-140 : l'aperçu de guide.md montre le dessin à la place des deux balises.
    await ligne(page, "docs").click();
    await ouvrirPourEcrire(page, "guide.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const apercu = page.locator(".zone-code-apercu:visible");
    const plan = apercu.locator('img[alt="plan.jdiag"]');
    const planDossier = apercu.locator('img[alt="schemas/plan.jdiag"]');
    // AC-179-1 : largeur naturelle = largeur des objets (0 à 700) plus 32 px.
    await expect.poll(() => plan.evaluate((i) => i.naturalWidth)).toBe(732);
    await expect.poll(() => planDossier.evaluate((i) => i.naturalWidth)).toBe(732);
    await expect(apercu).not.toContainText("![[");

    // AC-179-2 : dans le thème clair des whiteboards, sur blanc, même thème que Yaide sombre.
    const svg = await svgDe(plan);
    const lire = (source) =>
      page.evaluate((x) => {
        const d = new DOMParser().parseFromString(x, "image/svg+xml").documentElement;
        const couleur = (e) => /(?:^|;)color:([^;]+)/.exec(e.getAttribute("style") ?? "")?.[1];
        const partie = [...d.querySelectorAll('g[data-id="b2"] *')].find((e) => e.children.length === 0 && e.textContent === "in");
        const debut = [...d.querySelectorAll('g[data-id="b2"] *')].find((e) => e.children.length === 0 && e.textContent === "F");
        return {
          fond: (() => {
            const t = document.createElement("div");
            t.style.color = d.querySelector("rect").getAttribute("fill");
            document.body.append(t);
            const v = getComputedStyle(t).color;
            t.remove();
            return v;
          })(),
          ids: [...d.querySelectorAll("g[data-id]")].map((g) => g.getAttribute("data-id")),
          formes: Object.fromEntries([...d.querySelectorAll("g[data-id]")].map((g) => [g.getAttribute("data-id"), g.querySelectorAll("*").length])),
          lien: d.querySelector('g[data-id="l1"]').textContent,
          rouge: partie && couleur(partie),
          normal: debut && couleur(debut),
        };
      }, source);
    const dessinClair = await lire(svg);
    expect(dessinClair.fond).toBe("rgb(255, 255, 255)");
    expect(dessinClair.ids.sort()).toEqual(["b1", "b2", "b3", "b4", "b5", "b6", "f1", "l1"]);
    expect(dessinClair.lien).toContain("suite");
    expect(svg).toContain("font-weight:700");
    const [r, g, b] = dessinClair.rouge.match(/\d+/g).map(Number);
    expect(r).toBeGreaterThan(g + 40);
    expect(r).toBeGreaterThan(b + 40);
    expect(dessinClair.normal).not.toBe(dessinClair.rouge);
    // Whiteboards en thème clair, puis en thème sombre : le même dessin.
    await page.evaluate(() => localStorage.setItem("yaide-theme-whiteboard", "light"));
    await ouvrirPourEcrire(page, "clair.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const planClair = page.locator(".zone-code-apercu:visible").locator('img[alt="plan.jdiag"]');
    await expect.poll(() => planClair.evaluate((i) => i.naturalWidth)).toBe(732);
    expect(await svgDe(planClair)).toBe(svg);
    // Positions comparées à l'onglet du whiteboard à 100 % (1 px près).
    await ligne(page, "schemas").click();
    await ouvrirPourEcrire(page, "plan.jdiag");
    const surface = page.getByRole("application", { name: "plan.jdiag" });
    await expect(surface).toBeFocused();
    const mesures = (cadre) =>
      cadre.evaluate((c) => {
        const r = Object.fromEntries(["b1", "b2", "b3", "b4", "b5", "f1", "l1"].map((id) => {
          const b = c.querySelector(`g[data-id="${id}"]`).getBoundingClientRect();
          return [id, [b.x, b.y, b.width, b.height]];
        }));
        const o = r.b1;
        return Object.fromEntries(Object.entries(r).map(([id, [x, y, w, h]]) => [id, [x - o[0], y - o[1], w, h]]));
      });
    const onglet = await mesures(surface);
    // Aucune poignée, anneau ni connecteur : autant d'éléments par objet que dans l'onglet, hors surcouche et prises.
    const formesOnglet = await surface.evaluate((c) => Object.fromEntries([...c.querySelectorAll("g[data-id]")].map((g) => [g.getAttribute("data-id"), [...g.querySelectorAll("*")].filter((e) => !e.matches(".surcouche, .prise, .surcouche *, .prise *")).length])));
    expect(Object.keys(formesOnglet).sort()).toEqual(Object.keys(dessinClair.formes).sort());
    expect(dessinClair.formes).toEqual(formesOnglet);
    await page.evaluate((s) => {
      const d = document.createElement("div");
      d.id = "essai-dessin";
      d.style.cssText = "position:fixed;left:0;top:0;opacity:0;pointer-events:none";
      d.innerHTML = s;
      document.body.append(d);
    }, svg);
    const dessin = await mesures(page.locator("#essai-dessin"));
    await page.evaluate(() => document.getElementById("essai-dessin").remove());
    // Le point et la barre ont une zone de choix plus grande que leur forme dans l'onglet : on compare leurs centres.
    for (const id of Object.keys(onglet)) {
      const [ox, oy, ow, oh] = onglet[id];
      const [dx, dy, dw, dh] = dessin[id];
      proche(dx + dw / 2, ox + ow / 2);
      proche(dy + dh / 2, oy + oh / 2);
      if (!["b4", "b5"].includes(id)) {
        proche(dw, ow);
        proche(dh, oh);
      }
    }

    // AC-179-5 : une boîte « Suite » ajoutée s'écrit toute seule ; au retour sur le document, elle y est, sans Ctrl+S ni recharger.
    await page.getByRole("button", { name: "Ajouter une boîte" }).click();
    await page.keyboard.type("Suite");
    await page.keyboard.press("Escape");
    await expect(surface.locator('[aria-roledescription="boîte"]').filter({ hasText: "Suite" })).toBeVisible();
    await page.getByRole("tab", { name: /^guide\.md/ }).click();
    // La boîte vide peut être dessinée avant que son texte soit écrit : le suivi des fichiers cités (REQ-281) refait alors le dessin.
    await expect.poll(async () => svgDe(plan)).toContain("Suite");
    expect((await svgDe(plan)).match(/data-id="/g)).toHaveLength(9);
    expect(await page.evaluate(() => window.marque)).toBe("meme-page");

    // AC-179-6 : le texte `<script>` est lu tel quel, rien ne s'exécute, aucune autre origine.
    const lu = await page.evaluate((s) => new DOMParser().parseFromString(s, "image/svg+xml").documentElement.textContent, await svgDe(plan));
    expect(lu).toContain(PIEGE);
    expect(dialogues).toEqual([]);
    expect(autres).toEqual([]);

    // P-141 : 4000 × 3000 px réduit à la largeur de la zone de texte, deux petites boîtes jamais agrandies.
    await ouvrirPourEcrire(page, "grand.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const apercuGrand = page.locator(".zone-code-apercu:visible");
    const grand = apercuGrand.locator('img[alt="grand.jdiag"]');
    const petit = apercuGrand.locator('img[alt="petit.jdiag"]');
    await expect.poll(() => grand.evaluate((i) => i.naturalWidth)).toBe(4032);
    await expect.poll(() => petit.evaluate((i) => i.naturalWidth)).toBe(232);
    const largeurTexte = (img) => img.evaluate((i) => { const p = i.closest(".cm-line") ?? i.parentElement; const s = getComputedStyle(p); return p.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); });
    const taille = (img) => img.evaluate((i) => ({ l: i.getBoundingClientRect().width, h: i.getBoundingClientRect().height }));
    const verifier = async (grand, petit, defile) => {
      const g = await taille(grand);
      proche(g.l, await largeurTexte(grand));
      proche(g.h, (g.l * 3032) / 4032);
      expect(await defile.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      const p = await taille(petit);
      proche(p.l, 232);
      proche(p.h, 92);
    };
    // Mode hybride allumé en plus de l'aperçu : curseur ligne 1, les deux dessins sont des images.
    const bascule = page.getByRole("button", { name: "Mode hybride" });
    if ((await bascule.getAttribute("aria-pressed")) !== "true") await bascule.click();
    await expect(bascule).toHaveAttribute("aria-pressed", "true");
    const hybride = page.locator(".cm-content:visible");
    const grandH = hybride.locator('img[alt="grand.jdiag"]');
    const petitH = hybride.locator('img[alt="petit.jdiag"]');
    await expect(grandH).toBeVisible();
    await expect(petitH).toBeVisible();
    const defileH = page.locator(".cm-scroller:visible");
    const verifierTout = async () => {
      await verifier(grand, petit, apercuGrand);
      await verifier(grandH, petitH, defileH);
    };
    await verifierTout();
    const avant = (await taille(grand)).l;
    const avantH = (await taille(grandH)).l;
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect.poll(async () => (await taille(grand)).l).toBeLessThan(avant - 50);
    await expect.poll(async () => (await taille(grandH)).l).toBeLessThan(avantH - 50);
    await verifierTout();

    // AC-179-7 : export en PDF, images dans l'ordre du document, whiteboard de 400 × 200 px à 300 × 150 pt.
    await page.setViewportSize({ width: 1280, height: 800 });
    // Une boîte non enregistrée dans pdf.jdiag n'entre pas dans le PDF : l'écriture est refusée (dossier sans droit d'écriture, REQ-295).
    let fichier;
    fs.chmodSync(path.join(dossier, "docs"), 0o555);
    try {
      await ouvrirPourEcrire(page, "pdf.jdiag");
      await page.getByRole("button", { name: "Ajouter une boîte" }).click();
      await page.keyboard.type("Brouillon");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("tab", { name: /^pdf\.jdiag/ })).toHaveAttribute("data-modifie", "true");
      await page.locator(".ya-toasts").getByRole("button", { name: "Fermer" }).click();
      await ouvrirPourEcrire(page, "notes.md");
      await expect(page.getByRole("textbox", { name: "Éditeur notes.md" })).toBeFocused();
      fichier = await exporterPdf(page, dossier);
    } finally {
      fs.chmodSync(path.join(dossier, "docs"), 0o755);
    }
    const pdf = fs.readFileSync(fichier).toString("latin1");
    expect(pdf.startsWith("%PDF")).toBe(true);
    expect(pdf.match(/\/SMask \d+ 0 R/g)).toHaveLength(8); // REQ-261 : le kanban de deux colonnes (AC-261-7) et celui de huit colonnes ; REQ-266 : deux classeurs
    expect(pdf).toContain("300 0 0 -150 56.692913 ");
    expect(pdf).toContain("120 0 0 -120 56.692913 ");
    const images = await imagesDuPdf(page);
    expect(images).toHaveLength(8);
    expect([images[0].largeur, images[0].hauteur]).toEqual([300, 150]);
    expect(images[2].largeur).toBe(120);
    proche(images[3].largeur, (170 * 72) / 25.4, 0.01);
    proche(images[3].hauteur, (images[3].largeur * 92) / 1632, 0.01);
    // AC-261-7 : kanban de deux colonnes (588 px) à 0,75 pt par px ; de huit colonnes (2292 px), réduit à 170 mm, proportions gardées.
    proche(images[4].largeur, 588 * 0.75, 0.01);
    proche(images[4].hauteur, (images[4].largeur * images[4].naturelle[1]) / images[4].naturelle[0], 0.01);
    proche(images[5].largeur, (170 * 72) / 25.4, 0.01);
    proche(images[5].hauteur, (images[5].largeur * images[5].naturelle[1]) / images[5].naturelle[0], 0.01);
    // AC-266-8 : `![[calc.xlsx:Stats]]` à 0,75 pt par px ; `![[large.xlsx]]` (plus de 900 px), réduit à 170 mm ; dans l'ordre du document.
    proche(images[6].largeur, (images[6].naturelle[0] / 2) * 0.75, 0.01);
    proche(images[6].hauteur, (images[6].largeur * images[6].naturelle[1]) / images[6].naturelle[0], 0.01);
    proche(images[7].largeur, (170 * 72) / 25.4, 0.01);
    proche(images[7].hauteur, (images[7].largeur * images[7].naturelle[1]) / images[7].naturelle[0], 0.01);
    const ecrit = texteDuPdf(pdf);
    expect(ecrit).toContain("![[absent.xlsx]]");
    expect(ecrit).toContain("![[vide.jkbn]]");
    expect(ecrit).toContain("![[absent.jkbn]]");
    expect(ecrit).toContain("![[vide.jdiag]]");
    expect(ecrit).toContain("![[absent.jdiag]]");
    await expect(page.locator(".ya-toasts [role=alert]")).toHaveCount(0);
  } finally {
    await yaide.arreter();
  }
});

test("REQ179_AC17_REQ261_AC15_parcours_P247_options_de_placement_du_kanban_et_du_whiteboard", async ({ page }) => {
  const dossier = depotExemple();
  const ecrire = (nom, texte) => {
    fs.mkdirSync(path.dirname(path.join(dossier, nom)), { recursive: true });
    fs.writeFileSync(path.join(dossier, nom), texte);
  };
  ecrire("schemas/plan.jdiag", jdiag([boite("b1", 0, 0, "Début", { width: 100, height: 60 }), boite("b2", 580, 176, "Fin", { width: 100, height: 60 })]));
  const colonnes = ["À faire", "En cours", "Fini"].map((name, i) => ({ id: `c${i}`, name }));
  ecrire("docs/suivi.jkbn", JSON.stringify({ version: 1, columns: colonnes, cards: [{ id: "k1", column: "c0", name: "Écrire", description: "", color: "none" }] }) + "\n");
  ecrire("docs/guide.md", "# Guide\n\n![[suivi.jkbn:w=600px;align=center]]\n\n![[plan.jdiag:w=50%;align=right]]\n\nfin\n");
  const yaide = await lancerYaide({ dossier });
  try {
    const autres = [];
    page.on("request", (r) => new URL(r.url()).origin !== yaide.origine && !r.url().startsWith("data:") && autres.push(r.url()));
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "docs").click();
    await ouvrirPourEcrire(page, "guide.md");
    await expect(page.getByRole("button", { name: "Mode hybride", exact: true })).toHaveAttribute("aria-pressed", "true");
    const contenu = page.locator(".cm-content:visible");
    const lignes = contenu.locator(".cm-line");
    const mesure = (el) => el.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const zoneDe = (el) => el.evaluate((e) => { const s = getComputedStyle(e.querySelector(".cm-line") ?? e); const r = e.getBoundingClientRect(); return { x: r.x + parseFloat(s.paddingLeft), w: r.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) }; });
    const kanban = lignes.nth(2).locator("img.ya-image-md");
    const plan = lignes.nth(4).locator("img.ya-image-md");
    await expect.poll(() => kanban.evaluate((i) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
    await expect.poll(() => plan.evaluate((i) => i.complete && i.naturalWidth)).toBe(712);

    // Hybride : le kanban fait 600 px de large, centré ; le whiteboard, la moitié de la zone, à droite.
    const zone = await zoneDe(contenu);
    const k = await mesure(kanban);
    proche(k.w, 600);
    proche(k.x + k.w / 2, zone.x + zone.w / 2);
    const naturel = await kanban.evaluate((i) => i.naturalHeight / i.naturalWidth);
    proche(k.h, 600 * naturel);
    const p = await mesure(plan);
    proche(p.w, zone.w / 2);
    proche(p.h, (zone.w / 2) * (268 / 712));
    proche(p.x + p.w, zone.x + zone.w);
    expect(await lignes.nth(4).locator(".ya-image-md-rangee").evaluate((r) => { const s = getComputedStyle(r); return [s.display, s.textAlign]; })).toEqual(["block", "right"]);
    expect(await lignes.nth(2).locator(".ya-image-md-rangee").evaluate((r) => getComputedStyle(r).display)).toBe("block");
    for (const [img, nom] of [[kanban, "suivi.jkbn"], [plan, "plan.jdiag"]]) {
      expect(await img.getAttribute("alt")).toBe(nom);
      expect(await img.getAttribute("draggable")).toBe("false");
      for (const a of ["title", "tabindex", "width", "height"]) expect(await img.getAttribute(a)).toBeNull();
      expect(await img.evaluate((i) => { const s = getComputedStyle(i); return [s.borderTopWidth, s.boxShadow, getComputedStyle(i.parentElement).cursor, s.cursor]; })).toEqual(["0px", "none", "text", "text"]);
    }
    const numeros = await page.locator(".cm-editor:visible .cm-lineNumbers .cm-gutterElement").evaluateAll((els) => els.filter((e) => e.offsetHeight > 0).map((e) => e.textContent));
    expect(numeros).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);

    // Aperçu à côté : même placement, relatif à la largeur de son texte, sans barre de défilement horizontale.
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const apercu = page.locator(".zone-code-apercu:visible");
    const kA = apercu.locator('img[alt="suivi.jkbn"]');
    const pA = apercu.locator('img[alt="plan.jdiag"]');
    await expect.poll(() => kA.evaluate((i) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
    await expect.poll(() => pA.evaluate((i) => i.complete && i.naturalWidth)).toBe(712);
    const zA = await apercu.evaluate((e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { x: r.x + parseFloat(s.paddingLeft), w: r.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) }; });
    const kb = await mesure(kA);
    expect(kb.w).toBeLessThan(600);
    proche(kb.w, zA.w);
    const pb = await mesure(pA);
    proche(pb.w, zA.w / 2);
    proche(pb.x + pb.w, zA.x + zA.w);
    expect(await apercu.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);

    // Curseur sur la balise : texte, `![[` et `]]` en --ink-muted, le reste en --ink.
    const couleur = (v) => page.evaluate((x) => { const d = document.createElement("div"); d.style.color = `var(${x})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }, v);
    await lignes.first().click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const balise = lignes.nth(2);
    await expect(balise).toHaveText("![[suivi.jkbn:w=600px;align=center]]");
    await expect(balise.locator("img")).toHaveCount(0);
    const marques = balise.locator(".cm-hy-marque");
    await expect(marques).toHaveText(["![[", "]]"]);
    const muted = await couleur("--ink-muted");
    expect(await marques.evaluateAll((l) => l.map((e) => getComputedStyle(e).color))).toEqual([muted, muted]);
    expect(await balise.evaluate((l) => { const t = [...l.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.includes("suivi.jkbn")); const c = getComputedStyle(t ?? l); return [c.color, c.textDecorationLine]; })).toEqual([await couleur("--ink"), "none"]);

    // Curseur ailleurs, clic dans le blanc à droite du dessin : le curseur au début de la balise, aucun onglet ne s'ouvre ; Tab ne s'arrête pas sur le dessin.
    await page.keyboard.press("Control+End");
    await expect(kanban).toHaveCount(1);
    await expect.poll(() => kanban.evaluate((i) => i.complete)).toBe(true);
    const rangeeK = lignes.nth(2).locator(".ya-image-md-rangee");
    await expect(rangeeK).toHaveCount(1);
    const k2 = await mesure(rangeeK);
    const pages = page.context().pages().length;
    await rangeeK.click({ position: { x: k2.w - 10, y: k2.h / 2 } }); // dans le blanc à droite du dessin
    await expect(page.getByText(/Ln \d+, Col \d+/)).toHaveText("Ln 3, Col 1");
    await expect(lignes.nth(2)).toHaveText("![[suivi.jkbn:w=600px;align=center]]");
    expect(page.context().pages().length).toBe(pages);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".ya-image-md-rangee, .ya-image-md") === null)).toBe(true);
    expect(autres).toEqual([]);
  } finally {
    await yaide.arreter();
  }
});

test("REQ293_AC10_une_image_du_whiteboard_se_voit_dans_l_apercu_et_le_pdf_sans_requete_exterieure", async ({ page }) => {
  const dossier = depotExemple();
  const source = `data:image/png;base64,${logo(20, [255, 0, 0]).toString("base64")}`;
  fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
  fs.writeFileSync(path.join(dossier, "docs", "plan.jdiag"), jdiag([boite("i1", 0, 0, "", { width: 100, height: 100, shape: "image", image: source }), boite("b1", 200, 0, "Fin")]));
  fs.writeFileSync(path.join(dossier, "docs", "guide.md"), "![[plan.jdiag]]\n");
  const yaide = await lancerYaide({ dossier });
  try {
    const autres = [];
    page.on("request", (r) => new URL(r.url()).origin !== yaide.origine && !r.url().startsWith("data:") && autres.push(r.url()));
    await espionnerPdf(page);
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "docs").click();
    await ouvrirPourEcrire(page, "guide.md");
    // Le pixel du dessin au centre de l'image (marge de 16 px autour des objets), et la largeur de ce dessin.
    const pixel = (src) =>
      page.evaluate(async (s) => {
        const img = new Image();
        img.src = s;
        await img.decode();
        const toile = document.createElement("canvas");
        toile.width = img.naturalWidth;
        toile.height = img.naturalHeight;
        const contexte = toile.getContext("2d");
        contexte.drawImage(img, 0, 0);
        const echelle = img.naturalWidth / 392;
        return [...contexte.getImageData(66 * echelle, 66 * echelle, 1, 1).data];
      }, src);
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const dessin = page.locator('.zone-code-apercu:visible img[alt="plan.jdiag"]');
    await expect.poll(() => dessin.evaluate((i) => i.naturalWidth)).toBe(392);
    expect(await pixel(await dessin.getAttribute("src"))).toEqual([255, 0, 0, 255]);
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    await exporterPdf(page, dossier);
    const images = await imagesDuPdf(page);
    expect(images).toHaveLength(1);
    expect(await pixel(images[0].image)).toEqual([255, 0, 0, 255]);
    expect(autres).toEqual([]);
  } finally {
    await yaide.arreter();
  }
});
