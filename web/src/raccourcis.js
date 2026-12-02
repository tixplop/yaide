// Source unique des raccourcis de la page (REQ-234, REQ-235) : les 21 commandes de l'éditeur de code, leur défaut, `raccourcis.json` de l'utilisateur.
// Notation CodeMirror (`Ctrl-Shift-r`, `Mod-f`, `F2`) ; `null` : aucun raccourci.
import { keymap as cmKeymap, ViewPlugin } from "@codemirror/view";
import { Compartment } from "@codemirror/state";
import { ecrireRaccourcis, lireRaccourcis } from "./api.js";
import { estMac } from "./references.js";
import { texteCombinaison } from "./ui/champ-raccourci.js";

export const COMMANDES = [
  { id: "enregistrer", nom: "Enregistrer", defaut: "Mod-s" },
  { id: "rechercher", nom: "Rechercher dans le fichier", defaut: "Mod-f" },
  { id: "remplacer", nom: "Remplacer dans le fichier", defaut: "Ctrl-h" },
  { id: "occurrence-suivante", nom: "Occurrence suivante", defaut: "F3" },
  { id: "occurrence-precedente", nom: "Occurrence précédente", defaut: "Shift-F3" },
  { id: "completion", nom: "Complétion", defaut: "Ctrl-Space" },
  { id: "aide-signature", nom: "Aide à la signature", defaut: "Ctrl-Shift-Space" },
  { id: "definition", nom: "Aller à la définition", defaut: "F12" },
  { id: "implementation", nom: "Aller à l'implémentation", defaut: "Ctrl-F12" },
  { id: "type", nom: "Aller au type", defaut: null },
  { id: "references", nom: "Trouver toutes les références", defaut: "Shift-F12" },
  { id: "symboles-fichier", nom: "Symboles du fichier", defaut: "Ctrl-Shift-o" },
  { id: "symboles-projet", nom: "Symboles du projet", defaut: "Ctrl-t" },
  { id: "renommer", nom: "Renommer le symbole", defaut: "F2" },
  { id: "actions-code", nom: "Actions de code", defaut: "Ctrl-." },
  { id: "organiser-imports", nom: "Organiser les imports", defaut: "Shift-Alt-o" },
  { id: "formater-document", nom: "Formater le document", defaut: "Shift-Alt-f" },
  { id: "formater-selection", nom: "Formater la sélection", defaut: null },
  { id: "gras", nom: "Gras", defaut: "Mod-b" },
  { id: "italique", nom: "Italique", defaut: "Mod-i" },
  { id: "souligne", nom: "Souligné", defaut: "Mod-u" },
];

// Raccourcis fixes de Yaide (REQ-234) et raccourcis que le navigateur garde dans un onglet ordinaire.
const FIXES = ["Ctrl-p", "Ctrl-Shift-f", "Alt-F10", "Mod-z", "Mod-y", "Mod-Shift-z", "Mod-a", "Mod-c", "Mod-x", "Mod-v"];
const NAVIGATEUR = ["Ctrl-n", "Ctrl-t", "Ctrl-w", "Ctrl-Tab", "Ctrl-Shift-n", "Ctrl-Shift-t", "Ctrl-Shift-w", "Ctrl-Shift-Tab"];
const NAVIGATEUR_MAC = ["Meta-n", "Meta-t", "Meta-w", "Meta-q"];

/** `Mod-Shift-r` → `{ ctrl, shift, alt, meta, touche }` (Mod : Cmd sur macOS, Ctrl ailleurs). */
function analyser(texte) {
  const c = { ctrl: false, shift: false, alt: false, meta: false };
  let reste = texte;
  for (let m; (m = /^(Ctrl|Shift|Alt|Meta|Cmd|Mod)-(?=.)/.exec(reste)); reste = reste.slice(m[0].length)) {
    const nom = m[1] === "Mod" ? (estMac() ? "meta" : "ctrl") : m[1] === "Cmd" ? "meta" : m[1].toLowerCase();
    c[nom] = true;
  }
  return { ...c, touche: reste.length === 1 ? reste.toLowerCase() : reste };
}

/** Forme unique d'une notation : modificateurs dans l'ordre Ctrl, Shift, Alt, Meta, `Mod` résolu. */
function canonique(texte) {
  const c = analyser(texte);
  return [c.ctrl && "Ctrl", c.shift && "Shift", c.alt && "Alt", c.meta && "Meta", c.touche].filter(Boolean).join("-");
}

const parId = (id) => {
  const c = COMMANDES.find((x) => x.id === id);
  if (!c) throw new Error(`raccourcis : commande inconnue « ${id} »`);
  return c;
};

let enregistres = {};
const abonnes = new Set();
const prevenir = () => abonnes.forEach((f) => f());

/** Le raccourci actuel de la commande (notation CodeMirror), ou null. */
export function toucheDe(id) {
  const c = parId(id);
  return Object.hasOwn(enregistres, id) ? enregistres[id] : c.defaut;
}

/** « Ctrl+Maj+R » ; « Cmd » là où `Mod` remplace Ctrl sur macOS ; « Aucun » sans raccourci. */
export function afficher(touche) {
  if (touche === null || touche === undefined) return "Aucun";
  const c = analyser(touche);
  return texteCombinaison({ key: c.touche === "Space" ? " " : c.touche, ctrlKey: c.ctrl, shiftKey: c.shift, altKey: c.alt, metaKey: c.meta });
}

/** La notation de la combinaison d'un `keydown`, ou null pour un modificateur seul. */
export function depuisEvenement(e) {
  if (texteCombinaison(e) === null) return null;
  const code = /^(?:Key|Digit)(.)$/.exec(e.code ?? "");
  const touche = /^[a-zA-Z0-9]$/.test(e.key) ? e.key.toLowerCase() : code ? code[1].toLowerCase() : e.key === " " ? "Space" : e.key;
  return [e.ctrlKey && "Ctrl", e.shiftKey && "Shift", e.altKey && "Alt", e.metaKey && "Meta", touche].filter(Boolean).join("-");
}

/** Vrai si l'événement est le raccourci actuel de la commande. */
export function correspond(e, id) {
  const t = toucheDe(id);
  const combinaison = depuisEvenement(e);
  return t !== null && combinaison !== null && canonique(t) === canonique(combinaison);
}

/** Valeur de `aria-keyshortcuts` (« Control+Alt+G »), ou null sans raccourci. */
export function ariaKeyshortcuts(id) {
  const t = toucheDe(id);
  if (t === null) return null;
  const c = analyser(t);
  return [c.ctrl && "Control", c.shift && "Shift", c.alt && "Alt", c.meta && "Meta", c.touche.length === 1 ? c.touche.toUpperCase() : c.touche === "Space" ? "Space" : c.touche].filter(Boolean).join("+");
}

const liaisonsDe = (liaisons) =>
  Object.entries(liaisons).flatMap(([id, run]) => {
    const key = toucheDe(id);
    return key === null ? [] : [{ key, run, preventDefault: true }];
  });

const registre = new Set();

/**
 * Extension CodeMirror : `liaisons` = `{ commande: run }`. Les touches suivent `raccourcis.json` ; chaque changement reconfigure le compartiment de tous les éditeurs ouverts.
 */
export function keymap(liaisons) {
  // Les touches sont lues à la création de l'état de chaque éditeur : une extension construite à l'import ne les fige pas.
  const dynamique = () => cmKeymap.computeN([], () => [liaisonsDe(liaisons)]);
  const compartiment = new Compartment();
  const suivi = ViewPlugin.define((vue) => {
    const entree = { vue, compartiment, liaisons };
    registre.add(entree);
    return { destroy: () => registre.delete(entree) };
  });
  return [compartiment.of(dynamique()), suivi];
}

abonner(() => {
  for (const { vue, compartiment, liaisons } of registre) vue.dispatch({ effects: compartiment.reconfigure(cmKeymap.of(liaisonsDe(liaisons))) });
});

/** Prévient `f` à chaque changement de raccourci ; rend la fonction qui se désabonne. */
export function abonner(f) {
  abonnes.add(f);
  return () => abonnes.delete(f);
}

/** Relit `raccourcis.json` ; sans réponse ou refus, garde l'état présent. Rend vrai si lu. */
export async function charger() {
  const r = await lireRaccourcis();
  if (!r.raccourcis) return false;
  enregistres = r.raccourcis;
  prevenir();
  return true;
}

/** Écrit `suivant` ; l'état ne change qu'à la réponse du serveur. */
async function enregistrer(suivant) {
  const r = await ecrireRaccourcis(suivant);
  if (!r.raccourcis) return r;
  enregistres = r.raccourcis;
  prevenir();
  return {};
}

/** Ce qui diffère du défaut seulement ; les autres commandes qui avaient `touche` la perdent. Rend `{ perdus: [id] }`, `{ coupure: true }` ou `{ erreur }`. */
export async function regler(id, touche) {
  const commande = parId(id);
  const suivant = { ...enregistres };
  const perdus = [];
  const garder = (c, valeur) => {
    if (valeur === c.defaut) delete suivant[c.id];
    else suivant[c.id] = valeur;
  };
  if (touche !== null) {
    for (const autre of COMMANDES) {
      const t = autre.id === id ? null : toucheDe(autre.id);
      if (t !== null && canonique(t) === canonique(touche)) {
        garder(autre, null);
        perdus.push(autre.id);
      }
    }
  }
  garder(commande, touche);
  const r = await enregistrer(suivant);
  return r.coupure || r.erreur ? r : { perdus };
}

/** Rend le défaut de la commande ; une autre qui l'avait le perd (voir `regler`). */
export const retablir = (id) => regler(id, parId(id).defaut);

/**
 * Contrôle d'une combinaison tapée pour la commande `id` : `{ etat, message, accepte, autre? }`.
 * `etat` : « neutre », « conflit » (avertissement : Entrée l'enregistre) ou « refus » (Entrée ne fait rien).
 */
export function verifier(id, touche) {
  const t = afficher(touche);
  const c = analyser(touche);
  if (!c.ctrl && !c.alt && !c.meta && !/^F(?:[1-9]|1[0-2])$/.test(c.touche)) return { etat: "refus", message: "Ajoutez Ctrl, Alt ou une touche F1 à F12.", accepte: false };
  const canon = canonique(touche);
  if (FIXES.some((f) => canonique(f) === canon)) return { etat: "refus", message: `${t} est déjà pris par Yaide et ne se change pas.`, accepte: false };
  const autre = COMMANDES.find((x) => x.id !== id && toucheDe(x.id) !== null && canonique(toucheDe(x.id)) === canon);
  if (autre) return { etat: "conflit", message: `${t} est déjà le raccourci de « ${autre.nom} ». Entrée le lui prend.`, accepte: true, autre: autre.id };
  if ([...NAVIGATEUR, ...(estMac() ? NAVIGATEUR_MAC : [])].some((n) => canonique(n) === canon))
    return { etat: "conflit", message: `Le navigateur garde ${t} dans un onglet ordinaire : il n'arrive à Yaide que dans une fenêtre d'application.`, accepte: true };
  return { etat: "neutre", message: "Tapez le raccourci, puis Entrée.", accepte: true };
}
