// Export en HTML : le document, sans DOM de Yaide (REQ-260, DEC-159). `export-html-page.js` rassemble les images et télécharge le fichier.
import { couleurs as couleursCode } from "./ui/couleurs-code.js";
import { rendreMarkdown } from "./ui/apercu.js";
import { optionsImage, separerNom, styleImage } from "./images-md.js";

const LARGEURS = { etroite: "40em", moyenne: "50em", pleine: "none" };
const TAILLES = { petite: 14, normale: 16, grande: 18 };
const PART_MSG_INFO = 0.14;

/** Nom du fichier HTML d'un onglet : la dernière extension est remplacée par `.html` (`Makefile` → `Makefile.html`). */
export function nomHtml(chemin) {
  const nom = chemin.split("/").pop();
  const i = nom.lastIndexOf(".");
  return (i > 0 ? nom.slice(0, i) : nom) + ".html";
}

const echapper = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const desechapper = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");

// `--msg-info` : `info` à 14 % sur le fond de la page.
function melanger(info, fond) {
  const [a, b] = [info, fond].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  return "#" + a.map((v, i) => Math.round(v * PART_MSG_INFO + b[i] * (1 - PART_MSG_INFO)).toString(16).padStart(2, "0")).join("");
}

// Variables `--md-<élément>-<propriété>` des couleurs markdown réglées (REQ-115), comme `feuille` de couleurs-markdown.js.
function variablesReglees(reglees) {
  return Object.entries(reglees).flatMap(([element, proprietes]) =>
    Object.entries(proprietes).map(([propriete, valeur]) => `--md-${element.replaceAll("_", "-")}-${propriete}: ${valeur};`));
}

function feuille({ couleurs, reglees, largeur, taille, theme }) {
  const c = couleurs;
  const variables = [
    ["bg-200", c.bg200], ["ink", c.ink], ["ink-muted", c.inkMuted], ["info", c.info], ["apercu-fond", c.apercuFond],
    ["apercu-entete", c.apercuEntete], ["apercu-page", c.apercuPage], ["line-strong", c.lineStrong], ["msg-info", melanger(c.info, c.bg200)],
    ...Object.entries(c.syn).map(([nom, v]) => [`syn-${nom}`, v]),
  ].map(([nom, v]) => `--${nom}: ${v};`);
  const titres = [1, 2, 3, 4, 5, 6].map((i) => `h${i} { color: var(--md-titre${i}-couleur, var(--ink)); }`);
  return `html { color-scheme: ${theme === "sombre" ? "dark" : "light"}; ${variables.join(" ")} ${variablesReglees(reglees).join(" ")} }
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; padding: 32px; background: var(--bg-200); color: var(--ink); font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: ${TAILLES[taille]}px; line-height: 1.5; overflow-wrap: anywhere; }
main { max-width: ${LARGEURS[largeur]}; margin: 0 auto; }
main > :first-child { margin-top: 0; }
h1, h2, h3, h4, h5, h6 { font-size: 1em; line-height: 1.5; font-weight: 600; margin: 1.5em 0 .5em; }
h1 { font-size: 1.5em; line-height: 1.3; }
h2 { font-size: 1.25em; line-height: 1.35; }
${titres.join("\n")}
p, ul, ol, table, pre, blockquote, img, .ya-diagramme { margin: .75em 0; }
:is(p, li):not(blockquote *, table *) { color: var(--md-texte-couleur, var(--ink)); }
strong { font-weight: 600; color: var(--md-gras-couleur, inherit); }
em { color: var(--md-italique-couleur, inherit); }
del { color: var(--md-barre-couleur, inherit); }
a { color: var(--md-lien-couleur, var(--info)); text-underline-offset: 2px; }
ul, ol { padding-left: 1.5em; }
ul > li::marker { color: var(--md-puce-couleur, var(--ink-muted)); }
hr { border: 0; border-top: 1px solid var(--md-separateur-couleur, var(--line-strong)); }
li.ya-tache { list-style: none; }
li.ya-tache input { appearance: none; width: .875em; height: .875em; margin: 0 .375em 0 -1.25em; vertical-align: -.1em; border: 1px solid var(--ink-muted); border-radius: 2px; display: inline-grid; place-content: center; }
li.ya-tache input:checked::after { content: ""; width: .5em; height: .25em; border: solid var(--ink); border-width: 0 0 2px 2px; transform: translateY(-.06em) rotate(-45deg); }
code, pre { font-family: ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, "Liberation Mono", monospace; }
code { font-size: .875em; margin: 0 .25em; padding: 0; border-radius: 2px; color: var(--md-code-couleur, inherit); background: var(--md-code-fond, var(--apercu-fond)); }
:is(p, li):not(blockquote *, table *) code:not(pre code, a code) { color: var(--md-code-couleur, var(--ink)); }
pre { font-size: .875em; line-height: 1.6; padding: .5em .75em; border-radius: 4px; white-space: pre-wrap; color: var(--md-bloc-code-couleur, var(--ink)); background: var(--md-bloc-code-fond, var(--apercu-fond)); }
pre code { font-size: 1em; margin: 0; background: none; color: inherit; }
blockquote { padding: .5em .75em; border-left: 3px solid var(--md-citation-bordure, var(--info)); color: var(--md-citation-couleur, var(--ink)); background: var(--md-citation-fond, var(--msg-info)); }
blockquote blockquote { background: none; }
table { border-collapse: collapse; }
th, td { border: 1px solid var(--md-tableau-bordure, var(--line-strong)); padding: .25em .5em; text-align: left; }
td { color: var(--md-tableau-couleur, var(--ink)); }
th { color: var(--md-entete-tableau-couleur, var(--ink)); background: var(--md-entete-tableau-fond, var(--apercu-entete)); font-weight: 600; }
tbody tr:nth-child(even) td { background: var(--md-tableau-fond, var(--apercu-fond)); }
img { max-width: 100%; height: auto; }
.ya-image-md-rangee { display: block; line-height: 0; }
.ya-aligne-gauche { text-align: left; }
.ya-aligne-centre { text-align: center; }
.ya-aligne-droite { text-align: right; }
.ya-image-md-rangee img { margin: 0; vertical-align: top; }
.ya-diagramme img { display: block; margin: 0; border-radius: 4px; background: var(--apercu-page); }
${couleursCode.module.getRules()}`;
}

const balise = (adresse, alt, { largeur, hauteur }) => `<img src="${echapper(adresse)}" alt="${echapper(alt)}" width="${largeur}" height="${hauteur}">`;

// `<img>` de la balise `![[nom:options]]` (REQ-175) : sans option valide, `balise` ; sinon le style en ligne de l'aperçu et, avec `align`, sa rangée.
function baliseImage(nom, image) {
  const o = optionsImage(nom);
  const fichier = separerNom(nom).fichier;
  if (!o) return balise(image.png, fichier, image);
  const { style, classeRangee } = styleImage(o, image.largeur, image.hauteur);
  const img = `<img src="${echapper(image.png)}" alt="${echapper(fichier)}" style="${style}">`;
  return classeRangee ? `<span class="${classeRangee}">${img}</span>` : img;
}

// Le rendu de l'aperçu, ajusté pour un fichier seul : cases désactivées, liens, images et diagrammes en `data:`.
function contenu(texte, nom, images) {
  return rendreMarkdown(texte, { document: nom, images: (n) => (images[n] ? n : null) })
    .replace(/<input type="checkbox" class="ya-coche" data-ligne="\d+"( checked)?>/g, '<input type="checkbox" disabled$1>')
    .replace(/<span data-image-md="[^"]*" data-nom="([^"]*)">[^<]*<\/span>/g, (_, ecrit) => {
      const n = desechapper(ecrit);
      return baliseImage(n, images[n]);
    })
    .replace(/<pre data-diagramme="\d+">(<code>([\s\S]*?)<\/code><\/pre>)/g, (_, reste, code) => {
      const image = images[desechapper(code)];
      return image ? `<div class="ya-diagramme">${balise(image.png, "Diagramme", image)}</div>` : `<pre>${reste}`;
    })
    .replace(/<a ([^>]*)>([\s\S]*?)<\/a>/g, (_, attributs, texteLien) => {
      const href = /href="([^"]*)"/.exec(attributs)[1];
      return /^(https?:\/\/|#)/i.test(href) ? `<a href="${href}">${texteLien}</a>` : texteLien; // seuls un lien web et une ancre du document restent des liens
    });
}

/**
 * Le fichier HTML d'un markdown `texte` d'onglet `nom`, rendu comme l'aperçu (voir « Document HTML » de C-008).
 * `couleurs` : valeurs des tokens du thème choisi (`tokensDuTheme`) ; `reglees` : la partie de ce thème des couleurs markdown réglées ;
 * `images` : `{ [clé]: { png, largeur, hauteur } }` de `rassembler` (`png` : adresse `data:`), clé : le nom écrit dans `![[nom]]` ou le texte du bloc mermaid ;
 * `largeur` : `etroite`, `moyenne` ou `pleine` ; `taille` : `petite`, `normale` ou `grande` ; `theme` : `clair` ou `sombre`.
 */
export function documentHtml(texte, nom, { couleurs, reglees = {}, images = {}, largeur = "moyenne", taille = "normale", theme = "clair" }) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${echapper(nom)}</title>
<style>
${feuille({ couleurs, reglees, largeur, taille, theme })}
</style>
</head>
<body>
<main>
${contenu(texte, nom, images)}</main>
</body>
</html>
`;
}
