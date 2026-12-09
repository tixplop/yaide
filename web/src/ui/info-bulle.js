const POSITIONS = ["dessous", "dessus", "droite", "gauche"];
const DELAI = 400;

let ouverte = null;
let ancreOuverte = null;
let ecoutes = false;

// Écouteurs du document, posés une seule fois pour toutes les info-bulles.
function ecouterDocument() {
  if (ecoutes) return;
  ecoutes = true;
  // En capture : un shell qui arrête la propagation reçoit sa touche, la bulle se ferme quand même.
  document.addEventListener("keydown", surEchap, true);
  // Une ancre retirée du DOM ne reçoit plus d'événements : la bulle se ferme au prochain mouvement.
  document.addEventListener("pointermove", () => {
    if (ouverte && !ancreOuverte.isConnected) fermer();
  });
}

// Position (coin haut gauche) d'une bulle autour d'une ancre, retournée puis bornée pour rester dans la fenêtre.
// `calee` « droite » (version de la barre d'état, REQ-241) : le bord droit de la bulle sur celui de l'ancre, pour « dessus » et « dessous » ;
// « gauche » (« À propos de Yaide », REQ-251) : le bord gauche sur celui de l'ancre.
export function placer(a, b, position, fenetre, calee) {
  let left;
  let top;
  const centreX = a.left + a.width / 2 - b.largeur / 2;
  if (position === "droite" || position === "gauche") {
    left = position === "droite" ? a.right : a.left - b.largeur;
    if (position === "droite" && left + b.largeur > fenetre.largeur) left = a.left - b.largeur;
    if (position === "gauche" && left < 0) left = a.right;
    top = a.top + a.height / 2 - b.hauteur / 2;
  } else {
    left = calee === "droite" ? a.right - b.largeur : calee === "gauche" ? a.left : centreX;
    top = position === "dessus" ? a.top - b.hauteur : a.bottom;
    if (position === "dessous" && top + b.hauteur > fenetre.hauteur) top = a.top - b.hauteur;
    if (position === "dessus" && top < 0) top = a.bottom;
  }
  left = Math.max(0, Math.min(left, fenetre.largeur - b.largeur));
  top = Math.max(0, Math.min(top, fenetre.hauteur - b.hauteur));
  return { left, top };
}

function fermer() {
  if (!ouverte) return;
  const b = ouverte;
  ouverte = null;
  ancreOuverte = null;
  b.dataset.ouverte = "false";
  if (b.hidePopover) b.hidePopover();
  b.remove();
}

// Ferme la bulle ouverte si son ancre est dans la zone (zone repliée).
export function fermerInfoBulleDans(zone) {
  if (ouverte && zone.contains(ancreOuverte)) fermer();
}

function surEchap(e) {
  if (e.key === "Escape") fermer();
}

function poser(bulle, texte, entete) {
  bulle.replaceChildren();
  bulle.classList.toggle("ya-tooltip-lignes", Boolean(entete) || texte.includes("\n"));
  if (entete) {
    const e = document.createElement("span");
    e.className = "ya-tooltip-entete";
    e.textContent = `${entete}\n`;
    bulle.append(e);
  }
  bulle.append(texte);
}

function focusVisible(el) {
  return el.matches(":focus-visible");
}

// `entete` : première ligne en `--ink-muted` (ligne de « Historique », REQ-275) ; les sauts de ligne de `texte` sont gardés.
export function infoBulle({ texte, ancre, position = "dessous", enveloppe, calee, entete }) {
  if (!texte && !entete) throw new Error("infoBulle : texte requis");
  if (!ancre) throw new Error("infoBulle : ancre requise");
  if (!POSITIONS.includes(position)) throw new Error(`infoBulle : position inconnue « ${position} »`);
  const ecoute = enveloppe ?? ancre;
  const bulle = document.createElement("div");
  bulle.className = "info-bulle ya-tooltip";
  bulle.setAttribute("role", "tooltip");
  bulle.setAttribute("popover", "manual");
  poser(bulle, texte, entete);
  let minuterie = null;
  // Le texte vit dans l'élément : une bulle ouverte le montre aussitôt, une bulle fermée à sa prochaine ouverture.
  bulle.definirTexte = (t, e) => {
    if (!t) throw new Error("infoBulle : texte requis");
    poser(bulle, t, e);
  };
  // Affichage et fermeture sans le pointeur ni le focus de l'ancre : la ligne courante d'une liste au clavier.
  bulle.montrer = () => afficher();
  bulle.cacher = () => masquer();

  function afficher() {
    clearTimeout(minuterie);
    minuterie = null;
    if (ouverte === bulle || !ancre.isConnected || ancre.closest("[hidden]")) return;
    fermer();
    // Posée dans `body`, la bulle prend le thème de la zone de son ancre (REQ-143), sinon celui de `<html>`.
    const zone = ancre.parentElement?.closest("[data-theme]");
    if (zone && zone !== document.documentElement) bulle.dataset.theme = zone.dataset.theme;
    else delete bulle.dataset.theme;
    document.body.append(bulle);
    bulle.dataset.ouverte = "true";
    ouverte = bulle;
    ancreOuverte = ancre;
    if (bulle.showPopover) bulle.showPopover();
    const r = bulle.getBoundingClientRect();
    const p = placer(ecoute.getBoundingClientRect(), { largeur: r.width, hauteur: r.height }, position, { largeur: window.innerWidth, hauteur: window.innerHeight }, calee);
    bulle.style.left = `${p.left}px`;
    bulle.style.top = `${p.top}px`;
  }
  function masquer() {
    clearTimeout(minuterie);
    minuterie = null;
    if (ouverte === bulle) fermer();
  }

  ecoute.addEventListener("pointerenter", () => {
    clearTimeout(minuterie);
    minuterie = setTimeout(afficher, DELAI);
  });
  ecoute.addEventListener("pointerleave", (e) => {
    if (e.relatedTarget && bulle.contains(e.relatedTarget)) return;
    if (document.activeElement === ancre && focusVisible(ancre)) return;
    masquer();
  });
  bulle.addEventListener("pointerleave", (e) => {
    if (e.relatedTarget && ecoute.contains(e.relatedTarget)) return;
    if (document.activeElement === ancre && focusVisible(ancre)) return;
    masquer();
  });
  ancre.addEventListener("focus", () => {
    if (ancre.classList.contains("ya-focus-garde")) return;
    if (focusVisible(ancre)) afficher();
  });
  ancre.addEventListener("blur", masquer);
  ancre.addEventListener("click", masquer);
  ecouterDocument();
  return bulle;
}
