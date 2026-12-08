// C-021 : historique de l'utilisateur d'un classeur (REQ-263), par modèle ; Ctrl+Z et Ctrl+Y annulent et rétablissent une action, pas un pas du moteur.
// Historique de l'utilisateur, par modèle : le nombre de pas du moteur de chaque action, la dernière en fin de liste.
// Une action en demande parfois plusieurs (feuille ajoutée : 2 ; ligne supprimée et formules corrigées : davantage) mais n'est qu'un Ctrl+Z.
// Toute modification du modèle par l'interface s'y inscrit par `noterPas` ; une action absente de la liste compte pour un pas.
const journaux = new WeakMap();
const journal = (modele) => journaux.get(modele) ?? journaux.set(modele, { faits: [], refaits: [] }).get(modele);

/** Inscrit une action de `pas` pas du moteur ; elle fait oublier ce qui pouvait être rétabli. */
export function noterPas(modele, pas = 1) {
  const j = journal(modele);
  j.faits.push(pas);
  j.refaits.length = 0;
}

/** Annule (ou rétablit) la dernière action, en autant de pas du moteur qu'elle en a demandé. */
export function pasHistorique(modele, annuler) {
  const j = journal(modele);
  const [depuis, vers] = annuler ? [j.faits, j.refaits] : [j.refaits, j.faits];
  const pas = depuis.pop() ?? 1;
  vers.push(pas);
  for (let i = 0; i < pas && (annuler ? modele.canUndo() : modele.canRedo()); i++) {
    if (annuler) modele.undo();
    else modele.redo();
  }
}
