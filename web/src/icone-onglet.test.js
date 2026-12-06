import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { couleurCalculee, svgIcone, poserIcone } from "./icone-onglet.js";

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// Cherche un chemin dont la teinte vaut h (pour couvrir les 360 teintes).
test("REQ250_AC1_couleur_stable_et_teintes_variees", () => {
  expect(couleurCalculee("/home/u/projet-3")).toBe(couleurCalculee("/home/u/projet-3"));
  const couleurs = new Set(Array.from({ length: 100 }, (_, i) => couleurCalculee(`/home/u/projet-${i}`)));
  expect(couleurs.size).toBeGreaterThanOrEqual(50);
});

test("REQ250_AC2_contraste_blanc_au_moins_3_pour_toute_teinte", () => {
  const vues = new Set();
  for (let i = 0; vues.size < 360 && i < 200000; i++) {
    const c = couleurCalculee(`/p/${i}`);
    vues.add(c);
    expect(1.05 / (luminance(c) + 0.05), c).toBeGreaterThanOrEqual(3);
  }
  expect(vues.size).toBe(360);
});

test("REQ250_AC8_exemples", () => {
  expect(couleurCalculee("/home/marie/code/boutique")).toBe("#1f9391");
  expect(couleurCalculee("/home/marie/code/api-boutique")).toBe("#93461f");
  expect(couleurCalculee("/home/marie/code/site-vitrine")).toBe("#84931f");
});

test("REQ250_AC9_svg_seul_le_fill_change_glyphe_de_index_html", () => {
  const html = readFileSync("web/index.html", "utf8");
  const href = html.match(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/)[1];
  const reference = decodeURIComponent(href);
  const svg = svgIcone("#2e7d32");
  expect(svg).toContain('viewBox="0 0 64 64"');
  expect(svg).toContain('<rect width="64" height="64" rx="14" fill="#2e7d32"/>');
  expect(svg.replace("#2e7d32", "#0078d4").replaceAll('"', "'")).toBe(reference.replaceAll('"', "'"));
});

test("REQ250_AC9_poserIcone_remplace_le_href", () => {
  document.head.innerHTML = '<link rel="icon" href="x">';
  poserIcone("#2e7d32");
  const href = document.querySelector('link[rel="icon"]').getAttribute("href");
  expect(decodeURIComponent(href.split(",")[1])).toBe(svgIcone("#2e7d32"));
});

test("REQ250_AC6_poserIcone_sans_fond_donne_le_bleu_de_connexion", () => {
  document.head.innerHTML = '<link rel="icon" href="x">';
  poserIcone();
  const href = document.querySelector('link[rel="icon"]').getAttribute("href");
  expect(decodeURIComponent(href.split(",")[1])).toBe(svgIcone("#0078d4"));
});

test("REQ250_AC3_meme_chemin_meme_icone_deux_teintes_deux_fonds", () => {
  const boutique = couleurCalculee("/home/marie/code/boutique");
  const api = couleurCalculee("/home/marie/code/api-boutique");
  expect(svgIcone(couleurCalculee("/home/marie/code/boutique"))).toBe(svgIcone(boutique));
  expect(api).not.toBe(boutique);
  expect(svgIcone(boutique)).toContain('fill="#1f9391"');
  expect(svgIcone(api)).toContain('fill="#93461f"');
});
