import { ouvertureParTouche } from "./menu.js";
import { bouton } from "./bouton.js";
import { champ as champDe } from "./champ.js";
import { compteur as compteurDe } from "./compteur.js";
import { avatar } from "./avatar.js";
import { icone } from "./icones.js";
import { fermerInfoBulleDans, infoBulle } from "./info-bulle.js";
import { dessinerVoie } from "./graphe-git.js";
import { imageGlissee, poserImageGlissee } from "./glisse-image.js";
import { indication } from "./indication.js";

const VARIANTES = ["plate", "arbre", "objets", "passages", "grille", "elements", "resume", "historique"];
const COLONNES = 5;
let compteur = 0;

// Mot dit par le nom accessible pour chaque statut git d'une ligne.
export const STATUTS = { A: "ajouté", M: "modifié", R: "renommé", D: "supprimé", U: "nouveau", C: "conflit" };
const STATUTS_DOSSIER = ["C", "D", "M", "A", "U"];

const CODE = ["rs", "py", "go", "c", "h", "cpp", "sh"];

/** Icône et couleur (jeton) d'un fichier selon son nom, d'après la table « Type de fichier » du design system. */
export function iconeDe(nom) {
  const point = nom.lastIndexOf(".");
  const ext = point > 0 ? nom.slice(point + 1).toLowerCase() : "";
  if (["js", "jsx", "ts", "tsx"].includes(ext)) return { icone: "file-code", couleur: "accent-fg" };
  if (ext === "css") return { icone: "file-code", couleur: "git-modified" };
  if (ext === "html" || ext === "htm") return { icone: "file-code", couleur: "syn-keyword" };
  if (CODE.includes(ext)) return { icone: "file-code", couleur: "ink-muted" };
  if (ext === "md" || ext === "markdown") return { icone: "md", couleur: "ink-muted" };
  if (ext === "json") return { icone: "file", couleur: "syn-number" };
  return { icone: "file", couleur: "ink-muted" };
}

function jeton(nom, champ) {
  if (!/^[a-z-]+$/.test(nom)) throw new Error(`liste : ${champ} invalide « ${nom} »`);
  return `var(--${nom})`;
}

/** Coupe `texte` en trois selon `[debut, fin[` (en caractères Unicode). */
function decouper(texte, [debut, fin]) {
  const c = Array.from(texte);
  return [c.slice(0, debut).join(""), c.slice(debut, fin).join(""), c.slice(fin).join("")];
}

// Variante `objets` (C-006, V-012) : `<ul>` nommé, une `<li>` par ligne, deux boutons à icône par ligne,
// chacun un arrêt de Tab. `lignes` : { id, libelle, dossier, policeCode, actions: [{ icone, nomAccessible, infoBulle, surClic }] }.
// `case` : { libelle, cochee }, la case de la ligne (REQ-202) ; `surCase(id, cochee)` rend une promesse. Pendant elle, la case
// changée garde le focus (`aria-disabled`), la liste est `aria-busy`, le reste est `disabled` ; rejetée, la case reprend son état.
// `surEcriture(vrai | faux)` prévient la vue du début et de la fin de l'écriture ; `cocher(id, cochee)` change une case sans écrire.
let compteCases = 0;
function listeObjets({ lignes, nom, surCase, surEcriture }) {
  if (!nom) throw new Error("liste : nom requis avec objets");
  if (surCase && !lignes.some((l) => l.case)) throw new Error("liste : surCase demande une case sur les lignes");
  const ul = document.createElement("ul");
  ul.className = "liste ya-objets";
  ul.setAttribute("aria-label", nom);
  const texte = lignes.some((l) => l.etat !== undefined);
  if (texte) ul.classList.add("ya-objets-texte");
  // Sans aucune action, la liste est en lecture seule : elle est elle-même l'arrêt de Tab, pour défiler au clavier.
  if (lignes.every((l) => !l.actions?.length && l.raccourci === undefined)) {
    ul.classList.add("ya-objets-lecture");
    ul.tabIndex = 0;
  }
  for (const l of lignes) {
    if (!l.libelle) throw new Error("liste : libelle requis");
    const li = document.createElement("li");
    li.className = "ya-objet";
    li.dataset.id = l.id;
    const t = document.createElement("span");
    t.className = "ya-objet-nom";
    t.textContent = l.libelle;
    t.title = l.libelle;
    if (ul.tabIndex === 0 && l.policeCode) t.classList.add("liste-code");
    li.append(t);
    if (l.raccourci !== undefined) {
      li.classList.add("ya-objet-raccourci-ligne");
      li.append(spanRaccourci(l.raccourci));
    }
    if (l.etat !== undefined) {
      const e = document.createElement("span");
      e.className = "ya-objet-etat";
      e.textContent = l.etat;
      li.append(e);
    }
    if (l.dossier) {
      const d = document.createElement("span");
      d.className = l.policeCode ? "ya-objet-texte liste-code" : "ya-objet-texte";
      d.textContent = l.dossier;
      d.title = l.dossier;
      li.append(d);
    }
    if (l.case) {
      const n = ++compteCases;
      t.id = `ya-objet-nom-${n}`;
      const lab = document.createElement("label");
      lab.className = "ya-objet-case";
      const c = document.createElement("input");
      c.type = "checkbox";
      c.checked = !!l.case.cochee;
      const txt = document.createElement("span");
      txt.id = `ya-objet-case-${n}`;
      txt.textContent = l.case.libelle;
      c.setAttribute("aria-labelledby", `${t.id} ${txt.id}`);
      txt.classList.toggle("ya-objet-case-cochee", c.checked);
      lab.append(c, txt);
      li.append(lab);
    }
    const boutons = document.createElement("span");
    boutons.className = "ya-objet-actions";
    for (const a of l.raccourci === undefined ? (l.actions ?? []) : actionsRaccourci(l)) {
      if (a.libelle) {
        const b = actionTexte(a, l);
        boutons.append(b);
        continue;
      }
      const b = bouton({ icone: a.icone, nomAccessible: a.nomAccessible, infoBulle: a.infoBulle, positionInfoBulle: "gauche" });
      b.addEventListener("click", () => a.surClic?.(l.id));
      boutons.append(b.enveloppe);
    }
    li.append(boutons);
    ul.append(li);
  }
  // Un bouton qui prend le focus est amené dans la vue de la liste, qui défile seule.
  ul.addEventListener("focusin", (ev) => ev.target.scrollIntoView?.({ block: "nearest" }));
  const cases = () => [...ul.querySelectorAll(".ya-objet-case input")];
  const marquer = (c) => c.nextElementSibling.classList.toggle("ya-objet-case-cochee", c.checked);
  ul.cocher = (id, cochee) => {
    const c = [...ul.children].find((li) => li.dataset.id === id)?.querySelector(".ya-objet-case input");
    if (!c) throw new Error(`liste : case inconnue « ${id} »`);
    c.checked = cochee;
    marquer(c);
  };
  const occupe = (actif, vrai) => {
    if (vrai) ul.setAttribute("aria-busy", "true");
    else ul.removeAttribute("aria-busy");
    for (const c of cases()) {
      if (c === actif) {
        if (vrai) c.setAttribute("aria-disabled", "true");
        else c.removeAttribute("aria-disabled");
      } else {
        c.disabled = vrai;
        c.closest("label").classList.toggle("ya-objet-case-inactive", vrai);
      }
    }
    for (const b of ul.querySelectorAll(".ya-objet-actions button")) b.disabled = vrai;
    surEcriture?.(vrai);
  };
  ul.addEventListener("click", (ev) => {
    const c = ev.target.closest?.(".ya-objet-case input");
    if (c && c.getAttribute("aria-disabled") === "true") ev.preventDefault();
  });
  ul.addEventListener("change", async (ev) => {
    const c = ev.target.closest?.(".ya-objet-case input");
    if (!c) return;
    marquer(c);
    const id = c.closest("li").dataset.id;
    occupe(c, true);
    try {
      await surCase?.(id, c.checked);
    } catch {
      c.checked = !c.checked;
      marquer(c);
    } finally {
      occupe(c, false);
    }
  });
  // Ligne de raccourci en attente (REQ-234) : le raccourci laisse la place à `noeud` (le C-002 `raccourci`) ; sans `noeud`, il revient.
  ul.attente = (id, noeud) => {
    const li = [...ul.children].find((x) => x.dataset.id === id);
    if (!li) throw new Error(`liste : ligne inconnue « ${id} »`);
    const l = lignes.find((x) => x.id === id);
    const actuel = li.querySelector(":scope > .ya-objet-raccourci, :scope > .ya-raccourci");
    actuel.replaceWith(noeud ?? spanRaccourci(l.raccourci));
  };
  if (texte) {
    // `majLigne(id, { etat, actions })` : le bouton de même `id` d'action est gardé (libellé et nom changés, focus gardé) ;
    // un bouton qui part passe le focus au premier de la ligne. `enCours(id, idAction)` : libellé en cours, les autres boutons désactivés.
    const ligne = (id) => [...ul.children].find((li) => li.dataset.id === id);
    ul.majLigne = (id, { etat, actions }) => {
      const li = ligne(id);
      if (!li) throw new Error(`liste : ligne inconnue « ${id} »`);
      if (etat !== undefined) li.querySelector(".ya-objet-etat").textContent = etat;
      const conteneur = li.querySelector(".ya-objet-actions");
      const anciens = [...conteneur.children];
      const garde = new Set();
      const nouveaux = actions.map((a) => {
        const b = anciens.find((x) => a.id !== undefined && x.dataset.action === a.id);
        if (!b) return actionTexte(a, { id, libelle: li.querySelector(".ya-objet-nom").textContent });
        garde.add(b);
        const nom = li.querySelector(".ya-objet-nom").textContent;
        b.textContent = a.libelle;
        b.setAttribute("aria-label", a.nomAccessible ?? `${a.libelle} ${nom}`);
        b.surClic = a.surClic;
        b.libelleEnCours = a.libelleEnCours;
        b.libelle = a.libelle;
        return b;
      });
      const actif = document.activeElement;
      const parti = anciens.find((x) => !garde.has(x) && x === actif);
      conteneur.replaceChildren(...nouveaux);
      if (garde.has(actif)) actif.focus();
      else if (parti && nouveaux.length) nouveaux[0].focus();
    };
    ul.enCours = (id, idAction) => {
      for (const b of ul.querySelectorAll(".ya-objet-actions button")) {
        const celui = idAction !== undefined && b.dataset.action === idAction && b.closest("li").dataset.id === id;
        b.disabled = idAction !== undefined && !celui;
        if (celui) {
          b.setAttribute("aria-busy", "true");
          b.setAttribute("aria-disabled", "true");
        } else {
          b.removeAttribute("aria-busy");
          b.removeAttribute("aria-disabled");
        }
        b.classList.toggle("bouton-en-cours", celui);
        b.textContent = celui && b.libelleEnCours ? b.libelleEnCours : b.libelle;
      }
    };
  }
  return ul;
}

// Ligne de raccourci (V-021, REQ-234) : `raccourci` est le texte (« Ctrl+S »), vide pour « Aucun ». `defaut` : le raccourci d'origine ;
// « Rétablir » n'est là que s'il diffère. `surRetablir(id)` et `surModifier(id)`.
function spanRaccourci(texte) {
  const r = document.createElement("span");
  r.className = texte ? "ya-objet-raccourci" : "ya-objet-raccourci ya-objet-aucun";
  r.textContent = texte || "Aucun";
  return r;
}
function actionsRaccourci(l) {
  const actions = [];
  if ((l.raccourci || "") !== (l.defaut || "")) actions.push({ libelle: "Rétablir", nomAccessible: `Rétablir ${l.defaut || "Aucun"} pour ${l.libelle}`, surClic: l.surRetablir });
  actions.push({ libelle: "Modifier", nomAccessible: `Modifier le raccourci de ${l.libelle}`, surClic: l.surModifier });
  return actions;
}

// Bouton à libellé d'une ligne `objets` : son nom accessible est le libellé suivi du nom de l'objet.
function actionTexte(a, l) {
  const b = bouton({ libelle: a.libelle, nomAccessible: a.nomAccessible ?? `${a.libelle} ${l.libelle}` });
  if (a.id !== undefined) b.dataset.action = a.id;
  b.libelle = a.libelle;
  b.libelleEnCours = a.libelleEnCours;
  b.surClic = a.surClic;
  b.addEventListener("click", () => {
    if (b.getAttribute("aria-disabled") !== "true") b.surClic?.(l.id);
  });
  return b;
}

// Variante `elements` (C-006, REQ-163) : éléments réglés dans un formulaire, ajoutés et retirés un à un.
// `lignes` : { id, titre, champ: { valeur, type }, aide, erreur }. `racine.ajouter(ligne)` ajoute un élément et lui donne le focus.
// Un retrait part sans question : le focus va au « Retirer » qui prend sa place, sinon au précédent, sinon à `apres` ;
// `surRetrait(id)` prévient le formulaire, `surSaisie(id, valeur)` aussi à chaque frappe.
function listeElements({ lignes, nom, nomElement, vide, apres, surSaisie, surRetrait }) {
  if (!nom) throw new Error("liste : nom requis avec elements");
  if (!nomElement) throw new Error("liste : nomElement requis avec elements");
  if (!vide) throw new Error("liste : vide requis avec elements");
  const racine = document.createElement("div");
  racine.className = "liste ya-elements-racine";
  let ol = null;
  let texteVide = null;

  const retirer = (li) => li.querySelector(".ya-element-retirer");
  function numeroter() {
    [...ol.children].forEach((li, i) => {
      const n = i + 1;
      retirer(li).setAttribute("aria-label", `Retirer le ${nomElement.toLowerCase()} ${n}`);
      const prefixe = li.querySelector(".ya-element-prefixe");
      if (prefixe) prefixe.textContent = `${nomElement} ${n} : `;
    });
  }

  function creer(l, n) {
    if (!l.titre) throw new Error("liste : titre requis");
    if (!l.aide) throw new Error("liste : aide requise");
    const li = document.createElement("li");
    li.className = "ya-element";
    li.dataset.id = l.id;
    const tete = document.createElement("div");
    tete.className = "ya-element-tete";
    let titre;
    let saisie = null;
    let corps = null;
    if (l.champ) {
      const c = champDe({ libelle: l.titre, type: l.champ.type, valeur: l.champ.valeur ?? "", aide: l.erreur ? undefined : l.aide, erreur: l.erreur });
      saisie = c.querySelector("input");
      saisie.setAttribute("autocomplete", "off");
      titre = c.querySelector("label");
      titre.className = "ya-element-titre";
      titre.title = l.titre;
      const prefixe = document.createElement("span");
      prefixe.className = "masque ya-element-prefixe";
      prefixe.textContent = `${nomElement} ${n} : `;
      titre.prepend(prefixe);
      corps = c;
      corps.className = "ya-element-champ";
      corps.querySelector(".champ-aide")?.classList.add("ya-element-aide");
      saisie.addEventListener("input", () => surSaisie?.(l.id, saisie.value));
    } else {
      titre = document.createElement("span");
      titre.className = "ya-element-titre";
      titre.textContent = l.titre;
      titre.title = l.titre;
    }
    const b = bouton({ icone: "x", nomAccessible: `Retirer le ${nomElement.toLowerCase()} ${n}`, infoBulle: "Retirer", positionInfoBulle: "gauche" });
    b.classList.add("ya-element-retirer");
    b.addEventListener("click", () => {
      const i = [...ol.children].indexOf(li);
      fermerInfoBulleDans?.(li);
      li.remove();
      surRetrait?.(l.id);
      if (ol.children.length === 0) {
        ol.remove();
        ol = null;
        montrerVide();
        apres?.focus();
        return;
      }
      numeroter();
      retirer(ol.children[Math.min(i, ol.children.length - 1)]).focus();
    });
    tete.append(titre, b.enveloppe);
    li.append(tete);
    if (corps) li.append(corps);
    else {
      const a = document.createElement("div");
      a.className = "champ-aide ya-element-aide";
      a.textContent = l.aide;
      li.append(a);
    }
    return { li, saisie, b };
  }

  function montrerVide() {
    texteVide = document.createElement("p");
    texteVide.className = "ya-elements-vide";
    texteVide.setAttribute("role", "status");
    texteVide.textContent = vide;
    racine.append(texteVide);
  }

  function ajouterSans(l) {
    if (!ol) {
      texteVide?.remove();
      texteVide = null;
      ol = document.createElement("ol");
      ol.className = "ya-elements";
      ol.setAttribute("aria-label", nom);
      racine.append(ol);
    }
    const e = creer(l, ol.children.length + 1);
    ol.append(e.li);
    return e;
  }

  for (const l of lignes) ajouterSans(l);
  if (!ol) montrerVide();

  racine.ajouter = (l) => {
    const e = ajouterSans(l);
    (e.saisie ?? e.b).focus();
    e.li.scrollIntoView?.({ block: "nearest" });
  };
  return racine;
}

// Variante `resume` (C-006, REQ-230) : fichiers touchés d'un renommage, à lire. `<ul>` nommé, une `<li>` par ligne { id, dossier, libelle, compte } :
// le dossier (avec sa barre finale) coupé par « … », le nom du fichier jamais, puis `compte` modifications à droite.
// Au-delà de `LIGNES_RESUME` lignes la liste défile : elle devient un arrêt de Tab.
const LIGNES_RESUME = 10;
function listeResume({ lignes, nom }) {
  if (!nom) throw new Error("liste : nom requis avec resume");
  const ul = document.createElement("ul");
  ul.className = "liste ya-resume";
  ul.setAttribute("aria-label", nom);
  if (lignes.length > LIGNES_RESUME) ul.tabIndex = 0;
  for (const l of lignes) {
    if (!l.libelle) throw new Error("liste : libelle requis");
    if (!Number.isInteger(l.compte) || l.compte < 1) throw new Error("liste : compte requis (entier positif)");
    const li = document.createElement("li");
    li.className = "ya-resume-ligne";
    li.dataset.id = l.id;
    if (l.dossier) {
      const d = document.createElement("span");
      d.className = "ya-resume-dossier";
      d.textContent = l.dossier;
      li.append(d);
    }
    const f = document.createElement("span");
    f.className = "ya-resume-nom";
    f.textContent = l.libelle;
    const c = document.createElement("span");
    c.className = "ya-resume-compte";
    c.textContent = `${l.compte} modification${l.compte > 1 ? "s" : ""}`;
    li.append(f, c);
    li.title = `${l.dossier ?? ""}${l.libelle}`;
    ul.append(li);
  }
  return ul;
}

// Variante `historique` (C-006, V-005, REQ-275) : commits du dépôt. Rend une `div` qui contient la `listbox`
// (`tabindex="0"`, `aria-activedescendant`, nommée par l'élément d'id `nomId`) puis, hors d'elle, l'indication de limite.
// `lignes` : { id (hash), hashCourt, parents, branches, tags, head, auteur, date (ISO), message } ; `voies` : `voies()` de graphe-git.js ;
// `courant` : hash de la ligne ouverte (`aria-current`). `mettreAJour(lignes, voies, limite)` garde la sélection (par hash), le focus et le défilement.
const FORMAT_JOUR = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });
const FORMAT_HEURE = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const LIMITE_COMMITS = "Seuls les 500 derniers commits sont affichés.";

/** « 9 déc. 2026 à 10:42 » */
export function dateCourte(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`liste : date invalide « ${iso} »`);
  return `${FORMAT_JOUR.format(d)} à ${FORMAT_HEURE.format(d)}`;
}

const alphabetique = (noms) => [...noms].sort((a, b) => a.localeCompare(b, "fr"));

function listeHistorique({ lignes, voies, courant, limite, selection, nomId, surSelection, surOuverture }) {
  if (!nomId) throw new Error("liste : nomId requis avec historique");
  const n = ++compteur;
  const racine = document.createElement("div");
  racine.className = "liste ya-historique";
  const boite = document.createElement("div");
  boite.className = "ya-historique-liste";
  boite.setAttribute("role", "listbox");
  boite.setAttribute("aria-labelledby", nomId);
  boite.tabIndex = 0;
  racine.append(boite);
  let fin = null;
  let donnees = [];
  let lignesDom = new Map();
  let bulles = new Map();
  let choisie;
  let ouverte = courant;
  let signature = "";

  function etiquette(classe, nom, nomIcone) {
    const e = document.createElement("span");
    e.className = `ya-ref ${classe}`;
    if (nomIcone) e.append(icone(nomIcone, 11));
    const t = document.createElement("span");
    t.className = "ya-ref-nom";
    t.textContent = nom;
    e.append(t);
    return e;
  }

  function ligne(l, voie) {
    if (!l.id || !l.hashCourt || typeof l.message !== "string") throw new Error("liste : id, hashCourt et message requis");
    // Un commit sans message (`--allow-empty-message`) se lit par son hash court.
    const titre = l.message.split("\n")[0] || l.hashCourt;
    const e = document.createElement("div");
    e.className = "ya-historique-ligne";
    e.id = `liste-${n}-${l.id}`;
    e.setAttribute("role", "option");
    const noms = [...alphabetique(l.branches), ...alphabetique(l.tags)];
    e.setAttribute("aria-label", [titre, ...noms, ...(l.head ? ["HEAD"] : [])].join(", "));
    e.append(dessinerVoie(voie, { head: l.head }));
    if (l.head) e.append(etiquette("ya-ref-head", "HEAD"));
    for (const b of alphabetique(l.branches)) e.append(etiquette("ya-ref-branche", b, "branch"));
    for (const t of alphabetique(l.tags)) e.append(etiquette("ya-ref-tag", t, "tag"));
    const m = document.createElement("span");
    m.className = "ya-historique-message";
    m.textContent = titre;
    e.append(m);
    bulles.set(l.id, infoBulle({ texte: l.message.trim(), entete: `${l.hashCourt} · ${l.auteur} · ${dateCourte(l.date)}`, ancre: e, position: "droite" }));
    e.addEventListener("click", () => {
      choisir(l.id);
      ouvrir(l.id);
    });
    return e;
  }

  function marquer() {
    for (const [id, e] of lignesDom) {
      e.setAttribute("aria-selected", String(id === choisie));
      if (id === ouverte) e.setAttribute("aria-current", "true");
      else e.removeAttribute("aria-current");
    }
    const e = lignesDom.get(choisie);
    if (e) boite.setAttribute("aria-activedescendant", e.id);
    else boite.removeAttribute("aria-activedescendant");
  }

  function choisir(id, { clavier = false } = {}) {
    if (!lignesDom.has(id)) return;
    const change = id !== choisie;
    bulles.get(choisie)?.cacher();
    choisie = id;
    marquer();
    lignesDom.get(id).scrollIntoView?.({ block: "nearest" });
    if (clavier) bulles.get(id).montrer();
    if (change) surSelection?.(id);
  }

  function ouvrir(id) {
    ouverte = id;
    marquer();
    surOuverture?.(id);
  }

  function remplir(nouvelles, nouvellesVoies, limiteNouvelle) {
    if (nouvelles.length !== nouvellesVoies?.length && nouvelles.length) throw new Error("liste : une voie par ligne attendue avec historique");
    const sig = JSON.stringify([nouvelles, nouvellesVoies, limiteNouvelle]);
    if (sig === signature) return;
    signature = sig;
    for (const b of bulles.values()) b.cacher();
    const defilement = boite.scrollTop;
    donnees = nouvelles;
    bulles = new Map();
    lignesDom = new Map(nouvelles.map((l, i) => [l.id, ligne(l, nouvellesVoies[i])]));
    boite.replaceChildren(...lignesDom.values());
    boite.scrollTop = defilement;
    if (!lignesDom.has(choisie)) {
      const precedente = choisie;
      choisie = nouvelles.find((l) => l.head)?.id ?? nouvelles[0]?.id;
      if (precedente !== undefined && choisie !== undefined) surSelection?.(choisie);
    }
    marquer();
    fin?.remove();
    fin = limiteNouvelle ? indication({ texte: LIMITE_COMMITS }) : null;
    if (fin) racine.append(fin);
  }

  choisie = selection;
  remplir(lignes, voies, limite);
  racine.mettreAJour = remplir;
  // L'ouverture a été refusée (question annulée) : la sélection et la ligne ouverte reviennent sur `id`.
  racine.retablir = (id) => {
    choisie = id;
    ouverte = id;
    marquer();
  };
  racine.listbox = boite;

  boite.addEventListener("focus", () => {
    if (boite.matches(":focus-visible")) bulles.get(choisie)?.montrer();
  });
  boite.addEventListener("blur", () => bulles.get(choisie)?.cacher());
  boite.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      if (choisie !== undefined) ouvrir(choisie);
      ev.preventDefault();
      return;
    }
    const i = donnees.findIndex((l) => l.id === choisie);
    const page = Math.floor(boite.clientHeight / 22) || 10;
    const cible = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: donnees.length - 1, PageDown: i + page, PageUp: i - page }[ev.key];
    if (cible === undefined || !donnees.length) return;
    ev.preventDefault();
    choisir(donnees[Math.max(0, Math.min(cible, donnees.length - 1))].id, { clavier: true });
  });
  return racine;
}

// Variante `passages` (C-006, V-013) : `<ol>` nommé, une `<li>` par passage { chemin, debut, fin, collection, score, texte }.
// Le lien appelle `surLien(passage)` ; son `href` reste dans la page.
function listePassages({ lignes, nom, surLien }) {
  if (!nom) throw new Error("liste : nom requis avec passages");
  const ol = document.createElement("ol");
  ol.className = "liste ya-passages";
  ol.setAttribute("aria-label", nom);
  for (const p of lignes) {
    if (!p.chemin) throw new Error("liste : chemin requis");
    if (!Number.isFinite(p.score)) throw new Error("liste : score requis");
    const li = document.createElement("li");
    li.className = "ya-passage";
    const tete = document.createElement("div");
    tete.className = "ya-passage-tete";
    const a = document.createElement("a");
    a.className = "ya-passage-lien";
    const texteLien = `${p.chemin}:${p.debut}-${p.fin}`;
    a.href = `#${texteLien}`;
    a.textContent = texteLien;
    a.title = `Ouvrir ${p.chemin} à la ligne ${p.debut} dans l'éditeur.`;
    a.addEventListener("click", (ev) => {
      ev.preventDefault();
      surLien?.(p);
    });
    const score = document.createElement("span");
    score.className = "ya-passage-score";
    score.textContent = `${p.collection} · score ${p.score.toFixed(2).replace(".", ",")}`;
    tete.append(a, score);
    const pre = document.createElement("pre");
    pre.textContent = p.texte;
    li.append(tete, pre);
    ol.append(li);
  }
  return ol;
}

// Variante `grille` (C-006, REQ-149) : des choix montrés par leur dessin, en cases de cinq colonnes ; un seul arrêt de Tab.
function listeGrille({ lignes, groupes, selection, nom, surActiver }) {
  const racine = document.createElement("div");
  racine.className = "liste ya-grille-choix";
  racine.setAttribute("role", "listbox");
  if (nom) racine.setAttribute("aria-label", nom);
  // Chaque groupe commence un rang ; `rangs` : les index des cases de chaque rang.
  const tous = [];
  const rangs = [];
  const apresGroupe = new Set();
  for (const [g, groupe] of (groupes ?? [lignes]).entries()) {
    for (const [k, l] of groupe.entries()) {
      if (k % COLONNES === 0) rangs.push([]);
      if (g > 0 && k < COLONNES) apresGroupe.add(tous.length);
      rangs.at(-1).push(tous.length);
      tous.push(l);
    }
  }
  lignes = tous;
  const cases = lignes.map((l, i) => {
    if (!l.libelle || !l.icone) throw new Error("liste : libelle et icone requis");
    const e = document.createElement("div");
    e.className = apresGroupe.has(i) ? "ya-grille-case ya-grille-case-groupe" : "ya-grille-case";
    e.setAttribute("role", "option");
    e.setAttribute("aria-selected", String(l.id === selection));
    e.title = l.libelle;
    const dessin = document.createElement("span");
    dessin.className = "ya-grille-dessin";
    dessin.append(icone(l.icone, 28));
    const texte = document.createElement("span");
    texte.className = "ya-grille-nom-case";
    texte.textContent = l.libelle;
    e.append(dessin, texte);
    e.addEventListener("click", () => surActiver?.(l.id));
    return e;
  });
  const depart = Math.max(0, lignes.findIndex((l) => l.id === selection));
  const placer = (i) => cases.forEach((e, k) => (e.tabIndex = k === i ? 0 : -1));
  cases.forEach((e, i) => {
    e.addEventListener("focus", () => {
      placer(i);
      e.scrollIntoView?.({ block: "nearest" });
    });
    e.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        surActiver?.(lignes[i].id);
        return;
      }
      const r = rangs.findIndex((x) => x.includes(i));
      const colonne = rangs[r].indexOf(i);
      // Haut et Bas : la case de même colonne ; sous une colonne vide, la dernière case du rang.
      const rang = (n) => rangs[n] && (rangs[n][colonne] ?? rangs[n].at(-1));
      const cibles = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: rang(r - 1), ArrowDown: rang(r + 1), Home: 0, End: cases.length - 1 };
      if (!(ev.key in cibles)) return;
      ev.preventDefault();
      const cible = cibles[ev.key];
      if (cible >= 0 && cible < cases.length) cases[cible].focus();
    });
  });
  racine.append(...cases);
  placer(depart);
  racine.focusInitial = cases[depart];
  return racine;
}

// Ligne de template (C-006, REQ-253) : { id, libelle, description, avatar, couleur, groupe } ; chaque changement de `groupe`
// ouvre un titre de groupe dans la liste plate.
function lignesDeTemplate(lignes) {
  const rendu = [];
  for (const l of lignes) {
    if (!l.description) throw new Error("liste : description requise avec template");
    if (!l.groupe || typeof l.groupe !== "string") throw new Error("liste : groupe requis avec template");
    if (rendu.findLast((x) => x.groupe)?.libelle !== l.groupe) rendu.push({ groupe: true, libelle: l.groupe });
    rendu.push({ ...l, groupe: undefined });
  }
  return rendu;
}

const SEVERITES = { erreur: { nom: "Erreur", icone: "circle-alert-plein" }, avertissement: { nom: "Avertissement", icone: "triangle-alert-plein" } };

// Ligne de problème (REQ-229) : { id, severite, message, ligne, colonne } devient une ligne ordinaire, nommée « Erreur, ligne 11, colonne 29 : message ».
function problemeEnLigne(p) {
  const s = SEVERITES[p.severite];
  if (!s) throw new Error(`liste : severite inconnue « ${p.severite} »`);
  if (!p.message || !Number.isInteger(p.ligne) || !Number.isInteger(p.colonne)) throw new Error("liste : un problème demande message, ligne et colonne");
  return { id: p.id, libelle: p.message.split("\n")[0], infoBulle: p.message, icone: s.icone, fin: `${p.ligne}:${p.colonne}`, probleme: { classe: `ya-pb ya-pb-${p.severite}`, nom: `${s.nom}, ligne ${p.ligne}, colonne ${p.colonne} : ${p.message}` } };
}

// Titre de résultats : le texte entre accents graves (le nom d'un identifiant) est dans un `code`.
export function titreDeListe(texte) {
  const h = document.createElement("h3");
  h.className = "ya-liste-titre";
  h.title = texte.replaceAll("`", "");
  texte.split("`").forEach((morceau, i) => {
    if (i % 2 === 0) h.append(morceau);
    else {
      const c = document.createElement("code");
      c.textContent = morceau;
      h.append(c);
    }
  });
  return h;
}

export function liste({ variante = "plate", lignes, titre, groupes, selection, multiple = false, courante: courantePrevue, ancre: ancrePrevue, surSelection, pilotage = "focus", champ, flottante = false, message, nom, focusSurListe = false, surActiver, surBasculer, surMenu, surDepot, surCase, surEcriture, surLien, nomElement, vide, apres, surSaisie, surRetrait, template = false, voies, courant, limite = false, nomId, surOuverture }) {
  if (template && (variante !== "plate" || flottante || multiple || titre !== undefined)) throw new Error("liste : template demande la variante « plate », sans flottante, multiple ni titre");
  if (!VARIANTES.includes(variante)) throw new Error(`liste : variante inconnue « ${variante} »`);
  if (flottante && (variante !== "plate" || pilotage !== "champ")) throw new Error("liste : flottante demande la variante « plate » et le pilotage « champ »");
  if (flottante && !nom) throw new Error("liste : nom requis avec flottante");
  if (message !== undefined && !flottante) throw new Error("liste : message demande flottante");
  if (focusSurListe && (variante !== "plate" || pilotage === "champ")) throw new Error("liste : focusSurListe demande la variante « plate » et le pilotage « focus »");
  if (pilotage === "champ" && !champ) throw new Error("liste : champ requis avec pilotage « champ »");
  if (variante === "elements") return listeElements({ lignes, nom, nomElement, vide, apres, surSaisie, surRetrait });
  if (variante === "grille") return listeGrille({ lignes, groupes, selection, nom, surActiver });
  if (variante === "objets") return listeObjets({ lignes, nom, surCase, surEcriture });
  if (variante === "resume") return listeResume({ lignes, nom });
  if (variante === "historique") return listeHistorique({ lignes, voies, courant, limite, selection, nomId, surSelection, surOuverture });
  if (variante === "passages") return listePassages({ lignes, nom, surLien });
  lignes = lignes.map((l) => (l.severite ? problemeEnLigne(l) : l));
  if (template) lignes = lignesDeTemplate(lignes);
  for (const l of lignes) {
    if (!l.libelle) throw new Error("liste : libelle requis");
    if (l.statut !== undefined && !(l.statut in STATUTS)) throw new Error(`liste : statut inconnu « ${l.statut} »`);
    if (l.statutDossier !== undefined && !STATUTS_DOSSIER.includes(l.statutDossier)) throw new Error(`liste : statutDossier inconnu « ${l.statutDossier} »`);
  }
  if (surMenu && variante !== "arbre") throw new Error("liste : surMenu demande la variante « arbre »");
  if (surDepot && variante !== "arbre") throw new Error("liste : surDepot demande la variante « arbre »");
  if (multiple && variante !== "arbre") throw new Error("liste : multiple demande la variante « arbre »");
  const n = ++compteur;
  const arbre = variante === "arbre";
  const racine = document.createElement("div");
  racine.className = arbre ? "liste ya-tree" : template ? "liste ya-tpl" : "liste ya-row";
  racine.setAttribute("role", arbre ? "tree" : "listbox");
  if (nom) racine.setAttribute("aria-label", nom);
  // Titre de résultats : un `h3` que la vue pose au-dessus du résumé ; il nomme la liste.
  if (titre !== undefined) {
    if (variante !== "plate") throw new Error("liste : titre demande la variante « plate »");
    racine.titre = titreDeListe(titre);
    racine.titre.id = `liste-${n}-titre`;
    racine.removeAttribute("aria-label");
    racine.setAttribute("aria-labelledby", racine.titre.id);
  }
  // Le focus reste sur la liste elle-même : elle joue le rôle du champ relié.
  if (focusSurListe || template) {
    pilotage = "champ";
    champ = racine;
    racine.tabIndex = 0;
    racine.addEventListener("pointerdown", (ev) => ev.preventDefault());
  }
  if (flottante) racine.id = `liste-${n}`;
  if (multiple) racine.setAttribute("aria-multiselectable", "true");

  const donnees = lignes.filter((l) => !l.groupe);
  const elements = new Map();
  const ids = donnees.map((l) => l.id);
  // id -> id du dossier parent (undefined à la racine), déduit de `niveau`.
  const parents = new Map();
  const dernierParNiveau = [];
  for (const l of donnees) {
    const niveau = l.niveau ?? 0;
    parents.set(l.id, niveau > 0 ? dernierParNiveau[niveau - 1] : undefined);
    dernierParNiveau[niveau] = l.id;
  }
  const selectionnables = new Set(donnees.filter((l) => !l.sansMenu).map((l) => l.id));
  // Avec `multiple` : les lignes choisies, et le point de départ de Maj+clic.
  const choisies = new Set(multiple ? [].concat(selection ?? []).filter((id) => selectionnables.has(id)) : []);
  let ancre = ids.includes(ancrePrevue) ? ancrePrevue : ids.find((id) => choisies.has(id));
  let courante = multiple
    ? [courantePrevue, ids.find((id) => choisies.has(id))].find((id) => ids.includes(id)) ?? ids[0]
    : donnees.some((l) => l.id === selection) ? selection : donnees[0]?.id;
  // En mode focus, rien n'est sélectionné tant qu'on n'a pas choisi une ligne.
  let choisie = pilotage === "champ" || courante === selection;

  // id -> [libellé, ...états] : début du nom accessible, que la marque de la base complète.
  const nomsDeBase = new Map();

  function nommer(e, id, base) {
    const mots = [...nomsDeBase.get(id)];
    if (base) mots.push("dans la base de connaissance");
    if (base?.echec) mots.push("mise à jour impossible");
    if (mots.length > 1) e.setAttribute("aria-label", mots.join(", "));
    else e.removeAttribute("aria-label");
  }

  // Marque de la base (colonne avant la coche et la lettre) ; la colonne de la lettre reste réservée.
  function poserBase(e, id, base) {
    const echec = Boolean(base.echec);
    if (!e.querySelector(":scope > .liste-statut, :scope > .liste-point")) {
      const v = document.createElement("span");
      v.className = "liste-statut liste-statut-vide";
      v.setAttribute("aria-hidden", "true");
      e.append(v);
    }
    const m = document.createElement("span");
    m.className = echec ? "liste-base liste-base-echec" : "liste-base";
    m.setAttribute("aria-hidden", "true");
    const i = icone(echec ? "book-alert" : "book-open", 13);
    i.setAttribute("stroke-width", "1.8");
    m.append(i);
    infoBulle({
      texte: echec ? `Mise à jour dans la base de connaissance impossible : ${base.echec}` : `Dans la base de connaissance : ${base.collections.join(", ")}`,
      ancre: m,
      position: "dessous",
    });
    e.insertBefore(m, e.querySelector(":scope > .liste-coche, :scope > .liste-statut, :scope > .liste-point"));
    nommer(e, id, base);
  }

  function retirerBase(e, id) {
    e.querySelector(":scope > .liste-base")?.remove();
    e.querySelector(":scope > .liste-statut-vide")?.remove();
    nommer(e, id, undefined);
  }

  // Chapitre affiché (REQ-217) : `aria-current` change de ligne, la sélection ne bouge pas.
  racine.definirCourant = (id) => {
    if (!elements.has(id)) throw new Error(`liste : ligne inconnue « ${id} »`);
    for (const [i, e] of elements) {
      if (i === id) e.setAttribute("aria-current", "true");
      else e.removeAttribute("aria-current");
    }
  };

  // Applique les seuls changements de `base` : les éléments de ligne, le focus, la sélection et le défilement restent.
  racine.mettreAJourBase = (nouvelles) => {
    for (const l of nouvelles) {
      const e = elements.get(l.id);
      if (!e || l.enfants) continue;
      const avant = e.querySelector(":scope > .liste-base");
      const actuelle = bases.get(l.id);
      if (JSON.stringify(actuelle) === JSON.stringify(l.base)) continue;
      bases.set(l.id, l.base);
      if (avant) retirerBase(e, l.id);
      if (l.base) poserBase(e, l.id, l.base);
    }
  };
  const bases = new Map(lignes.filter((l) => !l.groupe).map((l) => [l.id, l.base]));

  let conteneur = racine;
  for (const l of lignes) {
    if (l.groupe && template) {
      // Un `group` par catégorie, nommé par son titre (`presentation`).
      conteneur = document.createElement("div");
      conteneur.setAttribute("role", "group");
      const titre = Object.assign(document.createElement("div"), { className: "ya-tpl-groupe-titre", id: `liste-${n}-groupe-${racine.children.length}`, textContent: l.libelle });
      titre.setAttribute("role", "presentation");
      conteneur.setAttribute("aria-labelledby", titre.id);
      conteneur.append(titre);
      racine.append(conteneur);
      continue;
    }
    if (l.groupe) {
      const g = document.createElement("div");
      g.className = "liste-groupe";
      g.setAttribute("role", "presentation");
      if (l.icone) {
        const i = document.createElement("span");
        i.className = "liste-icone";
        if (l.couleurIcone) i.style.setProperty("--couleur-icone", jeton(l.couleurIcone, "couleurIcone"));
        i.append(icone(l.icone));
        g.append(i);
      }
      const nom = document.createElement("span");
      nom.className = "liste-groupe-nom";
      nom.textContent = l.libelle;
      g.append(nom);
      if (l.dossier) {
        const d = document.createElement("span");
        d.className = "liste-parent";
        d.textContent = l.dossier;
        g.append(d);
      }
      if (l.compteur !== undefined) {
        const c = compteurDe({ valeur: l.compteur });
        c.classList.add("liste-compteur");
        g.append(c);
      }
      racine.append(g);
      continue;
    }
    const e = document.createElement("div");
    e.id = `liste-${n}-${elements.size}`;
    e.className = "liste-ligne";
    e.setAttribute("role", arbre ? "treeitem" : "option");
    if (!template) e.title = l.infoBulle ?? (flottante && l.fin ? [l.libelle, l.dossier, l.fin].filter(Boolean).join(" — ") : l.libelle);
    e.style.setProperty("--niveau", String(l.niveau ?? 0));
    if (l.policeCode) e.classList.add("liste-code");
    const etats = [];
    if (l.ignore) {
      e.classList.add("liste-attenuee");
      etats.push("ignoré par git");
    }
    if (l.statut) {
      e.classList.add(`liste-statut-${l.statut}`);
      etats.push(STATUTS[l.statut]);
    }
    if (l.statutDossier) {
      e.classList.add(`liste-sdossier-${l.statutDossier}`);
      etats.push(STATUTS[l.statutDossier]);
    }
    if (l.indexe) etats.push("indexé");
    nomsDeBase.set(l.id, [l.libelle, ...etats]);
    nommer(e, l.id, l.base);
    if (l.probleme) {
      e.className += ` ${l.probleme.classe}`;
      e.setAttribute("aria-label", l.probleme.nom);
    }
    if (l.courant) e.setAttribute("aria-current", "true");
    if (l.numero !== undefined) e.classList.add("ya-hit");
    if (arbre) {
      e.setAttribute("aria-level", String((l.niveau ?? 0) + 1));
      if (l.enfants) e.setAttribute("aria-expanded", String(Boolean(l.ouvert)));
    }
    if (surDepot && !l.sansMenu) {
      e.setAttribute("draggable", "true");
      e.addEventListener("dragstart", (ev) => debuterGlisse(ev, l.id));
    }
    if (surMenu && !l.sansMenu) {
      e.setAttribute("aria-haspopup", "menu");
      e.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        if (ignorerContextmenu(ev)) return;
        garder(l.id);
        e.focus();
        surMenu(l.id, { x: ev.clientX, y: ev.clientY });
      });
    }
    if (l.actionLigne) {
      const a = l.actionLigne;
      const b = bouton({ libelle: a.libelle, icone: a.icone, nomAccessible: a.nomAccessible, infoBulle: a.infoBulle, raccourci: a.icone ? a.touche : undefined, variante: "discret", taille: "ligne" });
      b.tabIndex = -1;
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        a.surClic?.(l.id);
      });
      if (a.touche) e.setAttribute("aria-keyshortcuts", a.touche);
      e.append(b.enveloppe ?? b);
    }
    function iconeLigne(defaut) {
      const i = document.createElement("span");
      i.className = `liste-icone ${defaut}`;
      i.append(icone(l.icone ?? (l.enfants ? "folder" : "file")));
      if (l.couleurIcone) i.style.setProperty("--couleur-icone", jeton(l.couleurIcone, "couleurIcone"));
      return i;
    }
    if (l.numero !== undefined) {
      const n = document.createElement("span");
      n.className = "liste-numero";
      n.textContent = String(l.numero);
      e.append(n);
    }
    if (arbre && pilotage !== "champ") {
      // Chevron (place vide pour un fichier), puis icône du dossier ou du fichier.
      const c = document.createElement("span");
      c.className = "liste-chevron";
      if (l.enfants) c.append(icone("chevron"));
      e.append(c, iconeLigne(l.enfants ? "liste-dossier" : "liste-fichier"));
    } else if (template) e.append(avatar({ avatar: l.avatar, nom: l.libelle, couleur: l.couleur }));
    else if (l.icone) e.append(iconeLigne("liste-fichier"));
    const t = document.createElement("span");
    t.className = "liste-libelle";
    if (l.trouve) {
      const [avant, trouve, apres] = decouper(l.libelle, l.trouve);
      const b = document.createElement(l.numero !== undefined ? "mark" : "b");
      b.className = "liste-trouve";
      b.textContent = trouve;
      t.append(avant, b, apres);
    } else t.textContent = l.libelle;
    if (flottante || l.fin) t.title = l.libelle;
    e.append(t);
    if (template) {
      // Nom de l'option : le libellé ; description : la phrase dessous.
      t.id = `${e.id}-libelle`;
      const description = Object.assign(document.createElement("span"), { className: "ya-tpl-description", id: `${e.id}-description`, textContent: l.description });
      e.setAttribute("aria-labelledby", t.id);
      e.setAttribute("aria-describedby", description.id);
      e.append(description);
    }
    if (l.dossier) {
      const d = document.createElement("span");
      d.className = "liste-parent";
      d.textContent = l.dossier;
      if (flottante) {
        d.title = l.dossier;
        e.classList.add("liste-decrite");
      }
      e.append(d);
    }
    if (l.fin) {
      const f = document.createElement("span");
      f.className = "liste-fin ya-fin";
      f.textContent = l.fin;
      if (flottante) f.title = l.fin;
      e.append(f);
    }
    if (l.statut) {
      const m = document.createElement("span");
      m.className = "liste-statut";
      m.setAttribute("aria-hidden", "true");
      m.textContent = l.statut;
      e.append(m);
    } else if (l.statutDossier) {
      const m = document.createElement("span");
      m.className = "liste-point";
      m.setAttribute("aria-hidden", "true");
      e.append(m);
    }
    if (arbre && l.base && !l.enfants) poserBase(e, l.id, l.base);
    if (flottante) {
      // Le champ garde le focus : on agit au pointerdown, jamais au click.
      e.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        if (ev.button !== 0) return;
        marquer(l.id);
        surActiver?.(l.id);
      });
    }
    e.addEventListener("click", (ev) => {
      if (flottante) return;
      // Un clic sur une action désactivée (pointer-events: none) retombe sur la ligne : il ne l'active pas.
      if (ev.target.closest?.(".bouton-enveloppe")) return;
      if (multiple) {
        if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
          if (!selectionnables.has(l.id)) return;
          if (ev.shiftKey) {
            const a = ids.indexOf(ancre ?? courante);
            const b = ids.indexOf(l.id);
            changer(ids.slice(Math.min(a, b), Math.max(a, b) + 1).filter((id) => selectionnables.has(id)), ancre ?? courante, l.id);
          } else {
            const voulues = new Set(choisies);
            if (!voulues.delete(l.id)) voulues.add(l.id);
            changer(ids.filter((id) => voulues.has(id)), l.id, l.id);
          }
          courante = l.id;
          peindre();
          e.focus();
          return;
        }
        if (selectionnables.has(l.id)) seul(l.id);
        else marquer(l.id);
        e.focus();
      } else marquer(l.id);
      surActiver?.(l.id);
    });
    elements.set(l.id, e);
    conteneur.append(e);
  }

  // Remplace la sélection (multiple) et prévient la vue.
  function changer(liste, depart, derniere) {
    choisies.clear();
    for (const id of liste) choisies.add(id);
    ancre = depart;
    surSelection?.(ids.filter((id) => choisies.has(id)), { ancre, derniere });
  }

  // Menu : une ligne d'une sélection de plusieurs la garde entière (AC-049-3) ; sinon la ligne devient la seule choisie.
  function garder(id) {
    if (choisies.size >= 2 && choisies.has(id)) marquer(id);
    else seul(id);
  }

  function seul(id) {
    if (!selectionnables.has(id)) return marquer(id);
    changer([id], id, id);
    marquer(id);
  }

  function peindre() {
    const plusieurs = choisies.size >= 2;
    for (const [i, e] of elements) {
      e.setAttribute("aria-selected", String(choisies.has(i)));
      e.tabIndex = i === courante ? 0 : -1;
      const coche = e.querySelector(":scope > .liste-coche");
      if (plusieurs && choisies.has(i)) {
        if (coche) continue;
        const c = document.createElement("span");
        c.className = "liste-coche";
        c.setAttribute("aria-hidden", "true");
        c.append(icone("check", 12));
        e.insertBefore(c, e.querySelector(":scope > .liste-statut, :scope > .liste-point"));
      } else coche?.remove();
    }
  }

  function marquer(id) {
    courante = id;
    if (multiple) return peindre();
    choisie = true;
    for (const [i, e] of elements) {
      const c = i === id;
      e.setAttribute("aria-selected", String(c && choisie));
      e.classList.toggle("liste-courante", pilotage === "champ" && !template && c);
      e.tabIndex = pilotage === "focus" && c ? 0 : -1;
    }
    if (pilotage === "champ" && elements.has(id)) {
      champ.setAttribute("aria-activedescendant", elements.get(id).id);
      elements.get(id).scrollIntoView?.({ block: "nearest" });
    }
  }

  // Glisser-déposer du navigateur : les lignes viennent de la fermeture, jamais de `dataTransfer`.
  const AUCUNE = Symbol("aucune");
  let glisse = null; // { lignes, saisie, image, marque }

  function ancetreDans(id, ensemble) {
    for (let p = parents.get(id); p !== undefined; p = parents.get(p)) if (ensemble.has(p)) return true;
    return false;
  }

  function debuterGlisse(ev, saisie) {
    if (!ev.dataTransfer) return;
    finirGlisse();
    const voulues = multiple && choisies.has(saisie) ? new Set(choisies) : new Set([saisie]);
    const lignesADeplacer = ids.filter((id) => voulues.has(id) && !ancetreDans(id, voulues));
    const dt = ev.dataTransfer;
    dt.effectAllowed = "copyMove"; // `copy` : une image lâchée sur un whiteboard (REQ-294)
    dt.setData("application/x-yaide-lignes", JSON.stringify(lignesADeplacer));
    const image = document.createElement("div");
    image.className = "ya-glisse";
    image.setAttribute("aria-hidden", "true");
    const nom = document.createElement("span");
    nom.className = "liste-libelle";
    if (lignesADeplacer.length === 1) {
      const source = elements.get(lignesADeplacer[0]);
      const i = source.querySelector(".liste-icone");
      if (i) image.append(i.cloneNode(true));
      nom.textContent = source.querySelector(".liste-libelle").textContent;
    } else {
      const i = document.createElement("span");
      i.className = "liste-icone";
      i.append(icone("files"));
      image.append(i);
      nom.textContent = `${lignesADeplacer.length} éléments`;
    }
    image.append(nom);
    document.body.append(image);
    dt.setDragImage?.(image, 12, 12);
    fermerInfoBulleDans(document.body);
    elements.get(saisie).focus();
    glisse = { lignes: lignesADeplacer, saisie, image, marque: AUCUNE };
    poserImageGlissee(lignesADeplacer.length === 1 ? donnees.find((l) => l.id === lignesADeplacer[0]) : null);
    document.addEventListener("dragenter", survol, true);
    document.addEventListener("dragover", survol, true);
    document.addEventListener("drop", deposer, true);
  }

  // Dossier visé par l'événement : { cible } ou null si le dépôt est refusé.
  function viser(ev) {
    const cibleDom = ev.target;
    if (!racine.contains(cibleDom)) return null;
    const ligne = cibleDom.closest?.(".liste-ligne");
    let cible;
    if (ligne) {
      const id = [...elements].find(([, e]) => e === ligne)[0];
      if (donnees.find((l) => l.id === id).sansMenu) return null;
      cible = donnees.find((l) => l.id === id).enfants ? id : parents.get(id);
    }
    const partants = new Set(glisse.lignes);
    if (cible !== undefined && (partants.has(cible) || ancetreDans(cible, partants))) return null;
    if (glisse.lignes.every((id) => parents.get(id) === cible)) return null;
    return { cible };
  }

  function retirerMarques() {
    if (!glisse) return;
    glisse.marque = AUCUNE;
    racine.removeAttribute("data-depot");
    for (const e of elements.values()) {
      e.removeAttribute("data-depot");
      e.removeAttribute("data-depot-contenu");
    }
  }

  // Seule sortie de l'arbre : une image au-dessus d'un whiteboard, dont la surface traite l'événement (REQ-294).
  const surWhiteboard = (ev) => imageGlissee() !== null && ev.target.closest?.(".ya-tableau-surface");

  function survol(ev) {
    if (surWhiteboard(ev)) return retirerMarques();
    ev.stopPropagation();
    const v = viser(ev);
    if (!v) return retirerMarques();
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    if (glisse.marque === v.cible) return;
    retirerMarques();
    glisse.marque = v.cible;
    if (v.cible === undefined) return racine.setAttribute("data-depot", "");
    elements.get(v.cible).setAttribute("data-depot", "");
    const niveau = donnees.find((l) => l.id === v.cible).niveau ?? 0;
    for (let j = ids.indexOf(v.cible) + 1; j < donnees.length && (donnees[j].niveau ?? 0) > niveau; j++) elements.get(donnees[j].id).setAttribute("data-depot-contenu", "");
  }

  function deposer(ev) {
    if (surWhiteboard(ev)) return retirerMarques();
    ev.stopPropagation();
    const v = viser(ev);
    if (!v) return;
    ev.preventDefault();
    const { lignes: partantes, saisie } = glisse;
    finirGlisse();
    surDepot(partantes, v.cible, saisie);
  }

  function finirGlisse() {
    if (!glisse) return;
    retirerMarques();
    document.removeEventListener("dragenter", survol, true);
    document.removeEventListener("dragover", survol, true);
    document.removeEventListener("drop", deposer, true);
    glisse.image.remove();
    glisse = null;
    poserImageGlissee(null);
  }

  if (surDepot) {
    racine.addEventListener("dragend", finirGlisse);
    racine.addEventListener("dragleave", (ev) => {
      if (!ev.relatedTarget) retirerMarques();
    });
  }

  // Le navigateur envoie aussi `contextmenu` après la touche Menu ou Maj+F10 : une seule ouverture.
  const parTouche = ouvertureParTouche();
  const ignorerContextmenu = (ev) => parTouche.ignorer(ev);
  if (surMenu) {
    racine.addEventListener("pointerdown", () => parTouche.reinitialiser());
    // Partie vide de la liste : la ligne est absente. Une ligne qui a déjà traité l'événement l'a annulé.
    racine.addEventListener("contextmenu", (ev) => {
      if (ev.defaultPrevented) return;
      ev.preventDefault();
      if (ignorerContextmenu(ev)) return;
      surMenu(undefined, { x: ev.clientX, y: ev.clientY });
    });
  }

  // Retourne true si la touche a été traitée.
  function touche(e, id) {
    const i = ids.indexOf(id);
    let cible;
    // Dans une liste flottante, Début et Fin appartiennent au champ de texte.
    if (flottante && (e.key === "Home" || e.key === "End")) return;
    if (e.key === "ArrowDown") cible = ids[Math.min(i + 1, ids.length - 1)];
    else if (e.key === "ArrowUp") cible = ids[Math.max(i - 1, 0)];
    else if (e.key === "Home") cible = ids[0];
    else if (e.key === "End") cible = ids[ids.length - 1];
    else if (surMenu && !donnees[i].sansMenu && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
      e.preventDefault();
      parTouche.marquer();
      garder(id);
      const el = elements.get(id);
      el.focus();
      const r = el.getBoundingClientRect();
      const nom = el.querySelector(".liste-libelle").getBoundingClientRect();
      surMenu(id, { x: nom.left, y: r.bottom });
      return;
    } else if (pilotage === "focus" && donnees[i].actionLigne?.touche?.toLowerCase() === e.key.toLowerCase()) {
      e.preventDefault();
      donnees[i].actionLigne.surClic?.(id);
      return;
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (multiple) seul(id);
      surActiver?.(id);
      return;
    } else if (arbre && pilotage === "focus" && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      const l = donnees[i];
      e.preventDefault();
      if (e.key === "ArrowRight") {
        if (l.enfants && !l.ouvert) surBasculer?.(id, true);
      } else if (l.enfants && l.ouvert) {
        // Les lignes que Gauche masque quittent la sélection.
        if (multiple) {
          const niveau = l.niveau ?? 0;
          const masquees = new Set();
          for (let j = i + 1; j < donnees.length && (donnees[j].niveau ?? 0) > niveau; j++) masquees.add(donnees[j].id);
          if (ids.some((x) => choisies.has(x) && masquees.has(x))) changer(ids.filter((x) => choisies.has(x) && !masquees.has(x)), ancre, id);
          peindre();
        }
        surBasculer?.(id, false);
      } else {
        const niveau = l.niveau ?? 0;
        for (let j = i - 1; j >= 0 && niveau > 0; j--) {
          if ((donnees[j].niveau ?? 0) < niveau) {
            seul(donnees[j].id);
            elements.get(donnees[j].id).focus();
            break;
          }
        }
      }
      return;
    } else return;
    e.preventDefault();
    if (cible === undefined) return;
    seul(cible);
    if (pilotage === "focus") elements.get(cible).focus();
  }

  if (pilotage === "champ") champ.addEventListener("keydown", (e) => racine.isConnected && courante !== undefined && touche(e, courante));
  else for (const [id, e] of elements) e.addEventListener("keydown", (ev) => touche(ev, id));

  if (multiple) {
    racine.addEventListener("focusin", (ev) => {
      const id = [...elements].find(([, e]) => e === ev.target.closest(".liste-ligne"))?.[0];
      if (id === undefined) return;
      courante = id;
      for (const [i, e] of elements) e.tabIndex = i === id ? 0 : -1;
    });
    peindre();
  } else if (courante !== undefined) {
    const initiale = choisie;
    marquer(courante);
    choisie = initiale;
    if (!initiale) for (const e of elements.values()) e.setAttribute("aria-selected", "false");
  }
  if (!flottante) return racine;
  const hote = document.createElement("div");
  hote.className = "ya-flottante";
  hote.setAttribute("popover", "manual");
  if (donnees.length) hote.append(racine);
  else if (message) {
    const m = document.createElement("div");
    m.className = "ya-liste-message";
    m.setAttribute("role", "status");
    m.textContent = message;
    hote.append(m);
  }
  // Pose la liste au-dessus du champ, à 4 px ; dessous s'il manque la place de 3 lignes.
  hote.afficher = () => {
    if (!hote.isConnected) document.body.append(hote);
    hote.showPopover?.();
    const r = champ.getBoundingClientRect();
    hote.style.left = `${r.left}px`;
    hote.style.width = `${r.width}px`;
    if (r.top >= 3 * 24 + 8 + 4) {
      hote.style.top = "auto";
      hote.style.bottom = `${window.innerHeight - r.top + 4}px`;
    } else {
      hote.style.bottom = "auto";
      hote.style.top = `${r.bottom + 4}px`;
    }
  };
  hote.masquer = () => {
    hote.hidePopover?.();
    hote.remove();
  };
  return hote;
}
