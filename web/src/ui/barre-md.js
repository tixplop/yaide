import { bouton } from "./bouton.js";
import { abonner, afficher, ariaKeyshortcuts, toucheDe } from "../raccourcis.js";
import { gras, italique, souligne, barre, codeEnLigne, lien, image, whiteboard, titre, citation, listePuces, listeNumerotee, blocCode, tableau, separateur } from "./mise-en-forme.js";

// Barre « Mise en forme » (REQ-170, C-008) : quinze boutons à icône en quatre groupes, posés au-dessus d'un éditeur
// markdown en mode hybride. Chaque bouton applique une action de `mise-en-forme.js` à l'éditeur, qui garde le focus.

const GROUPES = [
  [["Titre", "heading", titre]],
  [
    ["Gras", "bold", gras, "gras"],
    ["Italique", "italic", italique, "italique"],
    ["Souligné", "underline", souligne, "souligne"],
    ["Barré", "strikethrough", barre],
    ["Code en ligne", "code", codeEnLigne],
    ["Lien", "link", lien],
    ["Image", "image", image],
    ["Whiteboard", "workflow", whiteboard],
  ],
  [
    ["Citation", "text-quote", citation],
    ["Liste à puces", "liste-puces", listePuces],
    ["Liste numérotée", "list-ordered", listeNumerotee],
    ["Bloc de code", "square-code", blocCode],
  ],
  [
    ["Tableau", "table", tableau],
    ["Séparateur", "separator-horizontal", separateur],
  ],
];

// Valeurs d'option de `bouton` pour le raccourci actuel d'une commande ; rien sans raccourci.
const infoTouche = (commande) => (commande && toucheDe(commande) !== null ? { raccourci: afficher(toucheDe(commande)), touche: ariaKeyshortcuts(commande) } : {});

let compteur = 0;

/** Rend l'élément `div.ya-barre-md` ; `detruire()` retire l'écouteur d'Alt+F10 posé sur l'éditeur. */
export function barreMd({ vue }) {
  const racine = document.createElement("div");
  racine.className = "ya-barre-md";
  racine.setAttribute("role", "toolbar");
  racine.setAttribute("aria-label", "Mise en forme");
  vue.contentDOM.id ||= `ya-editeur-md-${++compteur}`;
  racine.setAttribute("aria-controls", vue.contentDOM.id);

  const boutons = [];
  const suivis = []; // boutons dont le raccourci suit le registre : [bouton, nom, commande]
  for (const defs of GROUPES) {
    const groupe = document.createElement("div");
    groupe.className = "ya-barre-md-groupe";
    for (const [nom, icone, action, commande] of defs) {
      const b = bouton({
        icone,
        variante: "discret",
        nomAccessible: nom,
        positionInfoBulle: "dessus",
        ...infoTouche(commande),
      });
      if (commande) suivis.push([b, nom, commande]);
      b.tabIndex = -1;
      b.addEventListener("click", () => {
        vue.dispatch(action(vue.state));
        vue.focus();
      });
      boutons.push(b);
      groupe.append(b.enveloppe);
    }
    racine.append(groupe);
  }

  // Un seul arrêt de Tab : le dernier bouton qui a eu le focus (« Titre » au départ).
  let courant = 0;
  const arret = (i) => {
    boutons[courant].tabIndex = -1;
    courant = i;
    boutons[courant].tabIndex = 0;
  };
  arret(0);
  racine.addEventListener("focusin", (ev) => {
    const i = boutons.indexOf(ev.target);
    if (i >= 0) arret(i);
  });

  // L'éditeur garde le focus, sa sélection et son défilement.
  racine.addEventListener("mousedown", (ev) => ev.preventDefault());

  racine.addEventListener("keydown", (ev) => {
    const i = boutons.indexOf(ev.target);
    if (i < 0 || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    let cible = null;
    if (ev.key === "ArrowLeft") cible = Math.max(0, i - 1);
    else if (ev.key === "ArrowRight") cible = Math.min(boutons.length - 1, i + 1);
    else if (ev.key === "Home") cible = 0;
    else if (ev.key === "End") cible = boutons.length - 1;
    if (cible !== null) {
      ev.preventDefault();
      boutons[cible].focus();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      vue.focus();
    } else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      boutons[i].click();
    }
  });

  // Alt+F10 (Option+F10 sur macOS) : le focus va sur l'arrêt de la barre, la sélection reste.
  const alt = (ev) => {
    if (ev.key !== "F10" || !ev.altKey || !racine.isConnected) return;
    ev.preventDefault();
    boutons[courant].focus();
  };
  vue.contentDOM.addEventListener("keydown", alt);
  // Un raccourci réglé pendant que la barre est ouverte met à jour l'info-bulle et `aria-keyshortcuts`.
  const desabonner = abonner(() => {
    for (const [b, nom, commande] of suivis) {
      const { raccourci, touche } = infoTouche(commande);
      b.definirInfoBulle(raccourci ? `${nom} (${raccourci})` : nom);
      if (touche) b.setAttribute("aria-keyshortcuts", touche);
      else b.removeAttribute("aria-keyshortcuts");
    }
  });
  racine.detruire = () => {
    vue.contentDOM.removeEventListener("keydown", alt);
    desabonner();
  };
  return racine;
}
