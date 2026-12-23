import { info, sessionValide } from "./api.js";
import { vueConnexion } from "./vues/connexion.js";
import { charger } from "./reglages-interface.js";
import { charger as chargerCouleurs } from "./couleurs-markdown.js";
import { vuePrincipale } from "./vues/principale.js";
import { evolutions, version as versionLancee } from "evolutions:liste";
import { copierEnTexteSimple } from "./ui/copie.js";
import { suivreErreursPage } from "./journal.js";
import { charger as chargerRaccourcis } from "./raccourcis.js";
import { couleurCalculee, poserIcone } from "./icone-onglet.js";

export function titre() {
  return "yaide";
}

async function demarrer(app) {
  const projet = (await info()) ?? { chemin: "" };
  // L'empreinte de la page ouverte vaut pour toutes les vues principales, jusqu'au rechargement (REQ-297).
  const pageServie = { empreinte: projet.page };
  let courante = null;
  const montrer = (vue) => {
    courante?.detruire?.();
    courante = vue;
    app.replaceChildren(vue);
    vue.focaliser?.();
  };
  const connexion = (expiree, fin) => {
    document.title = "yaide";
    poserIcone();
    montrer(vueConnexion({ chemin: projet.chemin, expiree, fin, surSucces: principale }));
  };
  const principale = async () => {
    const [reglages, couleurs] = await Promise.all([charger(), chargerCouleurs(), chargerRaccourcis()]);
    const couleur = reglages.couleur ?? couleurCalculee(projet.chemin);
    poserIcone(couleur);
    montrer(vuePrincipale({ chemin: projet.chemin, reglages, couleur, pageServie, couleursIllisibles: couleurs.illisible, evolutions: { liste: evolutions, installee: versionLancee }, surDeconnexion: (fin) => connexion(false, fin), surExpiree: () => connexion(true) }));
  };
  window.addEventListener("focus", () => void chargerRaccourcis());
  if (await sessionValide()) principale();
  else connexion(false);
}

const app = document.getElementById("app");
if (app) {
  copierEnTexteSimple();
  suivreErreursPage();
  demarrer(app);
}
