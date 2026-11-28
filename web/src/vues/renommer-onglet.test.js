import { afterEach, expect, test, vi } from "vitest";
import { nomSaisi, renommerOnglet } from "./renommer-onglet.js";

HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute("open");
};
afterEach(() => document.body.replaceChildren());

const dlg = () => document.querySelector("dialog");
const saisie = () => dlg().querySelector("input");
const clic = (libelle) => [...dlg().querySelectorAll("button")].find((b) => b.textContent === libelle).click();
const entree = () => saisie().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

function ouvrir(options = {}) {
  const onglet = document.createElement("button");
  document.body.append(onglet);
  const surRenommer = vi.fn();
  renommerOnglet({ nom: "main.rs", nomOrigine: "main.rs", surRenommer, focusRetour: () => onglet, ...options });
  return { onglet, surRenommer };
}

test("REQ208_AC4_nom_saisi_retire_les_espaces_et_le_vide_rend_le_nom_d_origine", () => {
  expect(nomSaisi("  serveur  ", "shell 2")).toBe("serveur");
  expect(nomSaisi("", "shell 2")).toBe("shell 2");
  expect(nomSaisi("   \t ", "main.rs")).toBe("main.rs");
});

test("REQ208_AC7_AC10_dialogue_nomme_champ_rempli_et_selectionne_focus_aide_reliee_boutons", () => {
  ouvrir({ nom: "Point d'entrée", nomOrigine: "main.rs" });
  expect(dlg().getAttribute("aria-labelledby")).not.toBeNull();
  expect(document.getElementById(dlg().getAttribute("aria-labelledby")).textContent).toBe("Renommer l'onglet");
  const s = saisie();
  expect(s.value).toBe("Point d'entrée");
  expect(s.selectionStart).toBe(0);
  expect(s.selectionEnd).toBe("Point d'entrée".length);
  expect(document.activeElement).toBe(s);
  expect(dlg().querySelector("label").textContent).toBe("Nom de l'onglet");
  const aide = document.getElementById(s.getAttribute("aria-describedby"));
  expect(aide.textContent).toBe("Laissez vide pour reprendre le nom d'origine : main.rs.");
  expect([...dlg().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler", "Renommer"]);
  expect(dlg().querySelector(".ya-btn-primary").textContent).toBe("Renommer");
});

test("REQ208_AC10_aide_dit_le_nom_d_origine_d_un_shell", () => {
  ouvrir({ nom: "shell 2", nomOrigine: "shell 2" });
  expect(document.getElementById(saisie().getAttribute("aria-describedby")).textContent).toBe("Laissez vide pour reprendre le nom d'origine : shell 2.");
});

test("REQ208_AC7_Entree_valide_ferme_et_rend_le_focus_a_l_onglet", () => {
  const { onglet, surRenommer } = ouvrir();
  saisie().value = "  Point d'entrée ";
  entree();
  expect(surRenommer).toHaveBeenCalledWith("Point d'entrée");
  expect(dlg()).toBeNull();
  expect(document.activeElement).toBe(onglet);
});

test("REQ208_AC4_AC10_Renommer_vide_ferme_toujours_et_reprend_le_nom_d_origine", () => {
  const { surRenommer } = ouvrir({ nom: "Point d'entrée", nomOrigine: "main.rs" });
  saisie().value = "   ";
  clic("Renommer");
  expect(surRenommer).toHaveBeenCalledWith(undefined);
  expect(dlg()).toBeNull();
});

test("REQ208_AC7_nom_inchange_ne_change_rien", () => {
  const { surRenommer } = ouvrir();
  entree();
  expect(surRenommer).not.toHaveBeenCalled();
  expect(dlg()).toBeNull();
});

test("REQ208_AC7_Annuler_et_Echap_ne_changent_rien_et_rendent_le_focus", () => {
  const a = ouvrir();
  saisie().value = "autre";
  clic("Annuler");
  expect(a.surRenommer).not.toHaveBeenCalled();
  expect(dlg()).toBeNull();
  expect(document.activeElement).toBe(a.onglet);
  document.body.replaceChildren();
  const b = ouvrir();
  saisie().value = "autre";
  dlg().dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(b.surRenommer).not.toHaveBeenCalled();
  expect(dlg()).toBeNull();
  expect(document.activeElement).toBe(b.onglet);
});
