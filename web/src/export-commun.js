// Parties communes des exports PDF (REQ-177) et HTML (REQ-260, DEC-159) côté navigateur : valeurs d'un thème, images et diagrammes
// du markdown rassemblés, téléchargement, un seul export à la fois et ses toasts.
import { adresseApercu, jetonApercu, listerChemins } from "./api.js";
import { resoudreImage, separerNom } from "./images-md.js";
import { jetonsMarkdown } from "./ui/apercu.js";
import { adresseDiagramme, chargerMermaid, dessinerTexte } from "./ui/diagramme.js";
import { afficher, retirer } from "./ui/toasts.js";
import { dessinerClasseurFichier, dessinerFichier, estClasseurMd, estDessin } from "./ui/dessin-md.js";

export const COUPURE = "connexion perdue";
const ATTENTE = 1000;
const ECHELLE_DIAGRAMME = 2;

/** Vrai pour un fichier markdown (`.md`, `.markdown`). */
export const estMarkdown = (chemin) => /\.(md|markdown)$/i.test(chemin);

export const coupure = () => new Error(COUPURE);

// Valeurs des tokens d'un thème (`"light"` ou `"dark"`), lues sur un élément dans ce thème : le thème de Yaide ne change pas.
export function tokensDuTheme(theme) {
  const el = document.createElement("div");
  el.dataset.theme = theme;
  el.hidden = true;
  document.body.append(el);
  const style = getComputedStyle(el);
  const lire = (nom) => style.getPropertyValue(nom).trim();
  const valeurs = {
    ink: lire("--ink"),
    inkMuted: lire("--ink-muted"),
    info: lire("--info"),
    bg200: lire("--bg-200"),
    apercuPage: lire("--apercu-page"),
    lineStrong: lire("--line-strong"),
    apercuFond: lire("--hover"), // `--apercu-fond` et `--apercu-entete` sont posés sur `:root` : ils gardent la valeur du thème courant
    apercuEntete: lire("--bg-400"),
    syn: Object.fromEntries(["keyword", "control", "string", "function", "number", "type", "variable", "comment", "punctuation"].map((n) => [n, lire(`--syn-${n}`)])),
  };
  el.remove();
  return valeurs;
}

// La CSP de Yaide n'autorise les images que de la page et en `data:` : pas d'adresse `blob:`.
const enAdresse = (blob) =>
  new Promise((resolve) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(lecteur.result);
    lecteur.readAsDataURL(blob);
  });

function chargerImage(adresse) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = adresse;
  });
}

// Image décodée → PNG `data:` ; `echelle` agrandit le dessin sans changer la taille annoncée.
function enPng(img, largeur, hauteur, echelle = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(largeur * echelle);
  canvas.height = Math.ceil(hauteur * echelle);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return { png: canvas.toDataURL("image/png"), largeur, hauteur };
}

function parcourir(jetons, visiter) {
  for (const t of jetons) {
    visiter(t);
    if (t.children) parcourir(t.children, visiter);
  }
}

/**
 * Images et whiteboards `![[nom]]` et diagrammes mermaid du document : `{ [clé]: { png, largeur, hauteur } }`. Ceux qui manquent ou ne se lisent pas restent du texte.
 * `png` est une adresse `data:` : un PNG pour le PDF ; avec `html`, l'image garde son `data:` d'origine et mermaid son SVG (le whiteboard reste un PNG à l'échelle 2).
 */
export async function rassembler(chemin, texte, { html = false } = {}) {
  const images = {};
  const noms = new Set();
  const dessins = new Set();
  parcourir(jetonsMarkdown(texte), (t) => {
    if (t.type === "image_md") noms.add(t.content);
    else if (t.type === "fence" && t.info.trim().split(/\s+/)[0] === "mermaid") dessins.add(t.content);
  });
  if (noms.size) {
    const [liste, jeton] = await Promise.all([listerChemins(), jetonApercu()]);
    if (liste.coupure || !jeton) throw coupure();
    if (!liste.chemins) throw new Error((liste.message ?? "erreur").replace(/\.$/, ""));
    for (const nom of noms) {
      const fichier = resoudreImage(nom, chemin, liste.chemins);
      if (!fichier) continue;
      if (estClasseurMd(fichier)) {
        // Classeur (REQ-266) : la plage dessinée comme celle de l'aperçu, en PNG à l'échelle 2.
        let d;
        try {
          d = await dessinerClasseurFichier(fichier, separerNom(nom).suite);
        } catch {
          throw coupure();
        }
        const dessin = d && (await chargerImage(adresseDiagramme(d.svg)));
        if (dessin) images[nom] = enPng(dessin, d.largeur, d.hauteur, ECHELLE_DIAGRAMME);
        continue;
      }
      let r;
      try {
        r = await fetch(adresseApercu(jeton, fichier), { credentials: "same-origin" });
      } catch {
        throw coupure();
      }
      if (!r.ok) continue;
      if (estDessin(fichier)) {
        // Whiteboard ou kanban (REQ-179, REQ-261) : le dessin de l'aperçu, en PNG à l'échelle 2 comme mermaid, à sa taille annoncée.
        let d = null;
        try {
          d = dessinerFichier(fichier, await r.text());
        } catch {
          // illisible : la balise reste du texte
        }
        const dessin = d && (await chargerImage(adresseDiagramme(d.svg)));
        if (dessin) images[nom] = enPng(dessin, d.largeur, d.hauteur, ECHELLE_DIAGRAMME);
        continue;
      }
      const adresse = await enAdresse(await r.blob());
      const img = await chargerImage(adresse);
      if (!img) continue;
      const [largeur, hauteur] = [img.naturalWidth || 300, img.naturalHeight || 150];
      images[nom] = html ? { png: adresse, largeur, hauteur } : enPng(img, largeur, hauteur);
    }
  }
  if (dessins.size) {
    let mermaid;
    try {
      mermaid = await chargerMermaid();
    } catch {
      throw coupure();
    }
    for (const source of dessins) {
      const d = await dessinerTexte(mermaid, source);
      const adresse = d && adresseDiagramme(d.svg);
      const img = adresse && (await chargerImage(adresse));
      if (img) images[source] = html ? { png: adresse, largeur: d.largeur, hauteur: d.hauteur } : enPng(img, d.largeur, d.hauteur, ECHELLE_DIAGRAMME);
    }
  }
  return images;
}

export function telecharger(blob, nom) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

let enCours = false;

/**
 * Lance `produire()` (qui fabrique et télécharge le fichier) pour `cible` (`{ chemin, texte, focus }`, voir `pourExport` de l'éditeur),
 * `format` : « PDF » ou « HTML ». Un seul export à la fois, tous formats confondus ; aucun message s'il réussit, le toast « Export de … en <format>… »
 * au bout d'une seconde, le toast d'échec sinon. Le focus revient dans l'éditeur.
 */
export async function lancerExport({ cible, format, produire }) {
  if (!cible || enCours) return;
  enCours = true;
  const nom = cible.chemin.split("/").pop();
  cible.focus();
  const minuteur = setTimeout(() => afficher({ texte: `Export de ${nom} en ${format}…`, variante: "info", cause: "export", permanent: true }), ATTENTE);
  try {
    await produire();
    clearTimeout(minuteur);
    retirer("export");
  } catch (e) {
    clearTimeout(minuteur);
    retirer("export");
    // `pdf.js` préfixe le nom de l'onglet à ses erreurs : le toast ne le montre pas.
    const raison = String(e?.message ?? "erreur").replace(`${nom} : `, "").replace(/\.$/, "");
    const texteErreur = raison === COUPURE ? `Export en ${format} impossible : connexion perdue. Réessayez au retour.` : `Export en ${format} impossible : ${raison}. Réessayez.`;
    afficher({ texte: texteErreur, variante: "erreur", cause: "export" });
  } finally {
    enCours = false;
  }
}
