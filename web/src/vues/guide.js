import { chargerScript } from "../charger-script.js";
import { bouton } from "../ui/bouton.js";
import { dialogue } from "../ui/dialogue.js";
import { liste } from "../ui/liste.js";
import { rendreMarkdown } from "../ui/apercu.js";

const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";

/** Lit `/guide.js` une seule fois (REQ-217, DEC-135). Rend `{ chapitres, images }`. */
export const chargerGuide = () => (window.yaideGuide ? Promise.resolve(window.yaideGuide) : chargerScript("/guide.js", "yaideGuide"));

const titreDe = (texte) => /^#\s+(.+)$/m.exec(texte)?.[1].trim() ?? "";

/**
 * V-019. Le dialogue « Guide utilisateur », ouvert par `declencheur` (le bouton de la barre de titre) : la liste des chapitres et le texte du chapitre.
 * Le premier clic charge `guide.js` (le bouton est alors occupé) ; coupure ou échec : un toast, pas de dialogue. `coupe()` dit si la connexion manque.
 */
export function vueGuide({ declencheur, dire, coupe, charger = chargerGuide }) {
  let dlg = null;
  let occupe = false;

  function construire({ chapitres, images }) {
    const lignes = chapitres.map((texte, i) => ({ id: String(i), libelle: titreDe(texte), courant: i === 0 }));
    let courant = 0;
    const l = liste({ variante: "plate", nom: "Chapitres", lignes, selection: "0", focusSurListe: true, surActiver: (id) => afficher(Number(id)) });
    const texte = document.createElement("article");
    texte.className = "zone-code-apercu ya-guide-texte";
    texte.tabIndex = 0;
    let defilement = 0;
    function afficher(i) {
      courant = i;
      texte.innerHTML = rendreMarkdown(chapitres[i], { imagesGuide: images });
      const h1 = texte.querySelector("h1");
      h1.id = "guide-titre-chapitre";
      texte.setAttribute("aria-labelledby", h1.id);
      texte.scrollTop = defilement = 0;
      l.definirCourant(String(i));
    }
    afficher(courant);
    const fermer = bouton({ libelle: "Fermer", variante: "secondaire" });
    const annuler = () => {
      defilement = texte.scrollTop;
      declencheur.toggleAttribute("data-ouvert", false);
      d.fermer();
    };
    fermer.addEventListener("click", annuler);
    const d = dialogue({ titre: "Guide utilisateur", position: "guide", contenu: [l, texte], actions: [fermer], focusInitial: l, surAnnuler: annuler });
    return {
      ouvrir() {
        declencheur.toggleAttribute("data-ouvert", true);
        d.ouvrir();
        texte.scrollTop = defilement;
      },
    };
  }

  return {
    async ouvrir() {
      if (occupe) return;
      if (!dlg) {
        if (coupe()) return void dire({ texte: TEXTE_COUPURE, variante: "alerte" });
        occupe = true;
        declencheur.definirOccupe(true);
        try {
          dlg = construire(await charger());
        } catch {
          dire({ texte: TEXTE_COUPURE, variante: "alerte" });
          return;
        } finally {
          occupe = false;
          declencheur.definirOccupe(false);
        }
      }
      dlg.ouvrir();
    },
  };
}
