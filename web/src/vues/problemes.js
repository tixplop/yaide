import { cheminDeUri } from "../lsp-modifications.js";
import { nomDe } from "../onglets-fichiers.js";
import { pluriel } from "../pluriel.js";
import { depuisProjet } from "../references.js";
import { indication } from "../ui/indication.js";
import { iconeDe, liste } from "../ui/liste.js";
import { abonner, choisi, lister, nomChoisi } from "../worktree.js";

const SEVERITES = { 1: "erreur", 2: "avertissement" };

/** « 2 erreurs, 1 avertissement » : une partie à zéro n'est pas écrite. */
function resume(erreurs, avertissements) {
  const parties = [];
  if (erreurs) parties.push(pluriel(erreurs, "erreur"));
  if (avertissements) parties.push(pluriel(avertissements, "avertissement"));
  return parties.join(", ");
}

const dansDossier = (chemin, dossier) => dossier === "" || chemin.startsWith(`${dossier}/`);

/**
 * V-020 (REQ-229). `lsp` : `diagnostics()` (uri → diagnostics du serveur) et `abonnerDiagnostics(f)` ; `projet` : chemin absolu du projet.
 * Rappels : `surOuvrir({ absolu, ligne, colonne })` (depuis 0 : le fichier s'ouvre là, le focus dans l'éditeur), `surNombre(n)` (erreurs et avertissements du projet ou du worktree choisi),
 * `focuserRepli()` (le focus va sur « Replier le panneau »). Rend `{ corps, montrer(oui), focuser(), detruire() }`.
 */
export function vueProblemes({ lsp, projet, surOuvrir = () => {}, surNombre = () => {}, focuserRepli = () => {} }) {
  const corps = document.createElement("div");
  corps.className = "recherche-corps problemes-corps";
  corps.hidden = true;

  let detruit = false;
  let ids = []; // les lignes de problème, dans l'ordre affiché
  let courant;
  let donnees = new Map(); // id → { absolu, ligne, colonne }

  /** Les problèmes (erreurs et avertissements) du projet ou du worktree choisi, regroupés par fichier. */
  function collecter() {
    const racine = choisi();
    const autres = lister().map((w) => w.chemin).filter((c) => c && c !== "." && c !== racine);
    const fichiers = [];
    for (const [uri, diags] of lsp.diagnostics()) {
      const absolu = cheminDeUri(uri);
      const chemin = depuisProjet(absolu, projet);
      if (!chemin || !dansDossier(chemin, racine) || (racine === "" && autres.some((a) => dansDossier(chemin, a)))) continue;
      const problemes = diags
        .filter((d) => (d.severity ?? 1) <= 2)
        .map((d) => ({ uri, absolu, severite: SEVERITES[d.severity ?? 1], message: d.message, ligne: d.range.start.line + 1, colonne: d.range.start.character + 1 }))
        .sort((a, b) => (a.severite === b.severite ? 0 : a.severite === "erreur" ? -1 : 1) || a.ligne - b.ligne || a.colonne - b.colonne);
      if (problemes.length) fichiers.push({ chemin: racine === "" ? chemin : chemin.slice(racine.length + 1), problemes });
    }
    return fichiers.sort((a, b) => (a.chemin < b.chemin ? -1 : a.chemin > b.chemin ? 1 : 0));
  }

  function lignesDe(fichiers) {
    const vues = new Map();
    const lignes = [];
    for (const f of fichiers) {
      const nom = nomDe(f.chemin);
      const { icone, couleur } = iconeDe(nom);
      const dossier = f.chemin.includes("/") ? f.chemin.slice(0, f.chemin.lastIndexOf("/")) : undefined;
      lignes.push({ id: `g:${f.chemin}`, libelle: nom, dossier, icone, couleurIcone: couleur, compteur: f.problemes.length, groupe: true });
      for (const p of f.problemes) {
        const base = `${p.uri}|${p.ligne}|${p.colonne}|${p.severite}|${p.message}`;
        const n = vues.get(base) ?? 0;
        vues.set(base, n + 1);
        const id = n ? `${base}#${n}` : base;
        lignes.push({ id, severite: p.severite, message: p.message, ligne: p.ligne, colonne: p.colonne });
        donnees.set(id, { absolu: p.absolu, ligne: p.ligne - 1, colonne: p.colonne - 1 });
      }
    }
    return lignes;
  }

  const options = () => [...corps.querySelectorAll("[role=option]")];
  const ligneCourante = () => {
    const i = options().findIndex((o) => o.tabIndex === 0);
    return i < 0 ? undefined : ids[i];
  };
  const dedans = () => corps.contains(document.activeElement);

  function ouvrir(id) {
    const d = donnees.get(id);
    if (d) surOuvrir(d);
  }

  function afficher() {
    if (detruit) return;
    const avant = ids;
    const choisieAvant = ligneCourante() ?? courant;
    const avaitLeFocus = dedans();
    const fichiers = collecter();
    donnees = new Map();
    const lignes = lignesDe(fichiers);
    ids = lignes.filter((l) => !l.groupe).map((l) => l.id);
    const erreurs = lignes.filter((l) => l.severite === "erreur").length;
    surNombre(ids.length);
    if (!ids.length) {
      courant = undefined;
      corps.replaceChildren(indication({ texte: "Aucun problème." }));
      if (avaitLeFocus) focuserRepli();
      return;
    }
    // La ligne choisie qui disparaît : la suivante qui reste prend sa place, sinon la précédente.
    if (choisieAvant !== undefined && !ids.includes(choisieAvant)) {
      const i = avant.indexOf(choisieAvant);
      courant = [...avant.slice(i + 1), ...avant.slice(0, Math.max(i, 0)).reverse()].find((id) => ids.includes(id)) ?? ids[0];
    } else courant = choisieAvant ?? ids[0];
    const l = liste({ lignes, selection: courant, nom: "Problèmes", surActiver: ouvrir });
    const p = document.createElement("p");
    p.className = "recherche-resume";
    const racine = nomChoisi();
    p.textContent = resume(erreurs, ids.length - erreurs) + (choisi() && racine ? ` dans ${racine}` : "");
    corps.replaceChildren(p, l);
    if (avaitLeFocus) options()[ids.indexOf(courant)]?.focus();
  }

  const desabonner = [lsp.abonnerDiagnostics(afficher), abonner(afficher)];
  afficher();
  return {
    corps,
    montrer(oui) {
      corps.hidden = !oui;
    },
    /** Le focus va sur la première ligne, ou sur « Replier le panneau » sans problème. */
    focuser() {
      if (ids.length) options()[0]?.focus();
      else focuserRepli();
    },
    detruire() {
      detruit = true;
      desabonner.forEach((f) => f());
    },
  };
}
