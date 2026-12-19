import { journaliser } from "../journal.js";
import { message, pourcentage } from "./message.js";

const SEVERITE = { info: "information", succes: "information", alerte: "avertissement", erreur: "erreur" };

// Zone des toasts (C-010) et son API. Une seule zone à la fois : celle que le cadre a créée en dernier.
export const MAX_TOASTS = 4;
const DELAI = 6000;

let zone = null;
let repli = () => {};
let liste = []; // { el, texte, variante, fort, cause, timer, survol, focus }

const fermerDe = (t) => t.el.querySelector("button[aria-label='Fermer']");

export function zoneToasts({ repli: rappel } = {}) {
  zone = document.createElement("div");
  zone.className = "ya-toasts";
  repli = rappel ?? (() => {});
  liste = [];
  return zone;
}

function armer(t) {
  clearTimeout(t.timer);
  t.timer = undefined;
  if ((t.variante === "info" || t.variante === "succes") && !t.fort && !t.permanent && !t.survol && !t.focus) {
    t.timer = setTimeout(() => enlever(t, false), DELAI);
  }
}

// Retire le toast ; le focus passe au « Fermer » suivant, sinon au précédent, sinon au rappel du cadre.
function enlever(t, forcerFocus) {
  const i = liste.indexOf(t);
  if (i < 0) return;
  const avaitFocus = forcerFocus || t.el.contains(document.activeElement);
  clearTimeout(t.timer);
  liste.splice(i, 1);
  Element.prototype.remove.call(t.el);
  if (!avaitFocus) return;
  const voisin = [...liste.slice(i), ...liste.slice(0, i).reverse()].map(fermerDe).find(Boolean);
  if (voisin) voisin.focus();
  else repli();
}

// `journal: false` : la ligne est écrite par le serveur (toasts des agents déclenchés, REQ-173).
// `permanent` : un toast info ou succes qui ne part pas au bout de 6 s ; son appelant le retire (`retirer`) ou sa croix.
// `progression` (0 à 100) : pourcentage après le texte, changé sur place ; un toast `installation:<programme>` ne part pas au bout de 6 s.
export function afficher({ texte, variante = "info", detail, fort = false, cause, permanent = false, journal = true, progression } = {}) {
  if (!zone) throw new Error("toasts : zone absente, créez le cadre d'abord");
  if (journal) journaliser({ severite: SEVERITE[fort ? "alerte" : variante] ?? "information", message: texte, detail });
  const existant = liste.find((t) => t.texte === texte);
  if (existant) {
    if (progression !== undefined) majProgression(existant.el, progression);
    armer(existant);
    return existant.el;
  }
  const el = message({ texte, variante: fort ? "alerte" : variante, detail, fort, presentation: "toast", cause, progression });
  const t = { el, texte, variante: fort ? "alerte" : variante, fort, permanent: permanent || (variante === "info" && cause?.startsWith("installation:") === true), cause, timer: undefined, survol: false, focus: false };
  if (liste.length >= MAX_TOASTS) {
    const ancien = liste.find((x) => !x.fort);
    if (ancien) enlever(ancien, false);
  }
  // Ajouté vide, texte posé à l'image suivante : lu même dans une zone qui vient d'apparaître.
  const zt = el.querySelector(".message-texte");
  zt.firstChild.nodeValue = "";
  requestAnimationFrame(() => {
    zt.firstChild.nodeValue = t.texte;
  });
  el.addEventListener("pointerenter", () => ((t.survol = true), armer(t)));
  el.addEventListener("pointerleave", () => ((t.survol = false), armer(t)));
  el.addEventListener("focusin", () => ((t.focus = true), armer(t)));
  el.addEventListener("focusout", (ev) => {
    if (el.contains(ev.relatedTarget)) return;
    t.focus = false;
    armer(t);
  });
  // « Fermer » : en phase de capture, pour connaître ses voisins avant que le toast ne parte.
  el.addEventListener(
    "click",
    (ev) => {
      if (!ev.target.closest("button[aria-label='Fermer']")) return;
      ev.stopPropagation();
      enlever(t, true);
    },
    true,
  );
  // Les vues gardent l'élément rendu et le retirent par `remove()` : il passe par la zone, qui rend le focus.
  el.remove = () => enlever(t, false);
  liste.push(t);
  zone.append(el);
  armer(t);
  return el;
}

function majProgression(el, valeur) {
  const p = el.querySelector(".message-progression");
  if (p) p.replaceWith(pourcentage(valeur));
  else el.querySelector(".message-texte").append(pourcentage(valeur));
}

export const nombreToasts = () => liste.length;

export function retirer(cause) {
  for (const t of liste.filter((x) => x.cause !== undefined && x.cause === cause)) enlever(t, false);
}

export function changerTexte(cause, texte) {
  const t = liste.find((x) => x.cause !== undefined && x.cause === cause);
  if (!t) return;
  t.texte = texte;
  t.el.querySelector(".message-texte").firstChild.nodeValue = texte;
}
