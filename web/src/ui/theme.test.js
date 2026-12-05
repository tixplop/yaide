import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { changerTheme, changerThemeClaude, changerThemeShells, changerThemeTableur, themeClaude, themeCourant, themeShells, themeTableur, themeWhiteboard } from "./theme.js";

const initial = readFileSync("web/src/theme-initial.js", "utf8");
const lancerInitial = () => new Function(initial)();

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

test("REQ038_AC1_sans_choix_gardé_le_thème_initial_est_sombre", () => {
  lancerInitial();
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  expect(themeCourant()).toBe("dark");
});

test("REQ038_AC3_le_thème_gardé_est_posé_au_chargement", () => {
  localStorage.setItem("yaide-theme", "light");
  lancerInitial();
  expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  expect(themeCourant()).toBe("light");
});

test("REQ038_AC3_une_valeur_inconnue_gardée_donne_le_thème_sombre", () => {
  localStorage.setItem("yaide-theme", "rose");
  lancerInitial();
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
});

test("REQ038_AC2_changer_de_thème_écrit_la_clé_pose_l_attribut_et_envoie_l_événement", () => {
  const recu = vi.fn();
  document.addEventListener("yaide-theme", recu);
  changerTheme("light");
  expect(localStorage.getItem("yaide-theme")).toBe("light");
  expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  expect(themeCourant()).toBe("light");
  expect(recu).toHaveBeenCalledTimes(1);
  expect(recu.mock.calls[0][0].detail).toBe("light");
  changerTheme("dark");
  expect(themeCourant()).toBe("dark");
  expect(recu).toHaveBeenCalledTimes(2);
  document.removeEventListener("yaide-theme", recu);
});

test("REQ038_AC2_un_thème_inconnu_est_refusé_sans_rien_changer", () => {
  changerTheme("dark");
  expect(() => changerTheme("rose")).toThrow("thème inconnu");
  expect(localStorage.getItem("yaide-theme")).toBe("dark");
  expect(themeCourant()).toBe("dark");
});

test("REQ038_AC3_theme_js_est_chargé_en_bloquant_avant_les_feuilles", () => {
  const html = readFileSync("web/index.html", "utf8");
  const tete = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
  expect(tete).toMatch(/<script src="\/theme\.js"><\/script>/);
  expect(tete.indexOf("/theme.js")).toBeLessThan(tete.indexOf('rel="stylesheet"'));
  expect(html).toContain('<body class="ya">');
  expect(html).toContain("<title>yaide</title>");
  expect(html).toContain('rel="icon" href="data:image/svg+xml,');
});

test("REQ158_AC1_le_choix_du_tableur_est_null_sans_choix_rejette_l_inconnu_et_émet_l_événement", () => {
  expect(themeTableur()).toBeNull();
  expect(() => changerThemeTableur("rose")).toThrow();
  expect(themeTableur()).toBeNull();
  const recu = vi.fn();
  document.addEventListener("yaide-theme-tableur", recu);
  changerThemeTableur("light");
  expect(themeTableur()).toBe("light");
  expect(localStorage.getItem("yaide-theme-tableur")).toBe("light");
  expect(recu.mock.calls[0][0].detail).toBe("light");
  localStorage.setItem("yaide-theme-tableur", "rose");
  expect(themeTableur()).toBeNull();
  document.removeEventListener("yaide-theme-tableur", recu);
});

test("REQ248_REQ249_choix_Claude_et_shells_null_sans_choix_distincts_rejettent_l_inconnu_et_émettent", () => {
  for (const [lire, changer, nom] of [[themeClaude, changerThemeClaude, "claude"], [themeShells, changerThemeShells, "shells"]]) {
    expect(lire()).toBeNull();
    expect(() => changer("rose")).toThrow("thème inconnu");
    expect(lire()).toBeNull();
    const recu = vi.fn();
    document.addEventListener(`yaide-theme-${nom}`, recu);
    changer("light");
    expect(lire()).toBe("light");
    expect(localStorage.getItem(`yaide-theme-${nom}`)).toBe("light");
    expect(recu.mock.calls[0][0].detail).toBe("light");
    document.removeEventListener(`yaide-theme-${nom}`, recu);
  }
  // Les choix sont distincts, et `<html>` ne change pas.
  expect(themeTableur()).toBeNull();
  expect(themeWhiteboard()).toBeNull();
  expect(document.documentElement.getAttribute("data-theme")).toBeNull();
  localStorage.setItem("yaide-theme-claude", "rose");
  expect(themeClaude()).toBeNull();
});

// Luminance relative et rapport de contraste WCAG.
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contraste = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test("REQ248_AC5_REQ249_AC5_le_texte_par_défaut_atteint_4_5_sur_le_fond_dans_les_deux_thèmes", () => {
  const tokens = readFileSync("web/src/ui/tokens.css", "utf8");
  for (const [theme, selecteur] of [["sombre", ':root, [data-theme="dark"]'], ["clair", '[data-theme="light"]']]) {
    const bloc = tokens.slice(tokens.indexOf(selecteur));
    const val = (nom) => bloc.match(new RegExp(`${nom}:\\s*(#[0-9a-fA-F]{6})`))[1];
    expect([theme, contraste(val("--ink"), val("--bg-000")) >= 4.5]).toEqual([theme, true]);
  }
});
