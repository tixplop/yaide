import { avatar } from "./avatar.js";
import { bouton } from "./bouton.js";
import { compteur } from "./compteur.js";
import { icone } from "./icones.js";
import { infoBulle } from "./info-bulle.js";
import { champ } from "./champ.js";
import { ouvertureParTouche } from "./menu.js";

const ORIENTATIONS = ["horizontale", "verticale"];
const TEINTES = ["jaune", "sarcelle", "orange", "rose", "vert", "violet"];
const PRESENTATIONS = { fichiers: "ya-tabs", shells: "ya-term-tabs", rail: "ya-activity", sections: "ya-sections", feuilles: "ya-feuilles-liste" };
export const TYPE_SHELL = "application/x-yaide-shell";
let compteurSections = 0;
// Mot dit par le nom accessible pour chaque statut git d'un onglet.
const STATUTS = { M: "modifié", A: "ajouté", U: "nouveau" };

export function onglets({ presentation, orientation = "horizontale", onglets: liste, actif, actionsDroite = [], surChoix, surFermer, surMenu, nomBarre, courant = true, surGlisser, insertion, panneaux, surAjouter, surRenommer }) {
  if (!ORIENTATIONS.includes(orientation)) throw new Error(`onglets : orientation inconnue « ${orientation} »`);
  // `orientation` est l'ancienne option : verticale = rail.
  presentation ??= orientation === "verticale" ? "rail" : "fichiers";
  if (!(presentation in PRESENTATIONS)) throw new Error(`onglets : presentation inconnue « ${presentation} »`);
  orientation = presentation === "rail" ? "verticale" : "horizontale";
  const rail = presentation === "rail";
  for (const o of liste) {
    if (!o.libelle && !o.icone) throw new Error("onglets : libelle requis");
    if (!o.libelle && !o.nomAccessible) throw new Error("onglets : nomAccessible requis avec une icône");
    if (o.teinte !== undefined && !TEINTES.includes(o.teinte)) throw new Error(`onglets : teinte inconnue « ${o.teinte} »`);
    if (o.statut !== undefined && !(o.statut in STATUTS)) throw new Error(`onglets : statut inconnu « ${o.statut} »`);
    if (o.numero !== undefined && !Number.isInteger(o.numero)) throw new Error("onglets : numero entier requis");
    if (o.compteur !== undefined && (!Number.isInteger(o.compteur) || o.compteur < 0)) throw new Error("onglets : compteur entier positif ou nul requis");
  }
  const sections = presentation === "sections";
  if (sections) for (const o of liste) if (!(panneaux?.[o.id] instanceof Element)) throw new Error(`onglets : panneau requis pour « ${o.id} »`);
  const prefixe = `sections-${++compteurSections}`;
  const fichiers = presentation === "fichiers";
  const shells = presentation === "shells";
  const feuilles = presentation === "feuilles";
  const vertical = orientation === "verticale";
  const racine = document.createElement("div");
  racine.className = `onglets onglets-${orientation} ${PRESENTATIONS[presentation]}`;
  // Le rôle tablist est porté par la racine : les actions de droite en font partie.
  racine.setAttribute("role", "tablist");
  racine.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
  if ((fichiers || sections || feuilles) && nomBarre) racine.setAttribute("aria-label", nomBarre);
  if (fichiers && !courant) racine.dataset.courant = "false";

  const elements = new Map();
  // `surMenu` vaut pour les onglets de fichiers et de shells.
  const avecMenu = (presentation === "fichiers" || presentation === "shells" || feuilles) && typeof surMenu === "function";
  // Le navigateur envoie aussi `contextmenu` après la touche Menu ou Maj+F10 : une seule ouverture.
  const parTouche = ouvertureParTouche();
  // Le nombre n'entre pas dans le nom accessible : il est masqué aux lecteurs d'écran.
  const neutres = new Set(liste.filter((o) => o.compteurNeutre).map((o) => o.id));
  function definirCompteur(id, valeur) {
    const t = elements.get(id);
    t.querySelector(".ya-badge")?.remove();
    const c = compteur({ valeur, variante: rail && !neutres.has(id) ? "accent" : "neutre" });
    c.setAttribute("aria-hidden", "true");
    t.append(c);
  }
  for (const o of liste) {
    const cellule = document.createElement("span");
    cellule.className = "onglet-cellule";
    cellule.setAttribute("role", "presentation");
    const t = document.createElement("button");
    t.type = "button";
    t.className = "onglet";
    if (rail && o.teinte) t.dataset.teinte = o.teinte;
    t.setAttribute("role", "tab");
    const iconeSeule = o.icone && (rail || !o.libelle);
    if (iconeSeule) t.append(icone(o.icone));
    else {
      // L'avatar d'un agent (C-016) prend la place de l'icône, en `fichiers` seulement ; il est `aria-hidden`.
      if (o.avatar && fichiers) t.append(avatar(o.avatar));
      else if (o.icone) t.append(icone(o.icone));
      const n = document.createElement("span");
      n.className = o.statut ? `onglet-nom onglet-statut-${o.statut}` : "onglet-nom";
      n.textContent = o.libelle;
      t.append(n);
      // Le numéro (REQ-078) est à part, après le libellé : le libellé est coupé par « … », jamais lui.
      if (o.numero !== undefined) {
        const num = document.createElement("span");
        num.className = "onglet-numero";
        num.textContent = String(o.numero);
        t.append(num);
      }
    }
    if (o.detail) {
      const d = document.createElement("span");
      d.className = "onglet-detail";
      d.textContent = ` · ${o.detail}`;
      t.append(d);
    }
    const nom = o.nomAccessible ?? (o.numero !== undefined ? `${o.libelle} ${o.numero}` : o.detail ? `${o.libelle} · ${o.detail}` : o.libelle);
    if (sections) {
      t.id = `${prefixe}-onglet-${o.id}`;
      const p = panneaux[o.id];
      p.id ||= `${prefixe}-panneau-${o.id}`;
      p.setAttribute("role", "tabpanel");
      p.setAttribute("aria-labelledby", t.id);
      t.setAttribute("aria-controls", p.id);
    }
    if (o.raccourci) t.setAttribute("aria-keyshortcuts", o.raccourci);
    if (iconeSeule) infoBulle({ texte: o.raccourci ? `${nom} (${o.raccourci})` : nom, ancre: t, position: vertical ? "droite" : "dessous" });
    if (o.titre) t.title = o.titre;
    // Le point est un pseudo-élément (CSS) qui prend la place de la croix : seule cette marque le désigne.
    if (o.modifie) t.dataset.modifie = "true";
    if (o.question) {
      const q = document.createElement("span");
      q.className = "onglet-question";
      q.textContent = " !";
      t.append(q);
    }
    t.setAttribute("aria-label", nom + (o.statut ? `, ${STATUTS[o.statut]}` : "") + (o.modifie ? ", non sauvegardé" : "") + (o.question ? ", question en attente" : ""));
    t.addEventListener("click", () => choisir(o.id, true));
    t.addEventListener("keydown", (e) => touche(e, o));
    if (feuilles && surRenommer) t.addEventListener("dblclick", () => renommer(o.id));
    cellule.append(t);
    if (fichiers && typeof surGlisser === "function") {
      t.draggable = true;
      t.addEventListener("dragstart", (e) => surGlisser(o.id, e));
      // La croix est dans la cellule, à côté de l'onglet : un glissé qui en part est annulé.
      cellule.addEventListener("dragstart", (e) => {
        if (e.target.closest?.(".onglet-fermer")) e.preventDefault();
      });
    }
    if (shells && typeof surGlisser === "function") {
      // Toute la cellule se glisse : le navigateur y envoie `dragstart`, la cible est la cellule, pas la croix.
      // L'origine de la pression dit donc si le glissé part de la croix.
      let depuisCroix = false;
      cellule.draggable = true;
      cellule.addEventListener("pointerdown", (e) => (depuisCroix = Boolean(e.target.closest?.(".onglet-fermer"))));
      cellule.addEventListener("dragstart", (e) => {
        if (depuisCroix || e.target.closest?.(".onglet-fermer")) {
          e.preventDefault();
          return;
        }
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(TYPE_SHELL, o.id);
        }
        surGlisser(o.id, e);
      });
    }
    if (avecMenu) {
      t.setAttribute("aria-haspopup", "menu");
      // La cellule couvre l'onglet, sa croix et son point.
      cellule.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        if (parTouche.ignorer(e)) return;
        surMenu(o.id, { x: e.clientX, y: e.clientY });
      });
    }
    if (o.fermable) {
      const x = bouton({ icone: "x", variante: "discret", taille: "onglet", nomAccessible: `Fermer ${nom}` });
      x.classList.add("onglet-fermer");
      x.tabIndex = -1;
      x.addEventListener("click", () => surFermer?.(o.id, "croix"));
      cellule.append(x.enveloppe);
    }
    elements.set(o.id, t);
    racine.append(cellule);
    if (o.compteur !== undefined) definirCompteur(o.id, o.compteur);
  }
  // En `shells`, les actions de droite (REQ-249) sont hors de la tablist, qui défile seule : une barre les contient toutes deux.
  // `racine` reste la tablist ; `barre` est l'élément rendu (la tablist elle-même sans actions).
  let barre = racine;
  if (actionsDroite.length) {
    const d = document.createElement("div");
    d.className = "onglets-droite";
    d.append(...actionsDroite);
    if (shells) {
      barre = document.createElement("div");
      barre.className = "ya-term-barre";
      barre.append(racine, d);
    } else racine.append(d);
  }
  // `feuilles` : « Ajouter une feuille » est hors de la tablist, qui défile seule ; la barre est positionnée pour la bulle de refus.
  if (feuilles) {
    barre = document.createElement("div");
    barre.className = "ya-feuilles";
    const ajouter = bouton({ icone: "plus", nomAccessible: "Ajouter une feuille", positionInfoBulle: "dessus" });
    ajouter.addEventListener("click", () => surAjouter?.());
    barre.append(ajouter.enveloppe, racine);
  }

  // Renommage d'une feuille (REQ-262) : le champ prend la place de l'onglet ; `surRenommer(id, nom)` rend le motif du refus, ou rien si le nom est pris.
  function renommer(id) {
    const t = elements.get(id);
    const cellule = t.parentElement;
    const ancien = liste.find((o) => o.id === id).libelle;
    const c = champ({ libelle: "Nom de la feuille", libelleMasque: true, valeur: ancien });
    c.classList.add("ya-feuille-nom");
    const saisie = c.querySelector("input");
    let bulle = null;
    let clos = false;
    const retirerBulle = () => {
      bulle?.remove();
      bulle = null;
      saisie.removeAttribute("aria-invalid");
    };
    const fermer = (nom) => {
      if (clos) return;
      clos = true;
      retirerBulle();
      if (nom !== undefined) {
        t.setAttribute("aria-label", nom);
        t.querySelector(".onglet-nom").textContent = nom;
        liste.find((o) => o.id === id).libelle = nom;
      }
      const avaitFocus = cellule.contains(document.activeElement);
      c.remove();
      t.hidden = false;
      if (avaitFocus) t.focus();
    };
    const valider = () => {
      const nom = saisie.value.trim();
      const refus = surRenommer(id, nom);
      if (!refus) return fermer(nom);
      retirerBulle();
      saisie.setAttribute("aria-invalid", "true");
      bulle = document.createElement("div");
      bulle.className = "ya-feuille-bulle";
      bulle.setAttribute("role", "alert");
      bulle.append(icone("circle-alert-plein"), document.createTextNode(refus));
      barre.append(bulle);
      bulle.style.left = `${racine.offsetLeft - racine.scrollLeft + cellule.offsetLeft}px`;
      saisie.focus();
    };
    saisie.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        valider();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        fermer();
      } else e.stopPropagation();
    });
    // Un clic dehors applique le nom ; refusé, le champ se ferme sur l'ancien nom.
    saisie.addEventListener("blur", () => {
      if (clos) return;
      if (saisie.hasAttribute("aria-invalid") || surRenommer(id, saisie.value.trim())) fermer();
      else fermer(saisie.value.trim());
    });
    t.hidden = true;
    cellule.append(c);
    saisie.focus();
    saisie.select();
  }

  function choisir(id, notifier = false) {
    for (const [i, t] of elements) {
      const sel = i === id;
      t.setAttribute("aria-selected", String(sel));
      t.tabIndex = sel ? 0 : -1;
      if (sections) panneaux[i].hidden = !sel;
    }
    elements.get(id)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (notifier) surChoix?.(id);
  }

  function touche(e, o) {
    const ids = liste.map((x) => x.id);
    const i = ids.indexOf(o.id);
    const [prec, suiv] = vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    let cible;
    if (e.key === prec) cible = ids[(i - 1 + ids.length) % ids.length];
    else if (e.key === suiv) cible = ids[(i + 1) % ids.length];
    else if (e.key === "Home") cible = ids[0];
    else if (e.key === "End") cible = ids[ids.length - 1];
    else if (avecMenu && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
      e.preventDefault();
      parTouche.marquer();
      surMenu(o.id, null);
      return;
    } else if (e.key === "Delete") {
      if (o.fermable) surFermer?.(o.id, "touche");
      return;
    } else return;
    e.preventDefault();
    choisir(cible, true);
    elements.get(cible).focus();
  }

  // L'onglet actif n'est rendu visible qu'une fois la racine insérée : appeler choisir(actif) après l'insertion.
  racine.choisir = (id) => choisir(id);
  racine.renommer = renommer;
  // Mise à jour : à zéro, le nombre est absent (et non seulement masqué).
  racine.definirCompteur = (id, valeur) => {
    elements.get(id)?.querySelector(".ya-badge")?.remove();
    if (valeur > 0) definirCompteur(id, valeur);
  };
  // Change le filet sans refaire la barre : un rendu pendant un clic casserait ce clic.
  racine.definirCourant = (oui) => {
    if (oui) delete racine.dataset.courant;
    else racine.dataset.courant = "false";
  };
  // Place visée d'un glissé (REQ-200, REQ-201) : la marque est posée dans la cellule voisine, que le CSS place sur son bord.
  // En `shells`, la marque est enfant du conteneur de la barre (hors de la tablist) : la barre doit y être insérée, et le conteneur est positionné.
  let marque = null;
  let placeVisee = null;
  const poserMarque = () => {
    const cellules = racine.querySelectorAll(".onglet-cellule");
    const apres = placeVisee === liste.length;
    const c = cellules[apres ? placeVisee - 1 : placeVisee];
    if (!shells) {
      c.append(marque);
      return;
    }
    // Au milieu de l'écart de 4 px entre deux cellules, à 2 px du bord de la première ou de la dernière ; la marque a 6 px de large.
    const centre = apres ? c.offsetLeft + c.offsetWidth + 2 : c.offsetLeft - 2;
    marque.style.left = `${racine.offsetLeft - racine.scrollLeft + centre - 3}px`;
    marque.style.top = `${racine.offsetTop + c.offsetTop}px`;
    barre.parentElement.append(marque);
  };
  if (shells) racine.addEventListener("scroll", () => marque && barre.parentElement && poserMarque());
  racine.definirInsertion = (place) => {
    marque?.remove();
    marque = null;
    placeVisee = null;
    if (place === null || place === undefined) return;
    if (!Number.isInteger(place) || place < 0 || place > liste.length) throw new Error(`onglets : insertion entre 0 et ${liste.length} requise`);
    if (!liste.length || (shells && !barre.parentElement)) return;
    placeVisee = place;
    marque = document.createElement("span");
    marque.className = shells ? "ya-insertion ya-insertion-shells" : "ya-insertion";
    marque.dataset.depot = "barre";
    marque.dataset.bord = place === liste.length ? "apres" : place === 0 ? "debut" : "avant";
    marque.setAttribute("aria-hidden", "true");
    poserMarque();
  };
  if (fichiers || shells) racine.definirInsertion(insertion);
  if (avecMenu) racine.addEventListener("pointerdown", () => parTouche.reinitialiser());
  const premier = liste[0]?.id;
  choisir(elements.has(actif) ? actif : premier);
  if (barre !== racine) {
    for (const m of ["choisir", "definirCompteur", "definirCourant", "definirInsertion", "renommer"]) barre[m] = racine[m];
    barre.tablist = racine;
  }
  return barre;
}
