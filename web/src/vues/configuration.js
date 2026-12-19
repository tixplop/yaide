import { ecrireFichier } from "../api.js";
import { COULEUR, lire, serialiser } from "../reglages-interface.js";
import { bouton } from "../ui/bouton.js";
import { champ } from "../ui/champ.js";
import { amenerDansLaVue, dialogue, groupe } from "../ui/dialogue.js";
import { indication } from "../ui/indication.js";
import { message } from "../ui/message.js";
import { onglets } from "../ui/onglets.js";
import { sectionAgent } from "./configuration-agent.js";
import { sectionCouleurs } from "./configuration-couleurs.js";

const CHEMIN = ".yaide/interface.json";
const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";
const sansPoint = (t) => String(t ?? "erreur").replace(/\.$/, "");
const REPLIS = [
  ["panneau", "Panneau de gauche"],
  ["shells", "Zone des shells"],
  ["agent", "Colonne de l'agent"],
];
const CHOIX = [
  ["Comme la dernière fois", undefined],
  ["Déplié", false],
  ["Replié", true],
];
const FONCTIONS = [
  ["recherche", "Recherche"],
  ["git", "Git"],
  ["shells", "Shells"],
  ["agents", "Agents"],
  ["claude", "Claude"],
];

const SECTIONS = [
  { id: "interface", libelle: "Interface" },
  { id: "couleurs", libelle: "Couleurs markdown" },
  { id: "agent", libelle: "Agent" },
];

/**
 * V-011 : dialogue « Configuration », sections « Interface » (`.yaide/interface.json`, sans écrire de JSON ;
 * n'applique rien à l'interface) « Couleurs markdown » (`.yaide/markdown.json`, appliqué dès l'enregistrement ; `surCouleursEnregistrees` le suit) et « Agent » (`config.json` de l'utilisateur).
 * `couleurParDefaut` (requis) : la couleur calculée du projet (`#rrggbb`), celle de l'icône de l'onglet quand le champ est vide.
 * `surFermeture` est appelé à la fermeture (Fermer, Échap) ; le focus est alors à l'appelant.
 * Rend `{ fermer, element }`.
 */
export function ouvrirConfiguration({ surFermeture = () => {}, surCouleursEnregistrees = () => {}, couleurParDefaut } = {}) {
  let ferme = false;
  let enCours = false;
  let charge = false;
  const replis = {};
  const fonctions = Object.fromEntries(FONCTIONS.map(([c]) => [c, true]));
  let couleur = "";
  let mcpYaide = false;
  let champCouleur = null;
  let premier = null;

  let section = "interface";
  // Sections qui s'enregistrent par `{ panneau, charger, enregistrer }` : `pret` quand leur lecture a réussi.
  const annexes = {
    couleurs: annexe("couleurs", (h) => sectionCouleurs({ ...h, surEnregistre: () => surCouleursEnregistrees() })),
    agent: annexe("agent", sectionAgent),
  };
  const panneaux = { interface: document.createElement("div"), couleurs: annexes.couleurs.section.panneau, agent: annexes.agent.section.panneau };
  const hote = document.createElement("div");
  hote.className = "ya-sections-hote";
  const aide = document.createElement("p");
  aide.id = "configuration-aide-interface";
  aide.className = "ya-groupe-aide";
  aide.textContent = "Dans .yaide/interface.json. Appliquées au prochain chargement de la page.";
  const chargement = indication({ texte: "Chargement…", variante: "chargement" });
  const fermerB = bouton({ libelle: "Fermer" });
  let enregistrerB = bouton({ libelle: "Enregistrer", variante: "principal", desactive: true });
  const zoneAlerte = document.createElement("div");
  const zoneResultat = document.createElement("div");

  function fermer() {
    if (ferme) return;
    ferme = true;
    dlg.fermer({ rendreFocus: false });
    surFermeture();
  }
  fermerB.addEventListener("click", fermer);
  const majFermer = () => {
    fermerB.disabled = enCours || Object.values(annexes).some((a) => a.enCours);
  };

  function annexe(id, creer) {
    const a = { enCours: false, pret: false, message: null, bouton: null, section: null };
    a.section = creer({
      afficherResultat: (m) => {
        a.message = m;
        if (section === id) dlg.definirResultat(m);
      },
      surEnCours: (oui) => {
        a.enCours = oui;
        a.bouton = nouveauBoutonAnnexe(a, oui);
        majActions();
        majFermer();
      },
    });
    a.bouton = nouveauBoutonAnnexe(a, false);
    return a;
  }

  function montrerResultat(texte, variante) {
    const m = message({ texte, variante });
    zoneResultat.replaceChildren(m);
    amenerDansLaVue(m);
  }
  const retirerResultat = () => zoneResultat.replaceChildren();

  // « Couleur de l'onglet » (REQ-250) ; `erreur` : le champ refusé est refait avec son message.
  function nouveauChampCouleur(erreur) {
    const c = champ({
      libelle: "Couleur de l'onglet",
      type: "codeCouleur",
      presentation: "normale",
      courtAccepte: false,
      parDefaut: couleurParDefaut,
      indication: "calculée",
      aide: `Le fond de l'icône de l'onglet, pour reconnaître ce projet. Vide : la couleur calculée, ${couleurParDefaut}.`,
      valeur: couleur,
      erreur,
    });
    c.querySelector("input[type=text]").addEventListener("input", (e) => {
      couleur = e.target.value;
      retirerResultat();
    });
    return c;
  }

  function dessiner(lu) {
    if (lu.illisible) zoneAlerte.replaceChildren(message({ texte: `${CHEMIN} est illisible. « Enregistrer » le remplacera par ces réglages.`, variante: "alerte" }));
    else {
      Object.assign(replis, lu.replis);
      Object.assign(fonctions, lu.fonctions);
      couleur = lu.couleur ?? "";
      mcpYaide = lu.mcpYaide === true;
    }
    champCouleur = nouveauChampCouleur();
    const choix = REPLIS.map(([cle, libelle]) => {
      const valeur = CHOIX.find(([, v]) => v === replis[cle])[0];
      const c = champ({ libelle, type: "liste", options: CHOIX.map((o) => o[0]), valeur });
      const select = c.querySelector("select");
      select.addEventListener("change", () => {
        const v = CHOIX.find(([nom]) => nom === select.value)[1];
        if (v === undefined) delete replis[cle];
        else replis[cle] = v;
        retirerResultat();
      });
      return c;
    });
    const cases = FONCTIONS.map(([cle, libelle]) => {
      const c = champ({ libelle, type: "case", valeur: fonctions[cle] });
      const saisie = c.querySelector("input");
      saisie.addEventListener("change", () => {
        fonctions[cle] = saisie.checked;
        retirerResultat();
      });
      return c;
    });
    const caseMcp = champ({
      libelle: "Brancher Claude et opencode lancés par Yaide",
      type: "case",
      presentation: "normale",
      valeur: mcpYaide,
      aide: "Les sessions Claude et opencode lancées par Yaide reçoivent ses outils. Compte pour les sessions ouvertes ensuite ; pour opencode, après une relance de Yaide.",
    });
    caseMcp.querySelector("input").addEventListener("change", (e) => {
      mcpYaide = e.target.checked;
      retirerResultat();
    });
    premier = choix[0].querySelector("select");
    chargement.replaceWith(
      groupe({ legende: "À l'ouverture de la page", champs: choix }),
      groupe({ legende: "Fonctions", champs: cases, enLigne: true, aide: "Une fonction décochée disparaît de l'interface. Rien n'est effacé." }),
      groupe({ legende: "Onglet du navigateur", champs: [champCouleur] }),
      groupe({ legende: "Serveur MCP de Yaide", champs: [caseMcp] }),
      zoneResultat,
    );
    charge = true;
    enregistrerB.disabled = false;
    if (section === "interface") premier.focus();
  }

  function nouveauBouton(enCoursDeVie) {
    const b = enCoursDeVie
      ? bouton({ libelle: "Enregistrer", libelleEnCours: "Enregistrement…", variante: "principal" })
      : bouton({ libelle: "Enregistrer", variante: "principal" });
    b.addEventListener("click", enregistrer);
    return b;
  }

  function nouveauBoutonAnnexe(a, enCoursDeVie) {
    const b = enCoursDeVie
      ? bouton({ libelle: "Enregistrer", libelleEnCours: "Enregistrement…", variante: "principal" })
      : bouton({ libelle: "Enregistrer", variante: "principal", desactive: !a.pret });
    b.addEventListener("click", async () => {
      if (!a.pret || a.enCours || ferme) return;
      await a.section.enregistrer();
      if (ferme) return;
      // Un refus a mis le focus dans le champ refusé : on n'y touche pas.
      if (document.activeElement === document.body) a.bouton.focus();
    });
    return b;
  }

  async function enregistrer() {
    if (!charge || enCours || ferme) return;
    if (couleur !== "" && !COULEUR.test(couleur)) {
      retirerResultat();
      const refuse = nouveauChampCouleur("Saisissez une couleur au format #rrggbb, ou laissez le champ vide.");
      champCouleur.replaceWith(refuse);
      champCouleur = refuse;
      amenerDansLaVue(refuse);
      enregistrerB.focus();
      return;
    }
    enCours = true;
    const avecFocus = document.activeElement === enregistrerB;
    enregistrerB = nouveauBouton(true);
    majActions();
    majFermer();
    const saisiesCouleur = champCouleur.querySelectorAll("input");
    for (const i of saisiesCouleur) i.disabled = true;
    const r = await ecrireFichier(CHEMIN, serialiser({ replis, fonctions, couleur, mcpYaide }));
    enCours = false;
    if (ferme) return;
    for (const i of saisiesCouleur) i.disabled = false;
    enregistrerB = nouveauBouton(false);
    majActions();
    majFermer();
    if (r.coupure || r.cause) montrerResultat(r.coupure ? TEXTE_COUPURE : `Enregistrement impossible : ${sansPoint(r.message)}.`, "erreur");
    else {
      zoneAlerte.replaceChildren();
      montrerResultat("Préférences enregistrées. Rechargez la page pour les appliquer.", "succes");
    }
    if (avecFocus || document.activeElement === document.body) enregistrerB.focus();
  }
  enregistrerB.addEventListener("click", enregistrer);

  // Les actions de la section affichée.
  function majActions() {
    dlg.element.querySelector(".dialogue-actions").replaceChildren(fermerB, section === "interface" ? enregistrerB : annexes[section].bouton);
  }

  panneaux.interface.append(aide, zoneAlerte, chargement);
  const barre = onglets({
    presentation: "sections",
    nomBarre: "Configuration",
    onglets: SECTIONS,
    actif: section,
    surChoix: (id) => {
      section = id;
      majActions();
      dlg.definirResultat(annexes[section]?.message ?? null);
    },
    panneaux,
  });
  panneaux.interface.setAttribute("aria-describedby", aide.id);
  hote.append(barre);

  const dlg = dialogue({
    titre: "Configuration",
    sections: hote,
    contenu: Object.values(panneaux),
    actions: [fermerB, enregistrerB],
    focusInitial: fermerB,
    position: "reglages",
    surAnnuler: fermer,
  });
  dlg.element.setAttribute("aria-modal", "true");
  dlg.ouvrir();
  barre.choisir(section);
  // Entrée n'enregistre pas.
  dlg.element.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("input, select")) e.preventDefault();
  });

  for (const a of Object.values(annexes)) {
    a.section.charger().then((pret) => {
      if (ferme) return;
      a.pret = pret;
      a.bouton.disabled = !pret;
    });
  }
  lire().then((lu) => {
    if (ferme) return;
    if (lu.coupure || lu.raison !== undefined) {
      chargement.replaceWith(message({ texte: lu.coupure ? TEXTE_COUPURE : `Impossible de lire ${CHEMIN} : ${lu.raison}.`, variante: "erreur" }));
      return;
    }
    dessiner(lu);
  });

  return { fermer, element: dlg.element };
}
