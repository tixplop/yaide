import { expect, test, vi } from "vitest";
import { couleurCalculee, svgIcone } from "./icone-onglet.js";

document.head.innerHTML = '<link rel="icon" href="x">';
const iconeALaVue = [];

const ordre = [];
const lireRaccourcis = vi.hoisted(() => vi.fn(async () => ({ raccourcis: {} })));
const principale = vi.fn((options) => {
  ordre.push("vue");
  iconeALaVue.push(document.querySelector('link[rel="icon"]').getAttribute("href"));
  const el = document.createElement("div");
  el.options = options;
  return el;
});

vi.mock("./api.js", () => ({ info: async () => ({ chemin: "/p", page: "a" }), sessionValide: async () => true, lireRaccourcis }));
vi.mock("./vues/connexion.js", () => ({ vueConnexion: (o) => Object.assign(document.createElement("div"), { options: o }) }));
vi.mock("./reglages-interface.js", () => ({ charger: async () => (ordre.push("interface"), { illisible: false }) }));
vi.mock("./couleurs-markdown.js", () => ({ charger: async () => (ordre.push("couleurs"), { illisible: true }) }));
vi.mock("./vues/principale.js", () => ({ vuePrincipale: (o) => principale(o) }));
vi.mock("./ui/copie.js", () => ({ copierEnTexteSimple: () => {} }));

test("REQ115_AC8_les_couleurs_sont_lues_une_fois_avant_la_vue_principale", async () => {
  const app = document.createElement("div");
  app.id = "app";
  document.body.append(app);
  await import("./main.js");
  await vi.waitFor(() => expect(principale).toHaveBeenCalledTimes(1));
  expect(ordre.filter((e) => e === "couleurs")).toHaveLength(1);
  expect(ordre.indexOf("couleurs")).toBeLessThan(ordre.indexOf("vue"));
  expect(ordre.indexOf("interface")).toBeLessThan(ordre.indexOf("vue"));
  expect(principale.mock.calls[0][0].couleursIllisibles).toBe(true);
});

test("REQ235_AC4_le_focus_de_la_fenetre_relit_les_raccourcis", async () => {
  await import("./main.js");
  await vi.waitFor(() => expect(principale).toHaveBeenCalled());
  const avant = lireRaccourcis.mock.calls.length;
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(lireRaccourcis.mock.calls.length).toBe(avant + 1));
});

test("REQ250_AC3_sans_couleur_dans_le_fichier_l_icone_a_le_fond_calcule_du_chemin_avant_la_vue", async () => {
  await vi.waitFor(() => expect(iconeALaVue.length).toBeGreaterThan(0));
  const attendu = "data:image/svg+xml," + encodeURIComponent(svgIcone(couleurCalculee("/p")));
  expect(iconeALaVue[0]).toBe(attendu);
  expect(couleurCalculee("/p")).toBe(couleurCalculee("/p"));
  expect(couleurCalculee("/home/marie/code/boutique")).not.toBe(couleurCalculee("/home/marie/code/api-boutique"));
});

test("REQ297_AC5_apres_une_nouvelle_connexion_la_vue_principale_garde_l_empreinte_de_la_page_ouverte", async () => {
  const app = document.getElementById("app");
  const premiere = principale.mock.calls[0][0];
  expect(premiere.pageServie).toEqual({ empreinte: "a" });
  premiere.surExpiree();
  await app.firstChild.options.surSucces();
  expect(principale).toHaveBeenCalledTimes(2);
  expect(principale.mock.calls[1][0].pageServie).toBe(premiere.pageServie);
});
