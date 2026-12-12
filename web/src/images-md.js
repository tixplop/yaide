// Image `![[nom]]`, whiteboard `![[nom.jdiag]]`, kanban `![[nom.jkbn]]` ou classeur `![[calc.xlsx:Stats]]` d'un document markdown (REQ-175, REQ-179, REQ-261, REQ-266) : quel fichier du projet la balise désigne.

import { lister } from "./worktree.js";

/** Extensions des images que le navigateur affiche (REQ-120) ; `.svg` s'y ajoute dans une balise `![[…]]`. */
export const EXTENSIONS_IMAGE = "png|jpe?g|gif|webp|avif|bmp|ico";
const FORMATS = new RegExp(`\\.(${EXTENSIONS_IMAGE}|svg|jdiag|jkbn|xlsx|ods)$`, "i");
const SCHEMA = /^[a-z][a-z0-9+.-]*:/i;

// Chemin sans `.` ni `..` ; les `..` de tête restent (document d'un autre worktree).
function normaliser(chemin) {
  const sortie = [];
  for (const s of chemin.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === ".." && sortie.length && sortie.at(-1) !== "..") sortie.pop();
    else sortie.push(s);
  }
  return sortie.join("/");
}

const IMAGE = new RegExp(`^(.*?\\.(?:${EXTENSIONS_IMAGE}|svg|jdiag|jkbn))\\s*(:.*)$`, "is");

/** `calc.xlsx:Stats:A1` → `{ fichier: "calc.xlsx", suite: ":Stats:A1" }` : pour un classeur, la suite (après `#` ou `:`) n'est pas dans le nom du fichier. Une image coupe de même au premier `:` qui suit son extension (`logo.png:w=320` → suite `:w=320`, REQ-175). */
export function separerNom(nom) {
  const t = String(nom).trim();
  const m = /^(.*?\.(?:xlsx|ods))([#:].*)$/is.exec(t) ?? IMAGE.exec(t);
  return m ? { fichier: m[1].trim(), suite: m[2] } : { fichier: t, suite: "" };
}

const BORNES = { px: [1, 10000], "%": [1, 100] };
const DECIMAL = /^(\d+(?:\.\d+)?)(px|%)?$/i;

/** Options d'une image, de la suite `:w=320px;h=200px;align=center` : `{ w, wUnite, h, align }` (`null` pour l'absente) ; null si la suite est vide, ou si une option est inconnue ou hors bornes (REQ-175). */
export function lireOptions(suite) {
  const m = /^:(.*)$/s.exec(suite);
  if (!m || !m[1].trim()) return null;
  const o = { w: null, wUnite: null, h: null, align: null };
  for (const part of m[1].split(";")) {
    const kv = /^\s*([a-z]+)\s*=\s*(.*?)\s*$/i.exec(part);
    if (!kv) return null;
    const cle = kv[1].toLowerCase();
    if (cle === "align") {
      const v = kv[2].toLowerCase();
      if (!["left", "center", "right"].includes(v)) return null;
      o.align = v;
    } else if (cle === "w" || cle === "width" || cle === "h" || cle === "height") {
      const n = DECIMAL.exec(kv[2]);
      const unite = n?.[2]?.toLowerCase() ?? "px";
      if (!n || (unite === "%" && cle[0] === "h")) return null;
      const v = Number(n[1]);
      if (v < BORNES[unite][0] || v > BORNES[unite][1]) return null;
      if (cle[0] === "w") [o.w, o.wUnite] = [v, unite];
      else o.h = v;
    } else return null;
  }
  return o;
}

const ALIGNEMENTS = { left: "gauche", center: "centre", right: "droite" };

/** Options de la balise `nom` si c'est une image (`![[logo.png:w=320]]`), sinon null : aussi null si les options sont fausses (REQ-175). */
export function optionsImage(nom) {
  const { fichier, suite } = separerNom(nom);
  return IMAGE.test(`${fichier}${suite}`) ? lireOptions(suite) : null;
}

/** Style en ligne de l'`img` pour les options `o` et la taille naturelle `nw` × `nh`, et classe de sa rangée (null sans `align`) (REQ-175). */
export function styleImage(o, nw, nh) {
  const naturel = nw > 0 && nh > 0 ? `${nw} / ${nh}` : "";
  const regles = ["max-width: 100%"];
  let ratio = naturel;
  let hauteur = "auto";
  if (o.w !== null && o.wUnite === "px") {
    regles.push(`width: ${o.w}px`);
    if (o.h !== null) ratio = `${o.w} / ${o.h}`;
  } else if (o.w !== null) {
    regles.push(`width: ${o.w}%`);
    if (o.h !== null) [ratio, hauteur] = ["", `${o.h}px`];
  } else if (o.h !== null) {
    if (naturel) regles.push(`width: ${(o.h * nw) / nh}px`);
    else [ratio, hauteur] = ["", `${o.h}px`];
  }
  if (ratio) regles.push(`aspect-ratio: ${ratio}`);
  regles.push(`height: ${hauteur}`);
  return { style: regles.join("; "), classeRangee: o.align ? `ya-image-md-rangee ya-aligne-${ALIGNEMENTS[o.align]}` : null };
}

/**
 * Prépare `img` (copie de l'image chargée `modele`) pour la balise `nom` : texte de remplacement, style en ligne des options (taille naturelle de `modele`),
 * et rend l'élément à poser dans la page : `img`, ou avec `align` sa rangée `span.ya-image-md-rangee` (REQ-175).
 */
export function placerImage(img, modele, nom) {
  img.alt = separerNom(nom).fichier;
  img.removeAttribute("style");
  const o = optionsImage(nom);
  if (!o) return img;
  const { style, classeRangee } = styleImage(o, modele.naturalWidth, modele.naturalHeight);
  img.setAttribute("style", style);
  if (!classeRangee) return img;
  const rangee = img.ownerDocument.createElement("span");
  rangee.className = classeRangee;
  rangee.append(img);
  return rangee;
}

// `/chemin` : depuis la racine du projet, ou du worktree qui contient le document ; sans recherche par suffixe.
function depuisRacine(rel, doc, chemins, classeur) {
  if (!rel || rel === ".." || rel.startsWith("../")) return null;
  const racine = lister().filter((w) => w.chemin && doc.startsWith(`${w.chemin}/`)).sort((a, b) => b.chemin.length - a.chemin.length)[0];
  if (racine) return `${racine.chemin}/${rel}`;
  if (doc.startsWith("../")) return null;
  if (!chemins) return null;
  if (chemins.includes(rel)) return rel;
  return classeur ? chemins.find((c) => c.toLowerCase() === rel.toLowerCase()) ?? null : null;
}

/**
 * Chemin du fichier désigné par `nom`, ou null (balise laissée en texte).
 * `chemins` : liste des fichiers du projet, ou null tant qu'elle manque.
 */
export function resoudreImage(nom, document, chemins) {
  if (String(nom).includes("|")) return null;
  const { fichier: ecrit, suite } = separerNom(nom);
  if (suite && IMAGE.test(`${ecrit}${suite}`) && !lireOptions(suite)) return null;
  if (!ecrit || ecrit.includes("|") || ecrit.startsWith("//") || SCHEMA.test(ecrit) || !FORMATS.test(ecrit)) return null;
  const doc = String(document ?? "");
  const dossier = doc.split("/").slice(0, -1).join("/");
  const classeur = /\.(xlsx|ods)$/i.test(ecrit);
  const minuscules = (t) => t.toLowerCase();
  if (ecrit.startsWith("/")) return depuisRacine(normaliser(ecrit), doc, chemins, classeur);
  const voisin = normaliser(dossier ? `${dossier}/${ecrit}` : ecrit);
  if (!voisin || voisin.startsWith("/")) return null;
  if (doc.startsWith("../")) return voisin; // autre worktree : son dossier seulement, le serveur dira s'il existe
  if (!chemins) return null;
  if (chemins.includes(voisin)) return voisin;
  // Un classeur écrit `CALC.XLSX` désigne `calc.xlsx` (REQ-266) : la casse n'y compte pas, exact d'abord.
  const casse = classeur ? chemins.find((c) => minuscules(c) === minuscules(voisin)) : null;
  if (casse) return casse;
  const segments = ecrit.split("/");
  const sans = segments.slice(segments.lastIndexOf("..") + 1).join("/").replace(/^(\.\/)+/, "");
  if (!sans) return null;
  const egal = classeur ? (c) => minuscules(c) === minuscules(sans) || minuscules(c).endsWith("/" + minuscules(sans)) : (c) => c === sans || c.endsWith("/" + sans);
  const trouves = chemins.filter(egal);
  trouves.sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  return trouves[0] ?? null;
}

/** Charge l'image `src` à part (classe `ya-image-md`) : `apres(img)` au chargement, `echec()` sinon (REQ-175, REQ-281). */
export function chargerImage(src, apres, echec) {
  const neuve = new Image();
  neuve.className = "ya-image-md";
  neuve.draggable = false;
  neuve.onload = () => apres(neuve);
  neuve.onerror = echec;
  neuve.src = src;
}
