import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { ouvrirConfiguration } from "./configuration.js";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  Element.prototype.scrollIntoView ??= function () {};
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const attendre = () => new Promise((r) => setTimeout(r, 0));
const CHEMIN = "/home/ana/.config/yaide/config.json";
const LU = { providers: [], profils: [], demanderAvantCommande: "toujours", fichierConfig: CHEMIN, configIllisible: false };

/** Faux serveur : `lu` est la réponse de `GET /api/agent/reglages` (réponse brute ou `Error`) ; `put` répond à `PUT /api/agent/confirmation`. */
function faux({ lu = LU, put, interfaceJson } = {}) {
  const etat = { requetes: [], corps: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, opts = {}) => {
      const methode = opts.method ?? "GET";
      etat.requetes.push([String(url), methode]);
      if (String(url) === "/api/agent/reglages") {
        if (lu instanceof Error) throw lu;
        return lu.ok === undefined ? { ok: true, status: 200, json: async () => lu } : lu;
      }
      if (String(url) === "/api/agent/confirmation") {
        etat.corps.push(opts.body);
        if (put) return put();
        return { ok: true, status: 200, json: async () => ({}) };
      }
      if (interfaceJson && String(url).includes("interface.json") && methode === "GET") {
        return { ok: true, status: 200, text: async () => interfaceJson, headers: { get: () => "v1" } };
      }
      return { ok: false, status: 404, json: async () => ({ cause: "introuvable", message: "Fichier introuvable." }) };
    }),
  );
  return etat;
}

const dlg = () => document.querySelector("dialog");
const onglet = (nom) => [...dlg().querySelectorAll("[role=tab]")].find((t) => t.textContent === nom);
const bouton = (nom) => [...dlg().querySelectorAll("button")].find((b) => b.textContent === nom);
const liste = () => dlg().querySelector("select[aria-describedby='configuration-aide-agent-liste']");
const panneauAgent = () => document.getElementById(onglet("Agent").getAttribute("aria-controls"));
const touche = (el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const resultat = () => dlg().querySelector(".dialogue-resultat");

async function ouvrir() {
  const p = ouvrirConfiguration({ couleurParDefaut: "#1f9391" });
  await attendre();
  await attendre();
  onglet("Agent").click();
  return p;
}

test("REQ291_AC23_AC25_liste_options_aide_chemin_et_enregistrement", async () => {
  const etat = faux();
  await ouvrir();
  expect([...liste().options].map((o) => o.textContent)).toEqual(["Toujours", "Après une lecture du web", "Jamais"]);
  expect(liste().value).toBe("toujours");
  expect(liste().labels[0].textContent).toBe("Demander avant une commande");
  const aideListe = document.getElementById(liste().getAttribute("aria-describedby"));
  expect([...aideListe.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
    "Avant de lancer une commande (bash), de changer un serveur MCP (save_mcp_server) ou l'adresse d'un provider (save_provider), ou de lire une page d'un site inconnu (webfetch), l'agent attend votre accord dans sa conversation. Un site est connu si son adresse est dans vos messages ou dans les résultats d'une recherche.",
    "« Après une lecture du web » : seulement si la conversation a déjà cherché ou lu une page web.",
    "« Jamais » : l'agent agit seul. Une page web ou un fichier piégé peut alors lui faire lancer une commande, ou envoyer votre clé d'API ou un secret du projet à une autre adresse.",
  ]);
  expect(document.getElementById(panneauAgent().getAttribute("aria-describedby")).textContent).toBe(`Dans ${CHEMIN}, pour tous vos projets. Compte dès la commande suivante.`);
  expect(etat.corps).toEqual([]);
  expect(bouton("Enregistrer").disabled).toBe(false);

  liste().value = "jamais";
  liste().dispatchEvent(new Event("change", { bubbles: true }));
  bouton("Enregistrer").focus();
  bouton("Enregistrer").click();
  // Pendant l'écriture : « Enregistrement… », « Fermer » et la liste désactivés.
  expect(bouton("Enregistrement…").disabled).toBe(true);
  expect(bouton("Fermer").disabled).toBe(true);
  expect(liste().disabled).toBe(true);
  await attendre();
  expect(etat.corps).toEqual([JSON.stringify({ valeur: "jamais" })]);
  expect(liste().disabled).toBe(false);
  expect(bouton("Fermer").disabled).toBe(false);
  const m = resultat().querySelector("[role=status]");
  expect(m.textContent).toBe("Réglage enregistré.");
  expect(document.activeElement).toBe(bouton("Enregistrer"));
  expect(liste().value).toBe("jamais");
  // Changer la liste retire le message.
  liste().value = "apresWeb";
  liste().dispatchEvent(new Event("change", { bubbles: true }));
  expect(resultat().querySelector("[role=status]")).toBeNull();
});

test("REQ291_AC15_valeur_enregistree_apresWeb_relue_a_l_ouverture", async () => {
  faux({ lu: { ...LU, demanderAvantCommande: "apresWeb" } });
  await ouvrir();
  expect(liste().value).toBe("apresWeb");
});

test("REQ291_AC15_coupure_ou_ecriture_impossible_la_cause_s_affiche_le_choix_reste", async () => {
  faux({ put: async () => { throw new TypeError("coupure"); } });
  await ouvrir();
  liste().value = "jamais";
  liste().dispatchEvent(new Event("change", { bubbles: true }));
  bouton("Enregistrer").click();
  await attendre();
  expect(resultat().querySelector("[role=alert]").textContent).toBe("Connexion perdue. Réessayez au retour.");
  expect(liste().value).toBe("jamais");
  expect(bouton("Enregistrer").disabled).toBe(false);
  document.body.replaceChildren();
  faux({ put: async () => ({ ok: false, status: 500, json: async () => ({ erreur: "Permission denied." }) }) });
  await ouvrir();
  bouton("Enregistrer").click();
  await attendre();
  expect(resultat().querySelector("[role=alert]").textContent).toBe("Enregistrement impossible : Permission denied.");
});

test("REQ291_AC23_REQ116_AC9_config_illisible_remplace_la_liste_enregistrer_desactive_les_autres_actifs", async () => {
  const etat = faux({ lu: { ...LU, configIllisible: true } });
  await ouvrir();
  expect(liste()).toBeNull();
  expect(panneauAgent().querySelector("select")).toBeNull();
  expect(panneauAgent().querySelector("[role=alert]").textContent).toBe(`${CHEMIN} est illisible : l'agent demande toujours. Corrigez-le, puis rouvrez Configuration.`);
  expect(bouton("Enregistrer").disabled).toBe(true);
  bouton("Enregistrer").click();
  await attendre();
  expect(etat.corps).toEqual([]);
  onglet("Couleurs markdown").click();
  expect(bouton("Enregistrer").disabled).toBe(false);
  onglet("Interface").click();
  expect(bouton("Enregistrer").disabled).toBe(false);
});

test("REQ291_AC23_lecture_impossible_connexion_perdue_enregistrer_desactive", async () => {
  faux({ lu: new TypeError("coupure") });
  await ouvrir();
  expect(liste()).toBeNull();
  expect(panneauAgent().querySelector("[role=alert]").textContent).toBe("Connexion perdue. Réessayez au retour.");
  expect(bouton("Enregistrer").disabled).toBe(true);
});

test("REQ116_AC9_Droite_mene_a_Agent_puis_Interface_et_Tab_va_sur_la_liste", async () => {
  faux();
  await ouvrir();
  onglet("Couleurs markdown").click();
  onglet("Couleurs markdown").focus();
  touche(onglet("Couleurs markdown"), "ArrowRight");
  expect(document.activeElement).toBe(onglet("Agent"));
  expect(onglet("Agent").getAttribute("aria-selected")).toBe("true");
  expect(panneauAgent().hidden).toBe(false);
  expect(panneauAgent().getAttribute("role")).toBe("tabpanel");
  const tabulables = [...panneauAgent().querySelectorAll("select, input, button")].filter((e) => e.tabIndex >= 0 && !e.disabled);
  expect(tabulables[0]).toBe(liste());
  touche(onglet("Agent"), "ArrowRight");
  expect(document.activeElement).toBe(onglet("Interface"));
  expect(onglet("Interface").getAttribute("aria-selected")).toBe("true");
});

test("REQ116_AC3_AC4_saisies_abandonnees_a_la_fermeture_trois_sections_meme_sans_fonctions", async () => {
  const etat = faux({ interfaceJson: '{ "fonctions": { "recherche": false, "git": false, "shells": false, "agents": false, "claude": false } }' });
  let p = await ouvrir();
  expect([...dlg().querySelectorAll("[role=tab]")].map((t) => t.textContent)).toEqual(["Interface", "Couleurs markdown", "Agent"]);
  liste().value = "jamais";
  liste().dispatchEvent(new Event("change", { bubbles: true }));
  onglet("Couleurs markdown").click();
  const saisie = dlg().querySelector("input[type=text][aria-label]");
  saisie.value = "#112233";
  saisie.dispatchEvent(new Event("input", { bubbles: true }));
  onglet("Interface").click();
  const caseGit = [...dlg().querySelectorAll("input[type=checkbox]")].find((c) => c.labels[0].textContent === "Recherche");
  expect(caseGit.checked).toBe(false);
  caseGit.click();
  bouton("Fermer").click();
  expect(etat.requetes.filter(([, m]) => m === "PUT")).toEqual([]);
  expect(document.querySelector("dialog")).toBeNull();
  // Rouvrir : le contenu des fichiers, pas la saisie.
  p = await ouvrir();
  expect(liste().value).toBe("toujours");
  onglet("Interface").click();
  expect([...dlg().querySelectorAll("input[type=checkbox]")].find((c) => c.labels[0].textContent === "Recherche").checked).toBe(false);
  onglet("Couleurs markdown").click();
  expect(dlg().querySelector("input[type=text][aria-label]").value).toBe("");
  p.fermer();
});

test("REQ116_AC8_Enregistrer_de_Agent_n_ecrit_que_la_regle_et_l_autre_section_reste_active_pendant_l_ecriture", async () => {
  let fin;
  const etat = faux({ put: () => new Promise((r) => (fin = r)) });
  await ouvrir();
  bouton("Enregistrer").click();
  expect(bouton("Enregistrement…").disabled).toBe(true);
  onglet("Couleurs markdown").click();
  expect(bouton("Enregistrer").disabled).toBe(false);
  onglet("Agent").click();
  fin({ ok: true, status: 200, json: async () => ({}) });
  await attendre();
  expect(etat.requetes.filter(([, m]) => m === "PUT")).toEqual([["/api/agent/confirmation", "PUT"]]);
  expect(resultat().querySelector("[role=status]").textContent).toBe("Réglage enregistré.");
});
