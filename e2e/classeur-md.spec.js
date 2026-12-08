import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, ouvrirPourEcrire } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

// P-230 : un classeur `![[calc.xlsx:Stats:A1:C4]]` dans l'aperçu et le mode hybride d'un markdown (REQ-266).
const ligne = (page, nom) => page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne(nom) });
const ECRIT = "# Guide\n\n![[calc.xlsx]]\n\nFin du guide.\n";
const cellule = (page, colonne, l) => page.getByRole("grid").locator(`[role="row"][aria-rowindex="${l + 1}"] [role="gridcell"][aria-colindex="${colonne + 1}"]`);

const svgDe = (img) => img.evaluate((i) => decodeURIComponent(i.src.replace(/^data:image\/svg\+xml;charset=utf-8,/, "")));
const textesDe = (img) => svgDe(img).then((s) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
const naturel = (img) => img.evaluate((i) => [i.naturalWidth, i.naturalHeight]);

test("REQ266_AC1_AC3_AC5_AC6_AC9_parcours_P230_classeur_dans_l_apercu_et_le_mode_hybride", async ({ page }) => {
  const dossier = depotExemple();
  const ecrire = (nom, texte) => {
    fs.mkdirSync(path.dirname(path.join(dossier, nom)), { recursive: true });
    fs.writeFileSync(path.join(dossier, nom), texte);
  };
  for (const [source, cible] of [["calc.xlsx", "docs/calc.xlsx"], ["calc.ods", "docs/calc.ods"], ["calc.xlsx", "docs/lent.xlsx"], ["casse.xlsx", "docs/casse.xlsx"], ["vide.xlsx", "docs/vide.xlsx"]]) {
    fs.mkdirSync(path.join(dossier, path.dirname(cible)), { recursive: true });
    fs.copyFileSync(path.join("tests", "classeurs", source), path.join(dossier, cible));
  }
  ecrire("docs/guide.md", ECRIT);
  ecrire("docs/variantes.md", "![[calc.xlsx#Notes]]\n\n![[calc.xlsx:Stats:A1:B2]]\n\n![[calc.xlsx#Stats:A1:B:2]]\n\n![[calc.xlsx:Stats:A3]]\n\n![[calc.xlsx#A1:A2]]\n\n![[calc.ods]]\n\n![[../docs/calc.xlsx:Notes]]\n");
  ecrire("docs/rien.md", "![[absent.xlsx]]\n\n![[casse.xlsx]]\n\n![[calc.xlsx:Inconnue]]\n\n![[calc.xlsx:Stats:ZZZ]]\n\n![[calc.xlsx:Stats:H40]]\n\n![[vide.xlsx]]\n\n![[calc.xlsx|300]]\n\n`![[calc.xlsx]]`\n");
  ecrire("docs/lent.md", "![[lent.xlsx]]\n");
  const yaide = await lancerYaide({ dossier });
  try {
    const autres = [];
    let lectures = 0;
    page.on("request", (r) => {
      if (new URL(r.url()).origin !== yaide.origine && !r.url().startsWith("data:")) autres.push(r.url());
      if (r.url().includes("/api/classeur?")) lectures++;
    });
    await page.route("**/api/classeur?*lent.xlsx*", async (route) => {
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await page.evaluate(() => (window.marque = "meme-page"));
    await ligne(page, "docs").click();

    // AC-266-1 : variantes de la balise, dans l'aperçu.
    await ouvrirPourEcrire(page, "variantes.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const apercu = page.locator(".zone-code-apercu:visible");
    const images = apercu.locator("img.ya-image-md");
    await expect(images).toHaveCount(7);
    await expect(apercu).not.toContainText("![[");
    const textes = await Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => textesDe(images.nth(i))));
    expect(await images.evaluateAll((l) => l.map((i) => i.alt))).toEqual(["calc.xlsx", "calc.xlsx", "calc.xlsx", "calc.xlsx", "calc.xlsx", "calc.ods", "../docs/calc.xlsx"]);
    expect(textes[0]).toMatch(/\b4\b/);
    expect(textes[0]).not.toContain("Produit");
    for (const i of [1, 2]) {
      for (const t of ["Produit", "Prix", "Pomme"]) expect(textes[i]).toContain(t);
      expect(textes[i]).not.toContain("Poire");
    }
    for (const t of ["Poire", "3", "5"]) expect(textes[3]).toContain(t);
    expect(textes[3]).not.toContain("Pomme");
    expect(textes[4]).toContain("Produit");
    expect(textes[4]).toContain("Pomme");
    expect(textes[4]).not.toContain("Poire");
    for (const t of ["Produit", "Pomme", "Poire"]) expect(textes[5]).toContain(t);
    expect(textes[6]).toBe(textes[0]);
    // AC-266-10 (partie) : deux suites, deux images.
    expect(await images.evaluateAll((l) => new Set(l.map((i) => i.src)).size)).toBeGreaterThanOrEqual(5);

    // AC-266-3 : texte exact de la balise, sans image.
    const lus = ["casse.xlsx", "vide.xlsx"].map((n) => page.waitForResponse((r) => r.url().includes("/api/classeur?") && r.url().includes(n)));
    await ouvrirPourEcrire(page, "rien.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    await expect(page.getByRole("button", { name: "Mode hybride" })).toHaveAttribute("aria-pressed", "true");
    const attendu = "![[absent.xlsx]] ![[casse.xlsx]] ![[calc.xlsx:Inconnue]] ![[calc.xlsx:Stats:ZZZ]] ![[calc.xlsx:Stats:H40]] ![[vide.xlsx]] ![[calc.xlsx|300]] ![[calc.xlsx]]";
    await expect(page.locator(".zone-code-apercu:visible")).toContainText("![[calc.xlsx|300]]");
    await expect(page.locator(".cm-content:visible")).toContainText("![[absent.xlsx]]");
    await Promise.all(lus);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    for (const zone of [page.locator(".zone-code-apercu:visible"), page.locator(".cm-content:visible")]) {
      await expect(zone.locator("img.ya-image-md")).toHaveCount(0);
      expect((await zone.innerText()).split(/\s+/).join(" ")).toContain(attendu);
    }

    // AC-266-9 : lecture retardée de 2 s : la balise reste en texte, puis le dessin la remplace.
    await ouvrirPourEcrire(page, "lent.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const lent = page.locator(".zone-code-apercu:visible");
    await expect(lent).toContainText("![[lent.xlsx]]");
    await expect(lent.locator("img.ya-image-md")).toHaveCount(0);
    const imgLent = lent.locator('img[alt="lent.xlsx"]');
    await expect(imgLent).toHaveCount(1, { timeout: 8000 });
    await expect(lent).not.toContainText("![[");

    // AC-266-1, AC-266-6, AC-266-9 : guide.md en hybride (curseur ligne 1) ; aperçu et hybride montrent le dessin.
    await ouvrirPourEcrire(page, "guide.md");
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const hybride = page.locator(".cm-content:visible");
    const lignes = hybride.locator(".cm-line");
    const etat = page.getByText(/Ln \d+, Col \d+/);
    const imgH = lignes.locator('img[alt="calc.xlsx"]');
    const imgA = page.locator(".zone-code-apercu:visible").locator('img[alt="calc.xlsx"]');
    await expect(imgH).toHaveCount(1);
    await expect(imgA).toHaveCount(1);
    await expect.poll(() => naturel(imgH).then((n) => n[0])).toBeGreaterThan(0);
    for (const img of [imgH, imgA]) {
      const t = await textesDe(img);
      for (const v of ["Produit", "Pomme", "5", "8"]) expect(t).toContain(v);
      expect(await img.evaluate((i) => [i.draggable, i.hasAttribute("title"), i.hasAttribute("tabindex")])).toEqual([false, false, false]);
    }
    expect(await imgH.evaluate((i) => getComputedStyle(i).cursor)).toBe("text");

    // Ctrl+S à l'octet près, même `img` et aucune lecture pendant la frappe sur une autre ligne.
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
    await expect(lignes.nth(2)).toHaveText("![[calc.xlsx]]");
    await expect(imgH).toHaveCount(0);
    await page.keyboard.press("ArrowUp");
    await expect(imgH).toHaveCount(1);
    const onglets = await page.getByRole("tab").count();
    await imgH.click();
    await expect(lignes.nth(2)).toHaveText("![[calc.xlsx]]");
    await expect(etat).toHaveText("Ln 3, Col 1");
    await expect(page.getByRole("tab")).toHaveCount(onglets);
    await page.keyboard.press("ArrowUp");

    // AC-266-5 : B2 changée dans l'onglet du classeur : absente du document avant Ctrl+S, présente après, sans recharger.
    await ligne(page, "calc.xlsx").first().dblclick();
    await cellule(page, 2, 2).click();
    await page.keyboard.type("10");
    await page.keyboard.press("Enter");
    await expect(cellule(page, 2, 4)).toHaveText("13");
    await page.getByRole("tab", { name: /^guide\.md/ }).click();
    const avantEnregistrement = await textesDe(imgH);
    expect(avantEnregistrement).toMatch(/\b5\b/); // toujours 5 tant que le classeur n'est pas enregistré
    expect(avantEnregistrement).not.toMatch(/\b10\b|\b13\b/);
    await page.getByRole("tab", { name: /^calc\.xlsx/ }).click();
    await page.keyboard.press("Control+s");
    await expect.poll(() => fs.statSync(path.join(dossier, "docs/calc.xlsx")).size).not.toBe(fs.statSync(path.join("tests", "classeurs", "calc.xlsx")).size);
    await page.getByRole("tab", { name: /^guide\.md/ }).click();
    await expect.poll(() => textesDe(imgH)).toMatch(/\b10\b.*\b13\b/);
    expect(await page.evaluate(() => window.marque)).toBe("meme-page");
    expect(autres).toEqual([]);
  } finally {
    await yaide.arreter();
  }
});
