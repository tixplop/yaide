import { renommer } from "../lsp.js";
import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { dialogue } from "../ui/dialogue.js";
import { pluriel } from "../pluriel.js";
import { liste } from "../ui/liste.js";
import { afficher } from "../ui/toasts.js";

let compteur = 0;

/**
 * Renommer le symbole sous le curseur de `vue` (REQ-230, V-002) : le dialogue « Renommer », puis l'aperçu des fichiers touchés, puis les modifications.
 * `lsp` : les serveurs de la page (`appliquerAuServeur`) ; `dansProjet(chemin)` : le chemin absolu est dans le projet ou un worktree ; `relatif(chemin)` : le chemin depuis le projet.
 * À la fermeture des dialogues, le focus revient dans l'éditeur ; un échec se dit par un toast, sans aperçu.
 */
export function renommerSymbole({ vue, lsp, dansProjet, relatif }) {
  const mot = vue.state.wordAt(vue.state.selection.main.head);
  if (!mot) return;
  const ancien = vue.state.sliceDoc(mot.from, mot.to);

  const c = champ({ libelle: "Nouveau nom", valeur: ancien, aide: "Les fichiers touchés s'affichent avant tout changement." });
  const saisie = c.querySelector("input");
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Renommer", variante: "principal", desactive: true });
  let ferme = false;
  let attente = false;
  const fin = (dlg) => {
    ferme = true;
    dlg.fermer({ rendreFocus: false });
    vue.focus();
  };
  const dlg = dialogue({ titre: "Renommer", contenu: [c], actions: [annuler, ok], focusInitial: saisie, surAnnuler: () => fin(dlg) });
  dlg.element.classList.add("ya-renommer");
  const nomSaisi = () => saisie.value.trim();
  const valide = () => nomSaisi() !== "" && nomSaisi() !== ancien;
  saisie.addEventListener("input", () => {
    if (!attente) ok.disabled = !valide();
  });
  annuler.addEventListener("click", () => fin(dlg));

  function echec(e) {
    const texte = e?.coupure ? "Connexion perdue. Réessayez au retour." : `Renommage impossible : ${String(e?.message ?? e).replace(/\.$/, "")}.`;
    afficher({ texte, variante: "erreur" });
  }

  async function demander() {
    if (attente || !valide()) return;
    const nouveau = nomSaisi();
    attente = true;
    saisie.readOnly = true;
    dlg.enCours(true, "Recherche…");
    annuler.disabled = false;
    let reponse;
    try {
      reponse = await renommer(vue, nouveau, dansProjet);
    } catch (e) {
      if (ferme) return;
      fin(dlg);
      return echec(e);
    }
    if (ferme) return;
    if (!reponse?.fichiers.length) {
      fin(dlg);
      if (reponse) afficher({ texte: "Aucune modification proposée.", variante: "info" });
      return;
    }
    ferme = true;
    dlg.fermer({ rendreFocus: false });
    apercu(nouveau, reponse);
  }
  ok.addEventListener("click", demander);
  saisie.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    demander();
  });

  // L'aperçu remplace le dialogue au même endroit.
  function apercu(nouveau, { client, edition, fichiers }) {
    const total = fichiers.reduce((n, f) => n + f.nombre, 0);
    const lignes = fichiers
      .map((f) => {
        const chemin = relatif(f.chemin);
        const i = chemin.lastIndexOf("/") + 1;
        return { id: f.chemin, chemin, dossier: chemin.slice(0, i) || undefined, libelle: chemin.slice(i), compte: f.nombre };
      })
      .sort((a, b) => (a.chemin < b.chemin ? -1 : a.chemin > b.chemin ? 1 : 0));
    const n = ++compteur;
    const paragraphe = (classe, texte) => {
      const p = document.createElement("p");
      p.className = classe;
      p.id = `apercu-${n}-${classe}`;
      p.textContent = texte;
      return p;
    };
    const resume = paragraphe("ya-apercu-resume", `${pluriel(total, "modification")} dans ${pluriel(fichiers.length, "fichier")}`);
    const aide = paragraphe("ya-apercu-aide", "Les fichiers ouverts sont modifiés sans être enregistrés. Les autres sont enregistrés sur le disque.");
    const fichiersTouches = liste({ variante: "resume", lignes, nom: "Fichiers touchés" });
    const annulerApercu = bouton({ libelle: "Annuler" });
    const appliquer = bouton({ libelle: "Appliquer", variante: "principal" });
    let applique = false;
    const d = dialogue({ titre: `Renommer ${ancien} en ${nouveau}`, contenu: [resume, aide, fichiersTouches], actions: [annulerApercu, appliquer], focusInitial: appliquer, surAnnuler: () => !applique && fin(d) });
    d.element.classList.add("ya-renommer");
    d.element.setAttribute("aria-describedby", `${resume.id} ${aide.id}`);
    const titre = d.element.querySelector("h2");
    const mono = (texte) => Object.assign(document.createElement("span"), { className: "ya-mono", textContent: texte });
    titre.replaceChildren("Renommer ", mono(ancien), " en ", mono(nouveau));
    annulerApercu.addEventListener("click", () => fin(d));
    appliquer.addEventListener("click", async () => {
      applique = true;
      d.enCours(true, "Application…");
      await lsp.appliquerAuServeur(client, edition);
      fin(d);
    });
    d.ouvrir();
  }

  dlg.ouvrir();
  saisie.select();
}
