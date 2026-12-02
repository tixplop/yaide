import { afficher, toucheDe } from "../raccourcis.js";
import { menu } from "../ui/menu.js";

// Commandes de code (REQ-226, REQ-230 à REQ-233, REQ-240) : une seule liste pour Ctrl+P (`>`) et pour le menu « Actions sur le code ».
// `id` : celui de la commande d'ouverture rapide ; `raccourci` : celui de `raccourcis.js`.
const NAVIGATION = [
  { id: "definition", raccourci: "definition", nom: "Aller à la définition" },
  { id: "implementation", raccourci: "implementation", nom: "Aller à l'implémentation" },
  { id: "type", raccourci: "type", nom: "Aller au type" },
  { id: "references", raccourci: "references", nom: "Trouver toutes les références" },
];
const REFACTORING = [
  { id: "renommer", raccourci: "renommer", nom: "Renommer le symbole", capacite: "renommer" },
  { id: "actions-code", raccourci: "actions-code", nom: "Actions de code", capacite: "actions" },
  { id: "organiser-imports", raccourci: "organiser-imports", nom: "Organiser les imports", capacite: "actions" },
];
const FORMATAGE = [
  { id: "formater", raccourci: "formater-document", nom: "Formater le document", capacite: "formaterDocument" },
  { id: "formater-selection", raccourci: "formater-selection", nom: "Formater la sélection", capacite: "formaterSelection" },
];

/**
 * Les trois groupes de commandes d'un onglet de code relié, `[{ id, nom, touche }]` : navigation, refactoring, formatage.
 * `capacites` : `{ renommer, actions, formaterDocument, formaterSelection }` (booléens) ; une commande sans capacité n'est pas rendue, un groupe vide non plus.
 * `touche` : le raccourci actuel, écrit comme dans « Raccourcis clavier » ; absent sans raccourci.
 */
export function commandesCode(capacites = {}) {
  const groupes = [NAVIGATION, REFACTORING, FORMATAGE].map((g) =>
    g
      .filter((c) => c.capacite === undefined || capacites[c.capacite])
      .map(({ id, raccourci, nom }) => {
        const t = toucheDe(raccourci);
        return t === null ? { id, nom } : { id, nom, touche: afficher(t) };
      }),
  );
  return groupes.filter((g) => g.length > 0);
}

/**
 * Menu « Actions sur le code » (C-013). `position` : `{ x, y }` au pointeur ; sans elle, sous la ligne du curseur de `vue`.
 * `agir(id)` : appelé après la fermeture du menu avec l'`id` de la commande choisie. Le focus revient dans l'éditeur.
 */
export function ouvrirMenuCode({ vue, position, capacites, agir }) {
  const groupes = commandesCode(capacites).map((g) => g.map((c) => ({ libelle: c.nom, touche: c.touche, surChoix: () => agir(c.id) })));
  const lieu = position ? { position } : { ligne: ligneDuCurseur(vue) };
  return menu({ nom: "Actions sur le code", groupes, ...lieu, surFermeture: () => vue.focus() });
}

function ligneDuCurseur(vue) {
  const c = vue.coordsAtPos(vue.state.selection.main.head) ?? { left: 0, top: 0, bottom: 0 };
  return { x: c.left, haut: c.top, bas: c.bottom };
}
