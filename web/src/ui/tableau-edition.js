import { idLibre } from "../jdiag.js";
import { connecteurProche, connecteursAffiches } from "./tableau-calculs.js";
// Calculs purs sur le document d'un whiteboard (C-018) : plan des objets.

// Passe les objets de `ids` au-dessus (« premier ») ou au-dessous (« arriere ») de tous les objets de leur sorte.
// L'ordre relatif des objets déplacés est gardé ; si rien ne bouge, c'est le même document qui est rendu.
export function auPlan(doc, ids, sens) {
  if (sens !== "premier" && sens !== "arriere") throw new Error("auPlan : « premier » ou « arriere » attendu");
  let change = false;
  const liste = (objets) => {
    const deplaces = objets.filter((o) => ids.includes(o.id));
    const autres = objets.filter((o) => !ids.includes(o.id));
    const nouvelle = sens === "premier" ? [...autres, ...deplaces] : [...deplaces, ...autres];
    if (nouvelle.some((o, i) => o !== objets[i])) change = true;
    return nouvelle;
  };
  const boxes = liste(doc.boxes);
  const links = liste(doc.links);
  const arrows = doc.arrows ? liste(doc.arrows) : undefined;
  if (!change) return doc;
  return { ...doc, boxes, links, ...(arrows ? { arrows } : {}) };
}

// Ce que Ctrl+C garde : les boîtes et flèches libres de `ids`, et les liens dont les deux boîtes sont dans `ids`.
// Rien de tel (par exemple un lien seul) : `null`.
export function copier(doc, ids) {
  const boxes = doc.boxes.filter((b) => ids.includes(b.id));
  const arrows = (doc.arrows ?? []).filter((f) => ids.includes(f.id));
  if (boxes.length === 0 && arrows.length === 0) return null;
  const links = doc.links.filter((l) => ids.includes(l.from) && ids.includes(l.to) && boxes.some((b) => b.id === l.from) && boxes.some((b) => b.id === l.to));
  return structuredClone({ boxes, links, arrows });
}

// Ajoute la copie au document, décalée de 20 × n px, au premier plan, avec de nouveaux `id`.
// Rend le document et les `id` collés.
export function coller(doc, copie, n) {
  const d = 20 * n;
  let courant = { ...doc, boxes: [...doc.boxes], links: [...doc.links], arrows: [...(doc.arrows ?? [])] };
  const nouveaux = new Map();
  const ids = [];
  for (const b of copie.boxes) {
    const id = idLibre("b", courant);
    nouveaux.set(b.id, id);
    ids.push(id);
    courant.boxes.push({ ...structuredClone(b), id, x: b.x + d, y: b.y + d });
  }
  for (const l of copie.links) {
    const id = idLibre("l", courant);
    ids.push(id);
    const copieLien = { ...structuredClone(l), id, from: nouveaux.get(l.from), to: nouveaux.get(l.to) };
    if (l.points) copieLien.points = l.points.map(([x, y]) => [x + d, y + d]);
    courant.links.push(copieLien);
  }
  for (const f of copie.arrows) {
    const id = idLibre("a", courant);
    ids.push(id);
    courant.arrows.push({ ...structuredClone(f), id, x1: f.x1 + d, y1: f.y1 + d, x2: f.x2 + d, y2: f.y2 + d });
  }
  return { doc: courant, ids };
}

// Rattache le départ (`bout` = "depart") ou l'arrivée (`"arrivee"`) du lien `idLien` au côté `cote` de la boîte `idBoite`.
// Le bout déplacé revient au milieu de son côté, même sur le même côté de la même boîte (REQ-135). Le lien garde son `id`, son
// style, le côté et l'écart de l'autre bout ; sans côté, l'autre bout prend celui dont le milieu est le
// plus proche du connecteur atteint. Rend le même document s'il n'y a rien à changer, ou si c'est refusé : boîte de l'autre
// bout, ou lien qui existe déjà dans ce sens.
export function rattacher(doc, idLien, bout, idBoite, cote) {
  if (bout !== "depart" && bout !== "arrivee") throw new Error("rattacher : « depart » ou « arrivee » attendu");
  const lien = doc.links.find((l) => l.id === idLien);
  const boite = doc.boxes.find((b) => b.id === idBoite);
  if (!lien || !boite || !connecteursAffiches(boite, Infinity)[cote]) return doc;
  const depart = bout === "depart";
  const idAutre = depart ? lien.to : lien.from;
  if (idBoite === idAutre) return doc;
  const from = depart ? idBoite : lien.from;
  const to = depart ? lien.to : idBoite;
  if (doc.links.some((l) => l.id !== idLien && l.from === from && l.to === to)) return doc;
  const autre = doc.boxes.find((b) => b.id === idAutre);
  const coteAutre = lien.fromSide && lien.toSide ? (depart ? lien.toSide : lien.fromSide) : connecteurProche(autre, connecteursAffiches(boite, Infinity)[cote]);
  const fromSide = depart ? cote : coteAutre;
  const toSide = depart ? coteAutre : cote;
  const ecart = depart ? "fromOffset" : "toOffset";
  if (from === lien.from && to === lien.to && fromSide === lien.fromSide && toSide === lien.toSide && lien[ecart] === undefined) return doc;
  const rattache = { ...lien, from, to, fromSide, toSide };
  delete rattache[ecart];
  return { ...doc, links: doc.links.map((l) => (l.id === idLien ? rattache : l)) };
}

// Points de passage des liens (REQ-135, DEC-147) : dans `apres`, un lien dont les points n'ont pas changé les garde, décalés,
// si ses deux boîtes ont bougé du même vecteur sans changer de taille et que ses bouts, côtés, écarts et tracé sont les mêmes ;
// il les garde tels quels si rien n'a bougé ; sinon il les perd. Rend `apres` lui-même s'il n'y a rien à ajuster.
export function suivrePoints(avant, apres) {
  if (!avant || !apres || avant === apres || !apres.links.some((l) => l.points)) return apres;
  const boite = (d, id) => d.boxes.find((b) => b.id === id);
  let change = false;
  const links = apres.links.map((l) => {
    const ancien = avant.links.find((a) => a.id === l.id);
    if (!l.points || !ancien || JSON.stringify(ancien.points) !== JSON.stringify(l.points)) return l;
    const memes = ["from", "to", "fromSide", "toSide", "fromOffset", "toOffset", "route"].every((k) => ancien[k] === l[k]);
    const [a1, a2, n1, n2] = [boite(avant, ancien.from), boite(avant, ancien.to), boite(apres, l.from), boite(apres, l.to)];
    if (memes && a1 && a2 && n1 && n2 && n1.width === a1.width && n1.height === a1.height && n2.width === a2.width && n2.height === a2.height) {
      const [dx, dy] = [n1.x - a1.x, n1.y - a1.y];
      if (n2.x - a2.x === dx && n2.y - a2.y === dy) {
        if (dx === 0 && dy === 0) return l;
        change = true;
        return { ...l, points: l.points.map(([x, y]) => [x + dx, y + dy]) };
      }
    }
    change = true;
    const sans = { ...l };
    delete sans.points;
    return sans;
  });
  return change ? { ...apres, links } : apres;
}
