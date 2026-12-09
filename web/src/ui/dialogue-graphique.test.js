import { readFileSync } from "node:fs";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { dialogueGraphique } from "./dialogue-graphique.js";

const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "").replace(/\s+/g, " ");

// jsdom n'implémente pas <dialog> modal : on simule ouverture et fermeture.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  document.body.replaceChildren();
});

const AIDE_MODIFIER = "Gardez ce chemin pour redessiner l'image, ou changez-le pour en écrire une autre.";
const VALEURS = {
  type: "bar",
  titre: "",
  categories: "ventes.ods:Feuil1:A2:A4",
  series: [
    { nom: "ventes", source: "plage", plage: "ventes.ods:Feuil1:B2:B4" },
    { nom: "coûts", source: "plage", plage: "ventes.ods:Feuil1:C2:C4" },
  ],
  legende: true,
  format: "svg",
  fichier: "ventes-graphique.svg",
};

function monter(opts = {}) {
  const declencheur = document.createElement("button");
  declencheur.textContent = "Ouvrir";
  document.body.append(declencheur);
  declencheur.focus();
  const soumettre = vi.fn(async () => undefined);
  const d = dialogueGraphique({ titre: "Créer un graphique", valeurs: VALEURS, soumettre, ...opts });
  d.ouvrir();
  const el = d.element;
  const par = (libelle, racine = el) => [...racine.querySelectorAll("input, select")].filter((c) => c.labels[0]?.textContent === libelle);
  const ligne = (n) => el.querySelector(`[role=group][aria-label="Série ${n}"]`);
  const principal = el.querySelector(".ya-btn-primary");
  const bouton = (nom) => [...el.querySelectorAll("button")].find((b) => b.textContent === nom);
  return { d, el, declencheur, soumettre, par, ligne, principal, bouton };
}
const changer = (champ, valeur) => {
  champ.value = valeur;
  champ.dispatchEvent(new Event(champ.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
};
const echap = (el) => el.dispatchEvent(new Event("cancel", { cancelable: true }));
const attendre = () => new Promise((r) => setTimeout(r));

test("REQ273_AC5_dialogue_nomme_libelles_visibles_focus_sur_type_echap_et_annuler_ferment_sans_ecrire", () => {
  const { el, d, declencheur, soumettre, par, bouton } = monter();
  expect(el.tagName).toBe("DIALOG");
  expect(el.hasAttribute("open")).toBe(true);
  const h = el.querySelector("h2");
  expect(h.textContent).toBe("Créer un graphique");
  expect(el.getAttribute("aria-labelledby")).toBe(h.id);
  expect(document.getElementById(el.getAttribute("aria-describedby")).textContent).toBe("Yaide garde ces réglages dans l'image. Un clic droit sur elle, dans Fichiers, la rafraîchit ou la modifie.");
  // Chaque champ a un libellé visible (jamais masqué).
  const champs = [...el.querySelectorAll("input, select")];
  expect(champs).toHaveLength(12);
  for (const c of champs) {
    expect(c.labels).toHaveLength(1);
    expect(c.labels[0].textContent).not.toBe("");
    expect(c.labels[0].classList.contains("masque")).toBe(false);
  }
  expect(champs.map((c) => c.labels[0].textContent)).toEqual(["Type", "Titre", "Catégories", "Nom", "Source", "Plage", "Nom", "Source", "Plage", "Afficher la légende", "Format", "Fichier"]);
  expect(document.activeElement).toBe(par("Type")[0]);
  expect(par("Type")[0].value).toBe("bar");
  expect(par("Titre")[0].placeholder).toBe("Facultatif");
  expect(par("Catégories")[0].value).toBe("ventes.ods:Feuil1:A2:A4");
  expect(par("Afficher la légende")[0].checked).toBe(true);
  expect(par("Format")[0].value).toBe("svg");
  expect(par("Fichier")[0].value).toBe("ventes-graphique.svg");
  expect(par("Fichier")[0].getAttribute("aria-describedby")).toBeTruthy();
  expect(el.textContent).toContain("Chemin depuis la racine du projet. Un fichier qui existe déjà est refusé.");
  // Ordre de Tab.
  const tab = [...el.querySelectorAll("input, select, button")].map((c) => c.labels?.[0]?.textContent ?? c.textContent);
  expect(tab).toEqual(["Type", "Titre", "Catégories", "Ajouter une série", "Nom", "Source", "Plage", "Retirer", "Nom", "Source", "Plage", "Retirer", "Afficher la légende", "Format", "Fichier", "Annuler", "Créer"]);
  // Tête, corps seul à défiler, pied : titre et aide, puis le corps, puis les actions.
  expect([...el.children].map((c) => c.className.split(" ")[0])).toEqual(["dialogue-titre", "ya-aide-dialogue", "dialogue-contenu", "dialogue-actions"]);
  expect(css).toContain(".ya-reglages .dialogue-contenu { flex: 1 1 auto; min-height: 0; overflow-y: auto;");
  expect(css).toContain(".ya-serie { display: grid; grid-template-columns: 128px 112px 1fr auto;");
  // Échap, puis « Annuler » : fermé, rien n'est écrit, le focus revient à l'élément d'origine.
  echap(el);
  expect(el.isConnected).toBe(false);
  expect(declencheur).toBe(document.activeElement);
  d.ouvrir();
  bouton("Annuler").click();
  expect(el.isConnected).toBe(false);
  expect(declencheur).toBe(document.activeElement);
  expect(soumettre).not.toHaveBeenCalled();
});

test("REQ273_AC7_listes_dans_l_ordre_series_en_groupes_ajouter_retirer_source_et_format", () => {
  const { el, par, ligne, bouton } = monter({ valeurs: { ...VALEURS, series: [{ nom: "ventes", source: "plage", plage: "a.csv:B2:B4" }] } });
  const textes = (s) => [...s.options].map((o) => o.textContent);
  expect(textes(par("Type")[0])).toEqual(["Courbes", "Points", "Aires", "Barres", "Barres horizontales", "Barres empilées", "Histogramme", "Secteurs", "Anneau"]);
  expect(textes(par("Source")[0])).toEqual(["Plage", "Valeurs", "Fonction"]);
  expect(textes(par("Format")[0])).toEqual(["SVG", "PNG"]);
  // Une seule série : « Retirer » désactivé, nom lu « Retirer la série 1 ».
  const retirer = (n) => ligne(n).querySelector(".ya-serie-retirer");
  expect(retirer(1).getAttribute("aria-label")).toBe("Retirer la série 1");
  expect(retirer(1).textContent).toBe("Retirer");
  expect(retirer(1).disabled).toBe(true);
  // « Ajouter une série » : une ligne en Plage, le focus dans son « Nom », amenée dans la vue.
  const amener = vi.fn();
  const proto = window.HTMLElement.prototype;
  const avant = Object.getOwnPropertyDescriptor(proto, "scrollIntoView");
  proto.scrollIntoView = amener;
  try {
    bouton("Ajouter une série").click();
    expect(ligne(2)).not.toBeNull();
    expect(amener).toHaveBeenCalledTimes(1);
  } finally {
    if (avant) Object.defineProperty(proto, "scrollIntoView", avant);
    else delete proto.scrollIntoView;
  }
  expect(par("Source", ligne(2))[0].value).toBe("plage");
  expect(par("Plage", ligne(2))[0].value).toBe("");
  expect(document.activeElement).toBe(par("Nom", ligne(2))[0]);
  expect(ligne(2).querySelector("[data-cle=nom]").placeholder).toBe("Série 2");
  expect(retirer(1).disabled).toBe(false);
  expect(retirer(2).getAttribute("aria-label")).toBe("Retirer la série 2");
  // Source « Fonction » : « Fonction », « De », « À » à la place de la plage, vides ; le nom ne change pas.
  changer(par("Nom", ligne(1))[0], "objectif");
  changer(par("Source", ligne(1))[0], "fonction");
  expect([...ligne(1).querySelectorAll("input")].map((c) => c.labels[0].textContent)).toEqual(["Nom", "Fonction", "De", "À"]);
  expect(par("Fonction", ligne(1))[0].value).toBe("");
  expect(par("Nom", ligne(1))[0].value).toBe("objectif");
  changer(par("Source", ligne(1))[0], "valeurs");
  expect([...ligne(1).querySelectorAll("input")].map((c) => c.labels[0].textContent)).toEqual(["Nom", "Valeurs"]);
  // Jusqu'à 20 séries : « Ajouter une série » est désactivé.
  for (let i = 0; i < 18; i++) bouton("Ajouter une série").click();
  expect(el.querySelectorAll(".ya-serie")).toHaveLength(20);
  expect(bouton("Ajouter une série").disabled).toBe(true);
  // Retirer : le focus va au « Nom » de la ligne suivante, sinon de la précédente ; les rangs se renumérotent.
  changer(par("Nom", ligne(3))[0], "trois");
  retirer(2).click();
  expect(el.querySelectorAll(".ya-serie")).toHaveLength(19);
  expect(bouton("Ajouter une série").disabled).toBe(false);
  expect(document.activeElement).toBe(par("Nom", ligne(2))[0]);
  expect(document.activeElement.value).toBe("trois");
  retirer(19).click();
  expect(document.activeElement).toBe(par("Nom", ligne(18))[0]);
  expect(ligne(19)).toBeNull();
  // « Format » change l'extension de « Fichier » ; sans extension, il en prend une ; une autre extension reste.
  const fichier = par("Fichier")[0];
  changer(par("Format")[0], "png");
  expect(fichier.value).toBe("ventes-graphique.png");
  changer(fichier, "g/Image.PNG");
  changer(par("Format")[0], "svg");
  expect(fichier.value).toBe("g/Image.svg");
  changer(fichier, "g/image");
  changer(par("Format")[0], "png");
  expect(fichier.value).toBe("g/image.png");
  changer(fichier, "g/image.txt");
  changer(par("Format")[0], "svg");
  expect(fichier.value).toBe("g/image.txt");
});

test("REQ273_AC7_les_valeurs_rendues_par_serie_et_par_source", async () => {
  const { soumettre, par, ligne, principal, bouton } = monter();
  bouton("Ajouter une série").click();
  changer(par("Source", ligne(3))[0], "fonction");
  changer(par("Nom", ligne(3))[0], "carré");
  changer(par("Fonction", ligne(3))[0], "x^2");
  changer(par("De", ligne(3))[0], "0");
  changer(par("À", ligne(3))[0], "3");
  changer(par("Type")[0], "line");
  changer(par("Titre")[0], "Ventes");
  par("Afficher la légende")[0].click();
  principal.click();
  await attendre();
  expect(soumettre).toHaveBeenCalledWith({
    type: "line",
    titre: "Ventes",
    categories: "ventes.ods:Feuil1:A2:A4",
    series: [
      { nom: "ventes", source: "plage", plage: "ventes.ods:Feuil1:B2:B4" },
      { nom: "coûts", source: "plage", plage: "ventes.ods:Feuil1:C2:C4" },
      { nom: "carré", source: "fonction", fonction: "x^2", de: "0", a: "3" },
    ],
    legende: false,
    format: "svg",
    fichier: "ventes-graphique.svg",
  });
});

test("REQ273_AC8_attente_fichier_refuse_sous_le_champ_autre_cause_dans_le_pied_succes_ferme", async () => {
  let rendre;
  const soumettre = vi.fn(() => new Promise((r) => (rendre = r)));
  const { el, d, declencheur, par, principal, bouton } = monter({ soumettre });
  // Pendant l'écriture : « Création… », actions désactivées, champs en lecture seule.
  principal.focus();
  principal.click();
  expect(principal.textContent).toBe("Création…");
  expect(principal.disabled).toBe(true);
  expect(bouton("Annuler").disabled).toBe(true);
  expect(par("Fichier")[0].readOnly).toBe(true);
  expect(par("Catégories")[0].readOnly).toBe(true);
  expect(par("Type")[0].disabled).toBe(true);
  expect(bouton("Ajouter une série").disabled).toBe(true);
  principal.click();
  echap(el);
  expect(soumettre).toHaveBeenCalledTimes(1);
  expect(el.isConnected).toBe(true);
  // « Fichier » déjà pris : sous le champ, `aria-invalid`, le focus dans le champ, rien dans le pied.
  rendre({ champ: "fichier", message: "Ce nom est déjà pris. Choisissez-en un autre." });
  await attendre();
  const fichier = par("Fichier")[0];
  expect(principal.textContent).toBe("Créer");
  expect(principal.disabled).toBe(false);
  expect(fichier.readOnly).toBe(false);
  const erreur = fichier.parentElement.querySelector(".champ-erreur");
  expect(erreur.textContent).toBe("Ce nom est déjà pris. Choisissez-en un autre.");
  expect(erreur.getAttribute("role")).toBe("alert");
  expect(fichier.nextElementSibling).toBe(erreur);
  expect(fichier.getAttribute("aria-invalid")).toBe("true");
  expect(fichier.getAttribute("aria-describedby")).toContain(erreur.id);
  expect(document.activeElement).toBe(fichier);
  expect(el.querySelector(".dialogue-resultat")).toBeNull();
  // Elle part au premier changement d'un champ.
  changer(par("Titre")[0], "T");
  expect(fichier.parentElement.querySelector(".champ-erreur")).toBeNull();
  expect(fichier.hasAttribute("aria-invalid")).toBe(false);
  expect(fichier.getAttribute("aria-describedby")).toBe(fichier.parentElement.querySelector(".champ-aide").id);
  // Autre cause : C-003 `erreur` dans le pied, hors du corps qui défile, le focus sur le bouton principal.
  soumettre.mockResolvedValueOnce({ message: "Série 3 : fonction illisible au caractère 5. Exemple : sin(x)*2." });
  principal.click();
  await attendre();
  const resultat = el.querySelector(":scope > .dialogue-resultat");
  expect(resultat.querySelector(".message-erreur").textContent).toBe("Série 3 : fonction illisible au caractère 5. Exemple : sin(x)*2.");
  expect(resultat.querySelector("[role=alert]")).not.toBeNull();
  expect(el.querySelector(".dialogue-contenu").contains(resultat)).toBe(false);
  expect(resultat.nextElementSibling.className).toBe("dialogue-actions");
  expect(document.activeElement).toBe(principal);
  expect(el.isConnected).toBe(true);
  expect(fichier.hasAttribute("aria-invalid")).toBe(false);
  changer(par("Catégories")[0], "x");
  expect(el.querySelector(".message-erreur")).toBeNull();
  // Un rejet de la promesse s'affiche dans le pied.
  soumettre.mockRejectedValueOnce(new Error("Connexion perdue. Réessayez au retour."));
  principal.click();
  await attendre();
  expect(el.querySelector(".message-erreur").textContent).toBe("Connexion perdue. Réessayez au retour.");
  // Un rejet sans message n'est pas un succès : texte de repli, le dialogue reste ouvert.
  soumettre.mockRejectedValueOnce({});
  principal.click();
  await attendre();
  expect(el.querySelector(".message-erreur").textContent).toBe("L'opération a échoué. Réessayez.");
  expect(el.isConnected).toBe(true);
  // Succès : le dialogue se ferme, le focus n'est pas rendu (la vue le pose).
  soumettre.mockResolvedValueOnce(undefined);
  principal.click();
  await attendre();
  expect(el.isConnected).toBe(false);
  expect(document.activeElement).not.toBe(declencheur);
  expect(d.element.hasAttribute("open")).toBe(false);
});

test("REQ273_AC8_entree_dans_un_champ_de_texte_active_le_bouton_principal", async () => {
  const { soumettre, par } = monter();
  const type = par("Type")[0];
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  par("Catégories")[0].dispatchEvent(ev);
  await attendre();
  expect(ev.defaultPrevented).toBe(true);
  expect(soumettre).toHaveBeenCalledTimes(1);
  // Dans une liste, Entrée ne soumet pas.
  type.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await attendre();
  expect(soumettre).toHaveBeenCalledTimes(1);
});

test("REQ273_AC9_message_d_alerte_en_tete_du_corps_sans_message_quand_absent", () => {
  const texte = "ventes.csv a des modifications non enregistrées. Le graphique utilise le fichier enregistré.";
  const { el } = monter({ alerte: texte });
  const alerte = el.querySelector(".dialogue-contenu").firstElementChild;
  expect(alerte.classList.contains("message-alerte")).toBe(true);
  expect(alerte.getAttribute("role")).toBe("alert");
  expect(alerte.textContent).toBe(texte);
  el.remove();
  expect(monter().el.querySelector(".message-alerte")).toBeNull();
});

test("REQ274_AC8_forme_modifier_bouton_enregistrer_aide_de_fichier_meme_chemin_sans_refus", async () => {
  const { el, par, principal, soumettre } = monter({
    titre: "Modifier le graphique",
    libelleBouton: "Enregistrer",
    aideFichier: AIDE_MODIFIER,
    valeurs: { ...VALEURS, fichier: "g/v.svg" },
  });
  expect(el.querySelector("h2").textContent).toBe("Modifier le graphique");
  expect(principal.textContent).toBe("Enregistrer");
  expect(par("Fichier")[0].value).toBe("g/v.svg");
  expect(document.getElementById(par("Fichier")[0].getAttribute("aria-describedby")).textContent).toBe(AIDE_MODIFIER);
  expect(el.textContent).not.toContain("Un fichier qui existe déjà est refusé.");
  principal.click();
  expect(principal.textContent).toBe("Enregistrement…");
  await attendre();
  expect(soumettre.mock.calls[0][0].fichier).toBe("g/v.svg");
  expect(el.textContent).not.toContain("Ce nom est déjà pris.");
  expect(el.isConnected).toBe(false);
});
