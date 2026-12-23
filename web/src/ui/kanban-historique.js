// Historique d'un onglet de kanban (REQ-296) : les textes d'avant (100 au plus) et ceux à rétablir, sans DOM.
export function historiqueKanban() {
  let passes = [];
  let aRefaire = [];
  // Le dernier texte de `de`, le texte `courant` passant dans `vers` ; rien (`undefined`) si `de` est vide.
  const passer = (de, vers, courant) => {
    if (de.length === 0) return undefined;
    vers.push(courant);
    return de.pop();
  };
  return {
    noter(avant) {
      passes.push(avant);
      if (passes.length > 100) passes.shift();
      aRefaire = [];
    },
    annuler: (courant) => passer(passes, aRefaire, courant),
    retablir: (courant) => passer(aRefaire, passes, courant),
    vider() {
      passes = [];
      aRefaire = [];
    },
  };
}
