import { afterEach, beforeAll, expect, test } from "vitest";
import { bouton } from "../ui/bouton.js";
import { vueEvolutions } from "./evolutions.js";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => document.body.replaceChildren());

const LISTE = [
  { version: "v0.9.3", phrases: ["Trop récente."] },
  { version: "v0.9.1", phrases: ["Un clic sur la version montre les évolutions.", "Le clic droit ouvre un menu."] },
  { version: "v0.9.0", phrases: ["Première."] },
  { version: "v0.8.0", phrases: ["Ancienne."] },
];

function ouvrir(installee, liste = LISTE) {
  const declencheur = bouton({ libelle: installee, variante: "version" });
  document.body.append(declencheur);
  declencheur.focus();
  const d = vueEvolutions({ liste, installee }).ouvrir(declencheur);
  return { d, declencheur, el: d.element, titres: [...d.element.querySelectorAll("h3")].map((h) => h.textContent) };
}

test("REQ241_AC2_installee_en_tete_puis_precedentes_sans_version_plus_recente", () => {
  const { el, titres } = ouvrir("v0.9.1");
  expect(titres).toEqual(["v0.9.1 Version installée", "v0.9.0", "v0.8.0"]);
  expect([...el.querySelectorAll("section")[0].querySelectorAll("li")].map((l) => l.textContent)).toEqual(LISTE[1].phrases);
  expect(el.textContent).not.toContain("Trop récente");
});

test("REQ241_AC2_version_precedente_sans_phrase_non_listee", () => {
  const { titres } = ouvrir("v0.9.1", [{ version: "v0.9.1", phrases: ["A."] }, { version: "v0.9.0", phrases: [] }, { version: "v0.8.0", phrases: ["B."] }]);
  expect(titres).toEqual(["v0.9.1 Version installée", "v0.8.0"]);
});

test("REQ241_AC4_version_installee_sans_phrase_reste_en_tete_avec_aucune_evolution", () => {
  const { el, titres } = ouvrir("v0.9.2");
  expect(titres).toEqual(["v0.9.2 Version installée", "v0.9.1", "v0.9.0", "v0.8.0"]);
  expect(el.querySelector("section").textContent).toContain("Aucune évolution visible dans cette version.");
});

test("REQ241_AC1_ouverture_sans_requete_dialogue_nomme_et_fond_du_bouton", () => {
  const appels = [];
  const fetchAvant = globalThis.fetch;
  globalThis.fetch = (...a) => appels.push(a);
  const { el, declencheur } = ouvrir("v0.9.1");
  globalThis.fetch = fetchAvant;
  expect(appels).toEqual([]);
  expect(el.open).toBe(true);
  expect(el.querySelector("h2").textContent).toBe("Évolutions de Yaide");
  expect(declencheur.hasAttribute("data-ouvert")).toBe(true);
});

test("REQ241_AC9_focus_sur_le_titre_installe_puis_fermer_rend_le_focus_a_la_version", () => {
  const { el, declencheur } = ouvrir("v0.9.1");
  expect(document.activeElement).toBe(el.querySelector("h3"));
  [...el.querySelectorAll("button")].find((b) => b.textContent === "Fermer").click();
  expect(el.isConnected).toBe(false);
  expect(document.activeElement).toBe(declencheur);
  expect(declencheur.classList.contains("ya-focus-garde")).toBe(true);
  expect(declencheur.hasAttribute("data-ouvert")).toBe(false);
});

test("REQ241_AC9_AC11_echap_et_voile_ferment_et_rouvert_en_haut", () => {
  const { d, el, declencheur } = ouvrir("v0.9.1");
  el.querySelector('[role="region"]').scrollTop = 50;
  el.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(el.isConnected).toBe(false);
  expect(document.activeElement).toBe(declencheur);
  const r = vueEvolutions({ liste: LISTE, installee: "v0.9.1" }).ouvrir(declencheur);
  expect(r).not.toBe(d);
  expect(r.element.querySelector('[role="region"]').scrollTop).toBe(0);
  expect(document.activeElement).toBe(r.element.querySelector("h3"));
});

test("REQ241_AC10_AC11_section_h3_zone_versions_tabindex_et_seule_action_fermer", () => {
  const { el } = ouvrir("v0.9.1");
  expect(el.getAttribute("aria-modal")).toBe("true");
  const zone = el.querySelector('[role="region"]');
  expect(zone.getAttribute("aria-label")).toBe("Versions");
  expect(zone.tabIndex).toBe(0);
  expect(el.querySelector("h3").tabIndex).toBe(-1);
  expect([...el.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Fermer"]);
});
