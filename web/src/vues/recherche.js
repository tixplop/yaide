import { chercherTexte, lireFichier } from "../api.js";
import { refusTropGros } from "../onglets-fichiers.js";
import { champ } from "../ui/champ.js";
import { indication } from "../ui/indication.js";
import { iconeDe, liste, titreDeListe } from "../ui/liste.js";
import { message } from "../ui/message.js";

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const nomDe = (chemin) => chemin.split("/").pop();

/** Les lignes d'une liste groupée par fichier : un groupe (nom, dossier, compteur) puis une ligne par élément de `items` (déjà dans l'ordre des chemins) ; `ligne(item)` donne la ligne d'élément. */
function lignesGroupees(items, ligne) {
  const compteurs = new Map();
  for (const r of items) compteurs.set(r.chemin, (compteurs.get(r.chemin) ?? 0) + 1);
  const lignes = [];
  let courant = null;
  for (const r of items) {
    if (r.chemin !== courant) {
      courant = r.chemin;
      const nom = nomDe(r.chemin);
      const { icone, couleur } = iconeDe(nom);
      const dossier = r.chemin.includes("/") ? r.chemin.slice(0, r.chemin.lastIndexOf("/")) : undefined;
      lignes.push({ id: `g:${r.chemin}`, libelle: nom, dossier, icone, couleurIcone: couleur, compteur: compteurs.get(r.chemin), groupe: true });
    }
    lignes.push(ligne(r));
  }
  return lignes;
}

/** « 3 résultats dans 2 fichiers » ; `mot` : « résultat » ou « référence » (au singulier). */
function resume(items, mot) {
  const p = document.createElement("p");
  p.className = "recherche-resume";
  const n = items.length;
  const f = new Set(items.map((r) => r.chemin)).size;
  p.textContent = `${n} ${mot}${n > 1 ? "s" : ""} dans ${f} fichier${f > 1 ? "s" : ""}`;
  return p;
}

/**
 * V-004. Rappels : `surOuvrir({ chemin, contenu, version, ligne, colonne })`, `surLecture(oui)`.
 * Rend `{ corps, montrer(oui), focuser(), references(demande), detruire() }`.
 * `references({ identifiant, attente })` (REQ-227) : `attente` est une promesse de `[{ chemin, ligne, colonne, texte, debut, fin }]` ; elle remplace les résultats,
 * le focus va sur la première référence (il reste dans l'éditeur sans référence), elle rend `false` si l'attente échoue pour une coupure (rien ne change).
 */
export function vueRecherche({ dire, surOuvrir = () => {}, surLecture = () => {} }) {
  const corps = document.createElement("div");
  corps.className = "recherche-corps";
  corps.hidden = true;

  const saisie = champ({ libelle: "Rechercher", libelleMasque: true });
  const entree = saisie.querySelector("input");
  const zone = document.createElement("div");
  corps.append(saisie, zone);

  let sequence = 0;
  let detruit = false;
  let etat = { type: "initial" };

  function afficher() {
    if (detruit) return;
    const { type } = etat;
    if (type === "references") return afficherReferences();
    if (type === "initial") return zone.replaceChildren(indication({ texte: "Entrée pour chercher." }));
    if (type === "chargement") return zone.replaceChildren(indication({ texte: "Recherche en cours…", variante: "chargement" }));
    if (type === "erreur") return zone.replaceChildren(message({ texte: `La recherche a échoué : ${etat.raison}.`, variante: "erreur" }));
    if (etat.resultats.length === 0) return zone.replaceChildren(indication({ texte: "Aucun résultat" }));

    const lignes = lignesGroupees(etat.resultats, (r) => ({ id: `${r.chemin}:${r.ligne}`, libelle: r.texte, numero: r.ligne, trouve: [r.debut, r.fin], policeCode: true, donnees: r }));
    const l = liste({
      lignes,
      surActiver: (id) => ouvrir(etat.resultats.find((r) => `${r.chemin}:${r.ligne}` === id)),
    });
    l.setAttribute("aria-label", "Résultats de la recherche");
    const enfants = [];
    if (etat.limite) enfants.push(message({ texte: "500 premiers résultats. Précisez votre recherche." }));
    else enfants.push(resume(etat.resultats, "résultat"));
    enfants.push(l);
    zone.replaceChildren(...enfants);
  }

  const titreReferencesTexte = (identifiant) => (identifiant ? `Références de \`${identifiant}\`` : "Références");
  const titreReferences = () => titreDeListe(titreReferencesTexte(etat.identifiant));
  function afficherReferences() {
    const h = titreReferences();
    if (etat.attente) return zone.replaceChildren(h, indication({ texte: "Recherche en cours…", variante: "chargement" }));
    if (etat.raison) return zone.replaceChildren(h, message({ texte: `La recherche des références a échoué : ${etat.raison}.`, variante: "erreur" }));
    if (etat.references.length === 0) return zone.replaceChildren(h, indication({ texte: "Aucune référence." }));
    const idDe = (r) => `${r.chemin}:${r.ligne}:${r.colonne}`;
    const lignes = lignesGroupees(etat.references, (r) => ({ id: idDe(r), libelle: r.texte, numero: r.ligne, trouve: [r.debut, r.fin], policeCode: true }));
    const l = liste({
      lignes,
      titre: etat.titre,
      selection: lignes.find((x) => !x.groupe).id,
      surActiver: (id) => ouvrir(etat.references.find((r) => idDe(r) === id)),
    });
    zone.replaceChildren(l.titre, resume(etat.references, "référence"), l);
  }

  async function references({ identifiant, attente }) {
    const n = ++sequence;
    const avant = etat;
    etat = { type: "references", identifiant, attente: true };
    afficher();
    let refs;
    try {
      refs = await attente;
    } catch (e) {
      if (detruit || n !== sequence) return true;
      if (e?.coupure) {
        etat = avant;
        afficher();
        return false;
      }
      etat = { type: "references", identifiant, raison: (e?.message ?? "erreur").replace(/\.$/, "") };
      afficher();
      return true;
    }
    if (detruit || n !== sequence) return true;
    etat = { type: "references", identifiant, references: refs, titre: titreReferencesTexte(identifiant) };
    afficher();
    if (refs.length) zone.querySelector("[role=option]")?.focus();
    return true;
  }

  async function chercher() {
    const texte = entree.value;
    if (texte === "") return;
    const n = ++sequence;
    etat = { type: "chargement" };
    afficher();
    const r = await chercherTexte(texte);
    if (detruit || n !== sequence) return;
    if (r.coupure) etat = { type: "erreur", raison: "connexion perdue" };
    else if (r.cause) etat = { type: "erreur", raison: r.message.replace(/\.$/, "") };
    else etat = { type: "resultats", resultats: r.resultats, limite: r.limite };
    afficher();
  }

  async function ouvrir({ chemin, ligne, colonne }) {
    const nom = nomDe(chemin);
    const geste = surLecture(true);
    const r = await lireFichier(chemin);
    if (detruit) return;
    if (r.contenu !== undefined) {
      surOuvrir({ chemin, contenu: r.contenu, version: r.version, ligne, colonne, geste });
      return surLecture(false);
    }
    let texte;
    if (r.cause === "binaire" || r.cause === "non-utf8") texte = `${nom} est un fichier binaire. Yaide ne l'ouvre pas.`;
    else if (r.cause === "trop-gros") texte = refusTropGros(nom);
    else if (r.coupure) texte = TEXTE_COUPURE;
    else texte = `Impossible d'ouvrir ${nom} : ${(r.message ?? "erreur").replace(/\.$/, "")}.`;
    dire({ texte, variante: "alerte", fermable: true });
    surLecture(false);
  }

  entree.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key === "Enter") {
      e.preventDefault();
      chercher();
    } else if (e.key === "ArrowDown") {
      const premier = zone.querySelector("[role=option]");
      if (!premier) return;
      e.preventDefault();
      premier.focus();
    }
  });

  afficher();
  return {
    corps,
    montrer(oui) {
      corps.hidden = !oui;
    },
    focuser() {
      entree.focus();
    },
    references,
    detruire() {
      detruit = true;
    },
  };
}
