import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { charger } from "../raccourcis.js";
import { zoneToasts } from "../ui/toasts.js";
import { vueRaccourcis } from "./raccourcis.js";

const tokens = readFileSync("web/src/ui/tokens.css", "utf8");
for (const [, nom, val] of tokens.matchAll(/(--[\w-]+):\s*([^;]+);/g)) document.documentElement.style.setProperty(nom, val.trim());

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

const NOMS = [
  "Enregistrer", "Rechercher dans le fichier", "Remplacer dans le fichier", "Occurrence suivante", "Occurrence précédente", "Complétion", "Aide à la signature",
  "Aller à la définition", "Aller à l'implémentation", "Aller au type", "Trouver toutes les références", "Symboles du fichier", "Symboles du projet", "Renommer le symbole",
  "Actions de code", "Organiser les imports", "Formater le document", "Formater la sélection", "Gras", "Italique", "Souligné",
];

let fichier;
let coupure;
let ecritures;
const rep = (corps, status = 200) => ({ ok: status < 400, status, json: async () => corps, text: async () => JSON.stringify(corps) });

async function monter(initial = {}) {
  fichier = initial;
  coupure = false;
  ecritures = [];
  vi.stubGlobal("fetch", vi.fn(async (url, options = {}) => {
    if (coupure) throw new TypeError("réseau");
    if (options.method === "PUT") {
      fichier = JSON.parse(options.body);
      ecritures.push(fichier);
    }
    return rep(fichier);
  }));
  await charger();
  document.body.replaceChildren(zoneToasts());
  const ouvreur = document.createElement("button");
  document.body.append(ouvreur);
  ouvreur.focus();
  const fermetures = vi.fn();
  const vue = vueRaccourcis({ surFermeture: fermetures });
  vue.ouvrir();
  return { ouvreur, fermetures, dlg: document.querySelector("dialog") };
}
beforeEach(() => vi.stubGlobal("requestAnimationFrame", (f) => setTimeout(f, 0)));
afterEach(async () => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const attente = () => new Promise((r) => setTimeout(r, 0));
const lignes = () => [...document.querySelectorAll("dialog .ya-objet")];
const nomsLignes = () => lignes().map((l) => l.querySelector(".ya-objet-nom").textContent);
const ligne = (nom) => lignes().find((l) => l.querySelector(".ya-objet-nom").textContent === nom);
const raccourciDe = (nom) => ligne(nom).querySelector(".ya-objet-raccourci").textContent;
const boutonsDe = (nom) => [...ligne(nom).querySelectorAll("button")].filter((b) => !b.hidden).map((b) => b.textContent);
const clic = (nom, libelle) => [...ligne(nom).querySelectorAll("button")].find((b) => b.textContent === libelle).click();
const champSaisie = () => document.querySelector("dialog input.ya-raccourci-saisie");
const touche = (init) => champSaisie().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const ctrlMajR = () => touche({ key: "R", code: "KeyR", ctrlKey: true, shiftKey: true });
const ctrl = (lettre) => touche({ key: lettre, code: `Key${lettre.toUpperCase()}`, ctrlKey: true });
const entree = () => touche({ key: "Enter" });
const echap = () => touche({ key: "Escape" });
const message = () => document.querySelector("dialog .ya-raccourci-message").textContent;
const resultat = () => document.querySelector("dialog .dialogue-resultat [role=status]")?.textContent;
const filtrer = (texte) => {
  const f = document.querySelector("dialog input[type=text]:not(.ya-raccourci-saisie)");
  f.value = texte;
  f.dispatchEvent(new Event("input", { bubbles: true }));
};

test("REQ234_AC1_vingt_et_une_lignes_dans_l_ordre_avec_leur_raccourci_ou_Aucun", async () => {
  await monter();
  expect(nomsLignes()).toEqual(NOMS);
  expect(raccourciDe("Renommer le symbole")).toBe("F2");
  expect(raccourciDe("Aller au type")).toBe("Aucun");
  expect(raccourciDe("Enregistrer")).toBe("Ctrl+S");
  expect(raccourciDe("Aide à la signature")).toBe("Ctrl+Maj+Espace");
  expect(boutonsDe("Renommer le symbole")).toEqual(["Modifier"]);
});

test("REQ234_AC2_le_filtre_garde_les_lignes_dont_le_nom_ou_le_raccourci_contient_le_texte", async () => {
  await monter();
  filtrer("form");
  expect(nomsLignes()).toEqual(["Formater le document", "Formater la sélection"]);
  filtrer("f12");
  expect(nomsLignes()).toEqual(["Aller à la définition", "Aller à l'implémentation", "Trouver toutes les références"]);
  filtrer("aucun");
  expect(nomsLignes()).toEqual(["Aller au type", "Formater la sélection"]);
  filtrer("xyz");
  expect(nomsLignes()).toEqual([]);
  expect(document.querySelector("dialog .indication").textContent).toBe("Aucune commande trouvée.");
  filtrer("");
  expect(nomsLignes()).toHaveLength(21);
});

test("REQ234_AC3_Modifier_Ctrl_Maj_R_Entree_enregistre_et_Echap_garde_l_ancien", async () => {
  await monter();
  clic("Renommer le symbole", "Modifier");
  expect(champSaisie().value).toBe("");
  ctrlMajR();
  expect(champSaisie().value).toBe("Ctrl+Maj+R");
  entree();
  await attente();
  expect(raccourciDe("Renommer le symbole")).toBe("Ctrl+Maj+R");
  expect(boutonsDe("Renommer le symbole")).toEqual(["Rétablir", "Modifier"]);
  expect(fichier).toEqual({ renommer: "Ctrl-Shift-r" });
  expect(champSaisie()).toBeNull();

  clic("Italique", "Modifier");
  ctrl("j");
  echap();
  await attente();
  expect(raccourciDe("Italique")).toBe("Ctrl+I");
  expect(champSaisie()).toBeNull();
  expect(ecritures).toHaveLength(1);
});

test("REQ234_AC4_AC11_Ctrl_S_dit_le_conflit_puis_Entree_le_prend_a_Enregistrer", async () => {
  await monter();
  clic("Renommer le symbole", "Modifier");
  ctrl("s");
  expect(message()).toBe("Ctrl+S est déjà le raccourci de « Enregistrer ». Entrée le lui prend.");
  expect(document.querySelector("dialog .ya-raccourci-message").classList.contains("ya-raccourci-conflit")).toBe(true);
  entree();
  await attente();
  expect(raccourciDe("Renommer le symbole")).toBe("Ctrl+S");
  expect(raccourciDe("Enregistrer")).toBe("Aucun");
  await attente();
  expect(resultat()).toBe("Enregistrer n'a plus de raccourci.");
  expect(document.activeElement.getAttribute("aria-label")).toBe("Modifier le raccourci de Renommer le symbole");
});

test("REQ234_AC5_un_raccourci_de_Yaide_ou_sans_modificateur_est_refuse_et_Entree_ne_change_rien", async () => {
  await monter();
  clic("Renommer le symbole", "Modifier");
  ctrl("p");
  expect(message()).toBe("Ctrl+P est déjà pris par Yaide et ne se change pas.");
  expect(champSaisie().getAttribute("aria-invalid")).toBe("true");
  entree();
  await attente();
  expect(champSaisie()).not.toBeNull();
  expect(ecritures).toHaveLength(0);
  touche({ key: "a", code: "KeyA" });
  expect(message()).toBe("Ajoutez Ctrl, Alt ou une touche F1 à F12.");
  entree();
  await attente();
  expect(ecritures).toHaveLength(0);
  expect(champSaisie()).not.toBeNull();
  ctrlMajR();
  expect(champSaisie().hasAttribute("aria-invalid")).toBe(false);
  expect(message()).toBe("Tapez le raccourci, puis Entrée.");
});

test("REQ234_AC6_un_raccourci_garde_par_le_navigateur_avertit_et_s_enregistre", async () => {
  await monter();
  clic("Renommer le symbole", "Modifier");
  ctrl("w");
  expect(message()).toBe("Le navigateur garde Ctrl+W dans un onglet ordinaire : il n'arrive à Yaide que dans une fenêtre d'application.");
  entree();
  await attente();
  expect(raccourciDe("Renommer le symbole")).toBe("Ctrl+W");
  expect(fichier).toEqual({ renommer: "Ctrl-w" });
});

test("REQ234_AC7_AC11_Retablir_rend_le_defaut_et_dit_qui_perd_son_raccourci", async () => {
  await monter({ "formater-document": "F2", renommer: null });
  expect(raccourciDe("Formater le document")).toBe("F2");
  expect(raccourciDe("Renommer le symbole")).toBe("Aucun");
  expect(boutonsDe("Aller au type")).toEqual(["Modifier"]);
  clic("Renommer le symbole", "Rétablir");
  await attente();
  expect(raccourciDe("Renommer le symbole")).toBe("F2");
  expect(raccourciDe("Formater le document")).toBe("Aucun");
  expect(boutonsDe("Renommer le symbole")).toEqual(["Modifier"]);
  expect(boutonsDe("Formater le document")).toEqual(["Rétablir", "Modifier"]);
  await attente();
  expect(resultat()).toBe("Formater le document n'a plus de raccourci.");
  expect(document.activeElement.getAttribute("aria-label")).toBe("Modifier le raccourci de Renommer le symbole");
  expect(fichier).toEqual({ "formater-document": null });
});

test("REQ234_AC8_AC9_AC10_dialogue_modal_nomme_focus_dans_Filtrer_Tab_lu_Echap_en_deux_temps", async () => {
  const { dlg, fermetures } = await monter();
  expect(dlg.getAttribute("aria-labelledby")).toBeTruthy();
  expect(document.getElementById(dlg.getAttribute("aria-labelledby")).textContent).toBe("Raccourcis clavier");
  const filtre = document.activeElement;
  expect(filtre.labels[0].textContent).toBe("Filtrer");
  expect(filtre.placeholder).toBe("Filtrer par commande ou raccourci");
  expect(document.querySelector("dialog ul").getAttribute("aria-label")).toBe("Commandes");
  expect([...dlg.querySelectorAll(".dialogue-actions button")].map((b) => b.textContent)).toEqual(["Fermer"]);
  expect(ligne("Renommer le symbole").querySelector("button").getAttribute("aria-label")).toBe("Modifier le raccourci de Renommer le symbole");

  clic("Renommer le symbole", "Modifier");
  expect(document.activeElement).toBe(champSaisie());
  expect(champSaisie().labels[0].textContent).toBe("Nouveau raccourci de Renommer le symbole");
  expect(document.getElementById(champSaisie().getAttribute("aria-describedby")).textContent).toBe("Tapez le raccourci, puis Entrée.");
  touche({ key: "Tab", code: "Tab" });
  expect(champSaisie().value).toBe("Tab");
  expect(message()).toBe("Ajoutez Ctrl, Alt ou une touche F1 à F12.");
  echap();
  await attente();
  expect(document.querySelector("dialog")).not.toBeNull();
  expect(document.activeElement.getAttribute("aria-label")).toBe("Modifier le raccourci de Renommer le symbole");
  expect(fermetures).not.toHaveBeenCalled();

  dlg.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(document.querySelector("dialog")).toBeNull();
  expect(fermetures).toHaveBeenCalledTimes(1);
});

test("REQ234_AC9_une_seule_ligne_en_attente_et_Fermer_ferme_le_dialogue", async () => {
  const { fermetures } = await monter();
  clic("Gras", "Modifier");
  clic("Souligné", "Modifier");
  expect(document.querySelectorAll("dialog input.ya-raccourci-saisie")).toHaveLength(1);
  expect(raccourciDe("Gras")).toBe("Ctrl+B");
  document.querySelector("dialog .dialogue-actions button").click();
  expect(document.querySelector("dialog")).toBeNull();
  expect(fermetures).toHaveBeenCalledTimes(1);
});

test("REQ235_coupure_laisse_l_ancien_raccourci_et_affiche_un_toast", async () => {
  await monter();
  clic("Renommer le symbole", "Modifier");
  ctrlMajR();
  coupure = true;
  entree();
  await vi.waitFor(() => expect(document.querySelector(".ya-toasts").textContent).toContain("Connexion perdue. Réessayez au retour."));
  expect(raccourciDe("Renommer le symbole")).toBe("F2");
  expect(champSaisie()).toBeNull();
  expect(document.activeElement.getAttribute("aria-label")).toBe("Modifier le raccourci de Renommer le symbole");
  expect(document.querySelector("dialog")).not.toBeNull();
});

test("REQ234_AC8_le_rechargement_au_focus_de_la_fenetre_garde_le_focus_sur_le_bouton_de_la_ligne", async () => {
  await monter();
  clic("Gras", "Modifier");
  echap();
  await vi.waitFor(() => expect(document.activeElement.getAttribute("aria-label")).toBe("Modifier le raccourci de Gras"));
  await charger();
  expect(document.activeElement.getAttribute("aria-label")).toBe("Modifier le raccourci de Gras");
});
