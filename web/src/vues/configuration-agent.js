import { enregistrerConfirmation, reglagesAgent } from "../api.js";
import { champ } from "../ui/champ.js";
import { indication } from "../ui/indication.js";
import { message, sansPoint } from "../ui/message.js";

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const OPTIONS = [
  { valeur: "toujours", texte: "Toujours" },
  { valeur: "apresWeb", texte: "Après une lecture du web" },
  { valeur: "jamais", texte: "Jamais" },
];
const AIDE_LISTE = [
  "Avant de lancer une commande (bash), de changer un serveur MCP (save_mcp_server) ou l'adresse d'un provider (save_provider), ou de lire une page d'un site inconnu (webfetch), l'agent attend votre accord dans sa conversation. Un site est connu si son adresse est dans vos messages ou dans les résultats d'une recherche.",
  "« Après une lecture du web » : seulement si la conversation a déjà cherché ou lu une page web.",
  "« Jamais » : l'agent agit seul. Une page web ou un fichier piégé peut alors lui faire lancer une commande, ou envoyer votre clé d'API ou un secret du projet à une autre adresse.",
];

/**
 * Section « Agent » de V-011 (REQ-291) : la règle « Demander avant une commande » du `config.json` de l'utilisateur.
 * Mêmes entrées et sorties que `sectionCouleurs` : `afficherResultat(message | null)`, `surEnCours(oui)`, `surEnregistre()` ;
 * rend `{ panneau, charger, enregistrer }`, `charger()` rend une promesse de `true` quand « Enregistrer » est possible.
 */
export function sectionAgent({ afficherResultat, surEnCours = () => {}, surEnregistre = () => {} }) {
  const panneau = document.createElement("div");
  const aide = document.createElement("p");
  aide.id = "configuration-aide-agent";
  aide.className = "ya-groupe-aide";
  aide.textContent = "Dans le config.json de l'utilisateur, pour tous vos projets. Compte dès la commande suivante.";
  const chargement = indication({ texte: "Chargement…", variante: "chargement" });
  panneau.append(aide, chargement);
  panneau.setAttribute("aria-describedby", aide.id);
  let liste = null;

  /** Lit la règle ; rend `true` si la liste est prête. */
  async function charger() {
    const lu = await reglagesAgent();
    if (lu.coupure || lu.cause) {
      const texte = lu.coupure ? TEXTE_COUPURE : `Impossible de lire la configuration : ${sansPoint(lu.message)}.`;
      chargement.replaceWith(message({ texte, variante: "erreur" }));
      return false;
    }
    aide.textContent = `Dans ${lu.fichierConfig}, pour tous vos projets. Compte dès la commande suivante.`;
    if (lu.configIllisible) {
      const texte = `${lu.fichierConfig} est illisible : l'agent demande toujours. Corrigez-le, puis rouvrez Configuration.`;
      chargement.replaceWith(message({ texte, variante: "alerte" }));
      return false;
    }
    const c = champ({ libelle: "Demander avant une commande", type: "liste", options: OPTIONS, valeur: lu.demanderAvantCommande });
    liste = c.querySelector("select");
    const explication = document.createElement("div");
    explication.id = "configuration-aide-agent-liste";
    explication.className = "champ-aide champ-aide-paragraphes";
    for (const t of AIDE_LISTE) {
      const p = document.createElement("p");
      p.textContent = t;
      explication.append(p);
    }
    c.append(explication);
    liste.setAttribute("aria-describedby", explication.id);
    liste.addEventListener("change", () => afficherResultat(null));
    chargement.replaceWith(c);
    return true;
  }

  /** Écrit la règle choisie. Rend `true` si elle est enregistrée. */
  async function enregistrer() {
    afficherResultat(null);
    surEnCours(true);
    liste.disabled = true;
    const r = await enregistrerConfirmation(liste.value);
    liste.disabled = false;
    surEnCours(false);
    if (r.coupure || r.cause) {
      afficherResultat(message({ texte: r.coupure ? TEXTE_COUPURE : `Enregistrement impossible : ${sansPoint(r.message)}.`, variante: "erreur" }));
      return false;
    }
    afficherResultat(message({ texte: "Réglage enregistré.", variante: "succes" }));
    surEnregistre();
    return true;
  }

  return { panneau, charger, enregistrer };
}
