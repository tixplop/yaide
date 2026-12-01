// Format `.jkbn` (REQ-210) : lecture, écriture et identifiants d'un kanban.
import { liste, ligne } from "./jdiag.js";

export const COULEURS = ["none", "blue", "green", "yellow", "orange", "red", "purple"];

export const COMPLEXITES = ["XS", "S", "M", "L", "XL", "XXL"];

const estObjet = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Date « AAAA-MM-JJ » qui existe au calendrier.
function dateValide(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}

// Colonne ou swimlane : `{ id, name }`, ou `null`.
function lireNomme(o) {
  if (!estObjet(o) || typeof o.id !== "string" || typeof o.name !== "string") return null;
  return { id: o.id, name: o.name };
}

function lireListe(brut) {
  const objets = [];
  for (const o of brut) {
    const v = lireNomme(o);
    if (!v) return null;
    objets.push(v);
  }
  return objets;
}

function lireCarte(o, avecLanes) {
  if (!estObjet(o) || typeof o.id !== "string" || typeof o.column !== "string" || typeof o.name !== "string") return null;
  if (o.description !== undefined && typeof o.description !== "string") return null;
  if (o.color !== undefined && !COULEURS.includes(o.color)) return null;
  if (o.complexity !== undefined && !COMPLEXITES.includes(o.complexity)) return null;
  if (o.due !== undefined && !dateValide(o.due)) return null;
  if (avecLanes !== (o.lane !== undefined)) return null;
  if (avecLanes && typeof o.lane !== "string") return null;
  if (o.number !== undefined && !(Number.isInteger(o.number) && o.number >= 1)) return null;
  return { id: o.id, ...(o.number !== undefined ? { number: o.number } : {}), column: o.column, ...(avecLanes ? { lane: o.lane } : {}), name: o.name, description: o.description ?? "", color: o.color ?? "none", ...(o.complexity !== undefined ? { complexity: o.complexity } : {}), ...(o.due !== undefined ? { due: o.due } : {}) };
}

const uniques = (objets) => new Set(objets.map((o) => o.id)).size === objets.length;

/** Texte d'un `.jkbn` → `{ numbering?, columns, lanes, cards }` (`lanes` vide : pas de swimlanes ; `numbering` absent si vide), ou `null` s'il n'est pas lisible. Un texte vide est un kanban vide. */
export function lireJkbn(texte) {
  if (texte.trim() === "") return { columns: [], lanes: [], cards: [] };
  let brut;
  try {
    brut = JSON.parse(texte);
  } catch {
    return null;
  }
  if (!estObjet(brut) || brut.version !== 1 || !Array.isArray(brut.columns) || !Array.isArray(brut.cards)) return null;
  if (brut.lanes !== undefined && !Array.isArray(brut.lanes)) return null;
  if (brut.numbering !== undefined && typeof brut.numbering !== "string") return null;
  const columns = lireListe(brut.columns);
  const lanes = lireListe(brut.lanes ?? []);
  if (!columns || !lanes) return null;
  const cards = [];
  for (const o of brut.cards) {
    const c = lireCarte(o, lanes.length > 0);
    if (!c) return null;
    cards.push(c);
  }
  if (!uniques([...columns, ...lanes, ...cards])) return null;
  const numeros = cards.filter((c) => c.number !== undefined).map((c) => c.number);
  if (new Set(numeros).size !== numeros.length) return null;
  const colonnes = new Set(columns.map((c) => c.id));
  const nages = new Set(lanes.map((l) => l.id));
  if (cards.some((c) => !colonnes.has(c.column) || (lanes.length > 0 && !nages.has(c.lane)))) return null;
  return { ...(brut.numbering ? { numbering: brut.numbering } : {}), columns, lanes, cards };
}

const ligneNommee = (o) => ligne(o, ["id", "name"]);

function ligneCarte(c) {
  const cles = ["id"];
  if (c.number !== undefined) cles.push("number");
  cles.push("column");
  if (c.lane !== undefined) cles.push("lane");
  cles.push("name");
  if (c.description) cles.push("description");
  if (c.color && c.color !== "none") cles.push("color");
  if (c.complexity) cles.push("complexity");
  if (c.due) cles.push("due");
  return ligne(c, cles);
}

/** Identifiant affiché d'une carte : `{n}` remplacé partout par le numéro, sinon le numéro ajouté à la fin ; `null` sans modèle (espaces retirés) ou sans numéro. */
export function identifiant(modele, numero) {
  const m = (modele ?? "").trim();
  if (m === "" || numero === undefined || numero === null) return null;
  return m.includes("{n}") ? m.replaceAll("{n}", String(numero)) : m + numero;
}

// Avec un modèle non vide, chaque carte sans numéro reçoit le plus grand numéro plus 1, dans l'ordre de `cards`.
export function numeroter(doc) {
  if ((doc.numbering ?? "").trim() === "") return doc.cards;
  let suivant = Math.max(0, ...doc.cards.map((c) => c.number ?? 0)) + 1;
  return doc.cards.map((c) => (c.number === undefined ? { ...c, number: suivant++ } : c));
}

/** Document → texte du fichier, toujours écrit de la même façon ; numérote les cartes si le kanban a un modèle. */
export function ecrireJkbn(doc) {
  const cartes = numeroter(doc);
  const parties = [liste("columns", doc.columns.map(ligneNommee))];
  if ((doc.lanes ?? []).length > 0) parties.push(liste("lanes", doc.lanes.map(ligneNommee)));
  parties.push(liste("cards", cartes.map(ligneCarte)));
  const modele = doc.numbering ? `  "numbering": ${JSON.stringify(doc.numbering)},\n` : "";
  return `{\n  "version": 1,\n${modele}${parties.join(",\n")}\n}\n`;
}

/** Plus petit `<prefixe><n>` (n ≥ 1) qui n'est pas pris : `col`, `lane` ou `card`. */
export function nouvelId(doc, prefixe) {
  if (!["col", "lane", "card"].includes(prefixe)) throw new Error("nouvelId : préfixe « col », « lane » ou « card » attendu");
  const pris = new Set([...doc.columns, ...(doc.lanes ?? []), ...doc.cards].map((o) => o.id));
  let n = 1;
  while (pris.has(prefixe + n)) n++;
  return prefixe + n;
}

/** Colonne « Colonne <n> » ajoutée à droite (n : le nombre de colonnes après l'ajout). */
export function ajouterColonne(doc) {
  const columns = [...doc.columns, { id: nouvelId(doc, "col"), name: `Colonne ${doc.columns.length + 1}` }];
  return { ...doc, columns };
}

/** Swimlane « Swimlane <n> » ajoutée en bas ; la première reçoit toutes les cartes, dans leur ordre. */
export function ajouterSwimlane(doc) {
  const lanes = doc.lanes ?? [];
  const id = nouvelId(doc, "lane");
  const cards = lanes.length === 0 ? doc.cards.map((c) => ({ ...c, lane: id })) : doc.cards;
  return { ...doc, lanes: [...lanes, { id, name: `Swimlane ${lanes.length + 1}` }], cards };
}

/** Nouveau nom d'une colonne ou d'une swimlane ; `Error` si l'id n'existe pas. */
export function renommer(doc, id, nom) {
  const colonne = doc.columns.some((c) => c.id === id);
  if (!colonne && !(doc.lanes ?? []).some((l) => l.id === id)) throw new Error(`renommer : « ${id} » n'est ni une colonne ni une swimlane`);
  const nommer = (o) => (o.id === id ? { ...o, name: nom } : o);
  return colonne ? { ...doc, columns: doc.columns.map(nommer) } : { ...doc, lanes: doc.lanes.map(nommer) };
}

/** Colonne retirée, avec ses cartes. */
export function supprimerColonne(doc, id) {
  if (!doc.columns.some((c) => c.id === id)) throw new Error(`supprimerColonne : colonne « ${id} » inconnue`);
  return { ...doc, columns: doc.columns.filter((c) => c.id !== id), cards: doc.cards.filter((c) => c.column !== id) };
}

/** Swimlane retirée, avec ses cartes ; la dernière part seule : les cartes restent, sans `lane`. */
export function supprimerSwimlane(doc, id) {
  const lanes = doc.lanes ?? [];
  if (!lanes.some((l) => l.id === id)) throw new Error(`supprimerSwimlane : swimlane « ${id} » inconnue`);
  if (lanes.length === 1) return { ...doc, lanes: [], cards: doc.cards.map((c) => {
    const sans = { ...c };
    delete sans.lane;
    return sans;
  }) };
  return { ...doc, lanes: lanes.filter((l) => l.id !== id), cards: doc.cards.filter((c) => c.lane !== id) };
}

/** Carte `card<n>` ajoutée à la fin de `cards` (REQ-213) ; `lane` seulement s'il y a des swimlanes. `Error` si la case n'existe pas. */
export function ajouterCarte(doc, { column, lane, name, description = "", color = "none", complexity, due }) {
  verifierCase(doc, column, lane, "ajouterCarte");
  const carte = carteDans(doc, { id: nouvelId(doc, "card"), name, description, color, complexity, due }, column, lane);
  return { ...doc, cards: [...doc.cards, carte] };
}

/** Nom, description, couleur, et complexité et échéance si données (vides : clé retirée) ; le reste inchangé. `Error` si l'id n'existe pas. */
export function changerCarte(doc, id, valeurs) {
  if (!doc.cards.some((c) => c.id === id)) throw new Error(`changerCarte : carte « ${id} » inconnue`);
  const { name, description, color } = valeurs;
  const change = (c) => {
    const { complexity, due, ...base } = { ...c, name, description, color };
    const cx = "complexity" in valeurs ? valeurs.complexity : complexity;
    const du = "due" in valeurs ? valeurs.due : due;
    return { ...base, ...(cx ? { complexity: cx } : {}), ...(du ? { due: du } : {}) };
  };
  return { ...doc, cards: doc.cards.map((c) => (c.id === id ? change(c) : c)) };
}

/** Carte retirée ; `Error` si l'id n'existe pas. */
export function supprimerCarte(doc, id) {
  if (!doc.cards.some((c) => c.id === id)) throw new Error(`supprimerCarte : carte « ${id} » inconnue`);
  return { ...doc, cards: doc.cards.filter((c) => c.id !== id) };
}

/**
 * Carte déplacée dans la case `{ column, lane }`, juste avant la carte `avant` (de cette case), sinon en fin de liste.
 * Rend `doc` lui-même si la carte reste à sa place.
 */
export function deplacerCarte(doc, id, { column, lane, avant = null }) {
  const carte = doc.cards.find((c) => c.id === id);
  if (!carte) throw new Error(`deplacerCarte : carte « ${id} » inconnue`);
  verifierCase(doc, column, lane, "deplacerCarte");
  if (avant !== null && !doc.cards.some((c) => c.id === avant && c.column === column && c.lane === lane)) throw new Error(`deplacerCarte : « ${avant} » n'est pas une carte de la case`);
  if (avant === id) return doc;
  const deplacee = carteDans(doc, carte, column, lane);
  const autres = doc.cards.filter((c) => c.id !== id);
  const place = avant === null ? autres.length : autres.findIndex((c) => c.id === avant);
  const cards = [...autres.slice(0, place), deplacee, ...autres.slice(place)];
  const dansCase = (liste) => liste.filter((c) => c.column === column && c.lane === deplacee.lane).map((c) => c.id).join();
  const identique = carte.column === column && carte.lane === deplacee.lane && dansCase(cards) === dansCase(doc.cards);
  return identique ? doc : { ...doc, cards };
}

// Carte dans la case `{ column, lane }` : `lane` seulement s'il y a des swimlanes.
function carteDans(doc, { id, number, name, description, color, complexity, due }, column, lane) {
  return { id, ...(number !== undefined ? { number } : {}), column, ...((doc.lanes ?? []).length > 0 ? { lane } : {}), name, description, color, ...(complexity ? { complexity } : {}), ...(due ? { due } : {}) };
}

function verifierCase(doc, column, lane, nom) {
  if (!doc.columns.some((c) => c.id === column)) throw new Error(`${nom} : colonne « ${column} » inconnue`);
  const lanes = doc.lanes ?? [];
  if (lanes.length > 0 && !lanes.some((l) => l.id === lane)) throw new Error(`${nom} : swimlane « ${lane} » inconnue`);
}

/** `"2026-03-12"` → `"12/03/2026"`, écrit depuis les trois parties du texte (jamais par un `Date` : pas de décalage de fuseau). */
export function formaterEcheance(due) {
  const [a, m, j] = due.split("-");
  return `${j}/${m}/${a}`;
}
