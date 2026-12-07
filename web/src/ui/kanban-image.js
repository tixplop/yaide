import { lireJkbn } from "../jkbn.js";
import { kanban } from "./kanban.js";

// Dessin d'un kanban en image, pour l'aperçu, le mode hybride et les exports (REQ-261, DEC-161) : le composant C-020 en
// mode Utilisation, lecture seule, hors écran en thème clair, dont les styles calculés sont recopiés en attributs `style`
// dans un SVG `foreignObject` qui se dessine seul. Le texte est posé par `textContent` : jamais de HTML.
const MARGE = 16;
const COLONNE = 272;
const ECART = 12;
const SVG_NS = "http://www.w3.org/2000/svg";
const PROPRIETES_SVG = ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "color", "width", "height"];
const PROPRIETES = [
  "display", "flex", "isolation", "position", "top", "right", "bottom", "left", "z-index", "box-sizing", "flex-direction", "align-items", "justify-content", "align-content", "align-self", "justify-self", "gap", "column-gap", "row-gap",
  "grid-template-columns", "grid-column", "grid-row", "width", "height", "min-height", "margin", "padding", "border-width", "border-style", "border-color", "border-radius", "box-shadow", "background-color", "color",
  "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "font-variant-numeric", "text-align", "text-transform", "text-overflow", "white-space", "overflow", "overflow-wrap", "-webkit-box-orient", "-webkit-line-clamp",
];
const SANS_VALEUR = new Set(["", "auto", "normal"]);

// Tout l'arbre est lu avant que les classes ne partent : une règle peut passer par un ancêtre.
function recopier(racine) {
  const elements = [racine, ...racine.querySelectorAll("*")];
  const styles = elements.map((e) => {
    const calcule = getComputedStyle(e);
    const style = [];
    for (const p of e.namespaceURI === SVG_NS ? PROPRIETES_SVG : PROPRIETES) {
      const v = calcule.getPropertyValue(p).trim();
      if (!SANS_VALEUR.has(v)) style.push(`${p}:${v}`);
    }
    return style.join(";");
  });
  elements.forEach((e, i) => {
    for (const a of [...e.attributes]) if (["style", "class", "id", "role", "tabindex"].includes(a.name) || a.name.startsWith("aria-") || a.name.startsWith("data-")) e.removeAttribute(a.name);
    if (styles[i]) e.setAttribute("style", styles[i]);
  });
}

/** Texte d'un fichier `.jkbn` → `{ svg, largeur, hauteur }`, ou `null` s'il ne se lit pas ou n'a aucune colonne. */
export function dessinerKanban(texte) {
  const doc = lireJkbn(texte);
  if (!doc || doc.columns.length === 0) return null;
  const n = doc.columns.length;
  const largeur = 2 * MARGE + n * COLONNE + (n - 1) * ECART;
  const zone = document.createElement("div");
  zone.dataset.theme = "light";
  zone.setAttribute("aria-hidden", "true");
  zone.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
  const section = kanban({ nom: "dessin", document: doc, mode: "utilisation", lectureSeule: true });
  section.style.width = `${largeur}px`;
  zone.append(section);
  document.body.append(zone);
  try {
    const page = getComputedStyle(zone).getPropertyValue("--apercu-page").trim() || "white";
    const hauteur = Math.ceil(section.getBoundingClientRect().height);
    recopier(section);
    const racine = document.createElementNS(SVG_NS, "svg");
    racine.setAttribute("width", String(largeur));
    racine.setAttribute("height", String(hauteur));
    const fond = document.createElementNS(SVG_NS, "rect");
    for (const [cle, valeur] of Object.entries({ width: largeur, height: hauteur, fill: page })) fond.setAttribute(cle, String(valeur));
    const objet = document.createElementNS(SVG_NS, "foreignObject");
    objet.setAttribute("width", String(largeur));
    objet.setAttribute("height", String(hauteur));
    objet.append(section);
    racine.append(fond, objet);
    return { svg: new XMLSerializer().serializeToString(racine), largeur, hauteur };
  } finally {
    zone.remove();
  }
}
