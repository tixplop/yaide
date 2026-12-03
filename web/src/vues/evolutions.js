import { bouton } from "../ui/bouton.js";
import { dialogue, zoneVersions } from "../ui/dialogue.js";
import { comparer } from "../evolutions-source.js";

/**
 * V-022. Le dialogue « Évolutions de Yaide » (REQ-241) : la version installée en tête, puis les versions précédentes qui ont des phrases.
 * `liste` : [{ version, phrases }] (module `evolutions:liste`, déjà dans la page : aucune requête) ; `installee` : « v0.9.1 ».
 * `ouvrir(declencheur)` : le bouton de la version, qui garde son fond tant que le dialogue est ouvert et reprend le focus à la fermeture.
 */
export function vueEvolutions({ liste, installee }) {
  const versions = () => [
    { version: installee, phrases: liste.find((e) => e.version === installee)?.phrases ?? [] },
    ...liste
      .filter((e) => e.phrases.length > 0 && comparer(e.version, installee) < 0)
      .sort((a, b) => comparer(b.version, a.version)),
  ];
  return {
    ouvrir(declencheur) {
      const { zone, titreInstalle } = zoneVersions(versions());
      const fermer = bouton({ libelle: "Fermer", variante: "secondaire" });
      const annuler = () => {
        d.fermer({ rendreFocus: false });
        declencheur.definirOuvert(false);
        declencheur.poserFocus();
      };
      fermer.addEventListener("click", annuler);
      const d = dialogue({ titre: "Évolutions de Yaide", position: "reglages", lecture: true, contenu: [zone], actions: [fermer], focusInitial: titreInstalle, surAnnuler: annuler });
      declencheur.definirOuvert(true);
      d.ouvrir();
      return d;
    },
  };
}
