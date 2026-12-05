import { bouton } from "../ui/bouton.js";
import { contenuApropos, dialogue } from "../ui/dialogue.js";

/**
 * V-002. Le dialogue « À propos de Yaide » (REQ-251), ouvert par le symbole de la barre de titre.
 * `version` : la version de la barre d'état ; `chemin` : celui du projet ; `fond` : la couleur de l'icône de l'onglet (REQ-250).
 * Tout est déjà dans la page : aucune requête. `ouvrir(declencheur)` : le bouton « À propos de Yaide », qui garde son fond
 * tant que le dialogue est ouvert et reprend le focus à la fermeture.
 */
export function vueApropos({ version, chemin, fond }) {
  return {
    ouvrir(declencheur) {
      const { contenu, phrase } = contenuApropos({ fond, version, chemin });
      const fermer = bouton({ libelle: "Fermer", variante: "secondaire" });
      const annuler = () => {
        d.fermer({ rendreFocus: false });
        declencheur.definirOuvert(false);
        declencheur.poserFocus();
      };
      fermer.addEventListener("click", annuler);
      const d = dialogue({ titre: "À propos de Yaide", position: "milieu", contenu, actions: [fermer], focusInitial: fermer, apropos: phrase, surAnnuler: annuler });
      declencheur.definirOuvert(true);
      d.ouvrir();
      return d;
    },
  };
}
