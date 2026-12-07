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
  const { exporterPdfDialogue } = await import("./export-pdf-dialogue.js");
  return { exporterPdfDialogue, ...lancer(exporterPdfDialogue, chemin) };
}
function lancer(exporterPdfDialogue, chemin = "docs/notes.md") {
  const editeur = document.createElement("button");
  document.body.append(editeur);
  const surExporter = vi.fn();
  const rendreFocus = vi.fn(() => editeur.focus());
  exporterPdfDialogue({ chemin, surExporter, rendreFocus });
  return { editeur, surExporter, rendreFocus };
}

test("REQ177_AC18_dialogue_nomme_decrit_listes_etiquetees_boutons_dans_l_ordre_focus_sur_format", async () => {
  await ouvrir();
  const d = dlg();
  expect(document.getElementById(d.getAttribute("aria-labelledby")).textContent).toBe("Exporter en PDF");
  expect(document.getElementById(d.getAttribute("aria-describedby")).textContent).toBe("Un fichier notes.pdf, en couleurs claires.");
  expect(selects().map((s) => d.querySelector(`label[for="${s.id}"]`).textContent)).toEqual(["Format", "Orientation", "Marges"]);
  expect(selects().map((s) => [...s.options].map((o) => o.textContent))).toEqual([["A4", "Lettre US"], ["Portrait", "Paysage"], ["Étroites", "Normales", "Larges"]]);
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["A4", "Portrait", "Normales"]);
  expect([...d.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler", "Exporter"]);
  expect(document.activeElement).toBe(selects()[0]);
});

test("REQ177_AC18_tab_et_maj_tab_bouclent_entree_sur_une_liste_n_exporte_pas", async () => {
  const { surExporter } = await ouvrir();
  const exporter = [...dlg().querySelectorAll("button")].find((b) => b.textContent === "Exporter");
  exporter.focus();
  expect(tab().defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(selects()[0]);
  expect(tab(true).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(exporter);
  selects()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(surExporter).not.toHaveBeenCalled();
  expect(dlg()).not.toBeNull();
});

test("REQ177_AC18_AC17_AC19_annuler_echap_et_voile_ferment_sans_exporter_ni_retenir", async () => {
  const { exporterPdfDialogue, surExporter, rendreFocus, editeur } = await ouvrir();
  selects()[1].value = "paysage";
  clic("Annuler");
  expect(dlg()).toBeNull();
  expect(surExporter).not.toHaveBeenCalled();
  expect(rendreFocus).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(editeur);
  lancer(exporterPdfDialogue);
  expect(selects()[1].value).toBe("portrait"); // AC-177-17
  dlg().dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(dlg()).toBeNull();
  const suivant = lancer(exporterPdfDialogue);
  dlg().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: -1, clientY: -1 })); // hors du cadre : le voile
  expect(dlg()).toBeNull();
  expect(suivant.surExporter).not.toHaveBeenCalled();
  expect(suivant.rendreFocus).toHaveBeenCalledTimes(1);
});

test("REQ177_AC17_choix_retenus_apres_un_export_defauts_au_rechargement", async () => {
  const { exporterPdfDialogue, surExporter, rendreFocus } = await ouvrir();
  [selects()[0].value, selects()[1].value, selects()[2].value] = ["lettre", "paysage", "larges"];
  clic("Exporter");
  expect(dlg()).toBeNull();
  expect(surExporter).toHaveBeenCalledWith({ format: "lettre", orientation: "paysage", marges: "larges" });
  expect(rendreFocus).toHaveBeenCalledTimes(1);
  lancer(exporterPdfDialogue);
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["Lettre US", "Paysage", "Larges"]);
  dlg().remove();
  await ouvrir();
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["A4", "Portrait", "Normales"]);
});

test("REQ177_AC19_aide_avec_le_nom_du_fichier_et_choix_independants_de_ceux_du_html", async () => {
  await ouvrir("docs/notes.markdown");
  expect(document.getElementById(dlg().getAttribute("aria-describedby")).textContent).toBe("Un fichier notes.pdf, en couleurs claires.");
  clic("Annuler");
  const { exporterHtmlDialogue } = await import("./export-html-dialogue.js");
  const { exporterPdfDialogue } = await import("./export-pdf-dialogue.js");
  const html = () => exporterHtmlDialogue({ chemin: "docs/notes.md", surExporter: vi.fn(), rendreFocus: vi.fn() });
  const pdf = () => exporterPdfDialogue({ chemin: "docs/notes.md", surExporter: vi.fn(), rendreFocus: vi.fn() });
  pdf();
  selects()[0].value = "lettre";
  clic("Exporter");
  html();
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["Moyenne", "Normale", "Clair"]);
  selects()[2].value = "sombre";
  clic("Exporter");
  pdf();
  expect(selects().map((s) => s.selectedOptions[0].textContent)).toEqual(["Lettre US", "Portrait", "Normales"]);
});
