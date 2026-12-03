import { test, expect } from "@playwright/test";
import { lancerYaide, ouvrirYaide } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

/** Le dialogue est entier dans la fenêtre, la page ne défile pas, seul le texte défile et aucune image ne dépasse la largeur du texte. */
async function mesurer(page, dialogue, taille) {
  const b = await dialogue.boundingBox();
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(taille.width);
  expect(b.y + b.height).toBeLessThanOrEqual(taille.height);
  const page_ = await page.evaluate(() => ({ h: document.documentElement.scrollHeight - innerHeight, l: document.documentElement.scrollWidth - innerWidth }));
  expect(page_.h).toBeLessThanOrEqual(0);
  expect(page_.l).toBeLessThanOrEqual(0);
  const texte = dialogue.getByRole("article");
  const r = await texte.evaluate((e) => {
    const s = getComputedStyle(e);
    const dedans = e.getBoundingClientRect().right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth);
    return {
      defile: e.scrollHeight > e.clientHeight,
      images: [...e.querySelectorAll("img")].map((i) => ({ complete: i.complete && i.naturalWidth > 0, droite: i.getBoundingClientRect().right - dedans })),
      dialogue: [...document.querySelectorAll("dialog[open] [role=listbox]")].map((l) => l.scrollHeight - l.clientHeight),
    };
  });
  expect(r.defile).toBe(true);
  expect(r.images.length).toBeGreaterThan(0);
  for (const i of r.images) {
    expect(i.complete).toBe(true);
    expect(i.droite).toBeLessThanOrEqual(0.5);
  }
  for (const d of r.dialogue) expect(d).toBeLessThanOrEqual(0);
}

// AC-217-8 : le texte va du bas de la tête au bas du dialogue (V-019), à 1 px près.
async function texteJusquAuBas(dialogue) {
  const d = await dialogue.boundingBox();
  const t = await dialogue.getByRole("article").boundingBox();
  const tete = await dialogue.locator(".ya-guide-tete").boundingBox();
  expect(Math.abs(t.y + t.height - (d.y + d.height))).toBeLessThanOrEqual(1);
  expect(Math.abs(t.y - (tete.y + tete.height))).toBeLessThanOrEqual(1);
}

test("REQ217_AC2_AC5_AC8_parcours_176_ouvrir_le_guide_choisir_les_kanbans_fermer_rouvrir_a_deux_tailles_sans_requete_hors_origine", async ({ page }) => {
  yaide = await lancerYaide();
  const requetes = [];
  page.on("request", (r) => requetes.push(r.url()));
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  const avantOuverture = requetes.length;
  expect(requetes.filter((u) => u.endsWith("/guide.js"))).toHaveLength(0);

  // Étape 1 : un clic ouvre le guide, sur le premier chapitre ; la liste porte les 20 chapitres.
  const bouton = page.getByRole("button", { name: "Guide utilisateur", exact: true });
  await bouton.click();
  const dialogue = page.getByRole("dialog", { name: "Guide utilisateur" });
  await expect(dialogue).toBeVisible();
  const liste = dialogue.getByRole("listbox", { name: "Chapitres" });
  await expect(liste.getByRole("option")).toHaveCount(20);
  await expect(liste).toBeFocused();
  await expect(liste.getByRole("option").first()).toHaveAttribute("aria-current", "true");
  const texte = dialogue.getByRole("article");
  await expect(texte.getByRole("heading", { level: 1 })).toHaveText("Démarrer et se connecter");

  // Étapes 2 et 3 : Bas × 9 puis Entrée ; « Les kanbans » remplace le texte, affiché depuis son début.
  await texte.evaluate((e) => (e.scrollTop = e.scrollHeight));
  for (let k = 0; k < 9; k++) await page.keyboard.press("ArrowDown");
  await expect(liste.getByRole("option", { name: "Les kanbans" })).toHaveAttribute("aria-selected", "true");
  await expect(texte.getByRole("heading", { level: 1 })).toHaveText("Démarrer et se connecter");
  await page.keyboard.press("Enter");
  await expect(texte.getByRole("heading", { level: 1 })).toHaveText("Les kanbans");
  await expect(liste.getByRole("option", { name: "Les kanbans" })).toHaveAttribute("aria-current", "true");
  expect(await texte.evaluate((e) => e.scrollTop)).toBe(0);
  await expect(liste).toBeFocused();
  await mesurer(page, dialogue, { width: 1280, height: 800 });
  await texteJusquAuBas(dialogue);
  expect((await dialogue.boundingBox()).width).toBe(1040);

  // Étape 4 : le texte défile jusqu'en bas, Échap ferme, le focus revient au bouton.
  await texte.evaluate((e) => (e.scrollTop = e.scrollHeight));
  const defile = await texte.evaluate((e) => e.scrollTop);
  expect(defile).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(dialogue).toBeHidden();
  await expect(bouton).toBeFocused();

  // Étape 5 : réouvert, « Les kanbans » est là, au même endroit du texte ; à 800 × 480 le dialogue tient entier.
  await bouton.click();
  await expect(dialogue).toBeVisible();
  await expect(texte.getByRole("heading", { level: 1 })).toHaveText("Les kanbans");
  expect(await texte.evaluate((e) => e.scrollTop)).toBe(defile);
  await page.setViewportSize({ width: 800, height: 480 });
  await mesurer(page, dialogue, { width: 800, height: 480 });
  await texteJusquAuBas(dialogue);
  const petit = await dialogue.boundingBox();
  expect([petit.width, petit.height]).toEqual([768, 448]);
  await expect(liste.getByRole("option")).toHaveCount(20);
  for (const o of await liste.getByRole("option").all()) await expect(o).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialogue).toBeHidden();

  // AC-217-5 : une seule lecture de `/guide.js`, et aucune requête vers une autre origine, ni avant ni après.
  expect(requetes.filter((u) => new URL(u).pathname === "/guide.js")).toHaveLength(1);
  expect(avantOuverture).toBeGreaterThan(0);
  const etrangeres = requetes.filter((u) => !u.startsWith("data:") && !u.startsWith("blob:") && new URL(u).origin !== yaide.origine);
  expect(etrangeres).toEqual([]);
});
