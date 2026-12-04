// Ajustement à la main du tracé d'un lien coudé ou courbe par ses poignées de segment (REQ-244, DEC-148).
// Module pur, sans DOM : il s'appuie sur le tracé de `tableau-calculs.js`.
import { boutsLien, fusionnerMarches, geometrieLien, pointsDuTrace, simplifier, SORTIE_MIN } from "./tableau-calculs.js";

const SEGMENT_MIN_ECRAN = 24; // px à l'écran : en dessous, pas de poignée
const demi = (n) => Math.round(n * 2) / 2;

// Les points du tracé complet d'un lien coudé, connecteurs compris.
function polyligne(doc, lien) {
  return pointsDuTrace(geometrieLien(doc, lien, 1).entier);
}

const coude = (lien) => (lien.route ?? "direct") === "orthogonal";
const courbe = (lien) => lien.route === "curved";

// Poignées de segment d'un lien choisi seul : `{ x, y, sens, rang }`, `sens` « horizontal » ou « vertical » (celui du segment)
// ou « courbe ». Un lien droit n'en a pas.
export function poigneesSegments(doc, lien, zoom) {
  if (courbe(lien)) {
    const [, milieu] = pointsDuTrace(geometrieLien(doc, lien, 1).entier, 2);
    return [{ ...milieu, sens: "courbe", rang: 0 }];
  }
  if (!coude(lien)) return [];
  const p = polyligne(doc, lien);
  const poignees = [];
  for (let i = 0; i < p.length - 1; i++) {
    const horizontal = p[i].y === p[i + 1].y;
    const longueur = Math.abs(horizontal ? p[i + 1].x - p[i].x : p[i + 1].y - p[i].y);
    if (longueur * zoom < SEGMENT_MIN_ECRAN) continue;
    poignees.push({ x: (p[i].x + p[i + 1].x) / 2, y: (p[i].y + p[i + 1].y) / 2, sens: horizontal ? "horizontal" : "vertical", rang: i });
  }
  return poignees;
}

// Le lien avec ses côtés fixés (ceux de son tracé du moment) et ses `points`.
function avecPoints(doc, lien, points) {
  const { depart, arrivee } = boutsLien(doc, lien);
  return { ...lien, fromSide: depart.cote, toSide: arrivee.cote, points };
}

// Le segment `rang` se déplace parallèlement à lui-même, jusqu'au pointeur `{ x, y }` (seule la composante perpendiculaire compte).
// Un segment qui touche une boîte garde une sortie de 16 px et un segment nouveau ; la position est bornée pour qu'aucune sortie
// ou entrée ne fasse moins de 16 px. Sans marche fusionnée : voir `finirAjustement`.
export function ajusterSegment(doc, lien, rang, pointeur) {
  if (!coude(lien)) return lien;
  const p = polyligne(doc, lien);
  const n = p.length - 1;
  if (!(rang >= 0 && rang < n)) return lien;
  const horizontal = p[rang].y === p[rang + 1].y;
  const perp = horizontal ? "y" : "x"; // la coordonnée qui change
  const axe = horizontal ? "x" : "y"; // celle du segment
  const sens = (a, b) => Math.sign(b - a);
  let bas = -Infinity;
  let haut = Infinity;
  // Les voisins qui touchent une boîte (sortie ou entrée) restent d'au moins 16 px.
  if (rang === 1) {
    const d = sens(p[0][perp], p[1][perp]);
    if (d > 0) bas = p[0][perp] + SORTIE_MIN;
    else haut = p[0][perp] - SORTIE_MIN;
  }
  if (rang + 1 === n - 1) {
    const d = sens(p[n - 1][perp], p[n][perp]);
    if (d > 0) haut = Math.min(haut, p[n][perp] - SORTIE_MIN);
    else bas = Math.max(bas, p[n][perp] + SORTIE_MIN);
  }
  const v = Math.max(bas, Math.min(haut, demi(pointeur[perp])));
  const deplace = (q) => ({ ...q, [perp]: v });
  const sortie = (a, b) => ({ ...a, [axe]: a[axe] + SORTIE_MIN * sens(a[axe], b[axe]) });
  const points = p.slice(0, rang).map((q) => ({ ...q }));
  if (rang === 0) {
    const e = sortie(p[0], p[1]);
    points.push({ ...p[0] }, e, deplace(e));
  } else {
    points.push(deplace(p[rang]));
  }
  if (rang + 1 === n) {
    const e = sortie(p[n], p[n - 1]);
    points.push(deplace(e), e, { ...p[n] });
  } else {
    points.push(deplace(p[rang + 1]), ...p.slice(rang + 2).map((q) => ({ ...q })));
  }
  const nets = simplifier(points);
  return avecPoints(doc, lien, nets.slice(1, -1).map((q) => [q.x, q.y]));
}

// Le milieu d'un lien courbe passe par le pointeur.
export function ajusterCourbe(doc, lien, pointeur) {
  if (!courbe(lien)) return lien;
  return avecPoints(doc, lien, [[demi(pointeur.x), demi(pointeur.y)]]);
}

// Au lâcher : les marches de moins de 16 px des `points` d'un lien coudé sont fusionnées avant l'écriture (REQ-245).
export function finirAjustement(doc, lien) {
  if (!coude(lien) || !lien.points?.length) return lien;
  const { depart, arrivee } = boutsLien(doc, lien);
  const entiers = [depart.point, ...lien.points.map(([x, y]) => ({ x, y })), arrivee.point];
  const nets = fusionnerMarches(entiers, depart, arrivee);
  const sans = { ...lien };
  delete sans.points;
  return nets.length > 2 ? { ...sans, points: nets.slice(1, -1).map((q) => [q.x, q.y]) } : sans;
}

// Le milieu du segment tenu d'un lien coudé ajusté : parmi les segments de même sens, celui qui est le plus près du pointeur
// (le rang change quand une sortie de 16 px ou un segment nouveau s'ajoute).
export function segmentTenu(doc, lien, sens, pointeur) {
  if (courbe(lien)) return poigneesSegments(doc, lien, 1)[0];
  const p = polyligne(doc, lien);
  const horizontal = sens === "horizontal";
  const perp = horizontal ? "y" : "x";
  let meilleur = null;
  for (let i = 0; i < p.length - 1; i++) {
    if ((p[i].y === p[i + 1].y) !== horizontal) continue;
    const ecart = Math.abs(p[i][perp] - pointeur[perp]);
    if (!meilleur || ecart < meilleur.ecart) meilleur = { ecart, rang: i };
  }
  const { rang } = meilleur;
  return { x: (p[rang].x + p[rang + 1].x) / 2, y: (p[rang].y + p[rang + 1].y) / 2, sens, rang };
}
