import { afterEach, expect, test, vi } from "vitest";
import { ouvrirCarte } from "./carte-kanban.js";

HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute("open");
};

afterEach(() => document.body.replaceChildren());

const dlg = () => document.querySelector("dialog");
const champ = (nom) => [...dlg().querySelectorAll("input:not([type=radio]), textarea, select")].find((i) => i.labels[0]?.textContent === nom);
const boutons = () => [...dlg().querySelectorAll(".dialogue-actions button")].map((b) => b.textContent);
const clic = (texte) => [...dlg().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === texte).click();

function ouvrir(options = {}) {
  const retour = document.createElement("button");
  retour.textContent = "Ajouter une carte";
  document.body.append(retour);
  retour.focus();
  const surValider = vi.fn();
  const surSupprimer = vi.fn();
  const poignee = ouvrirCarte({ caseNom: "À faire, Équipe A", surValider, surSupprimer, focusRetour: () => retour, ...options });
  return { retour, surValider, surSupprimer, poignee };
}

test("REQ213_AC8_nom_description_sept_radios_un_arret_de_Tab_boutons_dans_l_ordre", () => {
  ouvrir();
  const d = dlg();
  expect(d.getAttribute("aria-labelledby")).toBeTruthy();
  expect(document.getElementById(d.getAttribute("aria-describedby")).textContent).toBe("Dans À faire, Équipe A.");
  const radios = [...d.querySelectorAll("input[type=radio]")];
  expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual(["Aucune", "Bleu", "Vert", "Jaune", "Orange", "Rouge", "Violet"]);
  expect(radios.filter((r) => r.checked).map((r) => r.getAttribute("aria-label"))).toEqual(["Aucune"]);
  expect(new Set(radios.map((r) => r.name)).size).toBe(1);
  expect(boutons()).toEqual(["Annuler", "Créer"]);
  expect(d.querySelector(".ya-btn-primary").textContent).toBe("Créer");
});

test("REQ213_AC8_Modifier_a_ses_boutons_dans_l_ordre_Supprimer_Annuler_Valider", () => {
  ouvrir({ carte: { id: "card1", name: "A", description: "", color: "red" } });
  expect(boutons()).toEqual(["Supprimer la carte", "Annuler", "Valider"]);
  expect(dlg().querySelector(".ya-btn-danger").textContent).toBe("Supprimer la carte");
});

test("REQ213_AC8_AC7_Annuler_rend_le_focus_au_bouton_d_origine_et_un_clic_sur_le_voile_ne_ferme_pas", () => {
  const { retour, surValider } = ouvrir();
  expect(dlg().open).toBe(true);
  expect(document.activeElement).toBe(champ("Nom"));
  dlg().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 1, clientY: 1 }));
  expect(dlg()).not.toBeNull();
  clic("Annuler");
  expect(dlg()).toBeNull();
  expect(document.activeElement).toBe(retour);
  expect(surValider).not.toHaveBeenCalled();
});

test("REQ213_AC2_nom_vide_refuse_en_alert_aria_invalid_focus_Echap_ferme_sans_rien_faire", () => {
  const { surValider, retour } = ouvrir();
  champ("Nom").value = "  ";
  clic("Créer");
  expect(dlg()).not.toBeNull();
  expect(dlg().querySelector("[role=alert]").textContent).toBe("Donnez un nom à la carte.");
  expect(champ("Nom").getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(champ("Nom"));
  // Entrée dans le nom refait la même vérification.
  champ("Nom").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(dlg().querySelectorAll("[role=alert]")).toHaveLength(1);
  dlg().dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(dlg()).toBeNull();
  expect(surValider).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(retour);
});

test("REQ213_AC1_Creer_donne_le_nom_sans_espaces_la_description_et_la_couleur", () => {
  const { surValider } = ouvrir();
  champ("Nom").value = "  Tester ";
  champ("Description").value = "Cas 1\nCas 2";
  dlg().querySelector('input[aria-label="Vert"]').click();
  clic("Créer");
  expect(surValider).toHaveBeenCalledWith({ name: "Tester", description: "Cas 1\nCas 2", color: "green", complexity: "", due: "" });
  expect(dlg()).toBeNull();
});

test("REQ213_AC4_Supprimer_la_carte_demande_confirmation_puis_appelle_surSupprimer_et_ferme", () => {
  const { surSupprimer, surValider } = ouvrir({ carte: { id: "card1", name: "A", description: "", color: "none" } });
  clic("Supprimer la carte");
  expect(surSupprimer).not.toHaveBeenCalled();
  expect(document.querySelectorAll("dialog h2")[1].textContent).toBe("Supprimer la carte « A » ?");
  [...document.querySelectorAll("dialog button")].find((b) => b.textContent === "Supprimer").click();
  expect(surSupprimer).toHaveBeenCalledOnce();
  expect(surValider).not.toHaveBeenCalled();
  expect(dlg()).toBeNull();
});

test("REQ213_AC7_fermer_de_la_poignee_ferme_sans_rien_changer", () => {
  const { poignee, surValider } = ouvrir();
  poignee.fermer();
  expect(dlg()).toBeNull();
  expect(surValider).not.toHaveBeenCalled();
});

// REQ-218 : jsdom ne calcule pas `validity.badInput`, on la simule sur le champ « Échéance ».
function echeanceIncomplete() {
  const saisie = champ("Échéance");
  Object.defineProperty(saisie, "validity", { get: () => ({ badInput: saisie.dataset.incomplet === "1" }), configurable: true });
  saisie.dataset.incomplet = "1";
  saisie.dispatchEvent(new Event("input", { bubbles: true }));
  return saisie;
}

test("REQ218_AC3_Creer_donne_complexite_et_echeance_et_Modifier_les_montre_puis_les_retire", () => {
  const premier = ouvrir();
  expect(champ("Description").rows).toBe(6);
  expect(champ("Échéance").value).toBe("");
  expect(champ("Complexité").value).toBe("");
  expect([...champ("Complexité").options].map((o) => o.textContent)).toEqual(["Aucune", "XS", "S", "M", "L", "XL", "XXL"]);
  champ("Nom").value = "Tester";
  champ("Complexité").value = "L";
  champ("Échéance").value = "2026-03-12";
  clic("Créer");
  expect(premier.surValider).toHaveBeenCalledWith({ name: "Tester", description: "", color: "none", complexity: "L", due: "2026-03-12" });
  const second = ouvrir({ carte: { id: "card3", name: "Tester", description: "", color: "none", complexity: "L", due: "2026-03-12" } });
  expect(champ("Complexité").value).toBe("L");
  expect(champ("Échéance").value).toBe("2026-03-12");
  champ("Complexité").value = "";
  clic("Vider l'échéance");
  clic("Valider");
  expect(second.surValider).toHaveBeenCalledWith({ name: "Tester", description: "", color: "none", complexity: "", due: "" });
});

test("REQ218_AC5_ordre_de_Tab_nom_description_couleur_complexite_echeance_puis_boutons", () => {
  ouvrir({ carte: { id: "c", name: "A", description: "", color: "none", due: "2026-01-01" } });
  const arrets = [...dlg().querySelectorAll("input, textarea, select, button")].filter((e) => e.tabIndex >= 0 && !e.disabled && !(e.type === "radio" && !e.checked));
  const noms = arrets.map((e) => e.labels?.[0]?.textContent || e.getAttribute("aria-label") || e.textContent);
  expect(noms.slice(0, 5)).toEqual(["Nom", "Description", "Aucune", "Complexité", "Échéance"]);
  expect(noms.slice(5)).toEqual(["Vider l'échéance", "Supprimer la carte", "Annuler", "Valider"]);
});

test("REQ218_AC7_echeance_incomplete_refusee_sous_le_champ_Vider_la_retire_et_le_refus_du_nom_passe_avant", () => {
  const { surValider } = ouvrir();
  champ("Nom").value = "";
  const saisie = echeanceIncomplete();
  clic("Créer");
  expect(dlg().querySelectorAll("[role=alert]")).toHaveLength(1);
  expect(dlg().querySelector("[role=alert]").textContent).toBe("Donnez un nom à la carte.");
  expect(document.activeElement).toBe(champ("Nom"));
  expect(champ("Échéance").hasAttribute("aria-invalid")).toBe(false);
  champ("Nom").value = "Tester";
  const s = champ("Échéance");
  expect(s).toBe(saisie);
  clic("Créer");
  expect(dlg()).not.toBeNull();
  expect(dlg().querySelectorAll("[role=alert]")).toHaveLength(1);
  expect(dlg().querySelector("[role=alert]").textContent).toBe("Date incomplète ou impossible. Videz le champ ou corrigez-la.");
  expect(s.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(s);
  expect(surValider).not.toHaveBeenCalled();
  s.dataset.incomplet = "0";
  clic("Vider l'échéance");
  expect(s.hasAttribute("aria-invalid")).toBe(false);
  expect(document.activeElement).toBe(s);
  clic("Créer");
  expect(surValider).toHaveBeenCalledWith({ name: "Tester", description: "", color: "none", complexity: "", due: "" });
});

test("REQ218_AC8_Vider_l_echeance_est_actif_pour_une_carte_datee_et_suit_Echeance", () => {
  ouvrir({ carte: { id: "c", name: "A", description: "", color: "none", due: "2026-01-01" } });
  const vider = [...dlg().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === "Vider l'échéance");
  expect(vider.disabled).toBe(false);
  expect(champ("Échéance").compareDocumentPosition(vider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("REQ218_AC7_nom_vide_apres_une_date_refusee_ne_montre_que_le_refus_du_nom_et_Entree_dans_Echeance_valide", () => {
  const { surValider } = ouvrir();
  champ("Nom").value = "Tester";
  const s = echeanceIncomplete();
  clic("Créer");
  expect(dlg().querySelector("[role=alert]").textContent).toMatch(/^Date incomplète/);
  champ("Nom").value = "";
  clic("Créer");
  expect(dlg().querySelectorAll("[role=alert]")).toHaveLength(1);
  expect(dlg().querySelector("[role=alert]").textContent).toBe("Donnez un nom à la carte.");
  expect(s.hasAttribute("aria-invalid")).toBe(false);
  expect(document.activeElement).toBe(champ("Nom"));
  // Nom rempli, date toujours incomplète : seul le refus de la date reste.
  champ("Nom").value = "Tester";
  clic("Créer");
  expect(dlg().querySelectorAll("[role=alert]")).toHaveLength(1);
  expect(dlg().querySelector("[role=alert]").textContent).toMatch(/^Date incomplète/);
  expect(champ("Nom").hasAttribute("aria-invalid")).toBe(false);
  // Entrée dans « Échéance » fait comme « Créer ».
  s.dataset.incomplet = "0";
  champ("Échéance").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(surValider).toHaveBeenCalledWith({ name: "Tester", description: "", color: "none", complexity: "", due: "" });
  expect(dlg()).toBeNull();
});

test("REQ213_AC10_question_d_une_carte_sans_nom_dit_Sans_nom", () => {
  ouvrir({ carte: { id: "card1", name: "", description: "", color: "none" } });
  clic("Supprimer la carte");
  expect(document.querySelectorAll("dialog h2")[1].textContent).toBe("Supprimer la carte « Sans nom » ?");
});
