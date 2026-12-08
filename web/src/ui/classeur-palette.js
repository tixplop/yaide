// C-021 : popovers de la barre « Mise en forme des cellules » d'un classeur (REQ-264) : « Palette » (couleur du texte, du fond, des bordures) et le socle des popovers « Bordures » et « Autre format ».
import { bouton } from "./bouton.js";
import { champ } from "./champ.js";
import { infoBulle } from "./info-bulle.js";
import { COULEUR } from "../reglages-interface.js";
import { NUANCIER } from "./palettes.js";

const MESSAGE_CODE = "Code invalide : # puis six chiffres ou lettres de A à F.";
const ouverts = []; // les popovers ouverts : un seul à la fois, sauf celui qu'un autre ouvre depuis son propre contenu

/** Ferme les popovers ouverts depuis `zone` (l'onglet du classeur se ferme ou n'est plus affiché), sans rendre le focus. */
export function fermerPopovers(zone) {
  for (const o of [...ouverts]) if (zone.contains(o.ancre)) o.fermer(false);
}

/** Le popover ouvert depuis `ancre`, s'il y en a un. */
export const popoverOuvert = (ancre) => ouverts.find((p) => p.ancre === ancre);

/**
 * `popover({ ancre, nom, classe, corps, cote, versGrille, apres })` : un `role="dialog"` non modal (`popover="manual"`) nommé `nom`, posé à 4 px de `ancre` (sous elle, ou à sa droite
 * si `cote` vaut `droite`), retourné pour rester dans la fenêtre. `corps(fermer)` donne son contenu ; `fermer(rendre)` : `"ancre"` (défaut), `"grille"` (`versGrille()`) ou `false`.
 * Échap, un clic dehors : il se ferme. `apres()` suit chaque fermeture.
 */
export function popover({ ancre, nom, classe, corps, cote = "dessous", versGrille, apres }) {
  for (const o of [...ouverts]) if (!o.racine.contains(ancre) || !o.ancre.isConnected) o.fermer(false); // un onglet fermé laisse son popover : il part à l'ouverture suivante
  const racine = document.createElement("div");
  racine.className = `ya-classeur-popover ${classe}`;
  racine.setAttribute("role", "dialog");
  racine.setAttribute("aria-label", nom);
  racine.setAttribute("popover", "manual");
  const p = { racine, ancre, fermer };
  const dedans = (cible) => racine.contains(cible) || ancre.contains(cible) || ouverts.some((o) => o !== p && racine.contains(o.ancre) && o.racine.contains(cible));
  const dehors = (ev) => (ancre.isConnected ? dedans(ev.target) || fermer("grille") : fermer(false));
  function fermer(rendre = "ancre") {
    const i = ouverts.indexOf(p);
    if (i < 0) return;
    ouverts.splice(i, 1);
    for (const o of [...ouverts]) if (racine.contains(o.ancre)) o.fermer(false);
    document.removeEventListener("pointerdown", dehors, true);
    racine.hidePopover?.();
    racine.remove();
    if (ancre.definirOuvert) ancre.definirOuvert(false);
    else ancre.setAttribute("aria-expanded", "false");
    apres?.();
    if (rendre === "grille") versGrille();
    else if (rendre) ancre.focus();
  }
  racine.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    fermer();
  });
  racine.append(...corps(fermer));
  document.body.append(racine);
  racine.showPopover?.();
  if (ancre.definirOuvert) ancre.definirOuvert(true);
  else ancre.setAttribute("aria-expanded", "true");
  // Posé à 4 px de l'ancre, sans sortir de la fenêtre.
  const r = ancre.getBoundingClientRect();
  const [l, h, L, H] = [racine.offsetWidth, racine.offsetHeight, window.innerWidth, window.innerHeight];
  let x = cote === "droite" ? r.right + 4 : r.left;
  let y = cote === "droite" ? r.top : r.bottom + 4;
  if (cote === "droite" && x + l > L - 4) x = r.left - 4 - l;
  if (cote !== "droite" && y + h > H && r.top - 4 - h >= 0) y = r.top - 4 - h;
  racine.style.left = `${Math.max(4, Math.min(x, L - l - 4))}px`;
  racine.style.top = `${Math.max(4, Math.min(y, H - h - 4))}px`;
  ouverts.push(p);
  racine.querySelector("[data-depart]")?.focus();
  document.addEventListener("pointerdown", dehors, true);
  return p;
}

const normalise = (hex) => hex?.toUpperCase();

/**
 * `ouvrirPalette({ ancre, nom, aucun, actuelle, surChoix, versGrille, cote, apres })` : la palette de `ancre`. `aucun` : « Automatique » ou « Aucun fond » ; `actuelle` : `#RRGGBB` de la cellule active (ou rien).
 * `surChoix(hex)` : `#RRGGBB` en majuscules, ou `null` pour « Automatique » / « Aucun fond » ; `fermerApres` (défaut vrai) : la palette se ferme après un choix, le focus va au bouton (la grille si c'est un clic à la souris).
 */
export function ouvrirPalette({ ancre, nom, aucun, actuelle, surChoix, versGrille, cote, fermerApres = true, apres }) {
  const courante = normalise(actuelle);
  return popover({
    ancre,
    nom,
    classe: "ya-classeur-palette",
    cote,
    versGrille,
    apres,
    corps: (fermer) => {
      const choisir = (hex, ev) => {
        surChoix(hex);
        if (fermerApres) fermer(ev?.detail > 0 ? "grille" : "ancre");
      };
      const ligne = document.createElement("button");
      ligne.type = "button";
      ligne.className = "ya-classeur-palette-ligne";
      const carre = document.createElement("span");
      carre.className = `ya-classeur-carre ${aucun === "Aucun fond" ? "ya-classeur-carre-aucun" : "ya-classeur-carre-auto"}`;
      carre.setAttribute("aria-hidden", "true");
      ligne.append(carre, aucun);
      ligne.addEventListener("click", (ev) => choisir(null, ev));

      const nuancier = document.createElement("div");
      nuancier.className = "ya-classeur-nuancier";
      const cases = NUANCIER.map(([couleur, hex]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ya-classeur-case";
        b.setAttribute("aria-label", `${couleur}, ${hex}`);
        b.setAttribute("aria-pressed", String(hex === courante));
        b.tabIndex = -1;
        const c = document.createElement("span");
        c.className = "ya-classeur-carre";
        c.style.setProperty("--carre", hex);
        c.setAttribute("aria-hidden", "true");
        b.append(c);
        b.addEventListener("click", (ev) => choisir(hex, ev));
        infoBulle({ texte: `${couleur}, ${hex}`, ancre: b });
        nuancier.append(b);
        return b;
      });
      const depart = Math.max(0, NUANCIER.findIndex(([, hex]) => hex === courante));
      cases[depart].tabIndex = 0;
      nuancier.addEventListener("keydown", (ev) => {
        const i = cases.indexOf(ev.target);
        const cible = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - 10, ArrowDown: i + 10 }[ev.key];
        if (i < 0 || cible === undefined) return;
        ev.preventDefault();
        if (cible < 0 || cible >= cases.length) return;
        cases[i].tabIndex = -1;
        cases[cible].tabIndex = 0;
        cases[cible].focus();
      });

      const code = champ({ libelle: "Code", indication: "#RRGGBB", valeur: courante && !NUANCIER.some(([, hex]) => hex === courante) ? courante : "" });
      code.classList.add("ya-classeur-code");
      const saisie = code.querySelector("input");
      const alerte = document.createElement("div");
      alerte.className = "champ-erreur ya-classeur-alerte";
      alerte.id = `${saisie.id}-erreur`;
      alerte.setAttribute("role", "alert");
      const appliquer = (ev) => {
        const texte = saisie.value.trim();
        if (!COULEUR.test(texte)) {
          alerte.textContent = MESSAGE_CODE;
          saisie.setAttribute("aria-invalid", "true");
          saisie.setAttribute("aria-describedby", alerte.id);
          return;
        }
        choisir(normalise(texte), ev);
      };
      saisie.addEventListener("input", () => {
        alerte.textContent = "";
        saisie.removeAttribute("aria-invalid");
        saisie.removeAttribute("aria-describedby");
      });
      saisie.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        appliquer(ev);
      });
      const valider = bouton({ libelle: "Appliquer" });
      valider.addEventListener("click", appliquer);
      const bas = document.createElement("div");
      bas.className = "ya-classeur-palette-code";
      bas.append(code, valider);

      // Tab reste dans la palette : en-tête, nuancier (sa case courante), « Code », « Appliquer », puis de nouveau l'en-tête.
      cases[depart].dataset.depart = "";
      const tab = (ev) => {
        if (ev.key !== "Tab") return;
        const arrets = [ligne, nuancier.querySelector('[tabindex="0"]'), saisie, valider];
        const k = cases.includes(ev.target) ? 1 : arrets.indexOf(ev.target);
        ev.preventDefault();
        arrets[(k + (ev.shiftKey ? arrets.length - 1 : 1)) % arrets.length].focus();
      };
      for (const e of [ligne, nuancier, saisie, valider]) e.addEventListener("keydown", tab);
      const racine = [ligne, nuancier, bas, alerte];
      return racine;
    },
  });
}

/** `ouvrirAutreFormat({ ancre, code, surCode, versGrille, apres })` : le popover « Code du format » (240 px) ; Entrée ou « Appliquer » : `surCode(code)`, il se ferme et le focus revient à `ancre`. Échap : rien ne change. */
export function ouvrirAutreFormat({ ancre, code, surCode, versGrille, apres }) {
  return popover({
    ancre,
    nom: "Autre format",
    classe: "ya-classeur-autre-format",
    versGrille,
    apres,
    corps: (fermer) => {
      const zone = champ({ libelle: "Code du format", valeur: code });
      zone.classList.add("ya-classeur-code");
      const saisie = zone.querySelector("input");
      saisie.dataset.depart = "";
      const appliquer = () => {
        surCode(saisie.value.trim() || "general");
        fermer();
      };
      saisie.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        appliquer();
      });
      const valider = bouton({ libelle: "Appliquer" });
      valider.addEventListener("click", appliquer);
      queueMicrotask(() => saisie.select());
      return [zone, valider];
    },
  });
}
