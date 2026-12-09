// C-021 « Menus » (REQ-263) : insérer et supprimer une ligne ou une colonne, par le menu d'un en-tête ou d'une cellule (clic droit, touche Menu, Maj+F10).
import { noterPas } from "./classeur-historique.js";
import { COLONNES } from "./classeur-cellule.js";
import { celluleDe, nomColonne } from "./classeur-grille.js";
import { menu, ouvertureParTouche } from "./menu.js";

// Une chaîne, ou une plage (avec sa feuille) : `B2:B4`, `Notes!$A$1:$C$3`, `2:4`, `B:D`. Ni un nom de fonction (`LOG10(`) ni une cellule seule.
const PLAGE = /("(?:[^"]|"")*")|(?<![\w.$!'])((?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?(\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+|\$?\d+:\$?\d+|\$?[A-Z]{1,3}:\$?[A-Z]{1,3})(?![\w(!])/g;
const numeroColonne = (nom) => [...nom].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

// Une plage dont une borne est sur la ligne ou la colonne supprimée `n` rétrécit, comme dans Excel ; le moteur y met `#REF!`.
// On déplace la borne d'un cran, avant la suppression : le moteur décale ensuite le reste. Une plage d'une seule ligne ou colonne reste : `#REF!` est juste.
const rogner = (a, b, n) => (a === n && b > n ? [n + 1, b] : b === n && a < n ? [a, n - 1] : [a, b]);

/**
 * `reduireReferences(formule, feuille, supprimee, sorte, n)` : la formule (de la feuille `feuille`) où les plages de la feuille `supprimee`
 * dont une borne est sur la ligne (`sorte` « ligne ») ou la colonne `n` ont perdu cette borne.
 */
export function reduireReferences(formule, feuille, supprimee, sorte, n) {
  return formule.replace(PLAGE, (tout, chaine, prefixe, plage) => {
    if (chaine) return tout;
    const nom = prefixe ? prefixe.slice(0, -1).replace(/^'|'$/g, "").replaceAll("''", "'") : feuille;
    if (nom.toLowerCase() !== supprimee.toLowerCase()) return tout;
    const [p1, p2] = plage.split(":");
    const m1 = /^(\$?)([A-Z]*)(\$?)(\d*)$/.exec(p1);
    const m2 = /^(\$?)([A-Z]*)(\$?)(\d*)$/.exec(p2);
    const ligne = sorte === "ligne";
    const [lettres1, chiffres1, lettres2, chiffres2] = [m1[2], m1[4], m2[2], m2[4]];
    // Une plage de lignes entières (`2:4`) ne bouge pas à la suppression d'une colonne, ni une plage de colonnes (`B:D`) à celle d'une ligne.
    if (ligne ? !chiffres1 : !lettres1) return tout;
    const [a, b] = rogner(ligne ? Number(chiffres1) : numeroColonne(lettres1), ligne ? Number(chiffres2) : numeroColonne(lettres2), n);
    const borne = (m, v) => (ligne ? `${m[1]}${m[2]}${m[3]}${v}` : `${m[1]}${nomColonne(v)}${m[3]}${m[4]}`);
    return `${prefixe ?? ""}${borne(m1, a)}:${borne(m2, b)}`;
  });
}

// Les formules à plage du classeur : { feuille, ligne, colonne, texte }.
function formulesAPlage(modele) {
  const trouvees = [];
  modele.getWorksheetsProperties().forEach((p, feuille) => {
    for (let colonne = 1; colonne <= COLONNES; colonne++) {
      for (const ligne of modele.getRowsWithData(feuille, colonne)) {
        const texte = modele.getCellContent(feuille, ligne, colonne);
        if (texte.startsWith("=") && texte.includes(":")) trouvees.push({ feuille, nom: p.name, ligne, colonne, texte });
      }
    }
  });
  return trouvees;
}

/**
 * `menusLignesColonnes({ zone, modele, etat, modifie, surGraphique })` : branche les menus sur la grille `zone`.
 * Chaque commande est une opération du moteur (un pas d'annulation), suivie de `modifie()` ; la cellule active suit son contenu à l'insertion,
 * et reste à la même place à la suppression ; le focus revient à la grille.
 * `surGraphique({ feuille, plage, cellules, retourFocus })` (REQ-273) : « Créer un graphique… », dernière commande du menu d'une cellule ; `plage` : la plage choisie ou `null`,
 * `cellules` : `{ cellule(ligne, colonne), lignes, colonnes }` (les valeurs affichées ; les bornes ne sont cherchées que sans plage).
 */
export function menusLignesColonnes({ zone, modele, etat, modifie, surGraphique }) {
  const commandesLigne = (n) => [
    { libelle: "Insérer une ligne au-dessus", surChoix: () => operer("ligne", true, n) },
    { libelle: `Supprimer la ligne ${n}`, surChoix: () => operer("ligne", false, n) },
  ];
  const commandesColonne = (n) => [
    { libelle: "Insérer une colonne à gauche", surChoix: () => operer("colonne", true, n) },
    { libelle: `Supprimer la colonne ${nomColonne(n)}`, surChoix: () => operer("colonne", false, n) },
  ];

  function operer(sorte, insertion, n) {
    const ligne = sorte === "ligne";
    const feuille = etat.feuille;
    // Chaque réduction de plage est un pas du moteur de plus : l'action reste un seul Ctrl+Z (`noterPas`).
    let pas = 1;
    if (!insertion) {
      const supprimee = modele.getWorksheetsProperties()[feuille].name;
      for (const f of formulesAPlage(modele)) {
        const texte = reduireReferences(f.texte, f.nom, supprimee, sorte, n);
        if (texte === f.texte) continue;
        modele.setUserInput(f.feuille, f.ligne, f.colonne, texte);
        pas++;
      }
    }
    if (ligne) (insertion ? modele.insertRows : modele.deleteRows).call(modele, feuille, n, 1);
    else (insertion ? modele.insertColumns : modele.deleteColumns).call(modele, feuille, n, 1);
    noterPas(modele, pas);
    const { active } = etat;
    const decale = insertion && (ligne ? active.ligne : active.colonne) >= n ? 1 : 0;
    const cible = { ligne: active.ligne + (ligne ? decale : 0), colonne: active.colonne + (ligne ? 0 : decale) };
    modifie();
    zone.activer(cible.ligne, cible.colonne);
    zone.focaliser();
  }

  function ouvrir(groupes, position, element) {
    element?.classList.add("ya-classeur-entete-menu");
    menu({ nom: "Lignes et colonnes", groupes, position, zone, surFermeture: () => element?.classList.remove("ya-classeur-entete-menu") });
  }

  // Le navigateur envoie aussi `contextmenu` après la touche Menu ou Maj+F10 : une seule ouverture.
  const parTouche = ouvertureParTouche();
  zone.addEventListener("contextmenu", (e) => {
    if (e.target.classList?.contains("ya-classeur-saisie")) return;
    const colonne = e.target.closest?.(".ya-classeur-entete-colonne");
    const entete = e.target.closest?.(".ya-classeur-entete-ligne");
    const cellule = celluleDe(e.target);
    if (!colonne && !entete && !cellule) return;
    e.preventDefault();
    if (parTouche.ignorer(e)) return;
    const position = { x: e.clientX, y: e.clientY };
    if (colonne) ouvrir([commandesColonne(Number(colonne.getAttribute("aria-colindex")) - 1)], position, colonne);
    else if (entete) ouvrir([commandesLigne(Number(entete.parentElement.getAttribute("aria-rowindex")) - 1)], position, entete);
    else {
      const { plage } = etat;
      const dansPlage = plage && cellule.ligne >= plage.ligne1 && cellule.ligne <= plage.ligne2 && cellule.colonne >= plage.colonne1 && cellule.colonne <= plage.colonne2;
      if (!dansPlage) zone.activer(cellule.ligne, cellule.colonne);
      ouvrirDeLaCellule(position);
    }
  });

  function ouvrirDeLaCellule(position) {
    const graphique = surGraphique ? [[{ libelle: "Créer un graphique…", surChoix: lancerGraphique }]] : [];
    ouvrir([commandesLigne(etat.active.ligne), commandesColonne(etat.active.colonne), ...graphique], position);
  }

  // Plus grandes ligne et colonne qui ont du contenu dans la feuille.
  function bornesRenseignees(feuille) {
    let lignes = 0;
    let colonnes = 0;
    for (let colonne = 1; colonne <= COLONNES; colonne++) {
      for (const ligne of modele.getRowsWithData(feuille, colonne)) {
        lignes = Math.max(lignes, ligne);
        colonnes = colonne;
      }
    }
    return { lignes, colonnes };
  }

  function lancerGraphique() {
    const { feuille, plage } = etat;
    const choisie = plage && (plage.ligne1 !== plage.ligne2 || plage.colonne1 !== plage.colonne2) ? plage : null;
    surGraphique({
      feuille: modele.getWorksheetsProperties()[feuille].name,
      plage: choisie,
      cellules: { cellule: (ligne, colonne) => modele.getFormattedCellValue(feuille, ligne, colonne), ...(choisie ? { lignes: 0, colonnes: 0 } : bornesRenseignees(feuille)) },
      retourFocus: () => zone.focaliser(),
    });
  }

  zone.addEventListener("keydown", (e) => {
    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
    if (e.target.classList?.contains("ya-classeur-saisie") || e.target.closest?.('[role="menu"]')) return;
    e.preventDefault();
    parTouche.marquer();
    const r = (zone.querySelector(".ya-classeur-active") ?? zone).getBoundingClientRect();
    ouvrirDeLaCellule({ x: r.left, y: r.bottom + 4 });
  });
  zone.addEventListener("pointerdown", () => parTouche.reinitialiser());
}
