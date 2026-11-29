// Format `.jkbn` (REQ-210) : lecture, écriture et identifiants d'un kanban.
import { liste, ligne } from "./jdiag.js";

export const COULEURS = ["none", "blue", "green", "yellow", "orange", "red", "purple"];

const estObjet = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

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
  if (avecLanes !== (o.lane !== undefined)) return null;
  if (avecLanes && typeof o.lane !== "string") return null;
  return { id: o.id, column: o.column, ...(avecLanes ? { lane: o.lane } : {}), name: o.name, description: o.description ?? "", color: o.color ?? "none" };
}

const uniques = (objets) => new Set(objets.map((o) => o.id)).size === objets.length;

/** Texte d'un `.jkbn` → `{ columns, lanes, cards }` (`lanes` vide : pas de swimlanes), ou `null` s'il n'est pas lisible. Un texte vide est un kanban vide. */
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
  const colonnes = new Set(columns.map((c) => c.id));
  const nages = new Set(lanes.map((l) => l.id));
  if (cards.some((c) => !colonnes.has(c.column) || (lanes.length > 0 && !nages.has(c.lane)))) return null;
  return { columns, lanes, cards };
}

const ligneNommee = (o) => ligne(o, ["id", "name"]);

function ligneCarte(c) {
  const cles = ["id", "column"];
  if (c.lane !== undefined) cles.push("lane");
  cles.push("name");
  if (c.description) cles.push("description");
  if (c.color && c.color !== "none") cles.push("color");
  return ligne(c, cles);
}

/** Document → texte du fichier, toujours écrit de la même façon. */
export function ecrireJkbn(doc) {
  const parties = [liste("columns", doc.columns.map(ligneNommee))];
  if ((doc.lanes ?? []).length > 0) parties.push(liste("lanes", doc.lanes.map(ligneNommee)));
  parties.push(liste("cards", doc.cards.map(ligneCarte)));
  return `{\n  "version": 1,\n${parties.join(",\n")}\n}\n`;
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
