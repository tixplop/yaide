// Logique de la page des graphiques (REQ-273, REQ-274), sans DOM : remplissage du dialogue, plages écrites comme des balises (REQ-266),
// nom du fichier proposé, réglages du serveur (`chart_write`) ↔ valeurs du dialogue (ui/dialogue-graphique.js).
import { lireBalise } from "./classeur-balise.js";
import { reference } from "./ui/classeur-grille.js";

const NOMBRE = /^-?\d+(?:[.,]\d+)?$/;

const estNombre = (v) => typeof v === "number" || (typeof v === "string" && NOMBRE.test(v.trim()));
const estTexte = (v) => typeof v === "string" && v.trim() !== "" && !estNombre(v);
const estVide = (v) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** Plage écrite comme une balise : `ventes.ods:Feuil1:B2:B4`, ou `ventes.csv:B2:B4` sans feuille. */
export function ecrirePlage(fichier, feuille, colonne1, ligne1, colonne2, ligne2) {
  return [fichier, ...(feuille ? [feuille] : []), reference(ligne1, colonne1), reference(ligne2, colonne2)].join(":");
}

/** Texte d'une plage → source `file` du serveur : `{ file, sheet?, range? }` ; un texte qui n'est pas une plage garde `file` tel quel (le serveur le refuse). */
export function lirePlage(texte) {
  return sourceDeBalise(lireBalise(texte.trim(), true), texte.trim());
}

function sourceDeBalise(b, texte) {
  if (!b) return { file: texte };
  const { fichier, feuille, debut, fin } = b;
  const range = debut && (fin ? `${reference(debut.ligne, debut.colonne)}:${reference(fin.ligne, fin.colonne)}` : reference(debut.ligne, debut.colonne));
  return { file: fichier, ...(feuille && { sheet: feuille }), ...(range && { range }) };
}

/** Plage ou texte de plage d'une source `file`. */
function texteSource({ file, sheet, range }) {
  return [file, sheet, range].filter(Boolean).join(":");
}

/** « 10; 20; 15 » → `[10, 20, 15]` (les éléments qui ne sont pas des nombres restent du texte). */
export function lireValeurs(texte) {
  return texte
    .split(";")
    .map((t) => t.trim())
    .filter((t) => t !== "")
    .map((t) => (NOMBRE.test(t) ? Number(t.replace(",", ".")) : t));
}

const ecrireValeurs = (valeurs) => valeurs.join("; ");

/** Plus petit rectangle des cellules renseignées de `cellule(ligne, colonne)` (de 1 à `lignes` et `colonnes`), `null` si aucune. */
export function rectangleRenseigne(cellule, lignes, colonnes) {
  let r = null;
  for (let l = 1; l <= lignes; l++) {
    for (let c = 1; c <= colonnes; c++) {
      if (estVide(cellule(l, c))) continue;
      r = r ? { ligne1: Math.min(r.ligne1, l), colonne1: Math.min(r.colonne1, c), ligne2: Math.max(r.ligne2, l), colonne2: Math.max(r.colonne2, c) } : { ligne1: l, colonne1: c, ligne2: l, colonne2: c };
    }
  }
  return r;
}

/** `<nom>-graphique.<format>` à côté de la source, puis `-2`, `-3`… tant que le chemin est dans `fichiers`. */
export function nomPropose(source, format, fichiers) {
  const dossier = source.slice(0, source.lastIndexOf("/") + 1);
  const nom = source.slice(dossier.length).replace(/\.[^.]*$/, "");
  const pris = new Set(fichiers);
  for (let n = 1; ; n++) {
    const chemin = `${dossier}${nom}-graphique${n > 1 ? `-${n}` : ""}.${format}`;
    if (!pris.has(chemin)) return chemin;
  }
}

/**
 * Valeurs du dialogue « Créer un graphique » d'après une plage : `fichier` et `feuille` (`null` pour un `.csv`), `plage` `{ ligne1, colonne1, ligne2, colonne2 }`,
 * `cellule(ligne, colonne)` (valeur de la cellule), `fichiers` (chemins connus de la page, pour le nom proposé).
 * Première colonne : catégories, les autres : séries ; une seule colonne : une série sans catégories. Une première ligne qui a du texte
 * dans les colonnes des séries donne leurs noms, les données commencent à la ligne suivante.
 */
export function remplissage({ fichier, feuille, plage, cellule, fichiers = [] }) {
  const { ligne1, colonne1, ligne2, colonne2 } = plage;
  const seule = colonne1 === colonne2;
  const premiere = seule ? colonne1 : colonne1 + 1;
  const colonnesSeries = [];
  for (let c = premiere; c <= colonne2; c++) colonnesSeries.push(c);
  const entete = ligne2 > ligne1 && colonnesSeries.some((c) => estTexte(cellule(ligne1, c)));
  const debut = entete ? ligne1 + 1 : ligne1;
  const colonneDe = (c) => ecrirePlage(fichier, feuille, c, debut, c, ligne2);
  return {
    type: "bar",
    categories: seule ? "" : colonneDe(colonne1),
    series: colonnesSeries.map((c) => {
      const nom = entete ? String(cellule(ligne1, c) ?? "").trim() : "";
      return { ...(nom && { nom }), source: "plage", plage: colonneDe(c) };
    }),
    legende: true,
    format: "svg",
    fichier: nomPropose(fichier, "svg", fichiers),
  };
}

const formatDuChemin = (chemin) => (/\.png$/i.test(chemin) ? "png" : "svg");

function serieVersDialogue({ name, ...source }) {
  const nom = name ?? "";
  if ("function" in source) return { nom, source: "fonction", fonction: source.function, de: String(source.from), a: String(source.to) };
  if ("values" in source) return { nom, source: "valeurs", valeurs: ecrireValeurs(source.values) };
  return { nom, source: "plage", plage: texteSource(source) };
}

/** Réglages gardés dans l'image (`chart_read`) → valeurs du dialogue ; `chemin` : celui de l'image. */
export function versDialogue(parametres, chemin) {
  const { categories } = parametres;
  return {
    type: parametres.type,
    titre: parametres.title ?? "",
    categories: !categories ? "" : Array.isArray(categories) ? ecrireValeurs(categories) : texteSource(categories),
    series: parametres.series.map(serieVersDialogue),
    legende: parametres.legend !== false,
    format: formatDuChemin(chemin),
    fichier: chemin,
  };
}

const nombre = (texte) => {
  const n = Number.parseFloat(texte.trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

function serieVersParametres({ nom, source, plage, valeurs, fonction, de, a }) {
  const base = nom?.trim() ? { name: nom.trim() } : {};
  if (source === "fonction") return { ...base, function: fonction.trim(), from: nombre(de), to: nombre(a) };
  if (source === "valeurs") return { ...base, values: lireValeurs(valeurs) };
  return { ...base, ...lirePlage(plage) };
}

// Catégories : une plage si le texte se lit comme une balise, sinon des valeurs.
function categoriesDe(texte) {
  const balise = lireBalise(texte, true);
  return balise ? sourceDeBalise(balise, texte) : lireValeurs(texte);
}

/** Valeurs du dialogue → réglages du serveur ; `anciens` : réglages d'une image modifiée, dont `x_label` et `y_label` (sans champ au dialogue) restent tels quels. */
export function versParametres(v, anciens = {}) {
  const texte = v.categories.trim();
  const categories = texte === "" ? undefined : categoriesDe(texte);
  return {
    type: v.type,
    ...(v.titre.trim() && { title: v.titre.trim() }),
    ...(anciens.x_label !== undefined && { x_label: anciens.x_label }),
    ...(anciens.y_label !== undefined && { y_label: anciens.y_label }),
    legend: v.legende,
    ...(categories && { categories }),
    series: v.series.map(serieVersParametres),
  };
}
