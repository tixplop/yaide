import { nomDeSorte } from "../lsp.js";
import { correspond } from "../raccourcis.js";
import { listerChemins, lireFichier } from "../api.js";
import { estClasseur, estImage } from "../onglets-fichiers.js";
import { champ } from "../ui/champ.js";
import { commandesCode } from "./menu-code.js";
import { dialogue } from "../ui/dialogue.js";
import { indication } from "../ui/indication.js";
import { liste } from "../ui/liste.js";
import { message } from "../ui/message.js";

const MAX = 50;
const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const COMMANDES = [
  { id: "providers", nom: "Providers LLM" },
  { id: "profils", nom: "Profils de modèle" },
  { id: "configuration", nom: "Configuration" },
  { id: "environnements", nom: "Environnements" },
  { id: "serveur-mcp", nom: "Serveur MCP de Yaide" },
  { id: "raccourcis", nom: "Raccourcis clavier" },
];
const ATTENTE_SYMBOLES = 200;
const nomDe = (chemin) => chemin.split("/").pop();

const minuscules = (texte) => Array.from(texte, (c) => Array.from(c.toLowerCase())[0] ?? c);
function position(foin, aiguille, depuis = 0) {
  for (let i = depuis; i + aiguille.length <= foin.length; i++) {
    if (aiguille.every((c, j) => foin[i + j] === c)) return i;
  }
  return -1;
}

/**
 * Chemins qui contiennent `texte` (sans tenir compte de la casse), 50 au plus.
 * Le nom du fichier passe avant le dossier, puis le chemin le plus court, puis l'ordre alphabétique.
 * Rend `[{ chemin, debut, fin }]`, la partie trouvée en caractères Unicode.
 */
export function filtrer(chemins, texte) {
  const cherche = minuscules(texte);
  if (cherche.length === 0) return [];
  const trouves = [];
  for (const chemin of chemins) {
    const bas = minuscules(chemin);
    const debutNom = bas.lastIndexOf("/") + 1;
    const dansNom = position(bas.slice(debutNom), cherche);
    const debut = dansNom >= 0 ? debutNom + dansNom : position(bas, cherche);
    if (debut < 0) continue;
    trouves.push({ chemin, debut, fin: debut + cherche.length, nom: dansNom >= 0, taille: bas.length });
  }
  trouves.sort((a, b) => Number(b.nom) - Number(a.nom) || a.taille - b.taille || (a.chemin < b.chemin ? -1 : a.chemin > b.chemin ? 1 : 0));
  return trouves.slice(0, MAX).map(({ chemin, debut, fin }) => ({ chemin, debut, fin }));
}

/**
 * V-006. Ctrl+P (sauf dans un shell) ou `ouvrir()` affiche le dialogue.
 * Rappels : `surOuvrir({ chemin, contenu, version, geste })`, `geste = surLecture(true)`, `surLecture(false)`.
 * `commandes` : les commandes proposées (« Configuration » et « Environnements » seulement si les agents sont désactivés).
 * `peutFormater()` : vrai si l'onglet actif se formate ; « Formater le document » s'ajoute alors (REQ-118), calculé à chaque frappe.
 * `peutFormaterSelection()` : vrai si l'onglet actif est un onglet de code relié dont le serveur sait formater une plage : « Formater la sélection » suit « Formater le document » (REQ-233).
 * `peutExporter()` : vrai si l'onglet actif est un fichier texte ; « Exporter en PDF » s'ajoute alors en dernier (REQ-177), après « Formater le document ».
 * `peutExporterHtml()` : vrai si l'onglet actif est un markdown de l'éditeur ; « Exporter en HTML » s'ajoute alors, juste après « Exporter en PDF » (REQ-260).
 * `peutAllerCode()` : vrai si l'onglet actif est un onglet de code relié à son serveur : les quatre commandes du code s'ajoutent alors en dernier (REQ-226).
 * `peutRenommer()` : vrai si l'onglet actif est un onglet de code relié à un serveur qui sait renommer : « Renommer le symbole » suit alors les commandes du code (REQ-230).
 * `peutActions()` : vrai s'il propose des actions de code : « Actions de code » et « Organiser les imports » suivent (REQ-231, REQ-232).
 * `symbolesFichier()` et `symbolesProjet(texte)` : `null` sans serveur, sinon une promesse de symboles `{ nom, parent?, chemin?, sorte, ligne, colonne }` ; un texte qui commence par `@` liste ceux du fichier,
 * par `#` ceux du projet (REQ-228) ; Entrée → `surSymbole(symbole)`. Ctrl+Maj+O ouvre avec `@`, Ctrl+T avec `#`.
 * Un texte qui commence par `>` liste les commandes : `surCommande(id, avant)`, `avant` étant l'élément qui avait le focus avant l'ouverture.
 */
export function vueOuverture({ dire, surOuvrir = () => {}, surLecture = () => {}, surCommande = () => {}, commandes: toutes = COMMANDES, peutFormater = () => false, peutFormaterSelection = () => false, peutExporter = () => false, peutExporterHtml = () => false, peutAllerCode = () => false, peutRenommer = () => false, peutActions = () => false, symbolesFichier = () => null, symbolesProjet = () => null, surSymbole = () => {} }) {
  let detruit = false;
  let dlg = null;

  function ouvrir(initial = "") {
    if (detruit || dlg) return;
    const avant = document.activeElement;
    const saisie = champ({ libelle: "Chemin du fichier", libelleMasque: true });
    const entree = saisie.querySelector("input");
    const zone = document.createElement("div");
    let etat = { type: "chargement" };
    let chemins = [];
    let demande = 0;
    let delai = null;
    let duFichier = null; // les symboles du fichier, demandés une fois à l'ouverture

    function fermer(rendreFocus = true) {
      clearTimeout(delai);
      demande++;
      dlg.fermer({ rendreFocus });
      dlg = null;
    }

    // `@` et `#` (REQ-228) : la liste précédente reste jusqu'à la réponse, « Chargement… » après 200 ms.
    function afficherSymboles() {
      const mode = entree.value[0];
      const reste = entree.value.slice(1).trim();
      const n = ++demande;
      clearTimeout(delai);
      const source = mode === "@" ? (duFichier ??= symbolesFichier()) : symbolesProjet(reste);
      if (!source) return zone.replaceChildren(indication({ texte: "Aucun serveur de langage pour ce fichier." }));
      delai = setTimeout(() => demande === n && zone.replaceChildren(indication({ texte: "Chargement…", variante: "chargement" })), ATTENTE_SYMBOLES);
      source.then(
        (symboles) => {
          if (demande !== n || !dlg) return;
          clearTimeout(delai);
          const cherche = minuscules(reste);
          const lignes = [];
          for (const s of symboles) {
            const debut = cherche.length ? position(minuscules(s.nom), cherche) : -1;
            if (mode === "@" && cherche.length && debut < 0) continue;
            lignes.push({ id: String(lignes.length), symbole: s, libelle: s.nom, trouve: debut < 0 ? undefined : [debut, debut + cherche.length], dossier: mode === "@" ? s.parent : s.chemin, fin: nomDeSorte(s.sorte) });
            if (lignes.length === MAX) break;
          }
          if (lignes.length === 0) return zone.replaceChildren(indication({ texte: "Aucun symbole trouvé." }));
          const l = liste({
            lignes,
            pilotage: "champ",
            champ: entree,
            nom: mode === "@" ? "Symboles du fichier" : "Symboles du projet",
            surActiver: (id) => {
              fermer(false);
              surSymbole(lignes[Number(id)].symbole);
            },
          });
          l.classList.add("ouverture-liste", "ya-symboles");
          zone.replaceChildren(l);
        },
        (e) => {
          if (demande !== n || !dlg) return;
          clearTimeout(delai);
          if (mode === "@") duFichier = null;
          zone.replaceChildren(message({ texte: e.coupure ? TEXTE_COUPURE : `Impossible de lire les symboles : ${(e.message ?? "erreur").replace(/\.$/, "")}.`, variante: "erreur" }));
        },
      );
    }

    function afficher() {
      if (!dlg) return;
      entree.removeAttribute("aria-activedescendant");
      demande++;
      clearTimeout(delai);
      if (entree.value.startsWith(">")) return afficherCommandes();
      if (entree.value.startsWith("@") || entree.value.startsWith("#")) return afficherSymboles();
      if (etat.type === "chargement") return zone.replaceChildren(indication({ texte: "Chargement…", variante: "chargement" }));
      if (etat.type === "erreur") return zone.replaceChildren(message({ texte: `Impossible de lire les fichiers : ${etat.raison}.`, variante: "erreur" }));
      if (entree.value === "") return zone.replaceChildren(indication({ texte: "Tapez une partie du chemin." }));
      const trouves = filtrer(chemins, entree.value);
      if (trouves.length === 0) return zone.replaceChildren(indication({ texte: "Aucun fichier trouvé." }));
      const l = liste({
        lignes: trouves.map((t) => ({ id: t.chemin, libelle: t.chemin, trouve: [t.debut, t.fin] })),
        pilotage: "champ",
        champ: entree,
        surActiver: ouvrirFichier,
      });
      l.setAttribute("aria-label", "Fichiers proposés");
      l.classList.add("ouverture-liste");
      zone.replaceChildren(l);
    }

    function afficherCommandes() {
      const reste = entree.value.slice(1).trimStart();
      const commandes = [...toutes];
      if (peutFormater()) commandes.push({ id: "formater", nom: "Formater le document" });
      if (peutFormaterSelection()) commandes.push({ id: "formater-selection", nom: "Formater la sélection" });
      if (peutExporter()) commandes.push({ id: "exporter", nom: "Exporter en PDF" });
      if (peutExporterHtml()) commandes.push({ id: "exporter-html", nom: "Exporter en HTML" });
      // Navigation puis refactoring : les groupes du menu « Actions sur le code » (le formatage a ses commandes plus haut, sans capacité passée ici).
      if (peutAllerCode()) commandes.push(...commandesCode({ renommer: peutRenommer(), actions: peutActions() }).flat());
      const noms = commandes.map((c) => c.nom);
      const trouves = reste === "" ? noms.map((chemin) => ({ chemin })) : filtrer(noms, reste);
      if (trouves.length === 0) return zone.replaceChildren(indication({ texte: "Aucune commande trouvée." }));
      const l = liste({
        lignes: trouves.map((t) => ({ id: commandes.find((c) => c.nom === t.chemin).id, libelle: t.chemin, trouve: t.debut === undefined ? undefined : [t.debut, t.fin] })),
        pilotage: "champ",
        champ: entree,
        surActiver: (id) => {
          fermer(false);
          surCommande(id, avant);
        },
      });
      l.setAttribute("aria-label", "Commandes proposées");
      l.classList.add("ouverture-liste");
      zone.replaceChildren(l);
    }

    async function ouvrirFichier(chemin) {
      const nom = nomDe(chemin);
      const geste = surLecture(true);
      if (estImage(chemin) || estClasseur(chemin)) {
        if (dlg) fermer(false);
        await surOuvrir({ chemin, geste });
        return surLecture(false);
      }
      const r = await lireFichier(chemin);
      if (detruit) return;
      if (r.contenu !== undefined) {
        if (dlg) fermer(false);
        surOuvrir({ chemin, contenu: r.contenu, version: r.version, geste });
        return surLecture(false);
      }
      let texte;
      if (r.cause === "binaire" || r.cause === "non-utf8") texte = `${nom} est un fichier binaire. Yaide ne l'ouvre pas.`;
      else if (r.cause === "trop-gros") texte = `${nom} dépasse 5 Mo. Yaide ne l'ouvre pas.`;
      else if (r.coupure) texte = TEXTE_COUPURE;
      else texte = `Impossible d'ouvrir ${nom} : ${(r.message ?? "erreur").replace(/\.$/, "")}.`;
      if (dlg) fermer();
      dire({ texte, variante: "alerte", fermable: true });
      surLecture(false);
    }

    if (typeof initial === "string") entree.value = initial;
    entree.addEventListener("input", afficher);
    dlg = dialogue({
      titre: "Ouvrir un fichier",
      contenu: [saisie, zone],
      focusInitial: entree,
      position: "palette",
      surAnnuler: () => fermer(),
    });
    afficher();
    dlg.ouvrir();

    listerChemins().then((r) => {
      if (detruit || !dlg) return;
      if (r.chemins) {
        chemins = r.chemins;
        etat = { type: "pret" };
      } else etat = { type: "erreur", raison: r.coupure ? "connexion perdue" : (r.message ?? "erreur").replace(/\.$/, "") };
      if (!/^[@#]/.test(entree.value)) afficher();
    });
  }

  const surTouche = (e) => {
    const sans = !e.altKey && !e.metaKey && e.ctrlKey;
    const initial = sans && e.key.toLowerCase() === "p" && !e.shiftKey ? "" : correspond(e, "symboles-fichier") ? "@" : correspond(e, "symboles-projet") ? "#" : null;
    if (initial === null || e.target.closest?.(".terminal")) return;
    e.preventDefault();
    if (document.querySelector("[role=dialog], dialog[open]")) return;
    ouvrir(initial);
  };
  document.addEventListener("keydown", surTouche);

  return {
    ouvrir,
    detruire() {
      detruit = true;
      document.removeEventListener("keydown", surTouche);
      if (dlg) dlg.fermer({ rendreFocus: false });
      dlg = null;
    },
  };
}
