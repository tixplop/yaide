import { estImage, positionTexte } from "../jdiag.js";
import { rendreTexte } from "./tableau-texte.js";
import { icone } from "./icones.js";
import { commeUnPoint, connecteursAffiches, decalageAnneau, epaisseur, estFormePleine, estSansTexte, estSymbole, geometrieLien, milieuTrace, pointe, retraitPointes, tirets, trace, zoneTexte } from "./tableau-calculs.js";

// C-018 : le SVG d'une boîte, d'un lien, d'une flèche libre et des poignées. Fonctions sans état : le choix,
// la saisie et les gestes restent dans `tableau.js`, qui passe ici ce qu'il faut pour dessiner.
const SVG = "http://www.w3.org/2000/svg";
const CADRE = 2000;

export function svg(nom, attrs, parent) {
  const e = document.createElementNS(SVG, nom);
  for (const [k, v] of Object.entries(attrs ?? {})) e.setAttribute(k, String(v));
  parent?.append(e);
  return e;
}

// Contour d'une forme, sans le pli de la note.
// `marge` agrandit la forme de chaque côté (anneau et cible d'une forme pleine).
function contour(b, marge = 0) {
  const x = b.x - marge;
  const y = b.y - marge;
  const w = b.width + 2 * marge;
  const h = b.height + 2 * marge;
  const forme = b.shape ?? "rectangle";
  if (forme === "ellipse" || forme === "dot") return svg("ellipse", { cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 });
  if (forme === "bar" || forme === "image") return svg("rect", { x, y, width: w, height: h });
  if (forme === "diamond") return svg("path", { d: `M ${x + w / 2} ${y} L ${x + w} ${y + h / 2} L ${x + w / 2} ${y + h} L ${x} ${y + h / 2} Z` });
  if (forme === "note") {
    const c = Math.min(16, Math.min(w, h) / 3);
    return svg("path", { d: `M ${x} ${y} H ${x + w - c} L ${x + w} ${y + c} V ${y + h} H ${x} Z` });
  }
  const rx = forme === "rounded" ? Math.min(16, Math.min(w, h) / 2) : 4;
  return svg("rect", { x, y, width: w, height: h, rx });
}

// Le `<image>` de la boîte `b` : le nœud gardé dans `images` tant que son contenu est le même, pour ne pas le décoder à chaque dessin.
function noeudImage(b, images) {
  let image = images?.get(b.id);
  if (image?.getAttribute("href") !== b.image) {
    image = svg("image", { href: b.image, preserveAspectRatio: "xMidYMid meet", "aria-hidden": "true" });
    images?.set(b.id, image);
  }
  for (const k of ["x", "y", "width", "height"]) image.setAttribute(k, String(b[k]));
  return image;
}

// Image (REQ-293) : la cible d'un lien, le rectangle transparent qui se prend partout, puis l'image ; ni couleur, ni trait, ni opacité.
function dessinImage(g, b, zoom, images) {
  const sur = contour(b, decalageAnneau(b, zoom));
  sur.setAttribute("class", "surcouche");
  const prise = contour(b);
  prise.setAttribute("class", "forme");
  g.append(sur, prise, noeudImage(b, images));
  return g;
}

// `texte` : le nœud du texte (affiché ou en saisie), posé sur la zone inscrite de la forme.
export function dessinBoite(b, { id, nom, classe, texte, zoom = 1, images }) {
  const forme = b.shape ?? "rectangle";
  const symbole = estSymbole(b);
  const pleine = estFormePleine(b);
  const g = svg("g", { id, "data-id": b.id, role: "group", "aria-roledescription": "boîte", "aria-label": nom });
  if (estImage(b)) {
    g.setAttribute("class", `boite forme-image${classe}`);
    return dessinImage(g, b, zoom, images);
  }
  const weight = b.weight ?? "thin";
  const line = b.line ?? "solid";
  // La forme « Texte » n'a ni contour ni fond : ni épaisseur ni trait.
  const classes = [`boite forme-${forme}${symbole ? " forme-symbole" : ""}${pleine ? " forme-pleine" : ""} couleur-${b.color ?? "default"}${forme === "text" || symbole ? "" : ` epaisseur-${weight} ligne-${line}`}`];
  if (b.textSize) classes.push(`taille-${b.textSize}`);
  if (b.opacity === 0) classes.push("opacite-0");
  g.setAttribute("class", classes.join(" ") + classe);
  const principale = contour(b);
  principale.setAttribute("class", "forme");
  if (b.opacity !== undefined && forme !== "text" && !symbole) principale.setAttribute("fill-opacity", String(b.opacity / 100));
  g.append(principale);
  let pli = null;
  if (forme === "note") {
    const c = Math.min(16, Math.min(b.width, b.height) / 3);
    pli = svg("path", { class: "pli", d: `M ${b.x + b.width - c} ${b.y} V ${b.y + c} H ${b.x + b.width}` }, g);
  }
  const pas = tirets(line, epaisseur("boite", weight));
  for (const e of [principale, pli]) {
    if (!e || !pas || forme === "text" || symbole) continue;
    e.setAttribute("stroke-dasharray", pas);
    if (line === "dotted") e.setAttribute("stroke-linecap", "round");
  }
  // Forme pleine : la cible d'un lien a la taille de l'anneau et se dessine sous la forme.
  const sur = contour(b, pleine ? decalageAnneau(b, zoom) : 0);
  sur.setAttribute("class", "surcouche");
  if (pleine) g.prepend(sur);
  else g.append(sur);
  if (symbole) {
    // Le dessin : un carré dans la bande des trois cinquièmes du haut, à ses proportions, centré.
    const cote = 0.8 * Math.min(b.width, 0.6 * b.height);
    const d = icone(`symbole-${forme}`, cote);
    d.setAttribute("class", "symbole-dessin");
    d.setAttribute("x", String(b.x + (b.width - cote) / 2));
    d.setAttribute("y", String(b.y + 0.3 * b.height - cote / 2));
    d.setAttribute("stroke-width", "1.5");
    g.append(d);
  }
  // Position du texte (REQ-150) : une classe par valeur, sur la zone affichée comme sur la saisie.
  const { align, valign } = positionTexte(b);
  texte.classList.remove("align-left", "align-center", "align-right", "valign-top", "valign-middle", "valign-bottom");
  texte.classList.add(`align-${align}`, `valign-${valign}`);
  if (pleine) return g;
  const zone = zoneTexte(b);
  svg("foreignObject", { x: zone.x, y: zone.y, width: zone.width, height: zone.height }, g).append(texte);
  return g;
}

// Le tracé `geo` (de `trace` ou `geometrieLien`) : zone de prise, trait, pointes selon `ends`, trait selon `line`,
// épaisseur et couleur par les classes `epaisseur-*` et `couleur-*`.
function traitEtPointes(g, geo, style, avecPrise) {
  const ends = style.ends ?? "end";
  const line = style.line ?? "solid";
  const weight = style.weight ?? "thin";
  if (avecPrise) svg("path", { class: "prise", d: geo.entier }, g);
  const trait = svg("path", { class: "trait", d: geo.d }, g);
  const pas = tirets(line, epaisseur("trait", weight));
  if (pas) trait.setAttribute("stroke-dasharray", pas);
  if (line === "dotted") trait.setAttribute("stroke-linecap", "round");
  g.classList.add(`ligne-${line}`, `epaisseur-${weight}`);
  if (style.color && style.color !== "default") g.classList.add(`couleur-${style.color}`);
  const pointes = [];
  if (ends === "start" || ends === "both") pointes.push(geo.pointeDebut);
  if (ends === "end" || ends === "both") pointes.push(geo.pointeFin);
  for (const p of pointes) svg("polygon", { class: "pointe", points: p.map((q) => `${q.x},${q.y}`).join(" ") }, g);
}

function geometrie(depart, arrivee, style, zoom) {
  const t = trace({
    route: style.route ?? "direct",
    depart: { point: depart, cote: null },
    arrivee: { point: arrivee, cote: null },
    retrait: retraitPointes(style.ends, style.weight, zoom),
  });
  return { ...t, pointeDebut: pointe(t.debut, zoom, style.weight), pointeFin: pointe(t.fin, zoom, style.weight) };
}

// `texte` : le nœud de la saisie du texte du lien, mis à la place de l'étiquette ; `marquer(etiquette)` : surlignage de la recherche (REQ-161) posé sur l'étiquette affichée.
export function dessinLien(doc, lien, zoom, { id, nom, classe, texte = null, marquer = null }) {
  const g = svg("g", { id, "data-id": lien.id, role: "group", "aria-roledescription": "lien", "aria-label": nom });
  g.setAttribute("class", `lien${lien.textSize && lien.textSize !== "normal" ? ` taille-${lien.textSize}` : ""}${classe}`);
  traitEtPointes(g, geometrieLien(doc, lien, zoom), lien, true);
  if (lien.text || texte) {
    // Grand cadre centré sur le milieu du tracé : l'étiquette est centrée dedans sans mesurer le texte.
    const m = milieuTrace(doc, lien);
    const cadre = document.createElement("div");
    cadre.className = "ya-tableau-lien-cadre";
    let etiquette = texte;
    if (!etiquette) {
      etiquette = document.createElement("div");
      etiquette.className = "ya-tableau-lien-texte";
      rendreTexte(etiquette, lien.text, lien.spans);
      marquer?.(etiquette);
    }
    cadre.append(etiquette);
    svg("foreignObject", { x: m.x - CADRE / 2, y: m.y - CADRE / 2, width: CADRE, height: CADRE }, g).append(cadre);
  }
  return g;
}

export function dessinFleche(f, zoom, { id, classe }) {
  const g = svg("g", { id, "data-id": f.id, role: "group", "aria-roledescription": "flèche", "aria-label": "Flèche libre" });
  g.setAttribute("class", `fleche${classe}`);
  traitEtPointes(g, geometrie({ x: f.x1, y: f.y1 }, { x: f.x2, y: f.y2 }, f, zoom), f, true);
  return g;
}

// Trait provisoire d'un lien ou d'une flèche en cours de tracé : du point `depart` au point `arrivee`.
export function dessinProvisoire(depart, arrivee, zoom, style = {}) {
  const g = svg("g", { class: "fleche provisoire", "aria-hidden": "true" });
  traitEtPointes(g, geometrie(depart, arrivee, style, zoom), style, false);
  return g;
}

// Forme en cours de tracé : son contour seul, du point d'appui au pointeur.
export function dessinFormeProvisoire(b) {
  const g = svg("g", { class: "provisoire forme-provisoire", "aria-hidden": "true" });
  const c = contour(b);
  c.setAttribute("class", "forme");
  g.append(c);
  return g;
}

// Rectangle de sélection en cours de tracé : son contour seul, sans fond.
export function dessinRectangleSelection(r) {
  const g = svg("g", { class: "provisoire", "aria-hidden": "true" });
  svg("rect", { class: "forme", x: r.x, y: r.y, width: r.width, height: r.height }, g);
  return g;
}

// Poignée de taille de la boîte choisie, au coin bas droit.
export function poigneesBoite(b, z) {
  const g = svg("g", { class: "poignees", "aria-hidden": "true" });
  // Forme pleine ou image : la poignée est au coin de l'anneau, hors de la forme.
  const d = estSansTexte(b) ? decalageAnneau(b, z) : 0;
  const cx = b.x + b.width + d;
  const cy = b.y + b.height + d;
  svg("rect", { class: "prise", "data-poignee": "taille", x: cx - 8 / z, y: cy - 8 / z, width: 16 / z, height: 16 / z }, g);
  svg("rect", { class: "carre", x: cx - 4 / z, y: cy - 4 / z, width: 8 / z, height: 8 / z }, g);
  return g;
}

function zonePleine(b, cote, p, z) {
  const horizontal = cote === "left" || cote === "right";
  const dehors = 14 / z;
  const large = 16 / z;
  if (horizontal) return { x: cote === "right" ? b.x + b.width : b.x - dehors, y: p.y - large / 2, width: dehors, height: large };
  return { x: p.x - large / 2, y: cote === "bottom" ? b.y + b.height : b.y - dehors, width: large, height: dehors };
}

// Connecteurs : un rond de 8 px (10 px, plein, pour les `pleins`) au milieu de chaque côté et au centre (si la boîte est assez grande), et sa zone de prise de 16 px.
// `pleins` : liste de `{ id, cote }`.
export function dessinConnecteurs(boites, pleins, z) {
  const g = svg("g", { class: "connecteurs", "aria-hidden": "true" });
  for (const b of boites) {
    for (const [cote, p] of Object.entries(connecteursAffiches(b, z))) {
      const plein = pleins.some((q) => q.id === b.id && q.cote === cote);
      // Une forme pleine ou une petite image se prend partout : la zone du connecteur s'arrête à son côté (14 px dehors sur 16 px de large).
      const zone = commeUnPoint(b, z) ? zonePleine(b, cote, p, z) : { x: p.x - 8 / z, y: p.y - 8 / z, width: 16 / z, height: 16 / z };
      svg("rect", { class: "prise", "data-connecteur": cote, "data-boite": b.id, ...zone }, g);
      svg("circle", { class: plein ? "connecteur plein" : "connecteur", cx: p.x, cy: p.y, r: (plein ? 5 : 4) / z }, g);
    }
  }
  return g;
}

// Un rond de 9 px (et sa zone de prise de 16 px) à chaque bout : `depart` et `arrivee` sont des points du dessin.
function poigneesBouts(depart, arrivee, z) {
  const g = svg("g", { class: "poignees", "aria-hidden": "true" });
  for (const [nom, { x, y }] of [["depart", depart], ["arrivee", arrivee]]) {
    svg("rect", { class: "prise", "data-poignee": nom, x: x - 8 / z, y: y - 8 / z, width: 16 / z, height: 16 / z }, g);
    svg("circle", { class: "bout", cx: x, cy: y, r: 4.5 / z }, g);
  }
  return g;
}

// Poignées de la flèche libre choisie.
export function poigneesFleche(f, z) {
  return poigneesBouts({ x: f.x1, y: f.y1 }, { x: f.x2, y: f.y2 }, z);
}

// Poignées du lien choisi seul : au départ sur le bord de la forme, à l'arrivée au bout de la pointe ou du trait.
export function poigneesLien(doc, lien, z) {
  const geo = geometrieLien(doc, lien, z);
  return poigneesBouts(geo.debut.point, geo.fin.point, z);
}

// Poignées de segment du lien choisi seul (REQ-244) : `liste` vient de `poigneesSegments`. Une barrette creuse de 12 × 6 px couchée
// le long de son segment, ou un rond creux de 9 px pour une courbe ; zone de prise de 16 × 16 px. `tenue` : la seule affichée, pleine.
export function poigneesSegmentsDessin(liste, z, tenue = false) {
  const g = svg("g", { class: "poignees segments", "aria-hidden": "true" });
  for (const { x, y, sens, rang } of liste) {
    const poignee = svg("g", { class: tenue ? "segment tenue" : "segment" }, g);
    svg("rect", { class: "prise", "data-poignee": "segment", "data-rang": rang, "data-sens": sens, x: x - 8 / z, y: y - 8 / z, width: 16 / z, height: 16 / z }, poignee);
    if (sens === "courbe") {
      svg("circle", { class: "rond", cx: x, cy: y, r: 4.5 / z }, poignee);
    } else {
      const [l, h] = sens === "horizontal" ? [12, 6] : [6, 12];
      svg("rect", { class: "barrette", x: x - l / 2 / z, y: y - h / 2 / z, width: l / z, height: h / z, rx: 3 / z }, poignee);
    }
  }
  return g;
}

// Anneau de 2 px des formes pleines choisies, séparé de la forme (REQ-156) : sa couleur reste entière.
export function anneauxPleines(boites, z) {
  const g = svg("g", { class: "anneaux", "aria-hidden": "true" });
  for (const b of boites) {
    const anneau = contour(b, decalageAnneau(b, z));
    anneau.setAttribute("class", "anneau");
    g.append(anneau);
  }
  return g;
}
