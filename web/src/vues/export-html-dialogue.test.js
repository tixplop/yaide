import { afterEach, expect, test, vi } from "vitest";

HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute("open");
};
afterEach(() => document.body.replaceChildren());

const dlg = () => document.querySelector("dialog");
const selects = () => [...dlg().querySelectorAll("select")];
const clic = (libelle) => [...dlg().querySelectorAll("button")].find((b) => b.textContent === libelle).click();
const tab = (maj = false) => {
  const e = new KeyboardEvent("keydown", { key: "Tab", shiftKey: maj, bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(e);
  return e;
};

// Le module garde ses choix : chaque test le recharge.
async function ouvrir(chemin = "docs/notes.md") {
  vi.resetModules();
  const { exporterHtmlDialogue } = await import("./export-html-dialogue.js");
  return { exporterHtmlDialogue, ...lancer(exporterHtmlDialogue, chemin) };
}
function lancer(exporterHtmlDialogue, chemin = "docs/notes.md") {
  const editeur = document.createElement("button");
  document.body.append(editeur);
  const surExporter = vi.fn();
  const rendreFocus = vi.fn(() => editeur.focus());
  exporterHtmlDialogue({ chemin, surExporter, rendreFocus });
  return { editeur, surExporter, rendreFocus };
}

test("REQ260_AC13_dialogue_nomme_decrit_listes_etiquetees_boutons_dans_l_ordre", async () => {
  await ouvrir("docs/notes.md");
  const d = dlg();
  expect(d.getAttribute("aria-labelledby")).not.toBeNull();
  expect(document.getElementById(d.getAttribute("aria-labelledby")).textContent).toBe("Exporter en HTML");
  expect(document.getElementById(d.getAttribute("aria-describedby")).textContent).toBe("Un seul fichier, notes.html, qui s'ouvre sans connexion.");
  const libelles = selects().map((s) => d.querySelector(`label[for="${s.id}"]`).textContent);
  expect(libelles).toEqual(["Largeur du texte", "Taille du texte", "Thème"]);
  expect(selects().map((s) => [...s.options].map((o) => o.textContent))).toEqual([["Étroite", "Moyenne", "Pleine page"], ["Petite", "Normale", "Grande"], ["Clair", "Sombre"]]);
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["Moyenne", "Normale", "Clair"]);
  expect([...d.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler", "Exporter"]);
  expect(document.activeElement).toBe(selects()[0]);
});

test("REQ260_AC13_nom_du_fichier_pour_un_markdown_long", async () => {
  await ouvrir("docs/notes.markdown");
  expect(document.getElementById(dlg().getAttribute("aria-describedby")).textContent).toContain("notes.html");
});

test("REQ260_AC13_tab_et_maj_tab_bouclent_entree_sur_une_liste_n_exporte_pas", async () => {
  const { surExporter } = await ouvrir();
  const exporter = [...dlg().querySelectorAll("button")].find((b) => b.textContent === "Exporter");
  exporter.focus();
  expect(tab().defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(selects()[0]);
  expect(tab(true).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(exporter);
  // Ailleurs, Tab suit l'ordre natif.
  selects()[1].focus();
  expect(tab().defaultPrevented).toBe(false);
  selects()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(surExporter).not.toHaveBeenCalled();
  expect(dlg()).not.toBeNull();
});

test("REQ260_AC13_AC10_annuler_echap_et_voile_ferment_sans_exporter_ni_retenir", async () => {
  const { exporterHtmlDialogue, surExporter, rendreFocus, editeur } = await ouvrir();
  selects()[1].value = "grande";
  clic("Annuler");
  expect(dlg()).toBeNull();
  expect(surExporter).not.toHaveBeenCalled();
  expect(rendreFocus).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(editeur);
  // Le dialogue suivant propose « Normale ».
  lancer(exporterHtmlDialogue);
  expect(selects()[1].value).toBe("normale");
  dlg().dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(dlg()).toBeNull();
  const suivant = lancer(exporterHtmlDialogue);
  dlg().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: -1, clientY: -1 })); // hors du cadre : le voile
  expect(dlg()).toBeNull();
  expect(suivant.surExporter).not.toHaveBeenCalled();
  expect(suivant.rendreFocus).toHaveBeenCalledTimes(1);
});

test("REQ260_AC7_choix_retenus_apres_un_export_defauts_au_rechargement", async () => {
  const { exporterHtmlDialogue, surExporter, rendreFocus } = await ouvrir();
  [selects()[0].value, selects()[1].value, selects()[2].value] = ["pleine", "grande", "sombre"];
  clic("Exporter");
  expect(dlg()).toBeNull();
  expect(surExporter).toHaveBeenCalledWith({ largeur: "pleine", taille: "grande", theme: "sombre" });
  expect(rendreFocus).toHaveBeenCalledTimes(1);
  lancer(exporterHtmlDialogue);
  expect(selects().map((s) => s.value)).toEqual(["pleine", "grande", "sombre"]);
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["Pleine page", "Grande", "Sombre"]);
  dlg().remove();
  // Rechargement de la page : modules neufs.
  await ouvrir();
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["Moyenne", "Normale", "Clair"]);
});
