import { MergeView } from "@codemirror/merge";
import { undo, redo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { bouton } from "./bouton.js";
import { extensionsComparaison, themeCourantCode } from "./zone-code.js";

const NOM_BOUTON = "Reprendre ce bloc du commit";

/**
 * Comparaison côte à côte (C-008 `comparaison`, REQ-276, DEC-168) : à gauche le disque (éditable), à droite le commit (lecture seule).
 * `gauche` et `droite` : texte, ou `null` si le fichier manque de ce côté.
 */
export function comparaison({ gauche, droite, langage, titreGauche, titreDroite, nomGauche, nomDroite, surModification, surPosition }) {
  const racine = document.createElement("div");
  racine.className = "ya-comparaison";
  const tetes = document.createElement("div");
  tetes.className = "ya-cmp-tete";
  const creerTete = (titre, texte) => {
    const t = document.createElement("span");
    t.textContent = texte === null ? `${titre} · absent` : titre;
    return t;
  };
  // Trois colonnes, comme la MergeView : partie gauche, bande des boutons, partie droite.
  const bande = document.createElement("span");
  bande.setAttribute("aria-hidden", "true");
  tetes.append(creerTete(titreGauche, gauche), bande, creerTete(titreDroite, droite));

  const a = extensionsComparaison({ langage, nom: nomGauche });
  const b = extensionsComparaison({ langage, nom: nomDroite, lectureSeule: true });
  let enregistre = gauche ?? "";
  let modifie = false;
  const vue = new MergeView({
    a: {
      doc: enregistre,
      extensions: [
        a.extensions,
        EditorView.updateListener.of((u) => {
          if (u.selectionSet || u.docChanged) surPosition?.();
          if (!u.docChanged) return;
          const maintenant = u.state.doc.toString() !== enregistre;
          if (maintenant !== modifie) surModification?.((modifie = maintenant));
        }),
      ],
    },
    b: { doc: droite ?? "", extensions: b.extensions },
    revertControls: "b-to-a",
    renderRevertControl: () => {
      const bt = bouton({ icone: "arrow-left", taille: "ligne", nomAccessible: NOM_BOUTON, positionInfoBulle: "dessus" });
      // Entrée et Espace donnent un clic sans pointeur : MergeView n'écoute que `mousedown`.
      bt.addEventListener("click", (e) => e.detail === 0 && reprendre(bt));
      return bt.enveloppe;
    },
    highlightChanges: true,
    gutter: true,
  });
  racine.append(tetes, vue.dom);

  // Le bloc de droite remplace celui de gauche ; le focus va au bouton du bloc suivant, sinon du précédent,
  // sinon à la partie gauche, au début du texte repris.
  function reprendre(bt) {
    const enveloppe = bt.parentElement;
    const rang = Number(enveloppe.dataset.chunk);
    const debut = vue.chunks[rang].fromA;
    enveloppe.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    // Le bloc repris disparaît : le suivant prend son rang. Un bouton hors de la zone affichée n'existe pas encore :
    // on fait défiler jusqu'à son bloc, puis on le crée par une nouvelle mesure.
    vue.measure();
    const cherche = (i) => {
      if (i < 0 || i >= vue.chunks.length) return null;
      // Les deux parties : MergeView ne dessine un bouton que si son bloc est dans la zone affichée des deux.
      vue.a.dispatch({ effects: EditorView.scrollIntoView(vue.chunks[i].fromA, { y: "nearest" }) });
      vue.b.dispatch({ effects: EditorView.scrollIntoView(vue.chunks[i].fromB, { y: "nearest" }) });
      vue.measure();
      return vue.revertDOM.querySelector(`[data-chunk="${i}"] button`);
    };
    const cible = cherche(rang) ?? cherche(rang - 1);
    if (cible) cible.focus();
    else {
      vue.a.dispatch({ selection: { anchor: Math.min(debut, vue.a.state.doc.length) } });
      vue.a.focus();
    }
  }
  // Ctrl+Z et Ctrl+Maj+Z agissent sur la partie gauche aussi quand le focus est sur un bouton.
  vue.revertDOM.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "z") return;
    e.preventDefault();
    (e.shiftKey ? redo : undo)(vue.a);
    vue.a.focus();
  });

  const suivreTheme = () => {
    vue.a.dispatch({ effects: a.theme.reconfigure(themeCourantCode()) });
    vue.b.dispatch({ effects: b.theme.reconfigure(themeCourantCode()) });
  };
  document.addEventListener("yaide-theme", suivreTheme);

  racine.vue = vue;
  racine.texte = () => vue.a.state.doc.toString();
  racine.marquerEnregistre = () => {
    enregistre = racine.texte();
    if (modifie) surModification?.((modifie = false));
  };
  racine.detruire = () => {
    document.removeEventListener("yaide-theme", suivreTheme);
    vue.destroy();
  };
  return racine;
}
