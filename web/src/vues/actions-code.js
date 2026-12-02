import { actions, executer, toastEchec } from "../lsp.js";
import { menu } from "../ui/menu.js";
import { afficher } from "../ui/toasts.js";

// Actions de code et organisation des imports du serveur de langage (REQ-231, REQ-232, V-002) : sans aperçu, le focus revient dans l'éditeur.

const echec = (e) => toastEchec("Action impossible", e);

/** Le menu « Actions de code » sous la ligne du curseur de `vue` ; `lsp` : les serveurs de la page (`appliquerAuServeur`). Aucune action : toast « Aucune action disponible. ». */
export async function actionsDeCode({ vue, lsp }) {
  const attente = actions(vue);
  if (!attente) return;
  let liste;
  try {
    liste = await attente;
  } catch (e) {
    return echec(e);
  }
  if (!liste.length) return afficher({ texte: "Aucune action disponible.", variante: "info" });
  const c = vue.coordsAtPos(vue.state.selection.main.head) ?? { left: 0, top: 0, bottom: 0 };
  menu({
    nom: "Actions de code",
    ligne: { x: c.left, haut: c.top, bas: c.bottom },
    groupes: [liste.map((a) => ({ libelle: a.titre, surChoix: () => executer(a, lsp.appliquerAuServeur).catch(echec) }))],
    surFermeture: () => vue.focus(),
  });
}

/** Applique la première action `source.organizeImports` du serveur sur le document entier de `vue`, sans menu. Aucune : toast « Aucun import à organiser. ». */
export async function organiserImports({ vue, lsp }) {
  const attente = actions(vue, { only: ["source.organizeImports"] });
  if (!attente) return;
  let liste;
  try {
    liste = await attente;
  } catch (e) {
    return echec(e);
  }
  if (!liste.length) return afficher({ texte: "Aucun import à organiser.", variante: "info" });
  await executer(liste[0], lsp.appliquerAuServeur).catch(echec);
}
