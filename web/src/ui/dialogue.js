import { bouton } from "./bouton.js";
import { liste } from "./liste.js";
import { symbole } from "./cadre.js";
import { indication } from "./indication.js";
import { message } from "./message.js";

const POSITIONS = ["centre", "milieu", "palette", "reglages", "guide"];
let compteur = 0;

export function dialogue({ titre, contenu = [], actions = [], focusInitial, position = "centre", sansChamp = false, aide, sections, listeFiltree = false, lecture = false, focusFermeture, apropos, surAnnuler }) {
  if (!titre) throw new Error("dialogue : titre requis");
  if (sansChamp && position !== "palette") throw new Error("dialogue : sansChamp demande la position « palette »");
  if (!focusInitial && !sansChamp) throw new Error("dialogue : focusInitial requis");
  if (!surAnnuler) throw new Error("dialogue : surAnnuler requis");
  if (sections && position !== "reglages") throw new Error("dialogue : sections demande la position « reglages »");
  if (listeFiltree && position !== "reglages") throw new Error("dialogue : listeFiltree demande la position « reglages »");
  if (lecture && (position !== "reglages" || contenu.length !== 1 || actions.length !== 1)) throw new Error("dialogue : lecture demande la position « reglages », la zone des versions et « Fermer » seul");
  if (focusFermeture && position !== "milieu") throw new Error("dialogue : focusFermeture demande la position « milieu »");
  if (apropos && (position !== "milieu" || actions.length !== 1)) throw new Error("dialogue : apropos demande la position « milieu » et « Fermer » seul");
  if (!POSITIONS.includes(position)) throw new Error(`dialogue : position inconnue « ${position} »`);
  if (position === "guide" && (contenu.length !== 2 || actions.length !== 1)) throw new Error("dialogue : guide demande la liste, le texte et « Fermer » seul");
  const el = document.createElement("dialog");
  el.className = { centre: "dialogue", milieu: "dialogue ya-milieu", palette: "dialogue ya-palette", reglages: "dialogue ya-reglages", guide: "dialogue ya-guide" }[position];
  // « Liste filtrée » (REQ-234) : hauteur fixe, la liste défile seule.
  if (listeFiltree) el.classList.add("ya-reglages-liste");
  // « À propos de Yaide » (REQ-251) : `apropos` est la phrase, cible de `aria-describedby` ; modal, le voile ferme.
  if (apropos) {
    el.classList.add("ya-apropos-dialogue");
    el.setAttribute("aria-modal", "true");
  }
  // « Lecture » (REQ-241) : la zone des versions, seule à défiler, puis « Fermer ». Tab va de la zone à « Fermer » et revient à la zone.
  if (lecture) {
    el.classList.add("ya-lecture");
    el.setAttribute("aria-modal", "true");
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      e.preventDefault();
      // Le focus d'ouverture est le titre installé, dans la zone : tout ce qui est dans la zone compte pour la zone.
      (contenu[0].contains(document.activeElement) ? actions[0] : contenu[0]).focus();
    });
  }
  if (sansChamp) {
    el.classList.add("ya-palette-sans-champ");
    el.tabIndex = -1;
    focusInitial ??= el;
  }
  if (position === "palette") el.setAttribute("aria-label", titre);
  else {
    const h = document.createElement("h2");
    h.className = "dialogue-titre ya-dialog-title";
    h.id = `dialogue-${++compteur}-titre`;
    h.textContent = titre;
    el.setAttribute("aria-labelledby", h.id);
    if (position === "guide") {
      // Dialogue de lecture (REQ-217) : la liste à gauche ; à droite la tête (titre, « Fermer »), puis le texte, seul à défiler.
      el.setAttribute("aria-modal", "true");
      h.className = "";
      const [chapitres, texte] = contenu;
      const gauche = document.createElement("div");
      gauche.className = "ya-guide-chapitres";
      gauche.append(chapitres);
      texte.classList.add("ya-guide-texte");
      const tete = document.createElement("div");
      tete.className = "ya-guide-tete";
      tete.append(h, ...actions);
      const droite = document.createElement("div");
      droite.className = "ya-guide-droite";
      droite.append(tete, texte);
      el.append(gauche, droite);
      // Tab boucle liste, texte, « Fermer » (le texte vient après la tête dans le DOM, pas à l'écran).
      el.addEventListener("keydown", (e) => {
        if (e.key !== "Tab") return;
        e.preventDefault();
        const ordre = [chapitres, texte, actions[0]];
        const i = ordre.indexOf(document.activeElement);
        ordre[(i + (e.shiftKey ? ordre.length - 1 : 1)) % ordre.length].focus();
      });
    } else el.append(h);
  }
  if (sections) {
    el.classList.add("ya-reglages-sections");
    el.append(sections);
  }
  const idAide = `dialogue-${compteur}-aide`;
  if (apropos) el.setAttribute("aria-describedby", apropos.id || (apropos.id = idAide));
  const poserAide = (a) => {
    if (position === "milieu") a.classList.add("ya-aide-dialogue");
    el.setAttribute("aria-describedby", a.id || (a.id = idAide));
    const c = el.querySelector(":scope > .dialogue-contenu");
    if (c) c.before(a);
    else el.append(a);
  };
  if (aide) poserAide(aide);
  const corps = document.createElement("div");
  corps.className = "dialogue-contenu";
  if (lecture) el.append(contenu[0]);
  else if (position !== "guide") {
    corps.append(...contenu);
    el.append(corps);
  }
  // « Liste et fiche » : le C-003 de résultat est hors de la partie qui défile, entre elle et les actions.
  let resultat = null;
  if (actions.length && position !== "guide") {
    const pied = document.createElement("div");
    pied.className = "dialogue-actions";
    pied.append(...actions);
    el.append(pied);
  }
  el.addEventListener("cancel", (e) => {
    e.preventDefault();
    surAnnuler();
  });
  // Palette sans champ, guide : un clic sur le fond (hors du dialogue) vaut Échap.
  if (sansChamp || position === "guide" || lecture || apropos) {
    surVoile(el, surAnnuler);
  }

  // Fin de session : un message, une seule action. Tab reste sur elle, Entrée ferme, le voile ne fait rien.
  if (position === "milieu") {
    el.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        focusInitial.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        surAnnuler();
      }
    });
  }

  let origine = null;
  return {
    element: el,
    ouvrir() {
      origine = document.activeElement;
      if (!el.isConnected) document.body.append(el);
      el.showModal();
      // Le contour de focus s'affiche dès l'ouverture, même après un clic à la souris.
      if (position === "milieu" && focusInitial.poserFocus) focusInitial.poserFocus();
      else focusInitial.focus();
    },
    fermer({ rendreFocus = true } = {}) {
      el.close();
      // Le guide est caché, pas détruit : il rouvre au même chapitre et au même défilement.
      if (position !== "guide") el.remove();
      if (focusFermeture) focusFermeture.focus();
      else if (rendreFocus && (lecture || apropos) && origine?.poserFocus) origine.poserFocus();
      else if (rendreFocus) origine?.focus?.({ preventScroll: true });
    },
    // Refait le titre et le contenu (confirmation sur plusieurs objets, REQ-010) ; le résultat et les actions restent.
    refaire({ titre: nouveau, contenu: noeuds }) {
      if (nouveau !== undefined) el.querySelector(":scope > .dialogue-titre").textContent = nouveau;
      if (noeuds) corps.replaceChildren(...noeuds);
    },
    // Pose l'aide sous le titre, après coup (texte connu après le chargement), reliée par aria-describedby.
    definirAide(a) {
      el.querySelector(":scope > .ya-aide-dialogue")?.remove();
      a.classList.add("ya-aide-dialogue");
      poserAide(a);
    },
    // Remplace le contenu (la liste arrive) et y porte le focus.
    remplacer(noeuds, focus) {
      corps.replaceChildren(...noeuds);
      if (el.open) (focus ?? el).focus();
    },
    // Pose (ou retire, sans argument) le C-003 de résultat, hors de la partie qui défile.
    definirResultat(message) {
      if (!resultat) {
        if (!message) return;
        resultat = document.createElement("div");
        resultat.className = "dialogue-resultat";
        el.insertBefore(resultat, el.querySelector(":scope > .dialogue-actions"));
      }
      resultat.replaceChildren(...(message ? [message] : []));
      resultat.hidden = !message;
      if (message) amenerDansLaVue(message);
    },
    // `libelleEnCours` : pendant l'attente, le bouton principal l'affiche à la place de son libellé (« Recherche… »), puis le reprend.
    enCours(oui, libelleEnCours) {
      for (const b of actions) b.disabled = oui;
      const principal = actions.find((b) => b.classList.contains("ya-btn-primary")) ?? actions.find((b) => b.classList.contains("ya-btn-danger"));
      if (!libelleEnCours || !principal) return;
      if (oui) {
        principal.dataset.libelle = principal.textContent;
        principal.textContent = libelleEnCours;
        principal.setAttribute("aria-busy", "true");
      } else if (principal.dataset.libelle !== undefined) {
        principal.textContent = principal.dataset.libelle;
        delete principal.dataset.libelle;
        principal.removeAttribute("aria-busy");
      }
    },
  };
}

// C-007 `reglages` « Lecture » (REQ-241) : la zone « Versions » (`region`, `tabindex="0"`) et le titre de la version installée (`focusInitial`).
// `versions` : [{ version: "v0.9.1", phrases: [...] }], la version installée en tête ; sans phrase, elle dit « Aucune évolution visible dans cette version. ».
export function zoneVersions(versions) {
  const zone = document.createElement("div");
  zone.className = "ya-lecture-versions";
  zone.setAttribute("role", "region");
  zone.setAttribute("aria-label", "Versions");
  zone.tabIndex = 0;
  let titreInstalle = null;
  versions.forEach(({ version, phrases }, i) => {
    const section = document.createElement("section");
    const h = document.createElement("h3");
    h.append(version);
    if (i === 0) {
      const marque = document.createElement("span");
      marque.className = "ya-lecture-installee";
      marque.textContent = "Version installée";
      h.append(" ", marque);
      h.tabIndex = -1;
      titreInstalle = h;
    }
    section.setAttribute("aria-labelledby", (h.id = `version-${++compteur}-titre`));
    section.append(h);
    if (phrases.length) {
      const ul = document.createElement("ul");
      for (const t of phrases) {
        const li = document.createElement("li");
        li.textContent = t;
        ul.append(li);
      }
      section.append(ul);
    } else if (i === 0) {
      const p = document.createElement("p");
      p.textContent = "Aucune évolution visible dans cette version.";
      section.append(p);
    }
    zone.append(section);
  });
  return { zone, titreInstalle };
}

// C-007 « Confirmation sur plusieurs objets » (REQ-010) : `ul` des noms, sans puces, chemin entier en `title`.
// `elements` : [{ nom, chemin }] ; au-delà de 10 noms, la liste défile et prend `tabindex="0"`.
export function listeElements(elements, libelle = "Éléments à supprimer") {
  const ul = document.createElement("ul");
  ul.className = "ya-a-supprimer";
  ul.setAttribute("aria-label", libelle);
  for (const { nom, chemin } of elements) {
    const li = document.createElement("li");
    li.textContent = nom;
    li.title = chemin;
    ul.append(li);
  }
  if (elements.length > 10) ul.tabIndex = 0;
  return ul;
}

/**
 * C-007 « Confirmation sur plusieurs objets » (REQ-010, REQ-256) : le dialogue de suppression d'une vue, qui supprime un objet à la fois.
 * `elements` : les objets, dans l'ordre ; `texteDe(restants)` : `{ titre, contenu }` (la phrase en dernier, elle décrit le dialogue) ;
 * `supprimer(objet)` : `{}`, `{ cause, message }` ou `{ coupure: true }` ; `surFait(objet)` après chaque suppression ;
 * `surDebut()` au clic ; `apresLot(faits)` quand au moins un est supprimé (relire la vue, sans focus) ; `texteRefus(objet, reponse)` ;
 * `surAbandon()` après « Annuler » ou Échap ; `surFin(faits)` après la fermeture, tout supprimé ; `detruit()` : la vue est partie.
 * Au premier refus : arrêt, dialogue refait avec les restants, message en `role="alert"`, focus sur « Supprimer ».
 */
export function confirmerSuppression({ elements, texteDe, supprimer, surFait = () => {}, surDebut = () => {}, apresLot = async () => {}, texteRefus, surAbandon, surFin, detruit = () => false }) {
  let restantes = [...elements];
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Supprimer", variante: "danger" });
  const relier = ({ titre, contenu }) => {
    const phrase = contenu.at(-1);
    phrase.id ||= `suppression-${++compteur}-phrase`;
    dlg.element.setAttribute("aria-describedby", phrase.id);
    return { titre, contenu };
  };
  const depart = texteDe(restantes);
  const dlg = dialogue({ titre: depart.titre, contenu: depart.contenu, actions: [annuler, ok], focusInitial: annuler, surAnnuler: abandonner });
  relier(depart);
  function abandonner() {
    dlg.fermer({ rendreFocus: false });
    surAbandon();
  }
  annuler.addEventListener("click", abandonner);
  ok.addEventListener("click", async () => {
    dlg.definirResultat();
    dlg.enCours(true, "Suppression…");
    surDebut();
    const faits = [];
    let refus = null;
    for (const objet of [...restantes]) {
      const r = await supprimer(objet);
      if (detruit()) return;
      if (r.coupure || r.cause) {
        refus = { objet, r };
        break;
      }
      faits.push(objet);
      restantes = restantes.filter((o) => o !== objet);
      surFait(objet);
    }
    if (faits.length > 0) {
      await apresLot(faits);
      if (detruit()) return;
    }
    dlg.enCours(false, "Suppression…");
    if (refus) {
      dlg.refaire(relier(texteDe(restantes)));
      dlg.definirResultat(message({ texte: texteRefus(refus.objet, refus.r), variante: "erreur" }));
      ok.focus();
      return;
    }
    dlg.fermer({ rendreFocus: false });
    surFin(faits);
  });
  dlg.ouvrir();
}

/**
 * C-007, motif « Confirmation d'une action destructive » pour un objet (REQ-212, REQ-213) : « Annuler » (focus initial) puis « Supprimer » (`danger`) ; `texte`, facultatif, décrit le dialogue.
 * Ouvre la question, par-dessus le dialogue en cours s'il y en a un. La réponse la ferme sans rendre le focus, puis appelle `surAnnuler` (aussi pour Échap) ou `surSupprimer`.
 * Rend `{ fermer }`, qui ferme sans répondre.
 */
export function questionSuppression({ titre, texte, surAnnuler, surSupprimer }) {
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Supprimer", variante: "danger" });
  const fermer = () => dlg.fermer({ rendreFocus: false });
  const repondre = (suite) => () => {
    fermer();
    suite();
  };
  const phrase = texte ? Object.assign(document.createElement("p"), { id: `suppression-${++compteur}-phrase`, className: "ya-question-phrase", textContent: texte }) : null;
  const dlg = dialogue({ titre, contenu: phrase ? [phrase] : [], actions: [annuler, ok], focusInitial: annuler, surAnnuler: repondre(surAnnuler) });
  if (phrase) dlg.element.setAttribute("aria-describedby", phrase.id);
  annuler.addEventListener("click", repondre(surAnnuler));
  ok.addEventListener("click", repondre(surSupprimer));
  dlg.ouvrir();
  return { fermer };
}

// Groupe de champs d'un C-007 sans liste : <fieldset> et <legend>, aide reliée par aria-describedby.
export function groupe({ legende, champs, aide, enLigne = false }) {
  const f = document.createElement("fieldset");
  f.className = enLigne ? "ya-groupe ya-groupe-ligne" : "ya-groupe";
  const l = document.createElement("legend");
  l.textContent = legende;
  f.append(l, ...champs);
  if (aide) {
    const a = document.createElement("p");
    a.className = "ya-groupe-aide";
    a.id = `groupe-${++compteur}-aide`;
    a.textContent = aide;
    f.setAttribute("aria-describedby", a.id);
    f.append(a);
  }
  return f;
}

// C-007 `reglages`, « Textes à copier » : une ligne « Adresse », libellé puis valeur en police mono.
export function ligneAdresse({ libelle, valeur }) {
  const l = document.createElement("div");
  l.className = "ya-adresse";
  const nom = document.createElement("span");
  nom.className = "ya-adresse-libelle";
  nom.textContent = libelle;
  const v = document.createElement("span");
  v.className = "ya-adresse-valeur";
  v.textContent = valeur;
  l.append(nom, v);
  return l;
}

// Règle C-007 : un message apparu dans le contenu qui défile est amené dans la vue, sans déplacer le focus.
export function amenerDansLaVue(element) {
  element.scrollIntoView?.({ block: "nearest" });
}

// Fiche d'un objet (C-007 « Liste et fiche ») : son titre `<h2>`, un C-003 éventuel, puis les champs sur une grille
// de deux colonnes (1fr 2fr) ; les `multiligne` prennent toute la largeur.
export function fiche({ titre, message, champs }) {
  const f = document.createElement("div");
  f.className = "ya-fiche";
  const h = document.createElement("h2");
  h.className = "ya-fiche-titre";
  h.textContent = titre;
  const grille = document.createElement("div");
  grille.className = "ya-fiche-champs";
  for (const c of champs) {
    if (c.querySelector("textarea")) c.classList.add("ya-fiche-large");
    grille.append(c);
  }
  f.append(h, ...(message ? [message] : []), grille);
  return f;
}

// C-007 `centre`, « Choix sans bouton principal » (REQ-149) : l'aide, une C-006 `grille`, « Fermer » seul.
// Choisir une case ferme le dialogue et rend le choix ; « Fermer », Échap ou le voile le ferment sans rien rendre.
export function dialogueChoix({ titre, aide, nom, lignes, groupes, selection, surChoix }) {
  const texte = document.createElement("p");
  texte.className = "ya-aide-choix";
  texte.textContent = aide;
  const grille = liste({ variante: "grille", lignes, groupes, selection, nom, surActiver: (id) => {
    d.fermer();
    surChoix(id);
  } });
  const fermer = bouton({ libelle: "Fermer", variante: "secondaire" });
  const annuler = () => d.fermer();
  fermer.addEventListener("click", annuler);
  const d = dialogue({ titre, aide: texte, contenu: [grille], actions: [fermer], focusInitial: grille.focusInitial, surAnnuler: annuler });
  d.element.classList.add("ya-choix");
  surVoile(d.element, annuler);
  return d;
}

// Un clic sur le voile arrive sur le dialogue lui-même, hors de son cadre : il vaut Échap.
export function surVoile(el, surAnnuler) {
  el.addEventListener("click", (e) => {
    if (e.target !== el) return;
    const r = el.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) surAnnuler();
  });
}

/**
 * C-007 `reglages` « Choix dans une liste » (REQ-253) : l'aide, une C-006 `plate` de lignes de template (`template`), « Annuler » seul.
 * `charger()` rend (une promesse de) la liste des lignes ; elle est rappelée à chaque ouverture. Pendant l'attente, C-004 « Chargement… » ;
 * en échec, C-003 `erreur` « `libelleErreur` : raison » (une erreur de coupure, `coupure`, ne dit que son message). Choisir une ligne ferme le dialogue et rend son id à `surChoix` ;
 * « Annuler », Échap et le voile ferment sans rien rendre. `selection` : la ligne retenue, courante à l'ouverture.
 */
export function dialogueChoixListe({ titre, aide, charger, libelleErreur, selection, surChoix }) {
  const texte = document.createElement("p");
  texte.className = "ya-aide-choix";
  texte.textContent = aide;
  const annuler = bouton({ libelle: "Annuler", variante: "secondaire" });
  const ferme = () => d.fermer();
  annuler.addEventListener("click", ferme);
  // Avant l'arrivée de la liste, le focus est sur le dialogue lui-même.
  const focusInitial = { focus: () => d.element.focus() };
  const d = dialogue({ titre, aide: texte, position: "reglages", actions: [annuler], focusInitial, surAnnuler: ferme });
  d.element.classList.add("ya-reglages-choix");
  d.element.tabIndex = -1;
  surVoile(d.element, ferme);
  const ouvrir = d.ouvrir;
  let demande = 0;
  d.ouvrir = () => {
    const moi = ++demande;
    d.remplacer([indication({ texte: "Chargement…", variante: "chargement" })]);
    ouvrir();
    // Une réponse tardive d'une ouverture déjà fermée ou remplacée est ignorée.
    const arrivee = (noeuds, focus) => moi === demande && d.element.open && d.remplacer(noeuds, focus);
    Promise.resolve()
      .then(charger)
      .then((lignes) => {
        const l = liste({ variante: "plate", template: true, lignes, selection, surActiver: (id) => {
          selection = id;
          d.fermer();
          surChoix(id);
        } });
        l.setAttribute("aria-labelledby", d.element.getAttribute("aria-labelledby"));
        arrivee([l], l);
      })
      .catch((e) => arrivee([message({ texte: e.coupure ? e.message : `${libelleErreur} : ${e.message}`, variante: "erreur" })]));
  };
  return d;
}

const PHRASE_APROPOS = "Yaide est l'IDE de l'ère des agents : specs, agents, workflows et code réunis dans un même espace de travail. Un seul binaire Rust, lancé sur votre projet sous Linux ou WSL, et tout s'ouvre dans votre navigateur.";

/**
 * Contenu du dialogue « À propos de Yaide » (C-007, REQ-251) : la marque (symbole de 48 px au `fond` du projet, « yaide », `version`),
 * la phrase et le `chemin` du projet, coupé au début par « … ». Rend `{ contenu, phrase }` ; `phrase` est l'option `apropos` de `dialogue`.
 */
export function contenuApropos({ fond, version, chemin }) {
  const texte = (balise, classe, t) => Object.assign(document.createElement(balise), { className: classe, textContent: t });
  const noms = document.createElement("div");
  noms.className = "ya-apropos-noms";
  noms.append(texte("p", "ya-apropos-nom", "yaide"), texte("p", "ya-apropos-version", version));
  const marque = document.createElement("div");
  marque.className = "ya-apropos-marque";
  marque.append(symbole(48, fond), noms);
  const phrase = texte("p", "ya-apropos-phrase", PHRASE_APROPOS);
  const lieu = texte("p", "ya-apropos-chemin", "");
  lieu.title = chemin;
  lieu.append(Object.assign(document.createElement("bdi"), { textContent: chemin }));
  return { contenu: [marque, phrase, lieu], phrase };
}
