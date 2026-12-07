import { lireFichier } from "./api.js";
import { lireReglages } from "./lecture-reglages.js";
import { journaliser } from "./journal.js";

const CHEMIN = ".yaide/interface.json";
const REPLIS = ["panneau", "agent", "shells"];
const FONCTIONS = ["recherche", "git", "shells", "agents", "claude"];
const ILLISIBLE = { illisible: true };
export const COULEUR = /^#[0-9a-f]{6}$/i;
let avertie = false; // l'avertissement de couleur n'est écrit qu'une fois par chargement de la page

function objet(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function booleens(v, cles) {
  if (!objet(v)) return null;
  for (const [cle, valeur] of Object.entries(v)) if (!cles.includes(cle) || typeof valeur !== "boolean") return null;
  return v;
}

/** Rend `{ replis, fonctions, couleur?, mcpYaide? }` (`mcpYaide` : booléen présent, rendu tel quel ; autre valeur : illisible) (`couleur` : `#rrggbb` en minuscules ; autre valeur : absente et `couleurInvalide: true` ; replis : les seules clés présentes ; fonctions : complété à `true`) ou `{ illisible: true }`. */
export function analyser(texte) {
  let brut;
  try {
    brut = JSON.parse(texte);
  } catch {
    return ILLISIBLE;
  }
  if (!objet(brut) || Object.keys(brut).some((k) => k !== "replis" && k !== "fonctions" && k !== "couleur" && k !== "mcpYaide")) return ILLISIBLE;
  const replis = brut.replis === undefined ? {} : booleens(brut.replis, REPLIS);
  const donnees = brut.fonctions === undefined ? {} : booleens(brut.fonctions, FONCTIONS);
  if (!replis || !donnees) return ILLISIBLE;
  const fonctions = Object.fromEntries(FONCTIONS.map((f) => [f, donnees[f] ?? true]));
  const sortie = { replis: { ...replis }, fonctions };
  if (brut.mcpYaide !== undefined) {
    if (typeof brut.mcpYaide !== "boolean") return ILLISIBLE;
    sortie.mcpYaide = brut.mcpYaide;
  }
  if (brut.couleur === undefined) return sortie;
  if (typeof brut.couleur === "string" && COULEUR.test(brut.couleur)) return { ...sortie, couleur: brut.couleur.toLowerCase() };
  return { ...sortie, couleurInvalide: true };
}

/** Lit `.yaide/interface.json`. Absent ou illisible pour le réseau : réglages vides, sans message. N'écrit jamais. */
export async function charger() {
  const lecture = await lireFichier(CHEMIN);
  if (typeof lecture.contenu !== "string") return vide();
  const reglages = analyser(lecture.contenu);
  if (reglages.couleurInvalide && !avertie) {
    avertie = true;
    journaliser({ severite: "avertissement", message: ".yaide/interface.json : couleur ignorée, format attendu #rrggbb." });
  }
  return reglages;
}

function vide() {
  return analyser("{}");
}

/** Texte du fichier : seules les fonctions à `false` et les replis présents, puis la couleur en minuscules si elle n'est pas vide, puis `"mcpYaide": true` s'il est vrai ; une partie vide est omise. */
export function serialiser({ replis, fonctions, couleur, mcpYaide }) {
  const sortie = {};
  const r = Object.fromEntries(REPLIS.filter((c) => typeof replis?.[c] === "boolean").map((c) => [c, replis[c]]));
  const f = Object.fromEntries(FONCTIONS.filter((c) => fonctions?.[c] === false).map((c) => [c, false]));
  if (Object.keys(r).length) sortie.replis = r;
  if (Object.keys(f).length) sortie.fonctions = f;
  if (couleur) sortie.couleur = couleur.toLowerCase();
  if (mcpYaide === true) sortie.mcpYaide = true;
  return JSON.stringify(sortie, null, 2) + "\n";
}

/**
 * Relit le fichier pour le dialogue : `{ replis, fonctions }` (absent : réglages vides),
 * `{ illisible: true }`, `{ coupure: true }` ou `{ raison }` (autre erreur, message du serveur).
 */
export function lire() {
  return lireReglages(CHEMIN, analyser, vide);
}
