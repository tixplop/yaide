// C-020 : kanban d'un fichier `.jkbn`, colonnes, swimlanes et cartes (REQ-211, REQ-212).
import { ajouterColonne, ajouterSwimlane, renommer, supprimerColonne, supprimerSwimlane } from "../jkbn.js";
import { bouton } from "./bouton.js";
import { champ } from "./champ.js";
import { indication } from "./indication.js";

const COULEURS = { blue: "Bleu", green: "Vert", yellow: "Jaune", orange: "Orange", red: "Rouge", purple: "Violet" };
const SANS_NOM = "Sans nom";
let compteur = 0;

const affiche = (nom) => nom || SANS_NOM;

function element(balise, classe, texte) {
  const e = document.createElement(balise);
  if (classe) e.className = classe;
  if (texte !== undefined) e.textContent = texte;
  return e;
}

// Un nom qui peut être vide : « Sans nom » en `--ink-muted`, le nom entier en `title`.
function texteNom(e, nom) {
  e.textContent = affiche(nom);
  e.classList.toggle("ya-kanban-sans-nom", nom === "");
  if (nom) e.title = nom;
  else e.removeAttribute("title");
}

/** `kanban({ nom, document, mode, surChangement, surCarte, surSupprimer })` → `<section>`. */
export function kanban({ nom, document: doc, mode, surChangement, surCarte, surSupprimer }) {
  if (!nom) throw new Error("kanban : nom requis");
  if (typeof surChangement !== "function") throw new Error("kanban : surChangement requis");
  if (typeof surCarte !== "function") throw new Error("kanban : surCarte requis");
  if (!["edition", "utilisation"].includes(mode)) throw new Error(`kanban : mode inconnu « ${mode} »`);
  const n = ++compteur;
  const section = element("section", "ya-kanban");
  section.setAttribute("aria-label", `Kanban ${nom}`);
  section.tabIndex = -1;
  let etiquettes = [];
  let entree = null;
  const edition = () => mode === "edition";
  const lanes = () => doc.lanes ?? [];
  const nomDe = (id) => [...doc.columns, ...lanes()].find((o) => o.id === id)?.name ?? "";
  const changer = (d) => {
    doc = d;
    surChangement(d);
  };
  const trouver = (cle) => section.querySelector(`[data-cle="${cle}"]`);
  const montrer = (e) => e?.scrollIntoView?.({ block: "nearest", inline: "nearest" });

  function champNom(id, libelle, classe) {
    const c = champ({ libelle, libelleMasque: true, valeur: nomDe(id), indication: SANS_NOM });
    c.classList.add(classe);
    const saisie = c.querySelector("input");
    saisie.dataset.cle = `nom-${id}`;
    saisie.dataset.champNom = id;
    saisie.addEventListener("input", () => {
      changer(renommer(doc, id, saisie.value));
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
      texteNom(h, col.name);
      etiquettes.push(() => texteNom(h, nomDe(col.id)));
      return h;
    }
    const t = element("div", "ya-kanban-tete");
    t.append(champNom(col.id, `Nom de la colonne ${i + 1}`, "ya-kanban-nom"), boutonSupprimer("colonne", col.id));
    return t;
  }

  function carte(c) {
    const li = element("li");
    const b = element("button", "ya-kanban-carte");
    b.type = "button";
    const t = element("span", "ya-kanban-carte-nom");
    texteNom(t, c.name);
    if (c.name) b.title = c.name;
    b.append(t);
    if (c.color !== "none" && COULEURS[c.color]) {
      b.dataset.couleur = c.color;
      const d = element("span", "masque", `Couleur : ${COULEURS[c.color]}`);
      d.id = `kanban-${n}-${c.id}-couleur`;
      b.setAttribute("aria-describedby", d.id);
      li.append(d);
    }
    // Édition : la carte garde son aspect mais n'est ni un arrêt de Tab, ni ouvrable, ni déplaçable.
    if (edition()) {
      b.tabIndex = -1;
      b.setAttribute("aria-disabled", "true");
      b.draggable = false;
    }
    li.prepend(b);
    return li;
  }

  function caseDe(col, lane) {
    const g = element("div", "ya-kanban-case");
    g.setAttribute("role", "group");
    etiquettes.push(() => g.setAttribute("aria-label", lane ? `${affiche(nomDe(col.id))}, ${affiche(nomDe(lane.id))}` : affiche(nomDe(col.id))));
    const ul = element("ul");
    for (const c of doc.cards) if (c.column === col.id && (!lane || c.lane === lane.id)) ul.append(carte(c));
    g.append(ul);
    return g;
  }

  function bloc(...parties) {
    const b = element("div", "ya-kanban-bloc");
    b.append(...parties);
    return b;
  }

  function bande(lane, i) {
    const b = element("div", "ya-kanban-bande");
    if (edition()) b.append(champNom(lane.id, `Nom de la swimlane ${i + 1}`, "ya-kanban-nom-bande"), boutonSupprimer("swimlane", lane.id));
    else {
      const h = element("h3");
      texteNom(h, lane.name);
      etiquettes.push(() => texteNom(h, nomDe(lane.id)));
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
    etiquettes = [];
    section.replaceChildren();
    if (doc === null) {
      const r = element("div", "ya-tableau-illisible");
      r.append(indication({ texte: `${nom} n'est pas un kanban lisible.` }), element("p", "ya-tableau-corriger", "Pour le corriger, renommez-le en .json : il s'ouvrira en texte."));
      section.append(r);
      return;
    }
    if (edition()) section.append(element("p", "ya-kanban-aide", "Mode Édition : créez et nommez les colonnes et les swimlanes. Les cartes se gèrent en mode Utilisation."));
    if (!edition() && doc.columns.length === 0) {
      section.append(indication({ texte: "Aucune colonne. Passez en mode Édition pour en créer.", centre: true }));
    } else section.append(grille());
    if (edition()) section.append(ajoutSwimlane());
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
    if (ev.target.value !== "" || avant === "") return;
    ev.target.value = avant;
    changer(renommer(doc, id, avant));
    for (const f of etiquettes) f();
  });

  dessiner();
  return section;
}
