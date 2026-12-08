// C-021 « Redimensionner » (REQ-269) : séparations des en-têtes, glisser pour changer la largeur d'une colonne ou la hauteur d'une ligne, trait de la future limite.
const TAILLE_MIN = 10;

/** Zone de prise (6 px, `aria-hidden`, sans rôle) du bord droit d'un en-tête de colonne (`axe` « colonne ») ou du bord bas d'un en-tête de ligne (« ligne »). */
export function separation(axe, indice) {
  const e = document.createElement("div");
  e.className = "ya-classeur-separation";
  e.dataset.axe = axe;
  e.dataset.indice = String(indice);
  e.setAttribute("aria-hidden", "true");
  return e;
}

/** Trait de la future limite : 4 px centrés sur `bord`, sur `longueur` px à partir de `debut` (le haut ou le bord gauche visible). */
export function trait(axe, bord, debut, longueur) {
  const e = document.createElement("div");
  e.className = "ya-classeur-trait-taille";
  e.setAttribute("aria-hidden", "true");
  e.dataset.axe = axe;
  if (axe === "colonne") Object.assign(e.style, { left: `${bord - 2}px`, top: `${debut}px`, width: "4px", height: `${longueur}px` });
  else Object.assign(e.style, { top: `${bord - 2}px`, left: `${debut}px`, height: "4px", width: `${longueur}px` });
  return e;
}

/** Décale d'`ecart` px les bords cumulés de `indice` à `n` : la grille suit le pointeur sans tout remesurer. */
export function decaler(cumul, n, indice, ecart) {
  for (let i = indice; i <= n; i++) cumul[i] += ecart;
}

/**
 * Glisser d'une séparation commencé par `debut` (pointerdown) : `surMouvement(taille)` à chaque changement (10 px au plus juste),
 * `surFin(taille, valide)` une fois : `valide` faux pour Échap, une perte de focus de la fenêtre ou une annulation du pointeur (`taille` = `base`).
 */
export function glisser({ zone, debut, axe, base, surMouvement, surFin }) {
  const origine = axe === "colonne" ? debut.clientX : debut.clientY;
  const page = document.documentElement.classList;
  const classe = axe === "colonne" ? "poignee-glisse-vertical" : "poignee-glisse-horizontal"; // curseur et sélection de toute la page (poignee.js)
  page.add(classe);
  if (debut.pointerId !== undefined) zone.setPointerCapture?.(debut.pointerId);
  let taille = base;
  const bouger = (e) => {
    const t = Math.max(TAILLE_MIN, base + (axe === "colonne" ? e.clientX : e.clientY) - origine);
    if (t === taille) return;
    taille = t;
    surMouvement(t);
  };
  const finir = (valide) => {
    zone.removeEventListener("pointermove", bouger);
    zone.removeEventListener("pointerup", relacher);
    zone.removeEventListener("pointercancel", annuler);
    document.removeEventListener("keydown", touche, true);
    window.removeEventListener("blur", annuler);
    page.remove(classe);
    if (debut.pointerId !== undefined) zone.releasePointerCapture?.(debut.pointerId);
    surFin(valide ? taille : base, valide);
  };
  const relacher = () => finir(true);
  const annuler = () => finir(false);
  const touche = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finir(false);
  };
  zone.addEventListener("pointermove", bouger);
  zone.addEventListener("pointerup", relacher);
  zone.addEventListener("pointercancel", annuler);
  document.addEventListener("keydown", touche, true);
  window.addEventListener("blur", annuler);
}
