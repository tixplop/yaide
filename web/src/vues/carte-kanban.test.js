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
const champ = (nom) => [...dlg().querySelectorAll("input:not([type=radio]), textarea")].find((i) => i.labels[0]?.textContent === nom);
const boutons = () => [...dlg().querySelectorAll(".dialogue-actions button")].map((b) => b.textContent);
const clic = (texte) => [...dlg().querySelectorAll("button")].find((b) => b.textContent === texte).click();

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
  expect(surValider).toHaveBeenCalledWith({ name: "Tester", description: "Cas 1\nCas 2", color: "green" });
  expect(dlg()).toBeNull();
});

test("REQ213_AC4_Supprimer_la_carte_appelle_surSupprimer_et_ferme", () => {
  const { surSupprimer, surValider } = ouvrir({ carte: { id: "card1", name: "A", description: "", color: "none" } });
  clic("Supprimer la carte");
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
