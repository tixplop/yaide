// C-021 : barre « Mise en forme des cellules » d'un classeur (REQ-264) : style de la cellule active ou de la plage, appliqué aussitôt par le moteur (DEC-162).
import { estMac } from "../references.js";
import { bouton } from "./bouton.js";
import { champ } from "./champ.js";
import { correspond } from "../raccourcis.js";
import { bordureParDefaut, ouvrirBordures } from "./classeur-bordures.js";
import { noterPas } from "./classeur-historique.js";
import { ouvrirAutreFormat, ouvrirPalette, popoverOuvert } from "./classeur-palette.js";

const POLICES = ["Calibri", "Arial", "Times New Roman", "Courier New", "Verdana", "Georgia", "Liberation Sans"];
const TAILLES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72].map(String);
const FORMATS = [
  ["Standard", "general"],
  ["Nombre", "#,##0.00"],
  ["Monétaire", '#,##0.00 "€"'],
  ["Pourcentage", "0%"],
  ["Date", "dd/mm/yyyy"],
  ["Heure", "hh:mm:ss"],
  ["Texte", "@"],
];
const AUTRE_FORMAT = "Autre format…";
const horizontal = (valeur) => ({ lire: (s) => s.alignment?.horizontal === valeur, chemin: "alignment.horizontal", valeur, retour: "general" });
const vertical = (valeur) => ({ lire: (s) => (s.alignment?.vertical ?? "bottom") === valeur, chemin: "alignment.vertical", valeur });
const police = (chemin, cle) => ({ lire: (s) => s.font[cle] === true, chemin });
const couleur = (nom, icone, lire, defaut, chemin, aucun) => ({ nom, icone, couleur: { lire, defaut, chemin, aucun } });

// Les sept groupes, dans l'ordre de la barre. Une bascule : `lire(style)` dit si elle est pressée ; sans `valeur`, le choix inverse l'état.
const GROUPES = [
  [{ liste: "police" }, { liste: "taille" }],
  [
    { nom: "Gras", icone: "bold", ...police("font.b", "b"), touche: "B", commande: "gras" },
    { nom: "Italique", icone: "italic", ...police("font.i", "i"), touche: "I", commande: "italique" },
    { nom: "Souligné", icone: "underline", ...police("font.u", "u"), touche: "U", commande: "souligne" },
    { nom: "Barré", icone: "strikethrough", ...police("font.strike", "strike") },
  ],
  [
    couleur("Couleur du texte", "couleur-texte", (s) => s.font.color, "var(--classeur-encre)", "font.color", "Automatique"),
    couleur("Couleur du fond", "couleur-fond", (s) => s.fill.color, "var(--classeur-papier)", "fill.color", "Aucun fond"),
    { nom: "Bordures", icone: "bordures", ouvre: true },
  ],
  [
    { nom: "À gauche", icone: "text-align-start", ...horizontal("left") },
    { nom: "Au centre", icone: "text-align-center", ...horizontal("center") },
    { nom: "À droite", icone: "text-align-end", ...horizontal("right") },
    { nom: "Justifié", icone: "text-align-justify", ...horizontal("justify") },
  ],
  [
    { nom: "En haut", icone: "position-haut", ...vertical("top") },
    { nom: "Au milieu", icone: "position-milieu", ...vertical("center") },
    { nom: "En bas", icone: "position-bas", ...vertical("bottom") },
  ],
  [
    { nom: "Renvoyer à la ligne", icone: "wrap-text", lire: (s) => s.alignment?.wrap_text === true, chemin: "alignment.wrap_text" },
    { nom: "Fusionner", icone: "table-cells-merge", fusion: true },
  ],
  [{ liste: "format" }],
];

// Une liste compacte : la valeur de la cellule s'ajoute (en tête, ou avant « Autre format… ») si elle n'y est pas.
function majListe(select, valeur, texte = valeur) {
  select.querySelector("option[data-ajoutee]")?.remove();
  if (![...select.options].some((o) => o.value === valeur)) {
    const o = new Option(texte, valeur);
    o.dataset.ajoutee = "";
    select.insertBefore(o, select.querySelector(`option[value="${AUTRE_FORMAT}"]`) ?? select.firstChild);
  }
  select.value = valeur;
}

/**
 * `barreCellules({ modele, etat, grille, surChangement })` → `<div role="toolbar">`. `etat` : celui de la grille (feuille, cellule active, plage) ; `grille` : sa zone (`focaliser()`), qui reçoit Ctrl+B, Ctrl+I, Ctrl+U et Alt+F10.
 * `surChangement()` : après chaque choix (le modèle a changé : un pas d'annulation, noté par `noterPas`). `afficher()` relit le style de la cellule active.
 */
export function barreCellules({ modele, etat, grille, surChangement }) {
  const racine = document.createElement("div");
  racine.className = "ya-classeur-outils";
  racine.setAttribute("role", "toolbar");
  racine.setAttribute("aria-label", "Mise en forme des cellules");
  const mac = estMac();

  const aire = () => {
    const p = etat.plage ?? { ligne1: etat.active.ligne, colonne1: etat.active.colonne, ligne2: etat.active.ligne, colonne2: etat.active.colonne };
    return { sheet: etat.feuille, row: p.ligne1, column: p.colonne1, width: p.colonne2 - p.colonne1 + 1, height: p.ligne2 - p.ligne1 + 1 };
  };
  const fusionActive = () => modele.getMergedCells(etat.feuille).find((f) => etat.active.ligne >= f.row && etat.active.ligne < f.row + f.height && etat.active.colonne >= f.column && etat.active.colonne < f.column + f.width);
  const styleActif = () => modele.getCellStyle(etat.feuille, etat.active.ligne, etat.active.colonne).style;
  const valide = () => {
    noterPas(modele);
    surChangement();
  };
  const appliquer = (chemin, valeur) => {
    modele.updateRangeStyle(aire(), chemin, valeur);
    valide();
  };
  // Le moteur ne change pas le nom de la police par `updateRangeStyle` : on colle le style de chaque cellule avec la nouvelle police, en un pas.
  const appliquerPolice = (nom) => {
    const a = aire();
    const styles = Array.from({ length: a.height }, (_, i) =>
      Array.from({ length: a.width }, (_, j) => {
        const s = structuredClone(modele.getCellStyle(a.sheet, a.row + i, a.column + j).style);
        Object.assign(s.font, { name: nom, scheme: "none" });
        return s;
      }),
    );
    modele.setSelectedSheet(a.sheet);
    modele.setSelectedRange(a.row, a.column, a.row + a.height - 1, a.column + a.width - 1);
    modele.onPasteStyles(styles);
    valide();
  };

  const versGrille = () => grille.focaliser();
  const bordure = bordureParDefaut(); // style et couleur du trait, gardés tant que la barre vit
  const controles = [];
  const majs = []; // une fonction par contrôle : relit le style actif
  let souris = false; // le dernier choix d'une liste vient de la souris : le focus retourne à la grille
  const liste = (libelle, options, largeur, choisir, lire) => {
    const c = champ({ libelle, type: "liste", libelleMasque: true, options });
    const select = c.querySelector("select");
    c.classList.add("ya-classeur-liste", largeur);
    select.addEventListener("change", () => {
      const retour = choisir(select.value);
      if (retour !== false && souris) grille.focaliser();
      souris = false;
    });
    controles.push(select);
    majs.push((s) => lire(select, s));
    return c;
  };
  const listes = {
    police: () => liste("Police", POLICES, "ya-classeur-police", appliquerPolice, (sel, s) => majListe(sel, s.font.name)),
    taille: () => liste("Taille de la police", TAILLES, "ya-classeur-taille", (v) => appliquer("font.size", v), (sel, s) => majListe(sel, String(s.font.sz))),
    // « Autre format… » ouvre le popover « Code du format » (le focus y va) ; la liste reprend le format de la cellule quand il se ferme.
    format: () =>
      liste(
        "Format des nombres",
        [...FORMATS.map(([texte, valeur]) => ({ valeur, texte })), AUTRE_FORMAT],
        "ya-classeur-format",
        autreFormat,
        (sel, s) => majListe(sel, s.num_fmt),
      ),
  };

  function autreFormat(v) {
    if (v !== AUTRE_FORMAT) return appliquer("num_fmt", v);
    const select = controles.find((c) => c.tagName === "SELECT" && c.closest(".ya-classeur-format"));
    ouvrirAutreFormat({ ancre: select, code: styleActif().num_fmt, surCode: (code) => appliquer("num_fmt", code), versGrille, apres: () => racine.afficher() });
    return false;
  }
  const bascules = []; // [bouton, definition]
  for (const defs of GROUPES) {
    const groupe = document.createElement("div");
    groupe.className = "ya-classeur-outils-groupe";
    for (const def of defs) {
      if (def.liste) {
        groupe.append(listes[def.liste]());
        continue;
      }
      const b = bouton({
        icone: def.icone,
        variante: "discret",
        nomAccessible: def.nom,
        positionInfoBulle: "dessous",
        ...(def.touche && { raccourci: `${mac ? "Cmd" : "Ctrl"}+${def.touche}`, touche: `${mac ? "Meta" : "Control"}+${def.touche}` }),
        ...(def.lire || def.fusion ? { presse: false } : {}),
        ...(def.ouvre || def.couleur ? { ouvreDialogue: true } : {}),
      });
      if (def.fusion) b.addEventListener("click", fusionner);
      else if (def.chemin) b.addEventListener("click", () => bascule(def));
      if (def.couleur || def.ouvre) {
        b.setAttribute("aria-expanded", "false");
        b.addEventListener("click", () => (popoverOuvert(b) ? popoverOuvert(b).fermer() : def.ouvre ? ouvrirBordures({ ancre: b, modele, aire, choix: bordure, valide, versGrille }) : palette(b, def.couleur, def.nom)));
      }
      controles.push(b);
      bascules.push([b, def]);
      groupe.append(b.enveloppe);
    }
    racine.append(groupe);
  }

  function palette(ancre, { lire, chemin, aucun }, nom) {
    ouvrirPalette({ ancre, nom, aucun, actuelle: lire(styleActif()) && modele.resolveColor(lire(styleActif())), versGrille, surChoix: (hex) => appliquer(chemin, hex ?? "") });
  }
  function bascule(def) {
    const presse = def.lire(styleActif());
    if (presse && def.valeur !== undefined && def.retour === undefined) return; // « En bas » déjà pressé : rien à refaire
    appliquer(def.chemin, def.valeur === undefined ? String(!presse) : presse ? def.retour ?? def.valeur : def.valeur);
  }
  function fusionner() {
    const f = fusionActive();
    if (f) modele.unmergeCells({ sheet: etat.feuille, row: f.row, column: f.column, width: f.width, height: f.height });
    else modele.mergeCells(aire());
    valide();
  }

  racine.afficher = () => {
    const s = styleActif();
    const fusion = fusionActive();
    for (const [b, def] of bascules) {
      if (def.fusion) {
        b.setAttribute("aria-pressed", String(Boolean(fusion)));
        b.definirInactif(!fusion && (!etat.plage || (etat.plage.ligne1 === etat.plage.ligne2 && etat.plage.colonne1 === etat.plage.colonne2)));
      } else if (def.lire) b.setAttribute("aria-pressed", String(def.lire(s)));
      else if (def.couleur) b.style.setProperty("--barre-texte", (def.couleur.lire(s) && modele.resolveColor(def.couleur.lire(s))) || def.couleur.defaut);
    }
    for (const maj of majs) maj(s);
  };

  // Un seul arrêt de Tab : le dernier contrôle qui a eu le focus (« Police » au départ).
  let courant = 0;
  const arret = (i) => {
    controles[courant].tabIndex = -1;
    courant = i;
    controles[courant].tabIndex = 0;
  };
  for (const c of controles) c.tabIndex = -1;
  arret(0);
  racine.addEventListener("focusin", (ev) => {
    const i = controles.indexOf(ev.target);
    if (i >= 0) arret(i);
  });
  // La grille garde le focus au clic sur un bouton ; une liste s'ouvre normalement.
  racine.addEventListener("mousedown", (ev) => ev.target.closest("button") && ev.preventDefault());
  racine.addEventListener("pointerdown", () => (souris = true));
  racine.addEventListener("keydown", (ev) => {
    souris = false;
    const i = controles.indexOf(ev.target);
    if (i < 0 || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const cible = { ArrowLeft: Math.max(0, i - 1), ArrowRight: Math.min(controles.length - 1, i + 1), Home: 0, End: controles.length - 1 }[ev.key];
    if (cible !== undefined) {
      ev.preventDefault();
      controles[cible].focus();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      grille.focaliser();
    }
  });

  grille.addEventListener("keydown", (ev) => {
    if (ev.target.closest?.('.ya-classeur-saisie, [role="menu"]')) return;
    if (ev.key === "F10" && ev.altKey) {
      ev.preventDefault();
      controles[courant].focus();
      return;
    }
    const def = GROUPES[1].find((d) => d.commande && correspond(ev, d.commande));
    if (!def) return;
    ev.preventDefault();
    ev.stopPropagation();
    bascule(def);
  });
  return racine;
}
