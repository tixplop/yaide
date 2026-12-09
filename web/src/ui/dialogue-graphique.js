import { bouton } from "./bouton.js";
import { champ, erreurChamp } from "./champ.js";
import { amenerDansLaVue, dialogue } from "./dialogue.js";
import { message } from "./message.js";

// C-007 `reglages`, variante « Graphique » (V-024, REQ-273, REQ-274) : « Créer un graphique » et « Modifier le graphique ».
const TYPES = [
  { valeur: "line", texte: "Courbes" },
  { valeur: "scatter", texte: "Points" },
  { valeur: "area", texte: "Aires" },
  { valeur: "bar", texte: "Barres" },
  { valeur: "barh", texte: "Barres horizontales" },
  { valeur: "stacked_bar", texte: "Barres empilées" },
  { valeur: "histogram", texte: "Histogramme" },
  { valeur: "pie", texte: "Secteurs" },
  { valeur: "donut", texte: "Anneau" },
];
const SOURCES = [
  { valeur: "plage", texte: "Plage" },
  { valeur: "valeurs", texte: "Valeurs" },
  { valeur: "fonction", texte: "Fonction" },
];
const FORMATS = [
  { valeur: "svg", texte: "SVG" },
  { valeur: "png", texte: "PNG" },
];
const LIBELLES_EN_COURS = { Créer: "Création…", Enregistrer: "Enregistrement…" };
const REPLI_ERREUR = "L'opération a échoué. Réessayez.";
const MAX_SERIES = 20;
const AIDE_DIALOGUE = "Yaide garde ces réglages dans l'image. Un clic droit sur elle, dans Fichiers, la rafraîchit ou la modifie.";
const AIDE_CATEGORIES = "Une plage, ou des valeurs séparées par ; (jan; fév; mar). Vide : 1, 2, 3…";
const AIDE_SERIES = "Plage : ventes.ods:Feuil1:B2:B13. Valeurs : 10; 20; 15. Fonction de x : sin(x), x^2, 2*x+1.";
const AIDE_FICHIER = "Chemin depuis la racine du projet. Un fichier qui existe déjà est refusé.";
const EXTENSION = /\.(svg|png)$/i;

let compteur = 0;

// Un champ C-002 dont la saisie porte `data-cle` ; `mono` : police de code.
function champCle(cle, { mono = false, ...options }) {
  const c = champ(options);
  c.querySelector("input, select").dataset.cle = cle;
  if (mono) c.classList.add("ya-mono");
  return c;
}

// Les champs de la source d'une série : « Plage » ou « Valeurs », ou « Fonction », « De » et « À ».
function champsSource(source, serie) {
  if (source === "fonction") {
    const zone = document.createElement("div");
    zone.className = "ya-serie-fonction";
    zone.append(
      champCle("fonction", { libelle: "Fonction", valeur: serie.fonction ?? "", mono: true }),
      champCle("de", { libelle: "De", valeur: serie.de ?? "", mono: true }),
      champCle("a", { libelle: "À", valeur: serie.a ?? "", mono: true }),
    );
    return zone;
  }
  return champCle(source, { libelle: SOURCES.find((s) => s.valeur === source).texte, valeur: serie[source] ?? "", mono: true });
}

/**
 * C-007 `reglages`, variante « Graphique » : le dialogue seul, sans appel au serveur.
 * `titre`, `libelleBouton` (« Créer » ou « Enregistrer »), `aideFichier`, `alerte` (texte facultatif, C-003 `alerte` en tête du corps),
 * `valeurs` : `{ type, titre, categories, series: [{ nom, source, plage | valeurs | fonction, de, a }], legende, format, fichier }`.
 * `proposer(format)` (facultatif) : le nom de fichier proposé pour ce format ; il remplace « Fichier » au changement de « Format » tant que celui-ci est encore le nom proposé.
 * `soumettre(valeurs)` rend une promesse : `undefined` au succès (le dialogue se ferme, sans rendre le focus),
 * `{ message, champ: "fichier" }` (erreur sous « Fichier ») ou `{ message }` (erreur dans le pied) ; un rejet vaut `{ message }`, avec un texte de repli s'il n'en a pas.
 */
export function dialogueGraphique({ titre, libelleBouton = "Créer", aideFichier = AIDE_FICHIER, alerte, valeurs = {}, proposer, soumettre }) {
  const libelleEnCours = LIBELLES_EN_COURS[libelleBouton];
  const v = { type: "bar", titre: "", categories: "", legende: true, format: "svg", fichier: "", ...valeurs };
  const seriesDepart = v.series?.length ? v.series : [{ source: "plage" }];
  let occupe = false;

  const cType = champCle("type", { libelle: "Type", type: "liste", options: TYPES, valeur: v.type });
  const cTitre = champCle("titre", { libelle: "Titre", valeur: v.titre, indication: "Facultatif" });
  const rangeeTitre = document.createElement("div");
  rangeeTitre.className = "ya-graphique-rangee";
  rangeeTitre.append(cType, cTitre);
  const cCategories = champCle("categories", { libelle: "Catégories", valeur: v.categories, aide: AIDE_CATEGORIES, mono: true });

  // Groupe « Séries » : le titre et « Ajouter une série », les lignes, l'aide.
  const ajouter = bouton({ libelle: "Ajouter une série", icone: "plus" });
  ajouter.classList.add("ya-graphique-ajout");
  const titreSeries = document.createElement("h3");
  titreSeries.className = "ya-graphique-series-titre";
  titreSeries.id = `graphique-${++compteur}-series`;
  titreSeries.textContent = "Séries";
  const tete = document.createElement("div");
  tete.className = "ya-graphique-series-tete";
  tete.append(titreSeries, ajouter);
  const lignes = document.createElement("div");
  lignes.className = "ya-graphique-series-lignes";
  const aideSeries = document.createElement("p");
  aideSeries.className = "ya-graphique-series-aide";
  aideSeries.id = `graphique-${compteur}-series-aide`;
  aideSeries.textContent = AIDE_SERIES;
  const series = document.createElement("div");
  series.className = "ya-graphique-series";
  series.setAttribute("role", "group");
  series.setAttribute("aria-labelledby", titreSeries.id);
  series.setAttribute("aria-describedby", aideSeries.id);
  series.append(tete, lignes, aideSeries);

  const majBornes = () => {
    const rangs = [...lignes.children];
    rangs.forEach((ligne, i) => {
      const rang = i + 1;
      ligne.setAttribute("aria-label", `Série ${rang}`);
      ligne.querySelector("[data-cle=nom]").placeholder = `Série ${rang}`;
      const retirer = ligne.querySelector(".ya-serie-retirer");
      retirer.setAttribute("aria-label", `Retirer la série ${rang}`);
      retirer.disabled = occupe || rangs.length <= 1;
    });
    ajouter.disabled = occupe || rangs.length >= MAX_SERIES;
  };

  function ligneSerie(serie) {
    const source = serie.source ?? "plage";
    const ligne = document.createElement("div");
    ligne.className = "ya-serie";
    ligne.setAttribute("role", "group");
    const cSource = champCle("source", { libelle: "Source", type: "liste", options: SOURCES, valeur: source });
    const zone = document.createElement("div");
    zone.className = "ya-serie-source";
    zone.append(champsSource(source, serie));
    // Changer de source remplace le champ de la source par le nouveau, vide ; le nom ne change pas.
    cSource.querySelector("select").addEventListener("change", (e) => zone.replaceChildren(champsSource(e.target.value, {})));
    const retirer = bouton({ libelle: "Retirer", nomAccessible: "Retirer la série" });
    retirer.classList.add("ya-serie-retirer");
    retirer.addEventListener("click", () => {
      const i = [...lignes.children].indexOf(ligne);
      ligne.remove();
      majBornes();
      (lignes.children[i] ?? lignes.children[i - 1]).querySelector("[data-cle=nom]").focus();
    });
    ligne.append(champCle("nom", { libelle: "Nom", valeur: serie.nom ?? "" }), cSource, zone, retirer);
    return ligne;
  }
  lignes.append(...seriesDepart.map(ligneSerie));
  ajouter.addEventListener("click", () => {
    const ligne = ligneSerie({ source: "plage" });
    lignes.append(ligne);
    majBornes();
    ligne.querySelector("[data-cle=nom]").focus();
    amenerDansLaVue(ligne);
  });

  const cLegende = champCle("legende", { libelle: "Afficher la légende", type: "case", valeur: v.legende });
  const cFormat = champCle("format", { libelle: "Format", type: "liste", options: FORMATS, valeur: v.format });
  const cFichier = champCle("fichier", { libelle: "Fichier", valeur: v.fichier, aide: aideFichier, mono: true });
  const rangeeFichier = document.createElement("div");
  rangeeFichier.className = "ya-graphique-rangee ya-graphique-rangee-fichier";
  rangeeFichier.append(cFormat, cFichier);
  const saisieFichier = cFichier.querySelector("input");
  // Changer de format change l'extension de « Fichier » ; un chemin sans extension prend celle du format ; rien d'autre ne change.
  // Si « Fichier » est encore le nom proposé, c'est le nom proposé pour le nouveau format (`-2` si le nom est pris).
  let propose = proposer ? v.fichier : null;
  cFormat.querySelector("select").addEventListener("change", (e) => {
    const chemin = saisieFichier.value;
    if (propose !== null && chemin === propose) {
      propose = proposer(e.target.value);
      saisieFichier.value = propose;
    } else if (EXTENSION.test(chemin)) saisieFichier.value = chemin.replace(EXTENSION, `.${e.target.value}`);
    else if (chemin !== "" && !/\.[^/.]+$/.test(chemin)) saisieFichier.value = `${chemin}.${e.target.value}`;
  });

  const aide = document.createElement("p");
  aide.className = "ya-aide-dialogue";
  aide.textContent = AIDE_DIALOGUE;
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: libelleBouton, variante: "principal" });
  const contenu = [...(alerte ? [message({ texte: alerte, variante: "alerte" })] : []), rangeeTitre, cCategories, series, cLegende, rangeeFichier];
  const d = dialogue({ titre, aide, contenu, actions: [annuler, ok], position: "reglages", focusInitial: cType.querySelector("select"), surAnnuler: () => !occupe && d.fermer() });
  d.element.classList.add("ya-reglages-graphique");
  annuler.addEventListener("click", () => d.fermer());
  majBornes();

  // L'erreur de « Fichier », sous le champ, avant son aide ; elle part, comme celle du pied, au premier changement d'un champ.
  let erreurFichier = false;
  const effacerErreurs = () => {
    d.definirResultat();
    if (!erreurFichier) return;
    erreurFichier = false;
    erreurChamp(cFichier, "");
  };
  d.element.addEventListener("input", effacerErreurs);
  d.element.addEventListener("change", effacerErreurs);
  // Entrée dans un champ de texte active le bouton principal.
  d.element.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target.matches("input[type=text]")) return;
    e.preventDefault();
    ok.click();
  });

  const lire = () => ({
    type: cType.querySelector("select").value,
    titre: cTitre.querySelector("input").value,
    categories: cCategories.querySelector("input").value,
    series: [...lignes.children].map((ligne) => {
      const cle = (c) => ligne.querySelector(`[data-cle=${c}]`)?.value;
      const source = cle("source");
      return { nom: cle("nom"), source, ...Object.fromEntries((source === "fonction" ? ["fonction", "de", "a"] : [source]).map((c) => [c, cle(c)])) };
    }),
    legende: cLegende.querySelector("input").checked,
    format: cFormat.querySelector("select").value,
    fichier: saisieFichier.value,
  });

  // En cours : champs en lecture seule (listes et case désactivées), actions désactivées.
  const verrouiller = (oui) => {
    occupe = oui;
    for (const s of d.element.querySelectorAll(".dialogue-contenu input[type=text]")) s.readOnly = oui;
    for (const s of d.element.querySelectorAll(".dialogue-contenu select, .dialogue-contenu input[type=checkbox]")) s.disabled = oui;
    majBornes();
    d.enCours(oui, libelleEnCours);
  };
  ok.addEventListener("click", async () => {
    if (occupe) return;
    effacerErreurs();
    verrouiller(true);
    let refus;
    try {
      refus = await soumettre(lire());
    } catch (e) {
      refus = { message: e.message || REPLI_ERREUR };
    }
    verrouiller(false);
    if (refus == null) return d.fermer({ rendreFocus: false });
    refus.message ||= REPLI_ERREUR;
    if (refus.champ === "fichier") {
      erreurFichier = true;
      erreurChamp(cFichier, refus.message);
      saisieFichier.focus();
    } else {
      d.definirResultat(message({ texte: refus.message, variante: "erreur" }));
      ok.focus();
    }
  });
  return d;
}
