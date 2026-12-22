import { feuilles, valider } from "./disposition.js";
import { ecrire, lire } from "./stockage.js";
import { EXTENSIONS_IMAGE } from "./images-md.js";

const CLE = "onglets";

export const nomDe = (chemin) => chemin.split("/").pop();
const dossierDe = (chemin) => chemin.split("/").slice(0, -1).join("/");

/** Vrai si `chemin` est une image que le navigateur affiche (REQ-120), par son extension, sans tenir compte de la casse. `.svg` est un texte. */
export const estImage = (chemin) => new RegExp(`\\.(${EXTENSIONS_IMAGE})$`, "i").test(chemin);

/** Vrai si `chemin` est un whiteboard (REQ-128), par son extension `.jdiag`, sans tenir compte de la casse. */
export const estWhiteboard = (chemin) => /\.jdiag$/i.test(chemin);

/** Refus d'ouvrir un fichier trop gros (REQ-008) : `nom` tel qu'il est montré. */
export const refusTropGros = (nom) => `${nom} dépasse ${estWhiteboard(nom) ? 20 : 5} Mo. Yaide ne l'ouvre pas.`;

/** Vrai si `chemin` est un kanban (REQ-210), par son extension `.jkbn`, sans tenir compte de la casse. */
export const estKanban = (chemin) => /\.jkbn$/i.test(chemin);

/** Vrai si `chemin` est un classeur (REQ-262), par son extension `.xlsx` ou `.ods`, sans tenir compte de la casse. `.xls`, `.xlsb` et `.xlsm` ne sont pas pris en charge. */
export const estClasseur = (chemin) => /\.(xlsx|ods)$/i.test(chemin);

/** Chemin du fichier d'un workflow (REQ-191), qui sert d'identifiant à son onglet ; il ne se lit ni ne s'écrit par la route des fichiers. */
export const cheminWorkflow = (fichier) => `.yaide/workflows/${fichier}.json`;

/** Vrai si `chemin` est `base` ou se trouve dessous. */
export const estSous = (chemin, base) => chemin === base || chemin.startsWith(`${base}/`);

/** Chemin d'un onglet après le renommage de `de` en `vers`. */
export function suivreRenommage(chemin, de, vers) {
  return estSous(chemin, de) ? vers + chemin.slice(de.length) : chemin;
}

/** `{ libelle, detail }` de chaque chemin : le nom, et le dossier parent si un autre onglet porte le même nom ; le `MEMOIRE.md` d'un agent montre toujours le dossier de l'agent (REQ-205). */
export function libelles(chemins) {
  const vus = new Map();
  for (const c of chemins) vus.set(nomDe(c), (vus.get(nomDe(c)) ?? 0) + 1);
  return chemins.map((c) => {
    const parent = dossierDe(c);
    const agent = /^\.yaide\/agents\/([^/]+)\/MEMOIRE\.md$/.exec(c);
    if (agent) return { libelle: "MEMOIRE.md", detail: agent[1] };
    return { libelle: nomDe(c), detail: vus.get(nomDe(c)) > 1 && parent ? parent : undefined };
  });
}

/** Plus petit numéro (à partir de 1) qui n'est pas dans `numeros`. */
export function plusPetitNumeroLibre(numeros) {
  let n = 1;
  while (numeros.includes(n)) n++;
  return n;
}

/** Onglet actif après la fermeture de `ferme` : celui de droite, sinon celui de gauche. */
export function apresFermeture(ids, ferme) {
  const i = ids.indexOf(ferme);
  const reste = ids.filter((x) => x !== ferme);
  return reste[Math.min(i, reste.length - 1)] ?? null;
}

/**
 * Garde la liste `[{ chemin, groupe, apercu, hybride, texte? }]`, l'onglet actif du groupe courant et la disposition
 * `{ arbre, courant }` (feuilles `{ id, actif }`) dans le navigateur.
 */
export const garder = (liste, actif, disposition) => ecrire(CLE, { liste, actif, disposition });

/** Disposition d'un seul groupe : celle des gardes sans disposition, ou dont la disposition est abîmée. */
const unGroupe = (actif) => ({ arbre: { id: "g1", actif }, courant: "g1" });

/** Liste gardée : `{ liste, actif, disposition }`, vide s'il n'y a rien ; `disposition` est toujours valide. */
export async function retrouver() {
  const v = await lire(CLE);
  if (!Array.isArray(v?.liste)) return { liste: [], actif: null, disposition: unGroupe(null) };
  const actif = v.actif ?? null;
  const d = v.disposition;
  if (!valider(d?.arbre)) return { liste: v.liste, actif, disposition: unGroupe(actif) };
  const courant = feuilles(d.arbre).some((f) => f.id === d.courant) ? d.courant : feuilles(d.arbre)[0].id;
  return { liste: v.liste, actif, disposition: { arbre: d.arbre, courant } };
}

// Ajoute `extension` (`.jdiag`, `.jkbn`) au chemin si elle manque (casse ignorée).
export function avecExtension(chemin, extension) {
  return chemin.toLowerCase().endsWith(extension) ? chemin : chemin + extension;
}
