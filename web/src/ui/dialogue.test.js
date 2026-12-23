import { readFileSync } from "node:fs";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { bouton } from "./bouton.js";
import { amenerDansLaVue, contenuApropos, dialogue, dialogueChoix, dialogueChoixListe, groupe, ligneAdresse, listeElements, questionSuppression, zoneVersions } from "./dialogue.js";
import { champ } from "./champ.js";
import { message } from "./message.js";
import { indication } from "./indication.js";
import { liste } from "./liste.js";
import { rapports } from "./aide-contraste.js";

const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
const regle = (sel) => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) if (m[1].split(",").map((s) => s.trim()).includes(sel)) return m[2].replace(/\s+/g, " ");
  throw new Error(`règle absente : ${sel}`);
};

// jsdom n'implémente pas <dialog> modal : on simule ouverture et fermeture.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
    this.dataset.modal = "oui";
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

function monter(opts = {}) {
  const declencheur = bouton({ libelle: "Ouvrir" });
  document.body.append(declencheur);
  declencheur.focus();
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Supprimer", variante: "danger" });
  const surAnnuler = vi.fn();
  const d = dialogue({ titre: "Supprimer le shell", contenu: ["Supprimer le shell 2 ?"], actions: [annuler, ok], focusInitial: annuler, surAnnuler, ...opts });
  return { d, declencheur, annuler, ok, surAnnuler };
}

test("REQ028_AC10_ouvre_en_modal_avec_titre_nomme_et_focus_initial", () => {
  const { d, annuler } = monter();
  d.ouvrir();
  const el = d.element;
  expect(el.tagName).toBe("DIALOG");
  expect(el.dataset.modal).toBe("oui");
  expect(el.isConnected).toBe(true);
  const h = el.querySelector("h2");
  expect(h.textContent).toBe("Supprimer le shell");
  expect(el.getAttribute("aria-labelledby")).toBe(h.id);
  expect(el.textContent).toContain("Supprimer le shell 2 ?");
  expect(document.activeElement).toBe(annuler);
});

test("REQ028_AC10_actions_alignees_dans_l_ordre", () => {
  const { d, annuler, ok } = monter();
  const pied = d.element.querySelector(".dialogue-actions");
  expect([...pied.children]).toEqual([annuler, ok]);
});

test("REQ028_AC10_le_focus_revient_a_l_element_d_origine", () => {
  const { d, declencheur, annuler } = monter();
  d.ouvrir();
  expect(document.activeElement).toBe(annuler);
  d.fermer();
  expect(d.element.hasAttribute("open")).toBe(false);
  expect(document.activeElement).toBe(declencheur);
  expect(d.element.isConnected).toBe(false);
});

test("REQ028_AC10_fermer_sans_rendre_le_focus_quand_l_action_ouvre_un_fichier", () => {
  const { d, declencheur, annuler } = monter();
  d.ouvrir();
  d.fermer({ rendreFocus: false });
  expect(document.activeElement).not.toBe(declencheur);
  expect(annuler.isConnected).toBe(false);
});

test("REQ028_AC10_echap_appelle_sur_annuler_sans_fermer", () => {
  const { d, surAnnuler } = monter();
  d.ouvrir();
  const ev = new Event("cancel", { cancelable: true });
  d.element.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  expect(d.element.hasAttribute("open")).toBe(true);
});

test("REQ028_AC10_en_cours_desactive_les_actions", () => {
  const { d, annuler, ok } = monter();
  d.enCours(true);
  expect(annuler.disabled && ok.disabled).toBe(true);
  d.enCours(false);
  expect(annuler.disabled || ok.disabled).toBe(false);
});

test("REQ028_AC10_position_palette_sans_titre_visible_nom_par_aria_label", () => {
  const { d } = monter({ titre: "Ouvrir un fichier", position: "palette" });
  const el = d.element;
  expect(el.classList.contains("ya-palette")).toBe(true);
  expect(el.getAttribute("aria-label")).toBe("Ouvrir un fichier");
  expect(el.querySelector("h2")).toBeNull();
  expect(el.hasAttribute("aria-labelledby")).toBe(false);
});

test("REQ028_AC10_dialogue_erreurs", () => {
  const f = bouton({ libelle: "ok" });
  expect(() => dialogue({ contenu: [], focusInitial: f, surAnnuler() {} })).toThrow(/titre/);
  expect(() => dialogue({ titre: "t", contenu: [], surAnnuler() {} })).toThrow(/focusInitial/);
  expect(() => dialogue({ titre: "t", contenu: [], focusInitial: f })).toThrow(/surAnnuler/);
  expect(() => dialogue({ titre: "t", contenu: [], focusInitial: f, surAnnuler() {}, position: "bas" })).toThrow(/position/);
  expect(() => dialogue({ titre: "t", contenu: [], focusInitial: f, surAnnuler() {}, position: "haut" })).toThrow(/position/);
});

test("REQ036_AC1_style_dialogue_centre_tokens", () => {
  expect(regle(".dialogue")).toContain("background: var(--bg-300)");
  expect(regle(".dialogue")).toContain("border-radius: var(--radius-lg)");
  expect(regle(".dialogue")).toContain("box-shadow: var(--shadow-popover)");
  expect(regle(".dialogue")).toContain("width: var(--largeur-dialogue)");
  expect(regle(".dialogue")).toContain("margin: 18vh auto 0");
  expect(regle(".dialogue")).toContain("padding: var(--space-4)");
  expect(regle(".dialogue::backdrop")).toContain("background: var(--voile)");
  expect(regle(".ya-dialog-title")).toContain("font-size: 14px");
  expect(regle(".ya-dialog-title")).toContain("line-height: 20px");
  expect(regle(".ya-dialog-title")).toContain("font-weight: var(--graisse-forte)");
  expect(regle(".dialogue-actions")).toContain("justify-content: flex-end");
  const { d } = monter();
  expect(d.element.querySelector("h2").classList.contains("ya-dialog-title")).toBe(true);
});

test("REQ028_AC3_dialogue_actions_a_droite_et_plus_de_position_haut", () => {
  expect(css).not.toMatch(/dialogue-haut|largeur-ouverture/);
  expect(regle(".dialogue-actions")).toContain("justify-content: flex-end");
});

test("C007_palette_sous_la_barre_de_titre_sans_titre_visible_voile_transparent", () => {
  const { d } = monter({ titre: "Ouvrir un fichier", position: "palette" });
  const el = d.element;
  expect(el.classList.contains("ya-palette")).toBe(true);
  expect(el.getAttribute("aria-label")).toBe("Ouvrir un fichier");
  expect(el.querySelector("h2")).toBeNull();
  expect(regle(".ya-palette")).toContain("width: var(--largeur-palette)");
  expect(regle(".ya-palette")).toContain("margin: calc(var(--size-titlebar) + 4px) auto 0");
  expect(regle(".ya-palette")).toContain("padding: 6px");
  expect(regle(".ya-palette")).toContain("border-radius: var(--radius-md)");
  expect(regle(".ya-palette::backdrop")).toContain("background: transparent");
  expect(regle(".ya-palette .liste-ligne")).toContain("height: 24px");
  expect(regle(".ya-palette .liste-ligne")).toContain("border-radius: var(--radius-xs)");
  expect(regle(".ya-palette .liste-trouve")).toContain("color: var(--accent-fg)");
  expect(regle(".ya-palette .liste-trouve")).toContain("font-weight: var(--graisse-forte)");
});

test("REQ054_reglages_contenu_defile_actions_visibles", () => {
  const { d } = monter({ position: "reglages", titre: "Providers LLM" });
  d.ouvrir();
  const el = d.element;
  expect(el.className).toContain("ya-reglages");
  const h = el.querySelector("h2");
  expect(h.textContent).toBe("Providers LLM");
  expect(el.getAttribute("aria-labelledby")).toBe(h.id);
  // Titre, contenu, actions : trois enfants directs, dans cet ordre.
  expect([...el.children].map((e) => e.className.split(" ")[0])).toEqual(["dialogue-titre", "dialogue-contenu", "dialogue-actions"]);
  const r = regle(".ya-reglages");
  expect(r).toContain("width: var(--largeur-palette)");
  expect(r).toContain("max-height: calc(100vh - 2 * var(--space-4))");
  expect(r).toContain("display: flex");
  expect(r).toContain("flex-direction: column");
  expect(r).toContain("margin: auto");
  expect(regle(".ya-reglages .dialogue-contenu")).toContain("overflow-y: auto");
  expect(regle(".ya-reglages .dialogue-contenu")).toContain("gap: 12px");
  expect(regle(".ya-reglages .dialogue-actions")).toContain("flex: none");
  expect(regle(".ya-reglages::backdrop")).toContain("background: var(--voile)");
  expect(() => monter({ position: "autre" })).toThrow(/position/);
});

test("REQ053_AC9_echap_ne_ferme_que_la_confirmation", () => {
  const reglages = monter({ position: "reglages", titre: "Providers LLM" });
  reglages.d.ouvrir();
  const confirmation = monter({ titre: "Supprimer le provider" });
  confirmation.d.ouvrir();
  // Le navigateur envoie `cancel` au seul dialogue modal du dessus.
  confirmation.d.element.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(confirmation.surAnnuler).toHaveBeenCalledTimes(1);
  expect(reglages.surAnnuler).not.toHaveBeenCalled();
  confirmation.d.fermer();
  expect(reglages.d.element.isConnected).toBe(true);
  expect(reglages.d.element.hasAttribute("open")).toBe(true);
});

test("REQ071_groupe_fieldset_legende_et_aide_reliee", () => {
  const a = bouton({ libelle: "A" });
  const g = groupe({ legende: "Fonctions", champs: [a], aide: "Aide du groupe", enLigne: true });
  expect(g.tagName).toBe("FIELDSET");
  expect(g.querySelector("legend").textContent).toBe("Fonctions");
  expect(g.contains(a)).toBe(true);
  const aide = g.querySelector(`#${g.getAttribute("aria-describedby")}`);
  expect(aide.textContent).toBe("Aide du groupe");
  expect(g.classList.contains("ya-groupe-ligne")).toBe(true);
  expect(groupe({ legende: "X", champs: [] }).hasAttribute("aria-describedby")).toBe(false);
});

test("REQ071_aide_du_dialogue_reliee_par_aria_describedby", () => {
  const aide = document.createElement("p");
  aide.textContent = "Aide";
  const { d } = monter({ aide });
  expect(d.element.getAttribute("aria-describedby")).toBe(aide.id);
  expect(d.element.contains(aide)).toBe(true);
  expect(monter().d.element.hasAttribute("aria-describedby")).toBe(false);
});

test("REQ071_message_amene_dans_la_vue_sans_bouger_le_focus", () => {
  const { d, annuler } = monter();
  d.ouvrir();
  const m = document.createElement("div");
  const faux = vi.fn();
  m.scrollIntoView = faux;
  d.element.append(m);
  amenerDansLaVue(m);
  expect(faux).toHaveBeenCalledWith({ block: "nearest" });
  expect(document.activeElement).toBe(annuler);
});

test("REQ088_AC13_palette_sans_champ_focus_sur_la_liste_puis_remplacement_et_clic_dehors", () => {
  const liste = document.createElement("div");
  liste.tabIndex = 0;
  const surAnnuler = vi.fn();
  const d = dialogue({ titre: "Sessions opencode", position: "palette", sansChamp: true, contenu: [liste], focusInitial: liste, surAnnuler });
  expect(d.element.className).toContain("ya-palette-sans-champ");
  d.ouvrir();
  expect(document.activeElement).toBe(liste);
  expect(regle(".ya-palette-sans-champ .liste")).toContain("max-height: 288px");
  d.fermer();

  // Sans liste (chargement, vide, erreur) : le focus est sur le dialogue, puis passe à la liste.
  const attente = document.createElement("p");
  attente.textContent = "Chargement…";
  const d2 = dialogue({ titre: "Sessions opencode", position: "palette", sansChamp: true, contenu: [attente], surAnnuler });
  expect(d2.element.getAttribute("tabindex")).toBe("-1");
  d2.ouvrir();
  expect(document.activeElement).toBe(d2.element);
  const arrivee = document.createElement("div");
  arrivee.tabIndex = 0;
  d2.remplacer([arrivee], arrivee);
  expect(d2.element.querySelector("p")).toBeNull();
  expect(document.activeElement).toBe(arrivee);
  // Une erreur ou un vide qui remplace : le focus revient sur le dialogue.
  const erreur = document.createElement("p");
  d2.remplacer([erreur]);
  expect(d2.element.contains(erreur)).toBe(true);
  expect(document.activeElement).toBe(d2.element);
  d2.remplacer([arrivee], arrivee);

  // Clic hors du dialogue = Échap ; clic dedans : rien.
  d2.element.getBoundingClientRect = () => ({ left: 100, right: 700, top: 40, bottom: 300 });
  d2.element.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 100 }));
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  d2.element.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 105, clientY: 100 }));
  arrivee.click();
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  d2.fermer();
});

test("REQ088_AC13_sans_champ_reserve_a_la_palette_et_focus_initial_requis_ailleurs", () => {
  expect(() => dialogue({ titre: "x", sansChamp: true, surAnnuler: () => {} })).toThrow(/palette/);
  expect(() => dialogue({ titre: "x", surAnnuler: () => {} })).toThrow(/focusInitial/);
});

test("REQ096_C007_liste_et_fiche_aide_reliee_resultat_hors_du_defilement_et_grille", async () => {
  const { champ } = await import("./champ.js");
  const { fiche } = await import("./dialogue.js");
  const aide = Object.assign(document.createElement("p"), { textContent: "Aide du dialogue." });
  const fermer = bouton({ libelle: "Fermer" });
  const d = dialogue({ titre: "Serveurs MCP", position: "reglages", aide, contenu: [Object.assign(document.createElement("ul"), { textContent: "liste" })], actions: [fermer], focusInitial: fermer, surAnnuler: vi.fn() });
  d.ouvrir();
  const el = d.element;
  expect(el.getAttribute("aria-describedby")).toBe(aide.id);
  expect(el.querySelector(".dialogue-contenu").textContent).toBe("liste");
  // Le résultat est un frère de la partie qui défile, avant les actions.
  const message = Object.assign(document.createElement("div"), { textContent: "Serveur docs enregistré." });
  message.scrollIntoView = vi.fn();
  const avant = document.activeElement;
  d.definirResultat(message);
  expect(document.activeElement).toBe(avant);
  const resultat = el.querySelector(".dialogue-resultat");
  expect(resultat.hidden).toBe(false);
  expect(resultat.contains(message)).toBe(true);
  expect(el.querySelector(".dialogue-contenu").contains(resultat)).toBe(false);
  expect(resultat.nextElementSibling).toBe(el.querySelector(".dialogue-actions"));
  expect(message.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  d.definirResultat(null);
  expect(resultat.hidden).toBe(true);
  // La fiche remplace la liste ; le titre du dialogue ne change pas ; le focus va au champ demandé.
  const nom = champ({ libelle: "Nom" });
  const commande = champ({ libelle: "Commande" });
  const args = champ({ libelle: "Arguments", type: "multiligne", sansRetour: true });
  const info = Object.assign(document.createElement("div"), { textContent: "info" });
  const f = fiche({ titre: "Nouveau serveur", message: info, champs: [nom, commande, args] });
  d.remplacer([f], nom.querySelector("input"));
  expect(el.querySelector("h2.dialogue-titre").textContent).toBe("Serveurs MCP");
  expect(f.querySelector("h2").textContent).toBe("Nouveau serveur");
  expect(document.activeElement).toBe(nom.querySelector("input"));
  expect(args.classList.contains("ya-fiche-large")).toBe(true);
  expect(nom.classList.contains("ya-fiche-large")).toBe(false);
  expect(regle(".ya-fiche-champs")).toContain("grid-template-columns: 1fr 2fr");
  expect(regle(".ya-fiche-champs")).toContain("gap: 12px");
  expect(regle(".ya-fiche-large")).toContain("grid-column: 1 / -1");
  expect(regle(".ya-reglages .dialogue-contenu")).toContain("overflow-y: auto");
  expect(regle(".ya-reglages .dialogue-resultat")).toContain("flex: none");
});

test("REQ096_AC18_definir_aide_apres_coup_sous_le_titre_reliee_au_dialogue", () => {
  const f = document.createElement("button");
  const d = dialogue({ titre: "T", contenu: [], actions: [f], focusInitial: f, surAnnuler: () => {} });
  d.ouvrir();
  expect(d.element.hasAttribute("aria-describedby")).toBe(false);
  const a = document.createElement("p");
  a.textContent = "Première";
  d.definirAide(a);
  const b = document.createElement("p");
  b.textContent = "Seconde";
  d.definirAide(b);
  expect(d.element.querySelectorAll(".ya-aide-dialogue").length).toBe(1);
  expect(d.element.children[1]).toBe(b);
  expect(document.getElementById(d.element.getAttribute("aria-describedby")).textContent).toBe("Seconde");
});

test("REQ103_AC9_reglages_avec_sections_barre_sous_le_titre_hauteur_fixe_par_token", () => {
  const barre = document.createElement("div");
  barre.className = "ya-sections";
  const bouton1 = bouton({ libelle: "Fermer" });
  const d = dialogue({ titre: "Base de connaissance", position: "reglages", sections: barre, contenu: [], actions: [bouton1], focusInitial: bouton1, surAnnuler() {} });
  expect([...d.element.children].map((c) => c.className.split(" ")[0])).toEqual(["dialogue-titre", "ya-sections", "dialogue-contenu", "dialogue-actions"]);
  expect(d.element.classList.contains("ya-reglages-sections")).toBe(true);
  const h = regle(".ya-reglages-sections");
  expect(h).toContain("height: min(var(--hauteur-dialogue-sections), calc(100vh - 2 * var(--space-4)))");
  expect(regle(".ya-reglages-sections")).toContain("padding: 0");
  expect(regle(".ya-reglages-sections .dialogue-titre")).toContain("margin: var(--space-4) var(--space-4) var(--space-2)");
  expect(regle(".ya-reglages-sections .dialogue-actions")).toContain("padding: 0 var(--space-4) var(--space-4)");
  const c = regle(".ya-reglages-sections .dialogue-contenu");
  expect(c).toContain("padding: var(--space-3) var(--space-4) 0");
  expect(() => dialogue({ titre: "T", position: "centre", sections: barre, focusInitial: bouton1, surAnnuler() {} })).toThrow(/sections/);
  const tokens = readFileSync("web/src/ui/tokens.css", "utf8");
  expect(tokens).toMatch(/--hauteur-dialogue-sections:\s*560px;/);
});

// C-007 `centre` « Choix sans bouton principal » (REQ-149).
const lignesChoix = [{ id: "a", libelle: "Alpha", icone: "symbole-database" }, { id: "b", libelle: "Beta", icone: "symbole-pipe" }, { id: "c", libelle: "Gamma", icone: "symbole-person" }];
function monterChoix(selection) {
  const declencheur = bouton({ libelle: "Symboles" });
  document.body.append(declencheur);
  declencheur.focus();
  const surChoix = vi.fn();
  const d = dialogueChoix({ titre: "Symboles", aide: "Choisissez un symbole.", nom: "Symboles disponibles", lignes: lignesChoix, selection, surChoix });
  d.ouvrir();
  return { d, declencheur, surChoix, el: d.element };
}

test("REQ149_AC8_dialogue_choix_modal_nomme_aide_decrite_grille_et_fermer_seul", () => {
  const { el, d } = monterChoix();
  expect(el.dataset.modal).toBe("oui");
  expect(el.getAttribute("aria-labelledby")).toBe(el.querySelector("h2").id);
  expect(el.querySelector("h2").textContent).toBe("Symboles");
  const aide = document.getElementById(el.getAttribute("aria-describedby"));
  expect(aide.textContent).toBe("Choisissez un symbole.");
  expect(el.querySelector('[role="listbox"]').getAttribute("aria-label")).toBe("Symboles disponibles");
  expect([...el.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Fermer"]);
  const ordre = [...el.children].map((c) => c.className.split(" ")[0]);
  expect(ordre).toEqual(["dialogue-titre", "ya-aide-choix", "dialogue-contenu", "dialogue-actions"]);
  d.fermer();
});

test("REQ149_AC8_dialogue_choix_focus_initial_case_courante_sinon_premiere", () => {
  const a = monterChoix("b");
  expect(document.activeElement).toBe(a.el.querySelectorAll('[role="option"]')[1]);
  a.d.fermer();
  const b = monterChoix();
  expect(document.activeElement).toBe(b.el.querySelectorAll('[role="option"]')[0]);
  b.d.fermer();
});

test("REQ149_AC8_dialogue_choix_choisir_ferme_rend_le_choix_et_le_focus", () => {
  const { el, declencheur, surChoix } = monterChoix();
  el.querySelectorAll('[role="option"]')[2].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(surChoix.mock.calls).toEqual([["c"]]);
  expect(el.isConnected).toBe(false);
  expect(document.activeElement).toBe(declencheur);
});

test("REQ149_AC8_dialogue_choix_fermer_echap_et_voile_ne_rendent_rien_et_rendent_le_focus", () => {
  for (const fermeture of [
    (el) => [...el.querySelectorAll("button")].find((b) => b.textContent === "Fermer").click(),
    (el) => el.dispatchEvent(new Event("cancel", { cancelable: true })),
    (el) => {
      el.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 500 });
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
    },
  ]) {
    const { el, declencheur, surChoix } = monterChoix("a");
    fermeture(el);
    expect(surChoix).not.toHaveBeenCalled();
    expect(el.isConnected).toBe(false);
    expect(document.activeElement).toBe(declencheur);
  }
  // Un clic dans le cadre ne ferme pas.
  const { el, d } = monterChoix();
  el.getBoundingClientRect = () => ({ left: 0, right: 500, top: 0, bottom: 500 });
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
  expect(el.isConnected).toBe(true);
  d.fermer();
});

test("REQ149_AC8_dialogue_choix_hauteur_et_defilement_de_la_grille_sous_490_px", () => {
  expect(regle(".ya-choix")).toContain("max-height: calc(100vh - 2 * var(--space-4))");
  expect(regle(".ya-choix")).toContain("max(var(--space-4), min(18vh, calc(100vh - 474px)))");
  expect(regle(".ya-choix[open]")).toContain("display: flex");
  expect(regle(".ya-choix .dialogue-contenu")).toContain("min-height: 0");
  expect(regle(".ya-grille-choix")).toContain("overflow-y: auto");
  expect(regle(".ya-choix .dialogue-titre")).toContain("margin-bottom: var(--space-1)");
  expect(regle(".ya-choix .ya-aide-choix")).toContain("margin: 0 0 var(--space-3)");
  expect(regle(".ya-choix .dialogue-actions")).toContain("margin-top: var(--space-4)");
});

test("REQ149_AC8_contrastes_du_dialogue_des_choix_dans_les_deux_themes", () => {
  const tokens = readFileSync("web/src/ui/tokens.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
  const jetons = (theme) => {
    const t = {};
    for (const m of tokens.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!m[1].split(",").map((s) => s.trim()).some((s) => s === ":root" || s === `[data-theme="${theme}"]`)) continue;
      for (const x of m[2].matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) t[x[1]] = x[2].trim();
    }
    return t;
  };
  const rgb = (v) => (v.startsWith("#") ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : v.match(/[\d.]+/g).slice(0, 3).map(Number));
  const lum = ([r, g, b]) => {
    const [x, y, z] = [r, g, b].map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const rapport = (a, b) => {
    const [p, q] = [lum(a), lum(b)].sort((m, n) => n - m);
    return (p + 0.05) / (q + 0.05);
  };
  for (const theme of ["dark", "light"]) {
    const t = jetons(theme);
    const fond = rgb(t["--bg-300"]);
    for (const j of ["--ink", "--ink-muted"]) expect(rapport(rgb(t[j]), fond), `${j} (${theme})`).toBeGreaterThanOrEqual(4.5);
    const a = Number(t["--accent-soft"].match(/[\d.]+/g)[3]);
    const soft = rgb(t["--accent-soft"]).map((c, i) => c * a + fond[i] * (1 - a));
    expect(rapport(rgb(t["--accent-fg"]), soft), `accent-fg sur accent-soft (${theme})`).toBeGreaterThanOrEqual(4.5);
    expect(rapport(rgb(t["--ink"]), soft), `ink sur accent-soft (${theme})`).toBeGreaterThanOrEqual(4.5);
  }
});

// C-007 `milieu` (fin de session, REQ-162).
function monterMilieu(opts = {}) {
  const champ = document.createElement("input");
  document.body.append(champ);
  const fermer = bouton({ libelle: "Fermer", variante: "secondaire" });
  const surAnnuler = vi.fn();
  const d = dialogue({ titre: "Vous êtes déconnecté.", position: "milieu", actions: [fermer], focusInitial: fermer, focusFermeture: champ, surAnnuler, ...opts });
  return { d, fermer, champ, surAnnuler };
}

test("REQ162_AC9_milieu_role_modal_nom_par_le_titre_et_aide_reliee", () => {
  const aide = Object.assign(document.createElement("p"), { textContent: "Relancez Yaide, puis reconnectez-vous ici." });
  const { d } = monterMilieu({ titre: "Yaide est arrêté. Vous êtes déconnecté.", aide });
  d.ouvrir();
  const el = d.element;
  expect(el.tagName).toBe("DIALOG");
  expect(el.dataset.modal).toBe("oui");
  expect(el.classList.contains("ya-milieu")).toBe(true);
  const h = el.querySelector("h2");
  expect(h.textContent).toBe("Yaide est arrêté. Vous êtes déconnecté.");
  expect(el.getAttribute("aria-labelledby")).toBe(h.id);
  expect(el.getAttribute("aria-describedby")).toBe(aide.id);
  expect(el.contains(aide)).toBe(true);
  // Sans aide : pas de aria-describedby.
  const sans = monterMilieu().d;
  expect(sans.element.hasAttribute("aria-describedby")).toBe(false);
  expect(sans.element.querySelectorAll("button").length).toBe(1);
});

test("REQ162_AC9_milieu_focus_sur_fermer_avec_contour_des_l_ouverture", () => {
  const { d, fermer } = monterMilieu();
  d.ouvrir();
  expect(document.activeElement).toBe(fermer);
  expect(fermer.classList.contains("ya-focus-garde")).toBe(true);
  // Le contour est dessiné pour le bouton secondaire dont Yaide pose le focus.
  expect(regle(".ya-btn.ya-focus-garde")).toContain("outline: 2px solid var(--accent-fg)");
});

test("REQ162_AC9_milieu_entree_et_echap_ferment_tab_reste_dedans_le_voile_ne_fait_rien", () => {
  const { d, fermer, surAnnuler } = monterMilieu();
  d.ouvrir();
  // Tab et Maj+Tab : le focus reste sur la seule action.
  for (const shiftKey of [false, true]) {
    const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    fermer.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(fermer);
  }
  expect(surAnnuler).not.toHaveBeenCalled();
  // Clic sur le voile (sur le dialogue, hors de son cadre) : rien.
  d.element.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: -5, clientY: -5 }));
  expect(surAnnuler).not.toHaveBeenCalled();
  // Entrée ferme.
  const entree = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  fermer.dispatchEvent(entree);
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  // Échap ferme.
  const ev = new Event("cancel", { cancelable: true });
  d.element.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  expect(surAnnuler).toHaveBeenCalledTimes(2);
});

test("REQ162_AC9_milieu_a_la_fermeture_le_focus_va_au_champ_de_la_vue", () => {
  const { d, champ } = monterMilieu();
  const autre = bouton({ libelle: "Autre" });
  document.body.append(autre);
  autre.focus();
  d.ouvrir();
  d.fermer();
  expect(d.element.isConnected).toBe(false);
  expect(document.activeElement).toBe(champ);
});

test("REQ162_AC9_milieu_centre_sur_les_deux_axes_et_style_du_design_system", () => {
  expect(regle(".ya-milieu")).toContain("margin: auto");
  expect(regle(".ya-milieu")).toContain("max-width: calc(100% - 2 * var(--space-4))");
  expect(regle(".ya-aide-dialogue")).toContain("color: var(--ink-muted)");
  expect(regle(".ya-aide-dialogue")).toContain("font: var(--texte-petit) var(--font-sans)");
  expect(regle(".ya-milieu .dialogue-actions")).toContain("margin-top: var(--space-4)");
});

test("REQ162_AC9_milieu_refuse_focus_fermeture_hors_milieu", () => {
  const f = bouton({ libelle: "ok" });
  expect(() => dialogue({ titre: "t", focusInitial: f, focusFermeture: f, surAnnuler() {} })).toThrow(/focusFermeture/);
});

function panneauMcp() {
  const surCopie = vi.fn();
  const aide = Object.assign(document.createElement("p"), { textContent: "Claude Code, opencode et les autres harnais agissent sur ce projet par ce serveur, avec les outils des agents. L'accès demande un jeton, gardé dans un fichier que vous seul pouvez lire : les deux textes ci-dessous vont l'y chercher." });
  const cmd = `claude mcp add --transport http yaide http://127.0.0.1:9443/mcp --header "Authorization: Bearer $(cat '/home/marie/.config/yaide/mcp-jeton')"`;
  const c1 = champ({ libelle: "Commande pour Claude Code", type: "copie", valeur: cmd, aide: "À lancer dans un terminal, dans le dossier du projet. Si yaide y est déjà réglé, lancez d'abord : claude mcp remove yaide", nomCopier: "Copier la commande pour Claude Code", surCopie: () => surCopie(1) });
  const c2 = champ({ libelle: "Configuration pour opencode", type: "copie", valeur: "{}", aide: "À ajouter au fichier opencode.json du projet.", nomCopier: "Copier la configuration pour opencode", surCopie: () => surCopie(2) });
  const fermer = bouton({ libelle: "Fermer" });
  const d = dialogue({ titre: "Serveur MCP de Yaide", position: "reglages", aide, contenu: [ligneAdresse({ libelle: "Adresse", valeur: "http://127.0.0.1:9443/mcp" }), c1, c2], actions: [fermer], focusInitial: c1.querySelector("button"), surAnnuler: vi.fn() });
  return { d, c1, c2, fermer, aide, surCopie };
}

test("REQ189_AC11_composition_textes_a_copier_ordre_aide_adresse_groupes_et_une_seule_action", () => {
  const { d, aide, fermer } = panneauMcp();
  d.ouvrir();
  const el = d.element;
  expect(el.getAttribute("aria-describedby")).toBe(aide.id);
  expect(el.firstElementChild.nextElementSibling).toBe(aide);
  const corps = el.querySelector(".dialogue-contenu");
  const [adresse, g1, g2] = corps.children;
  expect(adresse.className).toBe("ya-adresse");
  expect(adresse.children[0].textContent).toBe("Adresse");
  expect(adresse.children[1].textContent).toBe("http://127.0.0.1:9443/mcp");
  expect(g1.getAttribute("role")).toBe("group");
  expect(g2.getAttribute("role")).toBe("group");
  expect([...el.querySelectorAll('[role="group"]')].map((g) => document.getElementById(g.getAttribute("aria-labelledby")).textContent)).toEqual(["Commande pour Claude Code", "Configuration pour opencode"]);
  expect(g1.querySelector("pre").textContent).toBe(`claude mcp add --transport http yaide http://127.0.0.1:9443/mcp --header "Authorization: Bearer $(cat '/home/marie/.config/yaide/mcp-jeton')"`);
  expect([...el.querySelectorAll(".dialogue-actions button")]).toEqual([fermer]);
  expect(el.textContent).not.toMatch(/[0-9a-f]{64}/);
  expect(regle(".ya-adresse")).toContain("gap: var(--space-2)");
  expect(regle(".ya-adresse-valeur")).toContain("font: 12px/18px var(--font-mono)");
  expect(regle(".ya-reglages .dialogue-contenu")).toContain("gap: 12px");
  d.fermer();
});

test("REQ189_AC12_focus_initial_sur_copier_puis_ordre_de_tab_copier_copier_fermer_sans_pre", () => {
  const { d, c1, c2, fermer } = panneauMcp();
  d.ouvrir();
  expect(document.activeElement).toBe(c1.querySelector("button"));
  expect(document.activeElement.getAttribute("aria-label")).toBe("Copier la commande pour Claude Code");
  // Ordre de Tab : les seuls éléments focalisables du dialogue (le <pre> n'a pas de tabindex) ; <dialog> modal enferme le focus.
  const tabulables = [...d.element.querySelectorAll("button, [href], input, select, textarea, [tabindex]")].filter((e) => !e.disabled && e.getAttribute("tabindex") !== "-1");
  expect(tabulables).toEqual([c1.querySelector("button"), c2.querySelector("button"), fermer]);
  expect(d.element.dataset.modal).toBe("oui");
  d.fermer();
});

test("REQ213_AC7_AC8_action_destructive_a_gauche_puis_annuler_et_principal", () => {
  const supprimer = bouton({ libelle: "Supprimer la carte", variante: "danger" });
  const annuler = bouton({ libelle: "Annuler" });
  const valider = bouton({ libelle: "Valider", variante: "principal" });
  const d = dialogue({ titre: "Modifier la carte", actions: [supprimer, annuler, valider], focusInitial: annuler, surAnnuler: vi.fn() });
  const pied = d.element.querySelector(".dialogue-actions");
  expect([...pied.children].map((b) => b.textContent)).toEqual(["Supprimer la carte", "Annuler", "Valider"]);
  expect(supprimer.type).toBe("button");
  expect(supprimer.classList.contains("ya-btn-danger")).toBe(true);
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  expect(css).toMatch(/\.dialogue-actions > \.ya-btn-danger:first-child\s*{[^}]*margin-right:\s*auto/);
});

// C-007 « Liste filtrée » (REQ-234) et « Renommer » (REQ-230).
test("REQ234_AC9_liste_filtree_meme_hauteur_avec_21_lignes_une_ligne_ou_le_vide", () => {
  const mesure = (contenu) => {
    const fermer = bouton({ libelle: "Fermer", variante: "secondaire" });
    const d = dialogue({ titre: "Raccourcis clavier", position: "reglages", listeFiltree: true, contenu, actions: [fermer], focusInitial: fermer, surAnnuler() {} });
    return d.element;
  };
  const objets = (n) => liste({ variante: "objets", nom: "Commandes", lignes: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, libelle: `Commande ${i}`, raccourci: "F2", defaut: "F2" })) });
  const trois = [mesure([objets(21)]), mesure([objets(1)]), mesure([indication({ texte: "Aucune commande trouvée.", centre: true })])];
  for (const el of trois) {
    expect(el.classList.contains("ya-reglages-liste")).toBe(true);
    expect(el.classList.contains("ya-reglages")).toBe(true);
  }
  // La hauteur vient d'une seule règle, du token : elle ne dépend pas du contenu.
  expect(regle(".ya-reglages-liste")).toContain("height: min(var(--hauteur-dialogue-sections), calc(100vh - 2 * var(--space-4)))");
  expect(regle(".ya-reglages-liste .dialogue-contenu")).toContain("overflow: hidden");
  expect(regle(".ya-reglages-liste .dialogue-contenu > .ya-objets")).toContain("flex: 1 1 auto");
  expect(() => dialogue({ titre: "T", position: "centre", listeFiltree: true, focusInitial: document.createElement("button"), surAnnuler() {} })).toThrow(/listeFiltree/);
});

test("REQ230_AC9_deux_dialogues_centre_a_la_suite_au_meme_endroit_et_libelle_en_cours", () => {
  const faire = (libelle) => {
    const annuler = bouton({ libelle: "Annuler" });
    const ok = bouton({ libelle, variante: "principal" });
    return { d: dialogue({ titre: "Renommer", contenu: [champ({ libelle: "Nouveau nom", valeur: "aide" })], actions: [annuler, ok], focusInitial: annuler, surAnnuler() {} }), ok, annuler };
  };
  const a = faire("Renommer");
  const b = faire("Appliquer");
  // Même position : la seule règle `.dialogue` (marge haute et centrage), sans variante de position.
  expect(a.d.element.className).toBe(b.d.element.className);
  expect(a.d.element.className).toBe("dialogue");
  expect(regle(".dialogue")).toContain("margin: 18vh auto 0");
  a.d.enCours(true, "Recherche…");
  expect(a.ok.textContent).toBe("Recherche…");
  expect(a.ok.getAttribute("aria-busy")).toBe("true");
  expect(a.ok.disabled).toBe(true);
  expect(a.annuler.disabled).toBe(true);
  a.d.enCours(false, "Recherche…");
  expect(a.ok.textContent).toBe("Renommer");
  expect(a.ok.hasAttribute("aria-busy")).toBe(false);
  expect(a.ok.disabled).toBe(false);
});

// REQ-241 : C-007 `reglages`, « Lecture ».
const VERSIONS = [
  { version: "v0.9.2", phrases: [] },
  { version: "v0.9.1", phrases: ["Un clic sur la version montre les évolutions.", "Le clic droit ouvre un menu."] },
];
function monterLecture(versions = VERSIONS) {
  const declencheur = bouton({ libelle: "v0.9.1", variante: "version" });
  document.body.append(declencheur);
  declencheur.focus();
  const fermer = bouton({ libelle: "Fermer" });
  const { zone, titreInstalle } = zoneVersions(versions);
  const surAnnuler = vi.fn();
  const d = dialogue({ titre: "Évolutions de Yaide", position: "reglages", lecture: true, contenu: [zone], actions: [fermer], focusInitial: titreInstalle, surAnnuler });
  return { d, declencheur, fermer, zone, titreInstalle, surAnnuler };
}

test("REQ241_AC10_dialogue_modal_nomme_sections_h3_liste_et_seule_action_fermer", () => {
  const { d, fermer, zone, titreInstalle } = monterLecture();
  d.ouvrir();
  const el = d.element;
  expect(el.getAttribute("aria-modal")).toBe("true");
  expect(el.getAttribute("aria-labelledby")).toBe(el.querySelector("h2").id);
  expect(el.querySelector("h2").textContent).toBe("Évolutions de Yaide");
  const sections = [...zone.querySelectorAll("section")];
  expect(sections.length).toBe(2);
  for (const s of sections) expect(s.getAttribute("aria-labelledby")).toBe(s.querySelector("h3").id);
  const h = sections.map((s) => s.querySelector("h3"));
  expect(h[0].textContent).toBe("v0.9.2 Version installée");
  expect(h[0].getAttribute("tabindex")).toBe("-1");
  expect(h[0]).toBe(titreInstalle);
  expect(h[1].textContent).toBe("v0.9.1");
  expect(h[1].hasAttribute("tabindex")).toBe(false);
  expect([...sections[1].querySelectorAll("ul > li")].map((l) => l.textContent)).toEqual(VERSIONS[1].phrases);
  expect([...el.querySelectorAll("button")]).toEqual([fermer]);
});

test("REQ241_AC4_AC10_version_installee_sans_phrase_dit_aucune_evolution_visible", () => {
  const { zone } = monterLecture();
  const [installee, precedente] = zone.querySelectorAll("section");
  expect(installee.querySelector("ul")).toBeNull();
  expect(installee.textContent).toContain("Aucune évolution visible dans cette version.");
  expect(precedente.textContent).not.toContain("Aucune évolution");
});

test("REQ241_AC9_focus_sur_le_titre_installe_echap_et_fermer_rendent_le_focus_a_la_version", () => {
  const { d, declencheur, titreInstalle, surAnnuler } = monterLecture();
  d.ouvrir();
  expect(document.activeElement).toBe(titreInstalle);
  d.element.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  d.fermer();
  expect(document.activeElement).toBe(declencheur);
  expect(declencheur.classList.contains("ya-focus-garde")).toBe(true);
  expect(d.element.isConnected).toBe(false);
});

test("REQ241_AC9_dialogue_tient_dans_la_fenetre_et_la_zone_defile_seule", () => {
  expect(regle(".ya-reglages")).toContain("max-height: calc(100vh - 2 * var(--space-4))");
  expect(regle(".ya-lecture")).toContain("max-height: min(var(--hauteur-dialogue-sections), calc(100vh - 2 * var(--space-4)))");
  expect(regle(".ya-reglages")).toContain("flex-direction: column");
  expect(regle(".ya-lecture-versions")).toContain("overflow-y: auto");
  expect(regle(".ya-lecture-versions")).toContain("min-height: 0");
  expect(regle(".ya-lecture .dialogue-actions")).toContain("flex: none");
  expect(regle(".ya-lecture")).not.toContain("overflow");
});

test("REQ241_AC11_tab_va_de_la_zone_a_fermer_puis_revient_a_la_zone", () => {
  const { d, fermer, zone } = monterLecture();
  d.ouvrir();
  // Le focus d'ouverture est le titre installé, dans la zone.
  expect(zone.getAttribute("role")).toBe("region");
  expect(zone.getAttribute("aria-label")).toBe("Versions");
  expect(zone.tabIndex).toBe(0);
  expect(document.activeElement).not.toBe(zone);
  const tab = (shift = false) => d.element.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, bubbles: true, cancelable: true }));
  tab();
  expect(document.activeElement).toBe(fermer);
  tab();
  expect(document.activeElement).toBe(zone);
  tab();
  expect(document.activeElement).toBe(fermer);
  tab(true);
  expect(document.activeElement).toBe(zone);
});

test("REQ241_AC11_clic_sur_le_voile_ferme_et_rouvert_la_liste_est_en_haut_focus_sur_l_installee", () => {
  const { d, surAnnuler, zone } = monterLecture();
  d.ouvrir();
  d.element.dispatchEvent(new MouseEvent("click", { clientX: -5, clientY: -5, bubbles: true }));
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  zone.scrollTop = 120;
  d.fermer();
  const suite = monterLecture();
  suite.d.ouvrir();
  expect(suite.zone.scrollTop).toBe(0);
  expect(document.activeElement).toBe(suite.titreInstalle);
});

test("REQ241_AC12_contour_du_titre_installe_des_l_ouverture_et_paires_de_contraste_du_dialogue", () => {
  const t = regle(".ya-lecture-versions h3:focus");
  expect(t).toContain("outline: 2px solid var(--accent-fg)");
  expect(t).toContain("border-radius: var(--radius-sm)");
  expect(regle(".ya-lecture-versions h3")).toContain("font: 600 13px/20px");
  expect(regle(".ya-lecture-installee")).toContain("color: var(--ink-muted)");
  expect(regle(".ya-lecture-versions p")).toContain("color: var(--ink-muted)");
  expect(regle(".ya-lecture-versions li::marker")).toContain("color: var(--ink-muted)");
  expect(regle(".ya-lecture-versions:focus-visible")).toContain("outline: 2px solid var(--accent-fg)");
  for (const r of rapports([["ink", "bg-300"], ["ink-muted", "bg-300"]])) expect(Math.min(r.sombre, r.clair), r.paire).toBeGreaterThanOrEqual(4.5);
  for (const r of rapports([["accent-fg", "bg-300"]])) expect(Math.min(r.sombre, r.clair), r.paire).toBeGreaterThanOrEqual(3);
});

test("REQ241_AC10_lecture_refuse_une_autre_position_ou_plusieurs_actions", () => {
  const { zone, titreInstalle } = zoneVersions(VERSIONS);
  const base = { titre: "t", contenu: [zone], actions: [bouton({ libelle: "Fermer" })], focusInitial: titreInstalle, surAnnuler: () => {}, lecture: true };
  expect(() => dialogue({ ...base, position: "centre" })).toThrow(/lecture/);
  expect(() => dialogue({ ...base, position: "reglages", actions: [] })).toThrow(/lecture/);
});

// ---- C-007 « Sur plusieurs objets » (REQ-010) ----
const noms = (n) => Array.from({ length: n }, (_, i) => ({ nom: `capture-${String(i + 1).padStart(2, "0")}.png`, chemin: `images/capture-${String(i + 1).padStart(2, "0")}.png` }));
function monterConfirmation(elements) {
  const annuler = bouton({ libelle: "Annuler" });
  const ok = bouton({ libelle: "Supprimer", variante: "danger" });
  const phrase = document.createElement("p");
  phrase.textContent = "Cette action est définitive.";
  const surAnnuler = vi.fn();
  const d = dialogue({ titre: `Supprimer ${elements.length} éléments ?`, contenu: [listeElements(elements), phrase], actions: [annuler, ok], focusInitial: annuler, surAnnuler });
  return { d, annuler, ok, phrase, surAnnuler };
}

test("REQ010_AC11_liste_des_noms_dans_l_ordre_titre_phrase_boutons_et_focus_sur_annuler", () => {
  const { d, annuler, surAnnuler } = monterConfirmation([{ nom: "a.txt", chemin: "x/a.txt" }, { nom: "b.txt", chemin: "b.txt" }, { nom: "doc/", chemin: "doc" }]);
  d.ouvrir();
  expect(d.element.querySelector("h2").textContent).toBe("Supprimer 3 éléments ?");
  const ul = d.element.querySelector("ul");
  expect([...ul.children].map((li) => li.textContent)).toEqual(["a.txt", "b.txt", "doc/"]);
  expect(ul.children[0].title).toBe("x/a.txt");
  expect([...d.element.querySelectorAll(".dialogue-actions button")].map((b) => b.textContent)).toEqual(["Annuler", "Supprimer"]);
  expect(document.activeElement).toBe(annuler);
  d.element.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  d.fermer();
});

test("REQ010_AC11_style_de_la_liste_par_les_tokens_et_contraste_ink_sur_bg_200", () => {
  const r = regle(".ya-a-supprimer");
  for (const t of ["list-style: none", "overflow-y: auto", "background: var(--bg-200)", "border: 1px solid var(--line)", "border-radius: var(--radius-sm)", "color: var(--ink)", "scrollbar-color: var(--line-strong)", "font: 13px/20px"]) expect(r).toContain(t);
  expect(r).toContain("max-height: calc(10.5 * 20px + 2 * var(--space-1) + 2px)");
  expect(regle(".ya-a-supprimer li")).toContain("text-overflow: ellipsis");
  // marge haute de 18vh + hauteur + marge basse de --space-4 tiennent dans la fenêtre.
  expect(regle(".dialogue:has(> .dialogue-contenu > .ya-a-supprimer)[open]")).toContain("max-height: calc(82vh - var(--space-4))");
  expect(regle(".dialogue:has(> .dialogue-contenu > .ya-a-supprimer) > .dialogue-actions")).toContain("flex: none");
  const [c] = rapports([["ink", "bg-200"]]);
  expect(c.sombre).toBeGreaterThanOrEqual(10);
  expect(c.clair).toBeGreaterThanOrEqual(16);
});

test("REQ010_AC12_ul_nomme_sans_tabindex_jusqu_a_10_noms_et_tabindex_0_au_dela", () => {
  for (const n of [1, 10]) {
    const ul = listeElements(noms(n));
    expect(ul.getAttribute("aria-label")).toBe("Éléments à supprimer");
    expect(ul.hasAttribute("tabindex")).toBe(false);
  }
  const long = listeElements(noms(14));
  expect(long.getAttribute("tabindex")).toBe("0");
  expect(long.children).toHaveLength(14);
  expect(regle(".ya-a-supprimer:focus-visible")).toContain("outline: 2px solid var(--accent-fg)");
});

test("REQ010_AC12_le_focus_va_de_annuler_a_la_liste_par_maj_tab_et_les_boutons_restent_en_pied", () => {
  const { d, annuler } = monterConfirmation(noms(14));
  d.ouvrir();
  const ul = d.element.querySelector("ul");
  expect(document.activeElement).toBe(annuler);
  // L'ordre du DOM place la liste avant les boutons : Maj+Tab depuis « Annuler » y arrive, et le clavier natif (Haut, Bas, Page, Fin) la fait défiler.
  const focalisables = [...d.element.querySelectorAll("[tabindex='0'], button")];
  expect(focalisables.indexOf(ul)).toBe(focalisables.indexOf(annuler) - 1);
  expect(d.element.lastElementChild.className).toBe("dialogue-actions");
  d.fermer();
});

test("REQ010_AC12_refaire_remplace_titre_liste_phrase_et_le_message_erreur_va_entre_phrase_et_boutons", () => {
  const { d, ok, phrase } = monterConfirmation(noms(3));
  d.ouvrir();
  const p2 = document.createElement("p");
  p2.textContent = "Cette action est définitive.";
  d.refaire({ titre: "Supprimer 2 éléments ?", contenu: [listeElements(noms(2)), p2] });
  expect(d.element.querySelector("h2").textContent).toBe("Supprimer 2 éléments ?");
  expect(d.element.querySelectorAll("li")).toHaveLength(2);
  expect(d.element.contains(phrase)).toBe(false);
  d.definirResultat(message({ texte: "ro/b.txt : droits insuffisants.", variante: "erreur" }));
  expect(d.element.querySelector(".dialogue-resultat [role=alert]").textContent).toContain("ro/b.txt : droits insuffisants.");
  const enfants = [...d.element.children].map((c) => c.className);
  expect(enfants.indexOf("dialogue-resultat")).toBe(enfants.indexOf("dialogue-contenu") + 1);
  expect(enfants.indexOf("dialogue-resultat") + 1).toBe(enfants.indexOf("dialogue-actions"));
  ok.focus();
  expect(document.activeElement).toBe(ok);
  d.fermer();
});

// C-007 « À propos de Yaide » (REQ-251).
const PHRASE = "Yaide est l'IDE de l'ère des agents : specs, agents, workflows et code réunis dans un même espace de travail. Un seul binaire Rust, lancé sur votre projet sous Linux ou WSL, et tout s'ouvre dans votre navigateur.";
function monterApropos(opts = {}) {
  const declencheur = bouton({ libelle: "Ouvrir" });
  declencheur.poserFocus = vi.fn(() => declencheur.focus());
  document.body.append(declencheur);
  declencheur.focus();
  const { contenu, phrase } = contenuApropos({ fond: "#2e7d32", version: "v0.9.1", chemin: "/home/marie/code/boutique" });
  const fermer = bouton({ libelle: "Fermer" });
  const surAnnuler = vi.fn();
  const d = dialogue({ titre: "À propos de Yaide", position: "milieu", contenu, actions: [fermer], focusInitial: fermer, apropos: phrase, surAnnuler, ...opts });
  return { d, fermer, surAnnuler, declencheur, phrase };
}

test("REQ251_AC4_AC6_dialogue_apropos_role_nom_ordre_symbole_phrase_reliee_focus_initial", () => {
  const { d, fermer, phrase } = monterApropos();
  d.ouvrir();
  const el = d.element;
  expect(el.getAttribute("aria-modal")).toBe("true");
  const h = el.querySelector("h2");
  expect(h.textContent).toBe("À propos de Yaide");
  expect(el.getAttribute("aria-labelledby")).toBe(h.id);
  expect(el.getAttribute("aria-describedby")).toBe(phrase.id);
  expect(phrase.textContent).toBe(PHRASE);
  expect(el.querySelectorAll("button")).toHaveLength(1);
  expect(el.querySelectorAll("a, input, select, textarea")).toHaveLength(0);
  expect(document.activeElement).toBe(fermer);
  const svg = el.querySelector("svg");
  expect([svg.getAttribute("width"), svg.getAttribute("height"), svg.getAttribute("aria-hidden")]).toEqual(["48", "48", "true"]);
  expect(svg.querySelector("rect").getAttribute("fill")).toBe("#2e7d32");
  expect(svg.querySelector("path").getAttribute("stroke")).toBe("#ffffff");
  const nom = el.querySelector(".ya-apropos-nom");
  expect(nom.tagName).toBe("P");
  expect(nom.textContent).toBe("yaide");
  expect(el.querySelector(".ya-apropos-version").textContent).toBe("v0.9.1");
  const chemin = el.querySelector(".ya-apropos-chemin");
  expect(chemin.getAttribute("title")).toBe("/home/marie/code/boutique");
  expect(chemin.querySelector("bdi").textContent).toBe("/home/marie/code/boutique");
  // Ordre : titre, marque, phrase, chemin, actions.
  const ordre = [h, svg, nom, el.querySelector(".ya-apropos-version"), phrase, chemin, fermer];
  for (let i = 1; i < ordre.length; i++) expect(ordre[i - 1].compareDocumentPosition(ordre[i]) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
  d.fermer();
});

test("REQ251_AC4_Echap_Fermer_et_voile_appellent_surAnnuler_Tab_reste_sur_Fermer", () => {
  const { d, fermer, surAnnuler, declencheur } = monterApropos();
  d.ouvrir();
  const el = d.element;
  el.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  fermer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(surAnnuler).toHaveBeenCalledTimes(2);
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: -5, clientY: -5 }));
  expect(surAnnuler).toHaveBeenCalledTimes(3);
  for (const shiftKey of [false, true]) {
    const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    fermer.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(fermer);
  }
  d.fermer();
  expect(declencheur.poserFocus).toHaveBeenCalled();
  expect(document.activeElement).toBe(declencheur);
});

test("REQ251_AC7_focus_visible_de_Fermer_pose_a_l_ouverture", () => {
  const { d, fermer } = monterApropos();
  fermer.poserFocus = vi.fn(fermer.poserFocus);
  d.ouvrir();
  expect(fermer.poserFocus).toHaveBeenCalled();
  expect(fermer.classList.contains("ya-focus-garde")).toBe(true);
  d.fermer();
});

test("REQ251_AC5_AC9_chemin_coupe_au_debut_par_rtl_et_largeur_du_dialogue", () => {
  expect(regle(".ya-apropos-chemin")).toMatch(/direction: rtl/);
  expect(regle(".ya-apropos-chemin")).toMatch(/text-overflow: ellipsis/);
  expect(regle(".ya-apropos-chemin")).toMatch(/white-space: nowrap/);
  expect(regle(".dialogue")).toContain("width: var(--largeur-dialogue)");
  expect(regle(".ya-apropos-nom")).toContain("letter-spacing: -.02em");
  expect(regle(".ya-titlebar-symbole")).not.toContain("padding");
});

test("REQ251_AC4_apropos_refuse_une_autre_position_ou_plusieurs_actions", () => {
  const f = bouton({ libelle: "Fermer" });
  const phrase = document.createElement("p");
  expect(() => dialogue({ titre: "t", apropos: phrase, actions: [f], focusInitial: f, surAnnuler() {} })).toThrow(/apropos/);
  expect(() => dialogue({ titre: "t", position: "milieu", apropos: phrase, actions: [f, bouton({ libelle: "x" })], focusInitial: f, surAnnuler() {} })).toThrow(/apropos/);
});

// C-007 « Choix dans une liste » (REQ-253).
const lignesTpl = [
  { id: "arch", libelle: "Architecte", description: "Conçoit.", couleur: "violet", groupe: "Logiciel" },
  { id: "dev", libelle: "Développeur", description: "Code.", couleur: "vert", groupe: "Logiciel" },
  { id: "compta", libelle: "Comptable", description: "Compte.", couleur: "orange", groupe: "Entreprise" },
];
const declenchesListe = [];
afterEach(() => declenchesListe.splice(0).forEach((b) => b.remove()));
const ATTENTE = () => new Promise((r) => setTimeout(r, 0));
async function monterListe({ charger = () => Promise.resolve(lignesTpl), selection } = {}) {
  const declencheur = bouton({ libelle: "Créer à partir d'un template…" });
  document.body.append(declencheur);
  declenchesListe.push(declencheur);
  declencheur.focus();
  const surChoix = vi.fn();
  const d = dialogueChoixListe({ titre: "Templates d'agents", aide: "Le template remplit la fiche.", charger, libelleErreur: "Templates indisponibles", selection, surChoix });
  d.ouvrir();
  await ATTENTE();
  return { d, declencheur, surChoix, el: d.element };
}

test("REQ253_AC9_AC10_dialogue_choix_liste_modal_nomme_aide_liste_et_annuler_seul", async () => {
  const { el, d } = await monterListe();
  expect(el.tagName).toBe("DIALOG");
  expect(el.dataset.modal).toBe("oui");
  const h = el.querySelector("h2");
  expect(h.textContent).toBe("Templates d'agents");
  expect(el.getAttribute("aria-labelledby")).toBe(h.id);
  expect(document.getElementById(el.getAttribute("aria-describedby")).textContent).toBe("Le template remplit la fiche.");
  const l = el.querySelector('[role="listbox"]');
  expect(l.getAttribute("aria-labelledby")).toBe(h.id);
  expect(l.hasAttribute("aria-label")).toBe(false);
  expect([...el.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler"]);
  expect(el.querySelectorAll('[role="group"]').length).toBe(2);
  expect(document.activeElement).toBe(l);
  expect(l.getAttribute("aria-activedescendant")).toBe(el.querySelectorAll('[role="option"]')[0].id);
  expect(el.classList.contains("ya-reglages")).toBe(true);
  expect(regle(".ya-reglages-choix")).toContain("height: min(var(--hauteur-dialogue-sections), calc(100vh - 2 * var(--space-4)))");
  expect(regle(".ya-reglages-choix .dialogue-contenu")).toContain("overflow: hidden");
  expect(regle(".ya-tpl")).toContain("overflow-y: auto");
  expect(regle(".ya-tpl .liste-libelle")).toContain("min-width: 0");
  d.fermer();
});

test("REQ253_AC10_AC11_dialogue_choix_liste_ligne_retenue_courante_et_ordre_de_tab", async () => {
  const { el, d } = await monterListe({ selection: "compta" });
  const l = el.querySelector('[role="listbox"]');
  expect(l.getAttribute("aria-activedescendant")).toBe(el.querySelectorAll('[role="option"]')[2].id);
  const focalisables = [...el.querySelectorAll("button, [tabindex='0']")];
  expect(focalisables).toEqual([l, el.querySelector("button")]);
  d.fermer();
});

test("REQ253_AC9_dialogue_choix_liste_clic_et_entree_choisissent_puis_rendent_le_focus", async () => {
  const a = await monterListe();
  a.el.querySelectorAll('[role="option"]')[2].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(a.surChoix.mock.calls).toEqual([["compta"]]);
  expect(a.el.isConnected).toBe(false);
  expect(document.activeElement).toBe(a.declencheur);
  const b = await monterListe();
  const l = b.el.querySelector('[role="listbox"]');
  l.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  l.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(b.surChoix.mock.calls).toEqual([["dev"]]);
  expect(b.el.isConnected).toBe(false);
  expect(document.activeElement).toBe(b.declencheur);
});

test("REQ253_AC9_dialogue_choix_liste_annuler_echap_et_voile_ferment_sans_choix", async () => {
  for (const fermeture of [
    (el) => el.querySelector("button").click(),
    (el) => el.dispatchEvent(new Event("cancel", { cancelable: true })),
    (el) => {
      el.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 500 });
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
    },
  ]) {
    const { el, declencheur, surChoix } = await monterListe();
    fermeture(el);
    expect(surChoix).not.toHaveBeenCalled();
    expect(el.isConnected).toBe(false);
    expect(document.activeElement).toBe(declencheur);
  }
});

test("REQ253_AC14_dialogue_choix_liste_chargement_puis_liste_avec_focus", async () => {
  let fin;
  const { d, el } = await monterListe({ charger: () => new Promise((r) => (fin = r)) });
  expect(el.getAttribute("tabindex")).toBe("-1");
  expect(document.activeElement).toBe(el);
  expect(el.querySelector(".indication").textContent).toBe("Chargement…");
  expect(el.querySelector('[role="listbox"]')).toBeNull();
  expect([...el.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler"]);
  fin(lignesTpl);
  await ATTENTE();
  expect(el.querySelector(".indication")).toBeNull();
  expect(document.activeElement).toBe(el.querySelector('[role="listbox"]'));
  d.fermer();
});

test("REQ253_AC14_dialogue_choix_liste_erreur_annuler_seul_et_nouvelle_demande", async () => {
  const charger = vi.fn().mockRejectedValueOnce(new Error("réponse 500")).mockResolvedValue(lignesTpl);
  const { d, el, surChoix } = await monterListe({ charger });
  const m = el.querySelector(".message-erreur");
  expect(m.textContent).toContain("Templates indisponibles : réponse 500");
  expect(el.querySelector('[role="listbox"]')).toBeNull();
  expect([...el.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler"]);
  expect(document.activeElement).toBe(el);
  el.querySelector("button").click();
  expect(surChoix).not.toHaveBeenCalled();
  d.ouvrir();
  await ATTENTE();
  expect(charger).toHaveBeenCalledTimes(2);
  expect(el.querySelector(".message-erreur")).toBeNull();
  expect(el.querySelectorAll('[role="option"]').length).toBe(3);
  d.fermer();
});

test("REQ253_AC11_dialogue_choix_liste_rouvrir_apres_un_choix_rend_la_ligne_choisie_courante", async () => {
  const { d, el } = await monterListe();
  el.querySelectorAll('[role="option"]')[2].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(el.isConnected).toBe(false);
  d.ouvrir();
  await ATTENTE();
  const l = el.querySelector('[role="listbox"]');
  const options = [...el.querySelectorAll('[role="option"]')];
  expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
  expect(l.getAttribute("aria-activedescendant")).toBe(options[2].id);
  expect(document.activeElement).toBe(l);
  d.fermer();
});

test("REQ256_listeElements_libelle_par_defaut_et_option", () => {
  expect(listeElements([{ nom: "a", chemin: "a" }]).getAttribute("aria-label")).toBe("Éléments à supprimer");
  expect(listeElements([{ nom: "a", chemin: "a" }], "Agents à supprimer").getAttribute("aria-label")).toBe("Agents à supprimer");
});

test("REQ213_AC10_question_de_suppression_chaque_reponse_ferme_puis_est_rendue_et_texte_facultatif", () => {
  const surAnnuler = vi.fn();
  const surSupprimer = vi.fn();
  document.body.replaceChildren();
  const ouvrir = (texte) => {
    questionSuppression({ titre: "Supprimer ?", texte, surAnnuler, surSupprimer });
    return document.querySelector("dialog");
  };
  const sans = ouvrir();
  expect(sans.getAttribute("aria-describedby")).toBeNull();
  expect(sans.querySelector("p")).toBeNull();
  sans.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  expect(sans.isConnected).toBe(false);
  // Le titre d'un nom long passe à la ligne ; la phrase n'a pas de marge à elle.
  expect(regle(".dialogue-titre")).toContain("overflow-wrap: anywhere");
  expect(regle(".ya-question-phrase")).toContain("margin: 0");
  const avec = ouvrir("Définitif.");
  expect(avec.querySelector("p").className).toBe("ya-question-phrase");
  avec.querySelector(".ya-btn-danger").click();
  expect(surSupprimer).toHaveBeenCalledTimes(1);
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  expect(document.querySelector("dialog")).toBeNull();
});
