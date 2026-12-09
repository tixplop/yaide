// Vue V-024 « Créer un graphique » (REQ-273) et « Modifier le graphique » (REQ-274) : assemble le dialogue (ui/dialogue-graphique.js), la logique de `graphique.js` et les routes `/api/graphique`.
import { ecrireGraphique, listerDossier } from "../api.js";
import { lirePlage, nomPropose, rectangleRenseigne, remplissage, versDialogue, versParametres } from "../graphique.js";
import { dialogueGraphique } from "../ui/dialogue-graphique.js";

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const nomDe = (chemin) => chemin.slice(chemin.lastIndexOf("/") + 1);
const AIDE_MODIFICATION = "Gardez ce chemin pour redessiner l'image, ou changez-le pour en écrire une autre.";

// Écrit l'image ; rend `{ chemin }` au succès, sinon le refus attendu par `dialogueGraphique`.
async function ecrire(chemin, parametres, remplacer) {
  const r = await ecrireGraphique(chemin, parametres, remplacer);
  if (r.coupure) return { message: TEXTE_COUPURE };
  if (r.chemin) return { chemin: r.chemin };
  return { message: r.message, ...(r.cause === "existe" && { champ: "fichier" }) };
}

// Les fichiers cités par les plages (catégories et séries) : un par fichier, dans l'ordre.
function fichiersCites(v) {
  const textes = [v.categories, ...v.series.map((s) => s.plage)].filter(Boolean);
  return [...new Set(textes.map((t) => lirePlage(t).file))];
}

/** Le message des sources pas enregistrées (V-024, C-003 `alerte`), ou `undefined` si aucun fichier cité n'est modifié. */
export function texteAlerte(cites, modifies) {
  const noms = cites.filter((c) => modifies.includes(c)).map(nomDe);
  if (noms.length === 0) return undefined;
  return noms.length === 1
    ? `${noms[0]} a des modifications non enregistrées. Le graphique utilise le fichier enregistré.`
    : `${noms.join(", ")} ont des modifications non enregistrées. Le graphique utilise les fichiers enregistrés.`;
}

/**
 * Ouvre le dialogue « Créer un graphique ».
 * `source` : `{ chemin, feuille }` (`feuille` `null` pour un `.csv`) ; `plage` : la plage choisie `{ ligne1, colonne1, ligne2, colonne2 }`, ou `null` ;
 * `cellules` : `{ cellule(ligne, colonne), lignes, colonnes }`, pour toutes les cellules renseignées quand il n'y a pas de plage ; `retourFocus()` : le focus revient à la cellule
 * active si rien n'est créé ; `modifies` : chemins des onglets modifiés ; `ouvrir(chemin)` : ouvre l'image écrite dans l'onglet d'origine, avec le focus.
 */
export async function ouvrirCreation({ source, plage, cellules, retourFocus, modifies = [], ouvrir }) {
  const zone = plage ?? rectangleRenseigne(cellules.cellule, cellules.lignes, cellules.colonnes) ?? { ligne1: 1, colonne1: 1, ligne2: 1, colonne2: 1 };
  const dossier = source.chemin.slice(0, source.chemin.lastIndexOf("/") + 1);
  const liste = await listerDossier(dossier.replace(/\/$/, ""));
  const fichiers = (liste.entrees ?? []).map((e) => dossier + e.nom);
  const valeurs = remplissage({ fichier: source.chemin, feuille: source.feuille, plage: zone, cellule: cellules.cellule, fichiers });
  let creee = null; // le chemin de l'image écrite
  const d = dialogueGraphique({
    titre: "Créer un graphique",
    libelleBouton: "Créer",
    alerte: texteAlerte(fichiersCites(valeurs), modifies),
    valeurs,
    proposer: (format) => nomPropose(source.chemin, format, fichiers),
    async soumettre(v) {
      const { chemin, ...refus } = await ecrire(v.fichier, versParametres(v), false);
      if (!chemin) return refus;
      creee = chemin;
      return undefined;
    },
  });
  // Créé : l'image s'ouvre dans l'onglet d'origine, qui prend le focus. Annuler, Échap : rien n'est écrit, le focus revient à la cellule active.
  d.element.addEventListener("close", () => (creee ? ouvrir(creee) : retourFocus()));
  d.ouvrir();
}

/**
 * Ouvre le dialogue « Modifier le graphique » (REQ-274) rempli avec les réglages gardés `parametres` de l'image `chemin`.
 * Même chemin : l'image est réécrite ; un autre : une nouvelle image. `retourFocus()` : le focus revient à la ligne de Fichiers si rien n'est écrit ;
 * `ouvrir(chemin)` : ouvre l'image écrite, qui devient l'onglet actif avec le focus.
 */
export function ouvrirModification(chemin, parametres, { retourFocus, ouvrir }) {
  let ecrite = null;
  const d = dialogueGraphique({
    titre: "Modifier le graphique",
    libelleBouton: "Enregistrer",
    aideFichier: AIDE_MODIFICATION,
    valeurs: versDialogue(parametres, chemin),
    async soumettre(v) {
      const { chemin: image, ...refus } = await ecrire(v.fichier, versParametres(v, parametres), v.fichier === chemin);
      if (!image) return refus;
      ecrite = image;
      return undefined;
    },
  });
  d.element.addEventListener("close", () => (ecrite ? ouvrir(ecrite) : retourFocus()));
  d.ouvrir();
}
