// C-020 : kanban d'un fichier `.jkbn`, colonnes, swimlanes et cartes (REQ-211, REQ-212, REQ-218, REQ-219).
import { ajouterColonne, formaterEcheance, identifiant, numeroter, ajouterSwimlane, deplacerCarte, renommer, supprimerColonne, supprimerSwimlane } from "../jkbn.js";
import { bouton } from "./bouton.js";
import { champ } from "./champ.js";
import { icone } from "./icones.js";
import { indication } from "./indication.js";

const COULEURS = { blue: "Bleu", green: "Vert", yellow: "Jaune", orange: "Orange", red: "Rouge", purple: "Violet" };
const SANS_NOM = "Sans nom";
const AIDE_CARTE = "Entrée : modifier la carte. Maj et flèches : la déplacer.";
const TYPE_CARTE = "application/x-yaide-carte";
let compteur = 0;

const affiche = (nom) => nom || SANS_NOM;

// Titre d'une colonne (REQ-220) : première lettre en majuscule, par point de code ; le fichier garde le nom écrit.
function nomAffiche(nom) {
  const [premier = ""] = nom;
  return premier.toLocaleUpperCase("fr") + nom.slice(premier.length);
}

function element(balise, classe, texte) {
  const e = document.createElement(balise);
  if (classe) e.className = classe;
  if (texte !== undefined) e.textContent = texte;
  return e;
}

// Un nom qui peut être vide : « Sans nom » en `--ink-muted`, le nom entier en `title`.
function texteNom(e, nom, majuscule = false, sansTitre = false) {
  const texte = majuscule ? nomAffiche(nom) : nom;
  e.textContent = affiche(texte);
  e.classList.toggle("ya-kanban-sans-nom", nom === "");
  if (nom && !sansTitre) e.title = texte;
  else e.removeAttribute("title");
}

/**
 * `kanban({ nom, document, mode, surChangement, surCarte, surSupprimer, lectureSeule })` → `<section>`.
 * `surChangement(document, champ)` : `champ` est vrai quand le changement vient d'un champ (nom, numérotation).
 * Hors lecture seule, la section porte `glisse()` (une carte est glissée) et `dire(texte)` (annonce en `status`).
 * `lectureSeule` (REQ-261, dessin d'un kanban dans un document) : mode Utilisation sans « Ajouter une carte », aide, focus,
 * `title`, glisser ni description cachée ; la section prend la classe `ya-kanban-image` (pas de défilement).
 */
export function kanban({ nom, document: doc, mode, surChangement, surCarte, surSupprimer, lectureSeule = false }) {
  if (!nom) throw new Error("kanban : nom requis");
  if (!lectureSeule && typeof surChangement !== "function") throw new Error("kanban : surChangement requis");
  if (!lectureSeule && typeof surCarte !== "function") throw new Error("kanban : surCarte requis");
  if (lectureSeule && mode !== "utilisation") throw new Error("kanban : la lecture seule est en mode utilisation");
  if (!["edition", "utilisation"].includes(mode)) throw new Error(`kanban : mode inconnu « ${mode} »`);
  const n = ++compteur;
  const section = element("section", "ya-kanban");
  section.setAttribute("aria-label", `Kanban ${nom}`);
  if (lectureSeule) section.classList.add("ya-kanban-image");
  else section.tabIndex = -1;
  let etiquettes = [];
  let entree = null;
  let glisse = null; // id de la carte en cours de glisser
  let annonce = "";
  const statut = element("div", "masque");
  statut.setAttribute("role", "status");
  const edition = () => mode === "edition";
  const lanes = () => doc.lanes ?? [];
  const nomDe = (id) => [...doc.columns, ...lanes()].find((o) => o.id === id)?.name ?? "";
  const changer = (d, champ = false) => {
    doc = { ...d, cards: numeroter(d) }; // les cartes sans numéro en reçoivent un, comme à l'écriture (REQ-222)
    surChangement(doc, champ);
  };
  const trouver = (cle) => section.querySelector(`[data-cle="${CSS.escape(cle)}"]`);
  const montrer = (e) => e?.scrollIntoView?.({ block: "nearest", inline: "nearest" });

  function champNom(id, libelle, classe) {
    const c = champ({ libelle, libelleMasque: true, valeur: nomDe(id), indication: SANS_NOM });
    c.classList.add(classe);
    const saisie = c.querySelector("input");
    saisie.dataset.cle = `nom-${id}`;
    saisie.dataset.champNom = id;
    saisie.addEventListener("input", () => {
      // Un nom vide n'est jamais écrit (REQ-295) : le kanban garde le dernier nom non vide.
      if (saisie.value === "") return;
      changer(renommer(doc, id, saisie.value), true);
      for (const f of etiquettes) f();
    });
    return c;
  }

  // « Numérotation des cartes » (REQ-222) : chaque frappe change le kanban ; vide, le modèle disparaît.
  function champNumerotation() {
    const c = champ({ libelle: "Numérotation des cartes", valeur: doc.numbering ?? "", aide: "{n} est remplacé par le numéro de la carte. Vide : pas de numéro." });
    c.classList.add("ya-kanban-numerotation");
    const saisie = c.querySelector("input");
    saisie.dataset.cle = "numerotation";
    saisie.addEventListener("input", () => {
      const reste = { ...doc };
      delete reste.numbering;
      changer(saisie.value === "" ? reste : { ...reste, numbering: saisie.value }, true);
      const ancienne = c.nextElementSibling;
      etiquettes = [];
      ancienne.replaceWith(grille());
      for (const f of etiquettes) f();
    });
    return c;
  }

  function boutonSupprimer(sorte, id) {
    const b = bouton({ icone: "trash", nomAccessible: `Supprimer la ${sorte} ${affiche(nomDe(id))}`, infoBulle: `Supprimer la ${sorte}` });
    b.dataset.cle = `supprimer-${id}`;
    etiquettes.push(() => b.setAttribute("aria-label", `Supprimer la ${sorte} ${affiche(nomDe(id))}`));
    b.addEventListener("click", () => supprimer(sorte, id));
    return b;
  }

  async function supprimer(sorte, id) {
    const colonne = sorte === "colonne";
    const liste = colonne ? doc.columns : lanes();
    const cartes = colonne ? doc.cards.filter((c) => c.column === id).length : liste.length > 1 ? doc.cards.filter((c) => c.lane === id).length : 0;
    if (cartes > 0) {
      let confirme = false;
      try {
        confirme = Boolean(await surSupprimer({ sorte, id, nom: nomDe(id), cartes }));
      } catch {
        confirme = false;
      }
      if (!confirme) {
        trouver(`supprimer-${id}`)?.focus();
        return;
      }
    }
    const avant = liste[liste.findIndex((o) => o.id === id) - 1];
    changer((colonne ? supprimerColonne : supprimerSwimlane)(doc, id));
    dessiner();
    (avant ? trouver(`supprimer-${avant.id}`) : trouver(colonne ? "ajouter-colonne" : "ajouter-swimlane"))?.focus();
  }

  function enTete(col, i) {
    if (!edition()) {
      const h = element("h3", "ya-kanban-tete");
      texteNom(h, col.name, true, lectureSeule);
      etiquettes.push(() => texteNom(h, nomDe(col.id), true, lectureSeule));
      return h;
    }
    const t = element("div", "ya-kanban-tete");
    t.append(champNom(col.id, `Nom de la colonne ${i + 1}`, "ya-kanban-nom"), boutonSupprimer("colonne", col.id));
    return t;
  }

  const nomCase = (column, lane) => [nomDe(column), ...(lane ? [nomDe(lane)] : [])].map(affiche).join(", ");
  const dansCase = (column, lane) => doc.cards.filter((c) => c.column === column && c.lane === lane);

  // Déplace la carte, redessine et lui rend le focus ; faux si elle reste à sa place.
  function deplacer(id, cible) {
    const apres = deplacerCarte(doc, id, cible);
    if (apres === doc) return false;
    changer(apres);
    dessiner();
    const b = trouver(`carte-${id}`);
    b?.focus();
    montrer(b);
    return true;
  }

  function annoncer(c, { column, lane }) {
    const liste = dansCase(column, lane);
    annonce = `${affiche(c.name)} : ${nomCase(column, lane)}, place ${liste.findIndex((x) => x.id === c.id) + 1} sur ${liste.length}.`;
    statut.textContent = annonce;
  }

  // Maj+flèches : la cible de la carte, ou `null` au bord du kanban.
  function cibleClavier(c, touche) {
    const ici = dansCase(c.column, c.lane);
    const i = ici.findIndex((x) => x.id === c.id);
    const ls = lanes();
    const l = ls.findIndex((x) => x.id === c.lane);
    const col = doc.columns.findIndex((x) => x.id === c.column);
    if (touche === "ArrowUp") {
      if (i > 0) return { column: c.column, lane: c.lane, avant: ici[i - 1].id };
      return l > 0 ? { column: c.column, lane: ls[l - 1].id } : null;
    }
    if (touche === "ArrowDown") {
      if (i < ici.length - 1) return { column: c.column, lane: c.lane, avant: ici[i + 2]?.id ?? null };
      if (l < 0 || l === ls.length - 1) return null;
      return { column: c.column, lane: ls[l + 1].id, avant: dansCase(c.column, ls[l + 1].id)[0]?.id ?? null };
    }
    const voisine = doc.columns[col + (touche === "ArrowLeft" ? -1 : 1)];
    return voisine ? { column: voisine.id, lane: c.lane } : null;
  }

  function surToucheCarte(ev, id) {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      const c = doc.cards.find((x) => x.id === id);
      surCarte(id, nomCase(c.column, c.lane));
      return;
    }
    if (!ev.shiftKey || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ev.key)) return;
    ev.preventDefault();
    const c = doc.cards.find((x) => x.id === id);
    const cible = cibleClavier(c, ev.key);
    if (cible && deplacer(id, cible)) annoncer(c, cible);
  }

  function carte(c) {
    const li = element("li");
    const b = element(lectureSeule ? "div" : "button", "ya-kanban-carte");
    if (!lectureSeule) b.type = "button";
    b.dataset.cle = `carte-${c.id}`;
    const t = element("span", "ya-kanban-carte-nom");
    texteNom(t, c.name, false, lectureSeule);
    if (c.name && !lectureSeule) b.title = c.name;
    b.append(t);
    const decrit = [];
    const decrire = (cle, texte) => {
      if (lectureSeule) return;
      const d = element("span", "masque", texte);
      d.id = `kanban-${n}-${c.id}-${cle}`;
      decrit.push(d.id);
      li.append(d);
    };
    const ident = identifiant(doc.numbering, c.number);
    if (ident !== null) {
      const e = element("span", "ya-kanban-identifiant", ident);
      if (!lectureSeule) e.title = ident;
      e.setAttribute("aria-hidden", "true");
      b.prepend(e);
      decrire("identifiant", `Identifiant : ${ident}`);
    }
    if (c.color !== "none" && COULEURS[c.color]) {
      b.dataset.couleur = c.color;
      decrire("couleur", `Couleur : ${COULEURS[c.color]}`);
    }
    if (c.complexity) decrire("complexite", `Complexité : ${c.complexity}`);
    if (c.due) decrire("echeance", `Échéance : ${formaterEcheance(c.due)}`);
    if (c.due || c.complexity) {
      const bas = element("span", "ya-kanban-bas");
      bas.setAttribute("aria-hidden", "true");
      if (c.due) {
        const badge = element("span", "ya-kanban-echeance");
        badge.setAttribute("aria-hidden", "true");
        badge.append(icone("calendar", 12), element("span", undefined, formaterEcheance(c.due)));
        bas.append(badge);
      }
      if (c.complexity) {
        const x = element("span", "ya-kanban-complexite", c.complexity);
        x.setAttribute("aria-hidden", "true");
        bas.append(x);
      }
      b.append(bas);
    }
    if (lectureSeule) {
      li.prepend(b);
      return li;
    }
    if (edition()) {
      // Édition : la carte garde son aspect mais n'est ni un arrêt de Tab, ni ouvrable, ni déplaçable.
      b.tabIndex = -1;
      b.setAttribute("aria-disabled", "true");
      b.draggable = false;
    } else {
      decrit.push(`kanban-${n}-aide`);
      b.draggable = true;
      b.addEventListener("dblclick", () => surCarte(c.id, nomCase(c.column, c.lane)));
      b.addEventListener("keydown", (ev) => surToucheCarte(ev, c.id));
      b.addEventListener("dragstart", (ev) => {
        glisse = c.id;
        if (ev.dataTransfer) {
          ev.dataTransfer.setData(TYPE_CARTE, c.id);
          ev.dataTransfer.effectAllowed = "move";
        }
        // Après l'image que le navigateur fait de la carte : elle seule garde son plein relief.
        setTimeout(() => glisse === c.id && b.classList.add("ya-kanban-glissee"), 0);
      });
      b.addEventListener("dragend", () => {
        glisse = null;
        b.classList.remove("ya-kanban-glissee");
        effacerVisee();
      });
    }
    if (decrit.length > 0) b.setAttribute("aria-describedby", decrit.join(" "));
    li.prepend(b);
    return li;
  }

  // Place visée d'un glisser : la case sous le pointeur et la marque d'insertion.
  let visee = null;
  function effacerVisee() {
    if (!visee) return;
    visee.g.classList.remove("ya-kanban-case-visee");
    visee.marque.remove();
    visee = null;
  }

  function placeVisee(g, y) {
    const ul = g.querySelector("ul");
    const lis = [...ul.children].filter((li) => !li.classList.contains("ya-kanban-insertion"));
    const k = lis.filter((li) => {
      const r = li.getBoundingClientRect();
      return r.top + r.height / 2 < y;
    }).length;
    const haut = ul.getBoundingClientRect().top;
    let top = 0;
    if (lis.length > 0) {
      if (k === 0) top = lis[0].getBoundingClientRect().top - haut - 3;
      else if (k === lis.length) top = lis[k - 1].getBoundingClientRect().bottom - haut + 3;
      else top = (lis[k - 1].getBoundingClientRect().bottom + lis[k].getBoundingClientRect().top) / 2 - haut;
    }
    const col = g.dataset.column;
    const lane = g.dataset.lane || undefined;
    return { ul, avant: lis[k] ?? null, top, cible: { column: col, lane, avant: lis[k]?.dataset.carte ?? null } };
  }

  function glisserSur(ev, g) {
    if (glisse === null) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    const { ul, avant, top } = placeVisee(g, ev.clientY);
    if (visee?.g !== g) {
      effacerVisee();
      g.classList.add("ya-kanban-case-visee");
      const marque = element("li", "ya-kanban-insertion");
      marque.setAttribute("aria-hidden", "true");
      visee = { g, marque };
    }
    visee.marque.style.top = `${top}px`;
    ul.insertBefore(visee.marque, avant);
  }

  function lacherSur(ev, g) {
    if (glisse === null) return;
    ev.preventDefault();
    const { cible } = placeVisee(g, ev.clientY);
    const id = glisse;
    glisse = null;
    effacerVisee();
    deplacer(id, cible);
  }

  function caseDe(col, lane) {
    const g = element("div", "ya-kanban-case");
    g.setAttribute("role", "group");
    g.dataset.column = col.id;
    g.dataset.lane = lane?.id ?? "";
    etiquettes.push(() => g.setAttribute("aria-label", nomCase(col.id, lane?.id)));
    const ul = element("ul");
    for (const c of dansCase(col.id, lane?.id)) {
      const li = carte(c);
      li.dataset.carte = c.id;
      ul.append(li);
    }
    g.append(ul);
    if (!edition() && !lectureSeule) {
      const a = bouton({ libelle: "Ajouter une carte", icone: "plus", variante: "discret", zone: true, nomAccessible: "Ajouter une carte" });
      etiquettes.push(() => a.setAttribute("aria-label", `Ajouter une carte dans ${nomCase(col.id, lane?.id)}`));
      a.dataset.cle = `ajouter-carte-${col.id}-${lane?.id ?? ""}`;
      a.addEventListener("click", () => surCarte({ column: col.id, lane: lane?.id }, nomCase(col.id, lane?.id)));
      g.append(a);
      g.addEventListener("dragover", (ev) => glisserSur(ev, g));
      g.addEventListener("dragleave", (ev) => !g.contains(ev.relatedTarget) && visee?.g === g && effacerVisee());
      g.addEventListener("drop", (ev) => lacherSur(ev, g));
    }
    return g;
  }

  function bloc(...parties) {
    const b = element("div", "ya-kanban-bloc");
    b.append(...parties);
    return b;
  }

  function decor(classe) {
    const d = element("div", classe);
    d.setAttribute("aria-hidden", "true");
    return d;
  }

  function bande(lane, i) {
    // La première bande est plus proche des têtes que les suivantes (12 px entre les têtes et le premier fond).
    const b = element("div", i === 0 ? "ya-kanban-bande ya-kanban-bande-premiere" : "ya-kanban-bande");
    if (edition()) b.append(champNom(lane.id, `Nom de la swimlane ${i + 1}`, "ya-kanban-nom-bande"), boutonSupprimer("swimlane", lane.id));
    else {
      const h = element("h3");
      texteNom(h, lane.name, false, lectureSeule);
      etiquettes.push(() => texteNom(h, nomDe(lane.id), false, lectureSeule));
      b.append(h);
    }
    return b;
  }

  function grille() {
    const g = element("div", "ya-kanban-grille");
    g.classList.toggle("ya-kanban-grille-edition", edition());
    if (doc.columns.length > 0) {
      g.classList.add("ya-kanban-grille-colonnes");
      g.style.setProperty("--kanban-colonnes", String(doc.columns.length));
    }
    const tetes = doc.columns.map(enTete);
    // Sans swimlane, une colonne est un seul bloc ; avec, une rangée de têtes puis une rangée de cases par swimlane.
    if (lanes().length === 0) doc.columns.forEach((col, i) => g.append(bloc(tetes[i], caseDe(col))));
    else {
      g.classList.add("ya-kanban-grille-lanes");
      for (const t of tetes) {
        const b = bloc(t);
        b.classList.add("ya-kanban-bloc-tete");
        g.append(b);
      }
    }
    if (edition()) {
      const a = bouton({ libelle: "Ajouter une colonne", icone: "plus" });
      a.dataset.cle = "ajouter-colonne";
      a.classList.add("ya-kanban-ajout-colonne");
      a.addEventListener("click", () => {
        changer(ajouterColonne(doc));
        dessiner();
        const saisie = trouver(`nom-${doc.columns.at(-1).id}`);
        saisie.focus();
        saisie.select();
        montrer(saisie);
      });
      g.append(a);
    }
    lanes().forEach((lane, i) => {
      g.append(bande(lane, i));
      for (const col of doc.columns) g.append(bloc(caseDe(col, lane)));
    });
    // Décor (REQ-219) : un fond par swimlane, un trait entre deux colonnes voisines.
    lanes().forEach((_, i) => {
      const f = decor("ya-kanban-fond");
      f.style.gridColumn = `1 / ${doc.columns.length + 1}`;
      f.style.gridRow = `${2 + 2 * i} / ${4 + 2 * i}`;
      f.classList.toggle("ya-kanban-fond-premier", i === 0);
      g.append(f);
    });
    for (let k = 1; k < doc.columns.length; k++) {
      const t = decor("ya-kanban-trait");
      t.style.setProperty("--rang", String(k));
      g.append(t);
    }
    return g;
  }

  function ajoutSwimlane() {
    const a = bouton({ libelle: "Ajouter une swimlane", icone: "plus" });
    a.dataset.cle = "ajouter-swimlane";
    a.classList.add("ya-kanban-ajout-swimlane");
    a.addEventListener("click", () => {
      changer(ajouterSwimlane(doc));
      dessiner();
      const saisie = trouver(`nom-${lanes().at(-1).id}`);
      saisie.focus();
      saisie.select();
      montrer(saisie);
    });
    return a;
  }

  function dessiner() {
    entree = null;
    visee = null;
    etiquettes = [];
    section.replaceChildren();
    if (doc === null) {
      const r = element("div", "ya-tableau-illisible");
      r.append(indication({ texte: `${nom} n'est pas un kanban lisible.` }), element("p", "ya-tableau-corriger", "Pour le corriger, renommez-le en .json : il s'ouvrira en texte."));
      section.append(r);
      return;
    }
    if (edition()) {
      section.append(element("p", "ya-kanban-aide", "Mode Édition : créez et nommez les colonnes et les swimlanes. Les cartes se gèrent en mode Utilisation."), champNumerotation());
    }
    if (!edition() && doc.columns.length === 0) {
      section.append(indication({ texte: "Aucune colonne. Passez en mode Édition pour en créer.", centre: true }));
    } else section.append(grille());
    if (edition()) section.append(ajoutSwimlane());
    else if (doc.columns.length > 0 && !lectureSeule) {
      const aide = element("span", "masque", AIDE_CARTE);
      aide.id = `kanban-${n}-aide`;
      section.append(aide);
    }
    if (!lectureSeule) {
      statut.textContent = annonce;
      section.append(statut);
    }
    for (const f of etiquettes) f();
  }

  // Un nom laissé vide reprend, à la sortie du champ, celui qu'il avait à l'entrée.
  section.addEventListener("focusin", (ev) => {
    const id = ev.target.dataset?.champNom;
    if (id && entree?.id !== id) entree = { id, nom: nomDe(id) };
  });
  section.addEventListener("focusout", (ev) => {
    const id = ev.target.dataset?.champNom;
    if (!id || entree?.id !== id) return;
    const { nom: avant } = entree;
    entree = null;
    if (ev.target.value !== "") return;
    // Sans nom à l'entrée, le champ reprend celui du kanban.
    ev.target.value = avant || nomDe(id);
    if (ev.target.value === nomDe(id)) return;
    changer(renommer(doc, id, ev.target.value), true);
    for (const f of etiquettes) f();
  });

  if (!lectureSeule) {
    section.glisse = () => glisse !== null;
    // Vidée puis remplie au tour suivant : un même texte est redit.
    section.dire = (texte) => {
      annonce = "";
      statut.textContent = "";
      setTimeout(() => {
        annonce = texte;
        statut.textContent = texte;
      }, 0);
    };
  }

  dessiner();
  return section;
}
