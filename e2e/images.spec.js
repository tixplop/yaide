import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { randomFillSync } from "node:crypto";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, ouvrirPourEcrire } from "./aides.js";

// Images d'exemple écrites par le test, dans le dépôt d'exemple sous `.test-data/` (zlib de Node, sans dépendance).
const morceau = (type, donnees) => {
  const t = Buffer.concat([Buffer.from(type), donnees]);
  const tete = Buffer.alloc(4);
  tete.writeUInt32BE(donnees.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(t));
  return Buffer.concat([tete, t, crc]);
};
/** PNG `l` × `h`, `couleur` 0 (gris) ou 6 (RGBA) ; `ligne(y, tampon)` remplit les octets d'une ligne (sans l'octet de filtre). */
function png(l, h, couleur, ligne) {
  const octets = couleur === 6 ? 4 : 1;
  const brut = Buffer.alloc((l * octets + 1) * h);
  for (let y = 0; y < h; y++) ligne(y, brut.subarray(y * (l * octets + 1) + 1, (y + 1) * (l * octets + 1)));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(l, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = couleur;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), morceau("IHDR", ihdr), morceau("IDAT", zlib.deflateSync(brut, { level: 1 })), morceau("IEND", Buffer.alloc(0))]);
}
/** Disque plein de `rgb` au centre d'un carré transparent (PNG RGBA). */
const disque = (n, rgb) =>
  png(n, n, 6, (y, t) => {
    for (let x = 0; x < n; x++) {
      if ((x - n / 2) ** 2 + (y - n / 2) ** 2 < (n / 2) ** 2) t.set([...rgb, 255], x * 4);
    }
  });
const bmp = () => {
  const b = Buffer.alloc(54 + 16);
  b.write("BM");
  b.writeUInt32LE(70, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(2, 18);
  b.writeInt32LE(2, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  b.writeUInt32LE(16, 34);
  b.fill(0x80, 54);
  return b;
};
const ico = (p) => {
  const e = Buffer.alloc(22);
  e.writeUInt16LE(1, 2);
  e.writeUInt16LE(1, 4);
  e[6] = 16;
  e[7] = 16;
  e.writeUInt16LE(1, 10);
  e.writeUInt16LE(32, 12);
  e.writeUInt32LE(p.length, 14);
  e.writeUInt32LE(22, 18);
  return Buffer.concat([e, p]);
};
const b64 = (s) => Buffer.from(s, "base64");
const JPEG = b64("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=");
const GIF = b64("R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==");
const WEBP = b64("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA");
const AVIF = b64("AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQAMAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACJtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=");

const ecrire = (dossier, f, contenu) => {
  fs.mkdirSync(path.dirname(path.join(dossier, f)), { recursive: true });
  fs.writeFileSync(path.join(dossier, f), contenu);
};
const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
const onglet = (page, nom) => page.getByRole("tab", { name: new RegExp(`^${nom.replace(/\./g, "\\.")}(, [^,]+)*$`) });
const dessin = (page, nom) => page.getByRole("region", { name: nom, exact: true }).locator("img");
const largeurNaturelle = (img) => img.evaluate((i) => i.naturalWidth);
const boite = async (el) => el.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const proche = (a, b, pres = 1) => expect(Math.abs(a - b)).toBeLessThanOrEqual(pres);
const fond = (el) => el.evaluate((e) => getComputedStyle(e).backgroundColor);
const BLANC = "rgb(255, 255, 255)";

/** Origines des requêtes de la page, hors `data:` et `blob:`. */
function espionner(page) {
  const urls = [];
  page.on("request", (r) => urls.push(r.url()));
  return () => urls.filter((u) => /^https?:/.test(u));
}

test("REQ120_AC1_AC4_AC6_AC9_AC11_AC12_parcours_P088_images_du_projet", async ({ page }) => {
  const dossier = depotExemple();
  ecrire(dossier, "img/capture.png", png(4000, 3000, 0, (y, t) => randomFillSync(t)));
  ecrire(dossier, "img/logo.png", disque(512, [20, 30, 100]));
  ecrire(dossier, "img/petite.png", disque(16, [20, 30, 100]));
  ecrire(dossier, "img/photo.jpg", JPEG);
  ecrire(dossier, "img/photo.jpeg", JPEG);
  ecrire(dossier, "img/PHOTO.JPG", JPEG);
  ecrire(dossier, "img/anim.gif", GIF);
  ecrire(dossier, "img/image.webp", WEBP);
  ecrire(dossier, "img/image.avif", AVIF);
  ecrire(dossier, "img/image.bmp", bmp());
  ecrire(dossier, "img/favicon.ico", ico(disque(16, [200, 0, 0])));
  ecrire(dossier, "img/casse.png", "Ceci n'est pas une image.\n");
  expect(fs.statSync(path.join(dossier, "img/capture.png")).size).toBeGreaterThan(5 * 1024 * 1024);
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    const requetes = espionner(page);
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "src").click();
    await ouvrirPourEcrire(page, "main.rs");
    await ligne(page, "img").click();

    // AC-120-1 : les neuf formats s'affichent, sans éditeur ni message.
    for (const f of ["logo.png", "photo.jpg", "photo.jpeg", "anim.gif", "image.webp", "image.avif", "image.bmp", "favicon.ico", "PHOTO.JPG"]) {
      await ouvrirPourEcrire(page, f);
      await expect(onglet(page, f)).toHaveAttribute("aria-selected", "true");
      await expect.poll(() => largeurNaturelle(dessin(page, f)), { message: f }).toBeGreaterThan(0);
      await expect(page.getByRole("textbox", { name: `Éditeur ${f}` })).toHaveCount(0);
    }
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);

    // AC-120-12 : logo 512 × 512 centré, fond blanc de l'image, fond de l'éditeur autour, dans les deux thèmes.
    await ouvrirPourEcrire(page, "logo.png");
    const zone = page.getByRole("region", { name: "logo.png", exact: true });
    const logo = dessin(page, "logo.png");
    await expect.poll(() => largeurNaturelle(logo)).toBe(512);
    const b = await boite(logo);
    const z = await boite(zone);
    proche(b.w, 512);
    proche(b.h, 512);
    proche(b.x + b.w / 2, z.x + z.w / 2);
    proche(b.y + b.h / 2, z.y + z.h / 2);
    expect(await fond(logo)).toBe(BLANC);
    expect(await fond(zone)).toBe("rgb(31, 31, 31)");
    await expect(logo).toHaveAttribute("draggable", "false");
    await page.getByRole("button", { name: "Thème clair", exact: true }).click();
    expect(await fond(logo)).toBe(BLANC);
    await page.getByRole("button", { name: "Thème clair", exact: true }).click();

    // AC-120-4 : 16 × 16 à sa taille ; 4000 × 3000 entière, proportions gardées, sans défilement.
    await ouvrirPourEcrire(page, "petite.png");
    const petite = await boite(dessin(page, "petite.png"));
    proche(petite.w, 16);
    proche(petite.h, 16);
    await ouvrirPourEcrire(page, "capture.png");
    const grande = dessin(page, "capture.png");
    await expect.poll(() => largeurNaturelle(grande)).toBe(4000);
    const g = await boite(grande);
    const zg = await boite(page.getByRole("region", { name: "capture.png", exact: true }));
    expect(g.w).toBeLessThan(4000);
    proche(g.w * 3, g.h * 4, 3);
    expect(g.x).toBeGreaterThanOrEqual(zg.x - 1);
    expect(g.y).toBeGreaterThanOrEqual(zg.y - 1);
    expect(g.x + g.w).toBeLessThanOrEqual(zg.x + zg.w + 1);
    expect(g.y + g.h).toBeLessThanOrEqual(zg.y + zg.h + 1);
    expect(await page.getByRole("region", { name: "capture.png", exact: true }).evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight)).toBe(true);

    // AC-120-11 : contour de 1 px de --accent-fg tant que la zone a le focus.
    const zoneCapture = page.getByRole("region", { name: "capture.png", exact: true });
    await expect(zoneCapture).toBeFocused();
    const accent = await page.evaluate(() => {
      const p = document.createElement("div");
      p.style.color = "var(--accent-fg)";
      document.body.append(p);
      const c = getComputedStyle(p).color;
      p.remove();
      return c;
    });
    const contour = () => zoneCapture.evaluate((e) => { const s = getComputedStyle(e); return `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`; });
    expect(await contour()).toBe(`solid 1px ${accent}`);
    await zoneCapture.evaluate((e) => e.blur());
    expect(await contour()).not.toContain("solid");

    // AC-120-6 : image remplacée sur le disque → la nouvelle en moins de 5 s.
    await ouvrirPourEcrire(page, "logo.png");
    // Le sondage du disque (toutes les 1,5 s) a vu le logo avant qu'on le remplace.
    await (await page.waitForRequest((r) => r.url().includes("/api/fichiers/versions"))).response();
    ecrire(dossier, "img/logo.png", disque(256, [200, 0, 0]));
    await expect.poll(() => largeurNaturelle(dessin(page, "logo.png")), { timeout: 5000 }).toBe(256);

    // Fichier illisible : message à la place de l'image, sans bandeau.
    await ouvrirPourEcrire(page, "casse.png");
    await expect(page.getByRole("status").filter({ hasText: "casse.png ne peut pas être affiché." })).toBeVisible();

    // AC-120-6 (seconde phrase : image supprimée hors de Yaide, onglet gardé, zone vide, « Fichier supprimé du disque. ») :
    // editeur.test.js, REQ120_AC6_AC13_AC14_version_changee_nouvelle_source_supprime_puis_recree, et image.test.js, REQ120_AC6_absente_zone_vide_et_retour.

    // AC-120-9 : toutes les requêtes vont au serveur de Yaide.
    const externes = requetes().filter((u) => new URL(u).origin !== yaide.origine);
    expect(externes).toEqual([]);
  } finally {
    await yaide.arreter();
  }
});

const LOGO_SVG = (couleur = "red") => `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
  <defs>
  </defs>
  <!-- cercle -->
  <circle cx="60" cy="60" r="60" fill="${couleur}"/>
  <path d="M30 62 L52 84 L92 40" stroke="white" stroke-width="10" fill="none"/>
  <!-- fin -->
  <g/>
</svg>
`;
const ACTIF_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120" onload="window.parent.__onload = 1">
  <script>window.parent.__script = 1;</script>
  <image href="https://exemple.org/x.png" width="120" height="120"/>
  <a href="autre.svg"><rect width="120" height="120" fill="green"/></a>
</svg>
`;
const GRAND_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1000" viewBox="0 0 2000 1000"><rect width="2000" height="1000" fill="teal"/></svg>
`;

test("REQ121_AC1_AC2_AC4_AC6_AC8_AC9_AC13_AC14_AC15_parcours_P089_apercu_svg", async ({ page }) => {
  const dossier = depotExemple();
  ecrire(dossier, "img/logo.svg", LOGO_SVG());
  ecrire(dossier, "img/actif.svg", ACTIF_SVG);
  ecrire(dossier, "img/grand.svg", GRAND_SVG);
  ecrire(dossier, "img/vide.svg", "");
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    const requetes = espionner(page);
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "img").click();
    const apercu = page.locator('.ya-image[aria-label="Aperçu"]:visible');
    const trace = apercu.locator("img");
    const pixel = () =>
      trace.evaluate(
        (i) =>
          new Promise((ok) => {
            const c = document.createElement("canvas");
            c.width = c.height = 120;
            const im = new Image();
            im.onload = () => {
              const x = c.getContext("2d");
              x.drawImage(im, 0, 0, 120, 120);
              ok(Array.from(x.getImageData(10, 60, 1, 1).data));
            };
            im.src = i.src;
          }),
      );

    // AC-121-14 : résultat de recherche à la ligne 3 : dessin seul, « Ln 3 » ; « Mode hybride » montre la ligne 3, « Ln, Col » inchangé.
    await page.getByRole("tab", { name: "Recherche" }).click();
    await page.getByRole("textbox", { name: "Rechercher" }).fill("</defs>");
    await page.keyboard.press("Enter");
    await page.getByRole("listbox", { name: "Résultats de la recherche" }).getByRole("option").filter({ has: page.locator(".liste-numero", { hasText: /^3$/ }) }).first().click();
    await expect(onglet(page, "logo.svg")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: "Aperçu", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".cm-editor:visible")).toHaveCount(0);
    const position = page.getByText(/Ln \d+, Col \d+/);
    await expect(position).toHaveText(/^Ln 3, /);
    const posAvant = await position.textContent();
    await page.getByRole("button", { name: "Mode hybride" }).click();
    const ligne3 = page.locator(".cm-editor:visible .cm-line", { hasText: "</defs>" });
    await expect(ligne3).toBeVisible();
    await expect(position).toHaveText(posAvant);
    await page.getByRole("button", { name: /Fermer logo\.svg/ }).click();
    await page.getByRole("tab", { name: "Fichiers" }).click();

    // AC-121-1, 8, 9, 15 : dessin seul à l'ouverture, pleine largeur du groupe, 120 × 120 centré sur fond blanc, sans bordure ni éditeur.
    await ouvrirPourEcrire(page, "logo.svg");
    await expect(onglet(page, "logo.svg")).toBeFocused();
    const hybride = page.getByRole("button", { name: "Mode hybride" });
    const bouton = page.getByRole("button", { name: "Aperçu", exact: true });
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toHaveAttribute("aria-pressed", "false");
    await expect(trace).toBeVisible();
    await expect.poll(() => largeurNaturelle(trace)).toBe(120);
    await expect(page.locator(".cm-editor:visible")).toHaveCount(0);
    const groupe = await boite(page.locator(".zone-code:visible"));
    const ap = await boite(apercu);
    proche(ap.w, groupe.w);
    expect(await apercu.evaluate((e) => getComputedStyle(e).borderLeftWidth)).toBe("0px");
    expect(await fond(apercu)).toBe(await fond(page.locator(".zone-code:visible")));
    const t = await boite(trace);
    proche(t.w, 120);
    proche(t.h, 120);
    proche(t.x + t.w / 2, ap.x + ap.w / 2);
    proche(t.y + t.h / 2, ap.y + ap.h / 2);
    expect(await fond(trace)).toBe(BLANC);
    expect(await apercu.evaluate((e) => e.querySelectorAll("a[href],button,input,select,textarea,[tabindex]").length + (e.hasAttribute("tabindex") ? 1 : 0))).toBe(0);
    await page.getByRole("button", { name: "Thème clair", exact: true }).click();
    expect(await fond(trace)).toBe(BLANC);
    expect(await fond(apercu)).toBe(await fond(page.locator(".zone-code:visible")));
    const tc = await boite(trace);
    proche(tc.w, 120);
    proche(tc.h, 120);
    await page.getByRole("button", { name: "Thème clair", exact: true }).click();
    expect(await pixel()).toEqual([255, 0, 0, 255]);

    // AC-121-13 : au clavier, Tab de l'onglet vers « Mode hybride » puis « Aperçu » ; Entrée, Espace ; aucun point, aucun message.
    const sansPoint = async () => {
      await expect(page.getByRole("tab", { name: /^logo\.svg(, nouveau)?$/ })).toBeVisible();
      await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    };
    await onglet(page, "logo.svg").focus();
    await page.keyboard.press("Tab");
    await expect(hybride).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toBeFocused();
    expect(await hybride.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe("none");
    await sansPoint();
    await page.keyboard.press("Tab");
    await expect(bouton).toBeFocused();
    await page.keyboard.press("Space");
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(hybride).toHaveAttribute("aria-pressed", "false");
    await expect(bouton).toBeFocused();
    await expect(page.locator(".cm-editor:visible")).toHaveCount(0);
    await sansPoint();

    // « Mode hybride » à la souris : éditeur et dessin côte à côte, de même largeur ; le focus reste sur le bouton.
    await hybride.click();
    await expect(hybride).toHaveAttribute("aria-pressed", "true");
    await expect(bouton).toHaveAttribute("aria-pressed", "false");
    await expect(hybride).toBeFocused();
    const ed = await boite(page.locator(".cm-editor:visible"));
    const ah = await boite(apercu);
    proche(ed.w, ah.w);
    await expect(trace).toBeVisible();

    // AC-121-2 : red → blue, le dessin change en moins de 1 s, sans Ctrl+S ; le disque ne change pas.
    await page.getByRole("textbox", { name: "Éditeur logo.svg" }).click();
    await page.keyboard.press("Control+Home");
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.keyboard.type('<circle cx="60" cy="60" r="60" fill="blue"/>');
    await expect.poll(pixel, { timeout: 1000 }).toEqual([0, 0, 255, 255]);
    expect(fs.readFileSync(path.join(dossier, "img/logo.svg"), "utf8")).toBe(LOGO_SVG());
    await expect(page.getByRole("tab", { name: /^logo\.svg(, nouveau)?, non sauvegardé/ })).toBeVisible();

    // AC-121-4 : rien ne s'exécute, aucune requête externe, un clic sur le dessin n'ouvre rien.
    await ouvrirPourEcrire(page, "actif.svg");
    await expect(onglet(page, "actif.svg")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: "Aperçu", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(trace).toBeVisible();
    await expect.poll(() => largeurNaturelle(trace)).toBe(120);
    const avant = page.url();
    const onglets = await page.getByRole("tab").count();
    await trace.click();
    expect(page.url()).toBe(avant);
    expect(page.context().pages()).toHaveLength(1);
    expect(await page.getByRole("tab").count()).toBe(onglets);
    expect(await page.evaluate(() => [window.__script, window.__onload])).toEqual([undefined, undefined]);

    // AC-121-6 : 2000 × 1000 entier, proportions gardées, en dessin seul puis en mode hybride.
    await ouvrirPourEcrire(page, "grand.svg");
    await expect(onglet(page, "grand.svg")).toHaveAttribute("aria-selected", "true");
    await expect(trace).toBeVisible();
    await expect.poll(() => largeurNaturelle(trace)).toBe(2000);
    const entier = async () => {
      const g = await boite(trace);
      const ag = await boite(apercu);
      expect(g.w).toBeLessThan(2000);
      proche(g.w, g.h * 2, 2);
      expect(g.x).toBeGreaterThanOrEqual(ag.x - 1);
      expect(g.x + g.w).toBeLessThanOrEqual(ag.x + ag.w + 1);
      expect(g.y).toBeGreaterThanOrEqual(ag.y - 1);
      expect(g.y + g.h).toBeLessThanOrEqual(ag.y + ag.h + 1);
    };
    await entier();
    await hybride.click();
    await expect(page.locator(".cm-editor:visible")).toBeVisible();
    await entier();

    // AC-121-15 : fichier vide : dessin seul pleine largeur, sans image ni texte ni message.
    await ouvrirPourEcrire(page, "vide.svg");
    await expect(onglet(page, "vide.svg")).toHaveAttribute("aria-selected", "true");
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(apercu).toBeVisible();
    proche((await boite(apercu)).w, (await boite(page.locator(".zone-code:visible"))).w);
    await expect(apercu.locator("img")).toHaveCount(0);
    await expect(apercu).toHaveText("");
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);

    const externes = requetes().filter((u) => new URL(u).origin !== yaide.origine);
    expect(externes).toEqual([]);
  } finally {
    await yaide.arreter();
  }
});

// P-135 et P-136 : bouton « Image » de la barre « Mise en forme », images `![[nom]]` du mode hybride et de l'aperçu
// (REQ-170, REQ-175). Un seul lancement de Yaide ; les cas fins sont prouvés par les tests de composant.
test("REQ175_AC1_AC7_AC8_AC13_AC14_REQ170_AC18_parcours_P135_P136_image_dans_le_guide", async ({ page }) => {
  const dossier = depotExemple();
  const gris = (y, t) => t.fill(128);
  ecrire(dossier, "img/architecture.png", png(1600, 900, 0, gris));
  ecrire(dossier, "img/ok.png", disque(16, [0, 160, 0]));
  ecrire(dossier, "img/capture.png", png(4000, 3000, 0, gris));
  ecrire(dossier, "img/photo.jpg", JPEG);
  ecrire(dossier, "img/PHOTO.JPG", JPEG);
  ecrire(dossier, "img/anim.gif", GIF);
  ecrire(dossier, "img/image.webp", WEBP);
  ecrire(dossier, "img/dessin.svg", ACTIF_SVG);
  ecrire(dossier, "docs/guide.md", "# Guide\n\nTexte du guide.\n\n\n\nFin du guide.\n\nLe voyant ![[ok.png]] dit que le serveur répond.\n");
  ecrire(dossier, "docs/grande.md", "Début\n\n\n\n![[capture.png]]\n\nFin\n");
  ecrire(dossier, "docs/formats.md", ["architecture.png", "img/architecture.png", "../img/architecture.png", "photo.jpg", "anim.gif", "image.webp", "dessin.svg", "PHOTO.JPG"].map((n) => `![[${n}]]`).join("\n\n") + "\n");
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    const requetes = espionner(page);
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "docs").click();
    await ouvrirPourEcrire(page, "guide.md");
    const barre = page.getByRole("toolbar", { name: "Mise en forme" });
    const contenu = page.locator(".cm-content:visible");
    const etat = page.getByText(/Ln \d+, Col \d+/);
    const lignes = contenu.locator(".cm-line");
    const apercu = page.locator(".zone-code-apercu:visible");
    // Largeur du texte d'une zone : celle de la ligne moins son remplissage.
    const largeurTexte = (loc) => loc.evaluate((e) => { const s = getComputedStyle(e); return e.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); });

    // P-135, étape 1 : clic sur « Image » sur la ligne 5 vide.
    await expect(lignes.nth(8).locator("img.ya-image-md")).toHaveCount(1);
    await lignes.nth(4).click();
    await barre.getByRole("button", { name: "Image" }).click();
    await expect(lignes.nth(4)).toHaveText("![[image.png]]");
    await expect(etat).toHaveText("Ln 5, Col 13");
    await expect(contenu).toBeFocused();
    expect(await page.evaluate(() => getSelection().toString())).toBe("image.png");
    // AC-175-13 : le voyant est dans la phrase, à sa taille, fond blanc.
    const voyant = lignes.nth(8).locator("img.ya-image-md");
    await expect.poll(() => largeurNaturelle(voyant)).toBe(16);
    const v = await boite(voyant);
    proche(v.w, 16);
    proche(v.h, 16);
    expect(await voyant.evaluate((i) => getComputedStyle(i).verticalAlign)).toBe("text-bottom");
    expect(await fond(voyant)).toBe(BLANC);
    expect(await voyant.evaluate((i) => { const s = getComputedStyle(i); return [s.borderTopWidth, s.boxShadow, s.borderRadius]; })).toEqual(["0px", "none", "0px"]);
    await expect(lignes.nth(8)).toHaveText(/^Le voyant\s*dit que le serveur répond\.$/);
    expect(await lignes.nth(8).evaluate((l) => l.getClientRects().length)).toBe(1);
    expect((await boite(voyant)).y).toBeLessThan((await boite(lignes.nth(8))).y + (await boite(lignes.nth(8))).h);

    // Étapes 2 et 3 : fichier absent, la balise reste en texte ; on la corrige.
    await page.keyboard.type("archi.png");
    await page.keyboard.press("ArrowDown");
    await expect(lignes.nth(4)).toHaveText("![[archi.png]]");
    await expect(lignes.nth(4).locator("img.ya-image-md")).toHaveCount(0);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+End");
    await page.keyboard.type("![[architecture.png]]");

    // Étape 4 : curseur ailleurs, le schéma remplace la balise, à la largeur du texte.
    await lignes.nth(6).click();
    await page.keyboard.press("End");
    const schema = lignes.nth(4).locator("img.ya-image-md");
    await expect.poll(() => largeurNaturelle(schema)).toBe(1600);
    const s1 = await boite(schema);
    expect(s1.w).toBeLessThan(1600);
    proche(s1.w, await largeurTexte(lignes.nth(4)), 1);
    proche(s1.h * 16, s1.w * 9, 16);
    expect(await page.locator(".cm-scroller:visible").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);

    // Étape 5 : la frappe ailleurs ne recharge pas l'image ; Ctrl+Z ; Ctrl+S écrit la balise en clair.
    const poignee = await schema.elementHandle();
    await page.keyboard.type(" Le port par défaut est 7070.");
    expect(await poignee.evaluate((i) => i.isConnected)).toBe(true);
    expect(await boite(schema)).toEqual(s1);
    await page.keyboard.press("Control+z");
    await expect(lignes.nth(6)).toHaveText("Fin du guide.");
    await page.keyboard.press("Control+s");
    await expect.poll(() => fs.readFileSync(path.join(dossier, "docs/guide.md"), "utf8")).toContain("![[architecture.png]]");

    // P-136, étape 1 : aperçu dans une fenêtre de 1024 px, schéma des deux côtés, rien ne défile en largeur.
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    await expect(apercu).toBeVisible();
    const schemaApercu = apercu.locator("img").first();
    await expect.poll(() => largeurNaturelle(schemaApercu)).toBe(1600);
    const largeurs = async () => [(await boite(schema)).w, (await boite(schemaApercu)).w];
    const [e1, a1] = await largeurs();
    proche(e1, await largeurTexte(lignes.nth(4)), 1);
    proche(a1, await largeurTexte(apercu), 40);
    expect(a1).toBeLessThan(1600);
    expect(await apercu.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    expect(await page.locator(".cm-scroller:visible").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    const voyantApercu = apercu.locator('img[alt="ok.png"]');
    await expect.poll(() => largeurNaturelle(voyantApercu)).toBe(16);
    proche((await boite(voyantApercu)).w, 16);

    // AC-170-18 : « Image » juste à droite de « Lien », « Whiteboard » juste à droite d'« Image », même rang, avec deux rangs à 1024 px.
    const bouton = (nom) => barre.getByRole("button", { name: nom, exact: true });
    const rangs = async () => new Set((await barre.getByRole("button").evaluateAll((bs) => bs.map((x) => Math.round(x.getBoundingClientRect().top))))).size;
    const lienImage = async () => {
      const [l, i, t, w] = [await boite(bouton("Lien")), await boite(bouton("Image")), await boite(bouton("Titre")), await boite(bouton("Whiteboard"))];
      expect(Math.abs(l.y - i.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(i.y - w.y)).toBeLessThanOrEqual(1);
      proche(w.x, i.x + i.w, 12);
      expect(Math.abs(l.y - t.y)).toBeLessThanOrEqual(1);
      proche(i.x, l.x + l.w, 12);
      expect(i.x).toBeGreaterThan(l.x);
    };
    await expect(bouton("Image")).not.toHaveAttribute("aria-keyshortcuts");
    await expect(bouton("Whiteboard")).not.toHaveAttribute("aria-keyshortcuts");
    expect(await rangs()).toBe(2);
    await lienImage();

    // Étape 2 : la poignée du panneau vers la droite, les deux schémas suivent leur largeur.
    const separateur = page.getByRole("separator", { name: "Largeur du panneau" });
    await separateur.focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await largeurs())[0]).toBeLessThan(e1 - 20);
    const [e2, a2] = await largeurs();
    expect(a2).toBeLessThan(a1 - 20);
    proche(e2, await largeurTexte(lignes.nth(4)), 1);
    expect(await apercu.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowLeft");

    // AC-170-18 : éditeur de 430 px, un seul rang ; de 400 px, deux rangs, « Lien », « Image » et « Whiteboard » sur le premier.
    const zone = page.locator(".zone-code-editeur:visible");
    await zone.evaluate((e) => { e.style.flex = "0 0 430px"; });
    expect(await rangs()).toBe(1);
    await lienImage();
    await zone.evaluate((e) => { e.style.flex = "0 0 400px"; });
    expect(await rangs()).toBe(2);
    await lienImage();
    await zone.evaluate((e) => { e.style.flex = ""; });

    // Étape 3 : clic sur le schéma de l'éditeur, le curseur au début de la balise ; l'aperçu garde l'image.
    await schema.click();
    await expect(etat).toHaveText("Ln 5, Col 1");
    await expect(lignes.nth(4)).toHaveText("![[architecture.png]]");
    await expect(schemaApercu).toBeVisible();
    expect(page.context().pages().length).toBe(1);
    // Étape 4 : sans mode hybride, tout le texte brut et pas de barre ; l'aperçu garde le schéma.
    await page.getByRole("button", { name: "Mode hybride" }).click();
    await expect(barre).toHaveCount(0);
    await expect(page.locator(".cm-content:visible .cm-line", { hasText: "![[architecture.png]]" })).toHaveCount(1);
    await expect(page.locator(".cm-content:visible img.ya-image-md")).toHaveCount(0);
    await expect(schemaApercu).toBeVisible();
    await page.getByRole("button", { name: "Mode hybride" }).click();

    // AC-175-8 et AC-175-14 : 4000 × 3000 seule sur la ligne 5, dans l'éditeur et dans l'aperçu.
    await ouvrirPourEcrire(page, "grande.md");
    await expect(barre).toBeVisible();
    await expect(apercu).toHaveCount(0);
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    await expect(apercu).toBeVisible();
    const grande = lignes.nth(4).locator("img.ya-image-md");
    await expect.poll(() => largeurNaturelle(grande)).toBe(4000);
    const g = await boite(grande);
    proche(g.w, await largeurTexte(lignes.nth(4)), 1);
    proche(g.h * 4, g.w * 3, 4);
    const ligne1 = await lignes.nth(0).evaluate((l) => l.getBoundingClientRect().left + parseFloat(getComputedStyle(l).paddingLeft));
    proche(g.x, ligne1, 1);
    expect(await page.locator(".cm-scroller:visible").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    const numeros = await page.locator(".cm-editor:visible .cm-lineNumbers .cm-gutterElement").evaluateAll((els) => els.filter((e) => e.offsetHeight > 0).map((e) => e.textContent));
    expect(numeros).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    const numero5 = page.locator(".cm-editor:visible .cm-lineNumbers .cm-gutterElement", { hasText: /^5$/ });
    proche((await boite(numero5)).y, (await boite(lignes.nth(4))).y, 2);
    const grandeApercu = apercu.locator("img").first();
    await expect.poll(() => largeurNaturelle(grandeApercu)).toBe(4000);
    proche((await boite(grandeApercu)).w, await largeurTexte(apercu), 40);
    expect(await apercu.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);

    // AC-175-1 : chaque forme de chemin et chaque format s'affiche dans l'aperçu.
    await ouvrirPourEcrire(page, "formats.md");
    await expect(apercu).toHaveCount(0);
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    await expect(apercu).toBeVisible();
    for (const n of ["architecture.png", "img/architecture.png", "../img/architecture.png", "photo.jpg", "anim.gif", "image.webp", "dessin.svg", "PHOTO.JPG"]) {
      await expect.poll(() => largeurNaturelle(apercu.locator(`img[alt="${n}"]`)), { message: n }).toBeGreaterThan(0);
    }

    // AC-175-7 : rien ne part vers une autre origine et le SVG n'exécute rien.
    expect(await page.evaluate(() => [window.__script, window.__onload])).toEqual([undefined, undefined]);
    expect(requetes().filter((u) => new URL(u).origin !== yaide.origine)).toEqual([]);
  } finally {
    await yaide.arreter();
  }
});

// P-246 : options de placement `![[nom:options]]` dans l'aperçu et en mode hybride (REQ-175). Un seul lancement de Yaide ;
// l'analyse des options, les attributs et les classes sont prouvés par les tests unitaires et de composant.
test("REQ175_AC18_AC19_AC20_AC22_AC25_AC26_parcours_P246_options_de_placement", async ({ page }) => {
  const dossier = depotExemple();
  const gris = (y, t) => t.fill(128);
  ecrire(dossier, "img/logo.png", png(640, 400, 0, gris));
  ecrire(dossier, "img/ok.png", disque(16, [0, 160, 0]));
  const balises = [
    "logo.png:w=320px;h=200px;align=center", // 0
    "logo.png:w=320", // 1
    "logo.png:width=320px", // 2
    "logo.png:h=100px", // 3
    "logo.png:w=320px;h=100px", // 4
    "logo.png : W = 320PX ; Align = Right", // 5
    "ok.png:w=64", // 6
    "logo.png:w=50%", // 7
    "logo.png:w=2000px;h=1000px", // 8
    "logo.png:align=left", // 9
    "logo.png:align=right", // 10
  ];
  ecrire(dossier, "docs/options.md", balises.map((b) => `![[${b}]]`).join("\n\n") + "\n\nAvant ![[ok.png:align=center]] après.\n\n![[logo.png:w=0]]\n");
  ecrire(dossier, "docs/hybride.md", "x\n\n![[logo.png:w=320px;h=200px;align=center]]\nfin\n");
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    const requetes = espionner(page);
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "docs").click();
    await ouvrirPourEcrire(page, "options.md");
    await page.getByRole("button", { name: "Mode hybride" }).click();
    await page.getByRole("button", { name: "Aperçu", exact: true }).click();
    const apercu = page.locator(".zone-code-apercu:visible");
    await expect(apercu).toBeVisible();
    const imgs = apercu.locator("img.ya-image-md");
    await expect(imgs).toHaveCount(12);
    await expect.poll(() => imgs.evaluateAll((l) => l.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
    const mesurerZone = () => apercu.evaluate((e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { x: r.x + parseFloat(s.paddingLeft), w: r.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) }; });
    const zone = await mesurerZone();
    // AC-175-25 : styles calculés de la rangée (bloc, largeur de la zone, alignement) et de l'image (rien autour, fond blanc), dans les deux thèmes.
    const styles = async (rangee, largeurZone, alignement) => {
      expect(await rangee.evaluate((r) => { const s = getComputedStyle(r); return [s.display, s.textAlign]; })).toEqual(["block", alignement]);
      proche((await boite(rangee)).w, largeurZone, 2);
      const img = rangee.locator("img");
      expect(await img.evaluate((i) => { const s = getComputedStyle(i); return [s.borderTopWidth, s.borderLeftWidth, s.boxShadow, s.borderTopLeftRadius, s.marginTop, s.marginLeft, s.backgroundColor]; })).toEqual(["0px", "0px", "none", "0px", "0px", "0px", BLANC]);
    };
    const deuxThemes = async (verifier) => {
      await verifier();
      await page.getByRole("button", { name: "Thème clair", exact: true }).click();
      await verifier();
      await page.getByRole("button", { name: "Thème clair", exact: true }).click();
    };
    await deuxThemes(() => styles(apercu.locator(".ya-image-md-rangee").first(), zone.w, "center"));
    const taille = async (i, w, h) => { const b = await boite(imgs.nth(i)); proche(b.w, w); proche(b.h, h); return b; };

    // AC-175-18 : tailles, centrage, majuscules et espaces, petite image agrandie.
    const centre = await taille(0, 320, 200);
    proche(centre.x + centre.w / 2, zone.x + zone.w / 2);
    await taille(1, 320, 200);
    await taille(2, 320, 200);
    await taille(3, 160, 100);
    await taille(4, 320, 100);
    const droite = await taille(5, 320, 200);
    proche(droite.x + droite.w, zone.x + zone.w);
    await taille(6, 64, 64);

    // AC-175-19 : pourcentage de la zone, réduction à la zone, gauche et droite.
    await taille(7, zone.w / 2, zone.w / 2 / 1.6);
    // Zone rétrécie : le pourcentage suit la nouvelle largeur.
    await page.setViewportSize({ width: 900, height: 800 });
    await expect.poll(async () => (await mesurerZone()).w).toBeLessThan(zone.w - 20);
    const etroite = await mesurerZone();
    await expect.poll(async () => Math.abs((await boite(imgs.nth(7))).w - etroite.w / 2)).toBeLessThanOrEqual(1);
    await taille(7, etroite.w / 2, etroite.w / 2 / 1.6);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(async () => Math.abs((await mesurerZone()).w - zone.w)).toBeLessThanOrEqual(1);
    await taille(8, zone.w, zone.w / 2);
    expect(await apercu.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    const naturel = Math.min(640, zone.w); // plus large que la zone, l'image est réduite à sa largeur
    const gauche = await taille(9, naturel, naturel / 1.6);
    proche(gauche.x, zone.x);
    const bord = await taille(10, naturel, naturel / 1.6);
    proche(bord.x + bord.w, zone.x + zone.w);

    // AC-175-20 : « Avant » au-dessus, « après. » au-dessous, l'image seule sur sa rangée ; sans option elle reste dans la ligne.
    const paragraphe = apercu.locator("p", { has: page.locator('img[alt="ok.png"]') }).last();
    const [avant, apres] = await paragraphe.evaluate((p) => {
      const t = [...p.childNodes].filter((n) => n.nodeType === 3);
      const haut = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
      return [haut(t[0]).bottom, haut(t[1]).top];
    });
    const ok = await boite(imgs.nth(11));
    expect(avant).toBeLessThanOrEqual(ok.y + 1);
    expect(apres).toBeGreaterThanOrEqual(ok.y + ok.h - 1);
    expect(await imgs.nth(11).evaluate((i) => i.parentElement.className)).toContain("ya-image-md-rangee");
    expect(await imgs.nth(6).evaluate((i) => i.parentElement.tagName)).toBe("P");
    await expect(apercu.getByText("![[logo.png:w=0]]")).toBeVisible();

    // AC-175-22 : mode hybride, la même image, une seule numérotation, balise en texte sous le curseur, option modifiée sans Ctrl+S.
    await ouvrirPourEcrire(page, "hybride.md");
    const contenu = page.locator(".cm-content:visible");
    const lignes = contenu.locator(".cm-line");
    const image = lignes.nth(2).locator("img.ya-image-md");
    await expect(image).toHaveCount(1);
    await expect.poll(() => image.evaluate((i) => i.complete && i.naturalWidth)).toBe(640);
    const b = await boite(image);
    proche(b.w, 320);
    proche(b.h, 200);
    const editeur = await contenu.evaluate((e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e.querySelector(".cm-line")); return { x: r.x + parseFloat(s.paddingLeft), w: r.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) }; });
    proche(b.x + b.w / 2, editeur.x + editeur.w / 2, 2);
    const rangee = lignes.nth(2).locator(".ya-image-md-rangee");
    await deuxThemes(() => styles(rangee, editeur.w, "center"));
    expect(await rangee.evaluate((r) => [getComputedStyle(r).cursor, getComputedStyle(r.firstChild).cursor])).toEqual(["text", "text"]);
    const numeros = await page.locator(".cm-editor:visible .cm-lineNumbers .cm-gutterElement").evaluateAll((els) => els.filter((e) => e.offsetHeight > 0).map((e) => e.textContent));
    expect(numeros).toEqual(["1", "2", "3", "4", "5"]);

    // AC-175-26 : clic dans le blanc à gauche de l'image, curseur au début de la balise, rien ne s'ouvre, Tab ne s'y arrête pas.
    const pages = page.context().pages().length;
    await page.mouse.click(editeur.x + 4, b.y + b.h / 2);
    await expect(page.getByText(/Ln \d+, Col \d+/)).toHaveText("Ln 3, Col 1");
    await expect(lignes.nth(2)).toHaveText("![[logo.png:w=320px;h=200px;align=center]]");
    expect(page.context().pages().length).toBe(pages);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".ya-image-md-rangee, .ya-image-md") === null)).toBe(true);
    // Modifier `w=320px` en `w=160px`, quitter la ligne : l'image fait 160 × 200 px.
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    for (let i = 0; i < "![[logo.png:w=".length - 1; i++) await page.keyboard.press("ArrowRight");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Delete");
    await page.keyboard.type("160");
    await page.keyboard.press("ArrowDown");
    await expect(lignes.nth(2).locator("img.ya-image-md")).toHaveCount(1);
    await expect.poll(async () => (await boite(lignes.nth(2).locator("img.ya-image-md"))).w).toBeGreaterThan(0);
    const b2 = await boite(lignes.nth(2).locator("img.ya-image-md"));
    proche(b2.w, 160);
    proche(b2.h, 200);
    expect(requetes().filter((u) => /\/apercu\//.test(u)).length).toBeGreaterThan(0);
  } finally {
    await yaide.arreter();
  }
});
