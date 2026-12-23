import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { vueEditeur } from "./editeur.js";
import { estClasseur } from "../onglets-fichiers.js";
import { TEXTE_ELEMENTS, TEXTE_MOTEUR_COUPE } from "./editeur-classeur.js";

vi.mock("./claude.js", () => ({ vueClaude: () => ({ corps: document.createElement("div"), focus() {}, ajuster() {}, detruire() {} }) }));
vi.mock("./opencode.js", () => ({ vueOpencode: () => ({ corps: document.createElement("div"), focus() {}, detruire() {} }) }));
vi.mock("./agent.js", () => ({ vueAgent: () => ({ corps: document.createElement("div"), focuser() {}, majListe() {}, relireReglages() {}, detruire() {} }) }));
vi.mock("../stockage.js", () => ({ lire: vi.fn(async () => undefined), ecrire: vi.fn(async () => undefined) }));

Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });

const wasm = readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm"));
const classeurs = (nom) => new Uint8Array(readFileSync(`tests/classeurs/${nom}`));

let editeurs = [];
let appels;
/** `fichiers` : chemin → octets, ou `null` (fichier illisible : 422). */
function fauxServeur(fichiers, elements = {}) {
  appels = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const u = new URL(String(url), "http://x");
    const chemin = u.searchParams.get("chemin");
    appels.push([init?.method ?? "GET", u.pathname, chemin]);
    if (u.pathname === "/api/fichiers/versions") return { ok: true, status: 200, json: async () => ({}) };
    if (u.pathname !== "/api/classeur") return { ok: false, status: 404, json: async () => ({ cause: "introuvable", message: "absent" }) };
    if (init?.method === "PUT") return { ok: true, status: 200, json: async () => ({ version: "2" }) };
    const octets = fichiers[chemin];
    if (octets === null) return { ok: false, status: 422, json: async () => ({ cause: "illisible" }) };
    return { ok: true, status: 200, headers: new Headers({ "x-version": "1", "x-elements": elements[chemin] ? "1" : "0" }), arrayBuffer: async () => octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength) };
  }));
}
function monter(vue = vueEditeur) {
  const e = vue({ dire: vi.fn() });
  editeurs.push(e);
  document.body.append(e.barre, e.question, e.fil, e.code); // l'ordre de la page
  e.lecture(false);
  return e;
}
const attendre = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function ouvrir(e, chemin) {
  await e.ouvrir({ chemin });
  await attendre(20);
}

beforeEach(() => {
  localStorage.clear();
  window.yaideClasseur = { Model, init: async () => initSync({ module: wasm }) };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
});
afterEach(() => {
  for (const e of editeurs) e.detruire();
  editeurs = [];
  document.body.replaceChildren();
  delete window.yaideClasseur;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const zone = () => document.querySelector(".ya-classeur-zone:not([hidden])");
const bouton = (nom) => (zone() ?? document).querySelector(`button[aria-label="${nom}"]`);

test("REQ262_AC1_estClasseur_par_l_extension_sans_la_casse", () => {
  expect(["calc.xlsx", "calc.ods", "CALC.XLSX", "docs/Budget.Ods"].map(estClasseur)).toEqual([true, true, true, true]);
  expect(["vieux.xls", "macro.xlsm", "calc.xlsx.txt", "xlsx"].map(estClasseur)).toEqual([false, false, false, false]);
});

test("REQ262_AC4_fichier_illisible_message_en_status_sans_grille_et_ctrl_s_n_ecrit_rien", async () => {
  fauxServeur({ "casse.xlsx": null });
  const e = monter();
  await ouvrir(e, "casse.xlsx");
  const z = zone();
  expect(z.querySelector('[role="status"]').textContent).toBe("casse.xlsx n'est pas un classeur lisible.");
  expect(z.querySelectorAll('[role="grid"], [role="toolbar"], [role="tablist"]')).toHaveLength(0);
  expect(document.activeElement).toBe(z); // le focus va sur la zone, rien d'autre ne le prend
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
  await attendre(20);
  expect(appels.filter(([methode]) => methode === "PUT")).toEqual([]);
  expect(document.querySelector("[role=tab]").dataset.modifie).not.toBe("true");
});

test("REQ262_AC7_sans_apercu_ni_hybride_ni_format_ni_export_ni_recherche_et_fil_d_ariane", async () => {
  fauxServeur({ "docs/calc.xlsx": classeurs("calc.xlsx") });
  const e = monter();
  await ouvrir(e, "docs/calc.xlsx");
  expect(zone().querySelector('[role="grid"]').getAttribute("aria-label")).toBe("Feuille Stats de calc.xlsx");
  for (const nom of ["Aperçu", "Mode hybride"]) expect(document.querySelector(`button[aria-label="${nom}"]`)).toBeNull();
  expect([e.peutFormater(), e.peutExporter(), e.peutExporterHtml()]).toEqual([false, false, false]);
  expect([...e.fil.querySelectorAll("span")].map((c) => c.textContent)).toEqual(["docs", "calc.xlsx"]);
  for (const key of ["f", "h"]) zone().querySelector('[role="grid"]').dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
  expect(document.querySelectorAll("[role=dialog], dialog[open], .ya-recherche")).toHaveLength(0);
  expect(document.querySelector("[role=tab]").textContent).toContain("calc.xlsx");
});

test("REQ262_AC7_focus_reste_sur_la_ligne_cliquee_sinon_la_cellule_active_l_a", async () => {
  fauxServeur({ "docs/calc.xlsx": classeurs("calc.xlsx"), "docs/autre.xlsx": classeurs("calc.xlsx") });
  const e = monter();
  const ligne = document.createElement("div");
  ligne.tabIndex = 0;
  document.body.append(ligne);
  ligne.focus();
  await e.ouvrir({ chemin: "docs/calc.xlsx", sansFocus: true }); // clic sur la ligne de l'arborescence
  await attendre(20);
  const active = zone().querySelector(".ya-classeur-active");
  expect(active.getAttribute("tabindex")).toBe("0");
  expect(document.activeElement).toBe(ligne);
  await e.ouvrir({ chemin: "docs/autre.xlsx" }); // Entrée, ouverture rapide, « Nouveau classeur »
  await attendre(20);
  expect(document.activeElement).toBe(zone().querySelector(".ya-classeur-active"));
});

test("REQ262_AC12_moteur_pas_charge_message_de_coupure_puis_la_grille_au_retour", async () => {
  vi.resetModules(); // le moteur chargé par les tests d'avant n'est plus partagé
  const { vueEditeur: vueNeuve } = await import("./editeur.js");
  fauxServeur({ "calc.xlsx": classeurs("calc.xlsx") });
  let essais = 0;
  window.yaideClasseur = {
    Model,
    init: async () => {
      if (++essais === 1) throw new Error("coupure");
      initSync({ module: wasm });
    },
  };
  const e = monter(vueNeuve);
  await ouvrir(e, "calc.xlsx");
  expect(zone().querySelector('[role="status"]').textContent).toBe(TEXTE_MOTEUR_COUPE);
  expect(zone().querySelectorAll('[role="grid"], [role="toolbar"], [role="tablist"]')).toHaveLength(0);
  e.definirEtat("coupe");
  e.definirEtat("connecte");
  await attendre(20);
  expect(zone().querySelector('[role="grid"]')).not.toBeNull();
  expect(zone().querySelector('[role="toolbar"]')).not.toBeNull();
  expect(zone().querySelector('[role="tablist"]')).not.toBeNull();
  expect(zone().textContent).not.toContain(TEXTE_MOTEUR_COUPE);
});

test("REQ262_AC12_elements_non_affiches_message_au_dessus_du_fil_en_status_sans_bouton", async () => {
  fauxServeur({ "graphique.xlsx": classeurs("graphique.xlsx"), "calc.xlsx": classeurs("calc.xlsx") }, { "graphique.xlsx": true });
  const e = monter();
  await ouvrir(e, "graphique.xlsx");
  const m = e.question.querySelector('[role="status"]');
  expect(m.textContent).toBe(TEXTE_ELEMENTS);
  expect(m.querySelector("button")).toBeNull();
  expect(e.question.compareDocumentPosition(e.fil) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.activeElement.getAttribute("role")).toBe("gridcell");
  expect(document.activeElement.getAttribute("aria-colindex")).toBe("2");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
  await attendre(20);
  expect(appels.filter(([methode]) => methode === "PUT")).toHaveLength(1);
  expect(e.question.querySelector('[role="status"]').textContent).toBe(TEXTE_ELEMENTS); // l'enregistrement ne le retire pas
  await ouvrir(e, "calc.xlsx");
  expect(e.question.querySelector('[role="status"]')).toBeNull();
});

test("REQ264_AC9_popover_de_la_barre_ferme_quand_l_onglet_change_ou_se_ferme", async () => {
  fauxServeur({ "a.xlsx": classeurs("calc.xlsx"), "b.xlsx": classeurs("calc.xlsx") });
  const e = monter();
  await ouvrir(e, "a.xlsx");
  const popover = () => document.querySelector('[role="dialog"][aria-label="Couleur du fond"]');
  bouton("Couleur du fond").click();
  expect(popover()).not.toBeNull();
  await ouvrir(e, "b.xlsx");
  expect(popover()).toBeNull();
  bouton("Couleur du fond").click();
  expect(popover()).not.toBeNull();
  e.supprime({ chemin: "b.xlsx" });
  expect(popover()).toBeNull();
});

test("REQ262_AC1_fichier_cite_par_une_conversation_ouvre_la_grille_sans_doublon", async () => {
  fauxServeur({ "calc.xlsx": classeurs("calc.xlsx") });
  const e = monter();
  expect(await e.ouvrirCitee({ chemin: "calc.xlsx" })).toBeUndefined();
  await attendre(20);
  expect(zone().querySelector('[role="grid"]').getAttribute("aria-label")).toBe("Feuille Stats de calc.xlsx");
  await e.ouvrirCitee({ chemin: "calc.xlsx" });
  expect(e.barre.querySelectorAll("[role=tab]")).toHaveLength(1);
});

test("REQ295_AC10_main_rs_et_calc_xlsx_modifies_gardent_leur_point_et_rien_n_est_ecrit_sans_ctrl_s", async () => {
  fauxServeur({ "calc.xlsx": classeurs("calc.xlsx") });
  const e = monter();
  await e.ouvrir({ chemin: "main.rs", contenu: "abc", version: "1" });
  e.code.querySelector(".zone-code").vue.dispatch({ changes: { from: 0, insert: "X" } });
  await ouvrir(e, "calc.xlsx");
  vi.useFakeTimers();
  zone().querySelector('[role="grid"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(350);
  vi.useRealTimers();
  expect([...e.barre.querySelectorAll("[role=tab]")].map((t) => t.dataset.modifie)).toEqual(["true", "true"]);
  expect(appels.filter(([methode]) => methode === "PUT")).toEqual([]);
});
