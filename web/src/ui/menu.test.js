import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { liste } from "./liste.js";
import { menu, menuDuRail, placer, placerSousMenu } from "./menu.js";
import { bouton } from "./bouton.js";

const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
const regle = (sel) => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) if (m[1].split(",").map((s) => s.trim()).includes(sel)) return m[2].replace(/\s+/g, " ");
  throw new Error(`règle absente : ${sel}`);
};

let ouverts = [];
afterEach(() => {
  for (const m of ouverts) m.fermer();
  ouverts = [];
  // Un pointerdown nettoie un intercepteur de clic resté en place.
  evt(document.body, "pointerdown");
  document.body.replaceChildren();
});

// jsdom n'a pas PointerEvent : on pose `button` sur un Event ordinaire.
function evt(cible, type, { button = 0, ...autres } = {}) {
  const e = new Event(type, { bubbles: true, cancelable: true, composed: true });
  Object.defineProperties(e, { button: { value: button }, clientX: { value: 0 }, clientY: { value: 0 } });
  Object.assign(e, autres);
  cible.dispatchEvent(e);
  return e;
}
const cle = (cible, key, init = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  cible.dispatchEvent(e);
  return e;
};

function ouvrir({ surChoix = vi.fn(), surFermeture = vi.fn(), groupes } = {}) {
  const m = menu({
    nom: "Actions sur src/main.rs",
    position: { x: 10, y: 10 },
    surFermeture,
    groupes: groupes ?? [
      [{ libelle: "Nouveau fichier", surChoix: () => surChoix("nf") }, { libelle: "Nouveau dossier", surChoix: () => surChoix("nd") }],
      [{ libelle: "Renommer", touche: "F2", surChoix: () => surChoix("r") }, { libelle: "Supprimer", touche: "Suppr", surChoix: () => surChoix("s") }],
      [],
      [{ libelle: "Commit", surChoix: () => surChoix("c") }],
    ],
  });
  ouverts.push(m);
  return { m, surChoix, surFermeture, items: [...m.racine.querySelectorAll('[role="menuitem"]')] };
}

test("REQ034_AC14_structure_role_menu_nom_commandes_sans_icone_separateurs", () => {
  const { m, items } = ouvrir();
  expect(m.racine.getAttribute("role")).toBe("menu");
  expect(m.racine.getAttribute("aria-label")).toBe("Actions sur src/main.rs");
  expect(m.racine.getAttribute("popover")).toBe("manual");
  expect(items.map((i) => i.querySelector(".menu-libelle").textContent)).toEqual(["Nouveau fichier", "Nouveau dossier", "Renommer", "Supprimer", "Commit"]);
  expect(items.every((i) => i.tabIndex === -1 && i.querySelector("svg") === null)).toBe(true);
  expect(items.map((i) => i.getAttribute("aria-label") ?? i.textContent)).toEqual(["Nouveau fichier", "Nouveau dossier", "RenommerF2", "SupprimerSuppr", "Commit"]);
  // Trois groupes pleins, un groupe vide : deux séparateurs seulement, aux bons endroits.
  expect([...m.racine.children].map((c) => c.getAttribute("role"))).toEqual(["menuitem", "menuitem", "separator", "menuitem", "menuitem", "separator", "menuitem"]);
  const touches = [...m.racine.querySelectorAll(".menu-touche")];
  expect(touches.map((t) => t.textContent)).toEqual(["F2", "Suppr"]);
  expect(touches.every((t) => t.getAttribute("aria-hidden") === "true")).toBe(true);
  expect(m.racine.querySelector(".menu-icone")).toBeNull();
  expect(document.body.contains(m.racine)).toBe(true);
});

test("REQ036_AC8_style_par_tokens_aplat_accent_au_survol_et_au_focus", () => {
  const r = regle(".menu");
  for (const t of ["var(--bg-300)", "var(--largeur-menu-min)", "var(--radius-md)", "var(--shadow-popover)"]) expect(r).toContain(t);
  expect(regle(".ya-menu")).toContain("padding: var(--space-1)");
  expect(regle(".ya-menu .menu-commande")).toContain("height: 26px");
  expect(regle(".ya-menu .menu-commande")).toContain("padding: 0 10px");
  expect(regle(".ya-menu .menu-commande")).toContain("border-radius: var(--radius-xs)");
  expect(regle(".ya-menu .menu-commande")).toContain("color: var(--ink)");
  const actif = regle(".ya-menu .menu-commande:focus");
  expect(actif).toContain("background: var(--accent)");
  expect(actif).toContain("color: var(--on-accent)");
  // Le survol donne le focus : seul :focus porte l'aplat, sinon deux commandes l'auraient.
  expect(css).not.toMatch(/\.menu-commande:hover[^{]*\{[^}]*background/);
  expect(regle(".ya-menu .menu-touche")).toContain("opacity: .75");
  expect(regle(".ya-menu .menu-touche")).toContain("font-size: 12px");
  expect(regle(".ya-menu .menu-commande:focus .menu-touche")).toContain("opacity: 1");
  expect(regle(".ya-menu .menu-separateur")).toContain("margin: 4px 6px");
  expect(regle(".ya-menu .menu-separateur")).toContain("var(--line)");
});

test("REQ034_AC20_le_survol_d_une_commande_lui_donne_le_focus", () => {
  const { items } = ouvrir();
  expect(document.activeElement).toBe(items[0]);
  evt(items[3], "mouseenter");
  expect(document.activeElement).toBe(items[3]);
  evt(items[1], "mouseenter");
  expect(document.activeElement).toBe(items[1]);
});

test("REQ034_AC11_le_focus_va_sur_la_premiere_commande_fleches_en_boucle_debut_fin", () => {
  const { m, items } = ouvrir();
  expect(document.activeElement).toBe(items[0]);
  cle(items[0], "ArrowUp");
  expect(document.activeElement).toBe(items[4]);
  cle(items[4], "ArrowDown");
  expect(document.activeElement).toBe(items[0]);
  cle(items[0], "ArrowDown");
  expect(document.activeElement).toBe(items[1]);
  cle(items[1], "End");
  expect(document.activeElement).toBe(items[4]);
  cle(items[4], "Home");
  expect(document.activeElement).toBe(items[0]);
  expect(m.racine.isConnected).toBe(true);
});

test("REQ034_AC11_Entree_et_Espace_activent_la_commande_au_clavier", () => {
  for (const touche of ["Enter", " "]) {
    const { items, surChoix } = ouvrir();
    cle(items[0], "ArrowDown");
    cle(items[1], touche);
    expect(surChoix).toHaveBeenCalledTimes(1);
    expect(surChoix).toHaveBeenCalledWith("nd");
  }
});

test("C013_une_commande_n_agit_qu_au_click_du_bouton_principal", () => {
  const { items, surChoix } = ouvrir();
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "contextmenu", "auxclick"]) evt(items[2], type, { button: 2 });
  evt(items[2], "pointerdown");
  evt(items[2], "mouseup");
  evt(items[2], "click", { button: 2 });
  expect(surChoix).not.toHaveBeenCalled();
  evt(items[2], "click", { button: 0 });
  expect(surChoix).toHaveBeenCalledWith("r");
});

test("C013_le_menu_se_ferme_avant_surChoix_et_rend_d_abord_le_focus", () => {
  const origine = document.createElement("button");
  document.body.append(origine);
  origine.focus();
  const vus = [];
  const { m, items, surFermeture } = ouvrir({ surChoix: () => vus.push([m.racine.isConnected, document.activeElement === origine, surFermeture.mock.calls.length]) });
  expect(document.activeElement).toBe(items[0]);
  items[0].click();
  expect(vus).toEqual([[false, true, 1]]);
});

test("REQ034_AC10_Echap_Tab_perte_de_focus_et_redimensionnement_ferment_sans_rien_faire", () => {
  const origine = document.createElement("button");
  document.body.append(origine);
  const fermetures = [
    () => cle(document.activeElement, "Escape"),
    () => cle(document.activeElement, "Tab"),
    () => window.dispatchEvent(new Event("blur")),
    () => window.dispatchEvent(new Event("resize")),
  ];
  for (const fermer of fermetures) {
    origine.focus();
    const { m, surChoix, surFermeture } = ouvrir();
    fermer();
    expect(m.racine.isConnected).toBe(false);
    expect(surChoix).not.toHaveBeenCalled();
    expect(surFermeture).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(origine);
  }
});

test("REQ034_AC10_un_seul_menu_a_la_fois", () => {
  const a = ouvrir();
  const b = ouvrir();
  expect(a.m.racine.isConnected).toBe(false);
  expect(a.surFermeture).toHaveBeenCalledTimes(1);
  expect(document.querySelectorAll(".menu").length).toBe(1);
  expect(b.m.racine.isConnected).toBe(true);
});

test("REQ034_AC10_clic_ailleurs_ferme_sans_agir_dessous_et_sans_donner_le_focus", () => {
  const dessous = document.createElement("button");
  document.body.append(dessous);
  const recu = vi.fn();
  for (const t of ["pointerdown", "mousedown", "click"]) dessous.addEventListener(t, recu);
  const { m, surChoix, surFermeture } = ouvrir();
  const pd = evt(dessous, "pointerdown");
  expect(pd.defaultPrevented).toBe(true);
  expect(m.racine.isConnected).toBe(false);
  expect(surFermeture).toHaveBeenCalledTimes(1);
  const md = evt(dessous, "mousedown");
  expect(md.defaultPrevented).toBe(true);
  evt(dessous, "mouseup");
  const c = evt(dessous, "click");
  expect(c.defaultPrevented).toBe(true);
  expect(recu).not.toHaveBeenCalled();
  expect(surChoix).not.toHaveBeenCalled();
});

test("C013_l_intercepteur_de_click_est_retire_au_pointerdown_suivant", () => {
  const dessous = document.createElement("button");
  document.body.append(dessous);
  ouvrir();
  evt(dessous, "pointerdown");
  // Pas de click (glisser, par exemple) ; le clic suivant commence par un pointerdown.
  const recu = vi.fn();
  dessous.addEventListener("click", recu);
  evt(dessous, "pointerdown");
  evt(dessous, "click");
  expect(recu).toHaveBeenCalledTimes(1);
});

test("C013_l_intercepteur_n_avale_qu_un_seul_click", () => {
  const dessous = document.createElement("button");
  document.body.append(dessous);
  ouvrir();
  evt(dessous, "pointerdown");
  evt(dessous, "click");
  const recu = vi.fn();
  dessous.addEventListener("click", recu);
  evt(dessous, "click");
  expect(recu).toHaveBeenCalledTimes(1);
});

test("C013_clic_dans_le_menu_sur_un_separateur_ne_le_ferme_pas", () => {
  const { m } = ouvrir();
  evt(m.racine.querySelector('[role="separator"]'), "pointerdown");
  expect(m.racine.isConnected).toBe(true);
});

test("C013_mousedown_seul_ailleurs_est_aussi_arrete", () => {
  const dessous = document.createElement("button");
  document.body.append(dessous);
  const recu = vi.fn();
  dessous.addEventListener("mousedown", recu);
  const { m } = ouvrir();
  const md = evt(dessous, "mousedown");
  expect(md.defaultPrevented).toBe(true);
  expect(recu).not.toHaveBeenCalled();
  expect(m.racine.isConnected).toBe(false);
});

// Clic droit sur une autre ligne, menu ouvert : l'ordre des événements change selon le système.
const ORDRES = {
  linux: ["pointerdown", "contextmenu", "pointerup"],
  windows: ["pointerdown", "pointerup", "contextmenu"],
};
for (const [systeme, ordre] of Object.entries(ORDRES)) {
  test(`REQ034_AC1_clic_droit_ailleurs_ouvre_le_menu_de_l_autre_ligne_ordre_${systeme}`, () => {
    const surChoix = vi.fn();
    const ouvertures = [];
    const l = liste({
      variante: "arbre",
      lignes: [{ id: "a", libelle: "a.rs" }, { id: "b", libelle: "b.rs" }],
      surMenu: (id) => {
        const r = ouvrir({ surChoix, surFermeture: () => ouvertures.push(`ferme ${id}`), groupes: [[{ libelle: `Cmd ${id}`, surChoix: () => surChoix(id) }]] });
        ouvertures.push(`ouvre ${id}`);
        return r;
      },
    });
    document.body.append(l);
    const [a, b] = [...l.querySelectorAll('[role="treeitem"]')];
    const clicDroit = (cible) => {
      for (const t of ordre) {
        if (t === "contextmenu") cible.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
        else evt(cible, t, { button: 2 });
      }
      evt(cible, "auxclick", { button: 2 });
    };
    clicDroit(a);
    expect(document.querySelectorAll(".menu").length).toBe(1);
    clicDroit(b);
    const menus = document.querySelectorAll(".menu");
    expect(menus.length).toBe(1);
    expect(menus[0].getAttribute("aria-label")).toBe("Actions sur src/main.rs");
    expect(menus[0].textContent).toBe("Cmd b");
    expect(ouvertures).toEqual(["ouvre a", "ferme a", "ouvre b"]);
    expect(surChoix).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(menus[0].querySelector('[role="menuitem"]'));
  });
}

test("REQ034_AC12_clic_droit_hors_de_l_arbre_n_est_pas_arrete_et_ferme_le_menu", () => {
  const ailleurs = document.createElement("div");
  document.body.append(ailleurs);
  const { m } = ouvrir();
  const pd = evt(ailleurs, "pointerdown", { button: 2 });
  expect(pd.defaultPrevented).toBe(false);
  const md = evt(ailleurs, "mousedown", { button: 2 });
  expect(md.defaultPrevented).toBe(false);
  const cm = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
  ailleurs.dispatchEvent(cm);
  expect(cm.defaultPrevented).toBe(false);
  expect(m.racine.isConnected).toBe(false);
});

test("C013_position_pure_dans_la_fenetre_a_800_sur_480", () => {
  const f = { largeur: 800, hauteur: 480 };
  const t = { largeur: 180, hauteur: 200 };
  expect(placer({ x: 100, y: 50 }, t, f)).toEqual({ left: 100, top: 50 });
  // Au bord droit : retourné à gauche du point.
  expect(placer({ x: 790, y: 50 }, t, f)).toEqual({ left: 610, top: 50 });
  // Au bord bas : retourné au-dessus du point.
  expect(placer({ x: 100, y: 470 }, t, f)).toEqual({ left: 100, top: 270 });
  // Coin bas droit.
  expect(placer({ x: 799, y: 479 }, t, f)).toEqual({ left: 619, top: 279 });
  // Entier dans la fenêtre même si le retournement sort à gauche ou en haut.
  expect(placer({ x: 100, y: 5 }, { largeur: 900, hauteur: 600 }, f)).toEqual({ left: 0, top: 0 });
  expect(placer({ x: 0, y: 0 }, t, f)).toEqual({ left: 0, top: 0 });
});

test("C013_le_menu_est_place_par_style_a_l_ouverture", () => {
  const { m } = ouvrir();
  expect(m.racine.style.left).toBe("10px");
  expect(m.racine.style.top).toBe("10px");
});

test("C013_entrees_invalides_refusees", () => {
  const ok = { nom: "n", position: { x: 1, y: 1 }, surFermeture: () => {}, groupes: [[{ libelle: "a" }]] };
  expect(() => menu({ ...ok, nom: "" })).toThrow(/nom/);
  expect(() => menu({ ...ok, surFermeture: undefined })).toThrow(/surFermeture/);
  expect(() => menu({ ...ok, position: undefined })).toThrow(/position/);
  expect(() => menu({ ...ok, groupes: [[{ libelle: "" }]] })).toThrow(/libelle/);
});

test("REQ034_AC11_contextmenu_sur_une_commande_n_ouvre_pas_le_menu_du_navigateur_ni_un_second_menu", () => {
  const { items } = ouvrir();
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 0 });
  items[0].dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
  expect(document.querySelectorAll(".menu").length).toBe(1);
});

const trois = () => [[{ libelle: "shell 1" }, { libelle: "shell 2" }], [{ libelle: "shell 3" }]];
const ouvrirReduits = (groupes = trois(), choix = {}) => {
  const m = menu({ nom: "Shells réduits", groupes, position: { x: 10, y: 10 }, surFermeture: choix.surFermeture ?? (() => {}) });
  ouverts.push(m);
  return m;
};
const noms = (m) => [...m.racine.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent);

test("REQ040_AC19_retirer_la_commande_qui_a_le_focus_donne_le_focus_a_la_suivante", () => {
  const m = ouvrirReduits();
  const cmds = [...m.racine.querySelectorAll('[role="menuitem"]')];
  cmds[1].focus();
  m.retirer("shell 2");
  expect(noms(m)).toEqual(["shell 1", "shell 3"]);
  expect(document.activeElement.textContent).toBe("shell 3");
});

test("REQ040_AC19_retirer_la_derniere_commande_focalisee_donne_le_focus_a_la_precedente", () => {
  const m = ouvrirReduits();
  [...m.racine.querySelectorAll('[role="menuitem"]')][2].focus();
  m.retirer("shell 3");
  expect(document.activeElement.textContent).toBe("shell 2");
  expect(m.racine.querySelectorAll('[role="separator"]').length).toBe(0);
});

test("REQ040_AC19_retirer_une_autre_commande_ne_deplace_pas_le_focus", () => {
  const m = ouvrirReduits();
  const cmds = [...m.racine.querySelectorAll('[role="menuitem"]')];
  cmds[2].focus();
  m.retirer("shell 1");
  expect(document.activeElement.textContent).toBe("shell 3");
  m.retirer("inconnu");
  expect(noms(m)).toEqual(["shell 2", "shell 3"]);
});

test("REQ040_AC19_retirer_toutes_les_commandes_ferme_le_menu", () => {
  const surFermeture = vi.fn();
  const m = ouvrirReduits([[{ libelle: "a" }, { libelle: "b" }]], { surFermeture });
  m.retirer("a");
  expect(surFermeture).not.toHaveBeenCalled();
  m.retirer("b");
  expect(surFermeture).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

test("REQ040_AC19_le_clavier_reste_aligne_sur_les_commandes_apres_un_retrait", () => {
  const choisi = vi.fn();
  const m = ouvrirReduits([[{ libelle: "a", surChoix: () => choisi("a") }, { libelle: "b", surChoix: () => choisi("b") }], [{ libelle: "c", surChoix: () => choisi("c") }]]);
  m.retirer("a");
  const cmds = [...m.racine.querySelectorAll('[role="menuitem"]')];
  cmds[0].focus();
  cle(cmds[0], "Enter");
  expect(choisi).toHaveBeenCalledWith("b");
});

test("REQ040_AC18_menu_plus_haut_que_la_fenetre_defile_et_placer_le_borne", () => {
  expect(regle(".ya-menu")).toContain("max-height: calc(100vh - 2 * var(--space-1))");
  expect(regle(".ya-menu")).toContain("overflow-y: auto");
  // Bouton du bas du rail : le menu, plus haut que la place dessous, est retourné puis borné à la fenêtre.
  expect(placer({ x: 52, y: 450 }, { largeur: 200, hauteur: 470 }, { largeur: 800, hauteur: 480 })).toEqual({ left: 52, top: 0 });
});

test("REQ056_AC12_menu_sous_un_bouton_d_en_tete_et_aria_expanded", () => {
  const b = document.createElement("button");
  b.textContent = "Conversations";
  b.getBoundingClientRect = () => ({ left: 120, right: 144, top: 40, bottom: 64, width: 24, height: 24 });
  document.body.append(b);
  b.focus();
  const surFermeture = vi.fn();
  const m = menu({ nom: "Conversations", ancre: b, surFermeture, groupes: [[{ libelle: "Corriger le test", touche: "14:32" }, { libelle: "Autre", touche: "hier" }]] });
  ouverts.push(m);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  // 4 px sous le bouton, aligné sur son bord gauche.
  expect(m.racine.style.left).toBe("120px");
  expect(m.racine.style.top).toBe("68px");
  // `touche` porte un texte qui n'est pas une touche, avec le même aspect.
  const t = m.racine.querySelector(".menu-touche");
  expect(t.textContent).toBe("14:32");
  expect(t.getAttribute("aria-hidden")).toBe("true");
  expect(m.racine.querySelector('[role="menuitem"]').textContent).toBe("Corriger le test14:32");
  // Un clic sur le bouton ferme le menu sans le rouvrir.
  const clic = vi.fn();
  b.addEventListener("click", clic);
  evt(b, "pointerdown");
  expect(surFermeture).toHaveBeenCalledTimes(1);
  expect(b.getAttribute("aria-expanded")).toBe("false");
  evt(b, "click");
  expect(clic).not.toHaveBeenCalled();
  expect(document.querySelector(".ya-menu")).toBeNull();
  expect(document.activeElement).toBe(b);
});

test("REQ056_AC12_menu_d_en_tete_decale_vers_la_gauche_s_il_ne_tient_pas", () => {
  const b = document.createElement("button");
  b.getBoundingClientRect = () => ({ left: 780, right: 800, top: 40, bottom: 64, width: 20, height: 24 });
  document.body.append(b);
  const largeur = window.innerWidth;
  window.innerWidth = 800;
  const espion = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
  try {
    const m = menu({ nom: "Conversations", ancre: b, surFermeture: () => {}, groupes: [[{ libelle: "Une conversation" }]] });
    ouverts.push(m);
    expect(m.racine.style.left).toBe("600px");
    expect(m.racine.style.top).toBe("68px");
    m.fermer();
  } finally {
    espion.mockRestore();
    window.innerWidth = largeur;
  }
  expect(() => menu({ nom: "x", ancre: {}, surFermeture: () => {}, groupes: [[{ libelle: "a" }]] })).toThrow(/ancre/);
});

test("REQ049_AC13_commande_desactivee_aria_disabled_focus_sans_aplat_entree_espace_clic_sans_effet", () => {
  const surChoix = vi.fn();
  const { m, items } = ouvrir({
    groupes: [[{ libelle: "Renommer", touche: "F2", desactive: true, surChoix }, { libelle: "Ajouter", surChoix: () => surChoix("a") }]],
  });
  expect(items[0].getAttribute("aria-disabled")).toBe("true");
  expect(items[1].hasAttribute("aria-disabled")).toBe(false);
  // Atteignable au clavier : Haut revient dessus.
  expect(document.activeElement).toBe(items[0]);
  cle(items[0], "ArrowDown");
  expect(document.activeElement).toBe(items[1]);
  cle(items[1], "ArrowUp");
  expect(document.activeElement).toBe(items[0]);
  cle(items[0], "Enter");
  cle(items[0], " ");
  items[0].click();
  evt(items[0], "mouseenter");
  expect(surChoix).not.toHaveBeenCalled();
  expect(document.body.contains(m.racine)).toBe(true);
  expect(document.activeElement).toBe(items[0]);
  // Les autres commandes agissent encore.
  items[1].click();
  expect(surChoix).toHaveBeenCalledWith("a");
});

test("REQ049_AC13_commande_desactivee_style_opacite_45_contour_sans_aplat", () => {
  expect(regle('.ya-menu .menu-commande[aria-disabled="true"] .menu-libelle')).toContain("opacity: .45");
  expect(regle('.ya-menu .menu-commande[aria-disabled="true"] .menu-touche')).toContain("opacity: .45");
  const f = regle('.ya-menu .menu-commande[aria-disabled="true"]:focus');
  expect(f).toContain("background: transparent");
  expect(f).toContain("color: var(--ink)");
  expect(f).toContain("outline: var(--trait) solid var(--accent-fg)");
  expect(f).toContain("outline-offset: calc(-1 * var(--trait))");
  expect(regle('.ya-menu .menu-commande[aria-disabled="true"]:focus .menu-touche')).toContain("opacity: .45");
});

test("REQ155_AC7_placer_dans_un_cadre_avec_marge", () => {
  const z = { gauche: 100, haut: 50, largeur: 400, hauteur: 300 };
  const t = { largeur: 180, hauteur: 100 };
  expect(placer({ x: 150, y: 80 }, t, z, 4)).toEqual({ left: 150, top: 80 });
  // Dépasse à droite : retourné à gauche du pointeur.
  expect(placer({ x: 450, y: 80 }, t, z, 4)).toEqual({ left: 270, top: 80 });
  // Dépasse en bas : retourné au-dessus du pointeur.
  expect(placer({ x: 150, y: 330 }, t, z, 4)).toEqual({ left: 150, top: 230 });
  // Retournement qui sort de la zone : borné à 4 px des bords.
  expect(placer({ x: 120, y: 340 }, { largeur: 180, hauteur: 320 }, z, 4)).toEqual({ left: 120, top: 54 });
  expect(placer({ x: 101, y: 51 }, t, z, 4)).toEqual({ left: 104, top: 54 });
  // Zone plus petite que le menu : coin à 4 px de celui de la zone.
  expect(placer({ x: 120, y: 70 }, { largeur: 500, hauteur: 400 }, z, 4)).toEqual({ left: 104, top: 54 });
  // Sans marge ni cadre décalé : comportement de la fenêtre.
  expect(placer({ x: 790, y: 50 }, { largeur: 180, hauteur: 200 }, { largeur: 800, hauteur: 480 })).toEqual({ left: 610, top: 50 });
});

function zoneAvecTailles() {
  const zone = document.createElement("div");
  zone.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 300 });
  document.body.append(zone);
  return zone;
}
const ouvrirDansZone = (zone, position, surFermeture = () => {}) => {
  const m = menu({ nom: "Actions sur la sélection", groupes: [[{ libelle: "Copier au format Klaxoon" }]], position, zone, surFermeture });
  ouverts.push(m);
  return m;
};

test("REQ155_AC7_menu_pose_dans_la_zone_au_pointeur_puis_borne", () => {
  const zone = zoneAvecTailles();
  const proto = Object.getOwnPropertyDescriptors(HTMLElement.prototype);
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 180 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 100 });
  try {
    const m = ouvrirDansZone(zone, { x: 150, y: 80 });
    expect(zone.contains(m.racine)).toBe(true);
    expect([m.racine.style.left, m.racine.style.top]).toEqual(["150px", "80px"]);
    m.fermer();
    const m2 = ouvrirDansZone(zone, { x: 490, y: 340 });
    expect([m2.racine.style.left, m2.racine.style.top]).toEqual(["310px", "240px"]);
    m2.fermer();
    const m3 = ouvrirDansZone(zone, { x: 101, y: 51 });
    expect([m3.racine.style.left, m3.racine.style.top]).toEqual(["104px", "54px"]);
    m3.fermer();
    zone.getBoundingClientRect = () => ({ left: 100, top: 50, width: 100, height: 60 });
    const m4 = ouvrirDansZone(zone, { x: 120, y: 70 });
    expect([m4.racine.style.left, m4.racine.style.top]).toEqual(["104px", "54px"]);
  } finally {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", proto.offsetWidth);
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", proto.offsetHeight);
  }
});

test("REQ155_AC7_zone_invalide_refusee_et_sans_zone_le_menu_est_dans_le_body", () => {
  expect(() => ouvrirDansZone({}, { x: 1, y: 1 })).toThrow(/zone/);
  const { m } = ouvrir();
  expect(m.racine.parentElement).toBe(document.body);
});

test("REQ155_AC9_un_cran_de_molette_sur_la_zone_ferme_le_menu_sans_preventDefault", () => {
  const zone = zoneAvecTailles();
  const surFermeture = vi.fn();
  const m = ouvrirDansZone(zone, { x: 150, y: 80 }, surFermeture);
  const e = new Event("wheel", { bubbles: true, cancelable: true });
  zone.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
  expect(m.racine.isConnected).toBe(false);
  expect(surFermeture).toHaveBeenCalledTimes(1);
  zone.dispatchEvent(new Event("wheel"));
  expect(surFermeture).toHaveBeenCalledTimes(1);
});

function boutonFormulaire(rect) {
  const b = document.createElement("button");
  b.textContent = "Ajouter un déclencheur";
  b.setAttribute("aria-haspopup", "menu");
  b.setAttribute("aria-expanded", "false");
  b.getBoundingClientRect = () => rect;
  document.body.append(b);
  b.focus();
  return b;
}

test("REQ163_AC6_menu_d_un_bouton_de_formulaire_aria_expanded_et_echap_rend_le_focus", () => {
  const b = boutonFormulaire({ left: 60, right: 200, top: 100, bottom: 128, width: 140, height: 28 });
  const surChoix = vi.fn();
  const m = menu({ nom: "Ajouter un déclencheur", ancre: b, surFermeture: () => {}, groupes: [[{ libelle: "Fichier", surChoix }, { libelle: "Dossier" }]] });
  ouverts.push(m);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  expect(m.racine.getAttribute("aria-label")).toBe("Ajouter un déclencheur");
  expect(m.racine.style.left).toBe("60px");
  expect(m.racine.style.top).toBe("132px");
  expect(document.activeElement.textContent).toBe("Fichier");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(document.querySelector(".ya-menu")).toBeNull();
  expect(b.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(b);
  expect(surChoix).not.toHaveBeenCalled();
});

test("REQ163_AC6_menu_retourne_au_dessus_du_bouton_s_il_manque_de_place_en_bas", () => {
  const hauteurFenetre = window.innerHeight;
  window.innerHeight = 300;
  const espion = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);
  try {
    const b = boutonFormulaire({ left: 60, right: 200, top: 250, bottom: 278, width: 140, height: 28 });
    const m = menu({ nom: "Ajouter un déclencheur", ancre: b, surFermeture: () => {}, groupes: [[{ libelle: "Fichier" }]] });
    ouverts.push(m);
    // 4 px au-dessus du bouton : 250 - 4 - 120.
    expect(m.racine.style.top).toBe("126px");
    m.fermer();
    // De la place dessous : le menu reste dessous.
    const c = boutonFormulaire({ left: 60, right: 200, top: 20, bottom: 48, width: 140, height: 28 });
    const n = menu({ nom: "Ajouter un déclencheur", ancre: c, surFermeture: () => {}, groupes: [[{ libelle: "Fichier" }]] });
    ouverts.push(n);
    expect(n.racine.style.top).toBe("52px");
    n.fermer();
  } finally {
    espion.mockRestore();
    window.innerHeight = hauteurFenetre;
  }
});

test("REQ163_AC6_bouton_secondaire_ouvert_garde_son_contour_et_prend_le_fond", () => {
  expect(regle('.ya-btn[aria-expanded="true"]')).toContain("background: var(--bg-400)");
});

// Bouton du rail posé à `rect`, dans une fenêtre de 800 × 480 ; `largeur` et `hauteur` : taille du menu.
function dansFenetre(rect, fn, { largeur = 200, hauteur = 80 } = {}) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  window.innerWidth = 800;
  window.innerHeight = 480;
  const a = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(largeur);
  const b = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(hauteur);
  try {
    const bt = bouton({ icone: "asterisk", nomAccessible: "Claude", menuContextuel: () => {} });
    bt.getBoundingClientRect = () => ({ left: rect.left, right: rect.left + 48, top: rect.top, bottom: rect.top + 48, width: 48, height: 48 });
    document.body.append(bt.enveloppe);
    return fn(bt);
  } finally {
    a.mockRestore();
    b.mockRestore();
    window.innerWidth = w;
    window.innerHeight = h;
  }
}
const groupesEnv = [[{ libelle: "dev" }, { libelle: "local" }, { libelle: "prod" }]];

test("REQ183_AC7_menu_du_rail_a_droite_du_bouton_role_nom_focus_clavier_et_echap_rend_le_focus", () => {
  dansFenetre({ left: 0, top: 100 }, (bt) => {
    bt.focus();
    const m = menu({ nom: "Nouveau shell avec un environnement", ancre: bt, ancrage: "rail-gauche", surFermeture: () => {}, groupes: groupesEnv });
    ouverts.push(m);
    expect(m.racine.getAttribute("role")).toBe("menu");
    expect(m.racine.getAttribute("aria-label")).toBe("Nouveau shell avec un environnement");
    // 4 px à droite du bouton (bord droit 48), à la hauteur de son haut.
    expect(m.racine.style.left).toBe("52px");
    expect(m.racine.style.top).toBe("100px");
    expect(bt.getAttribute("aria-expanded")).toBe("true");
    const items = [...m.racine.querySelectorAll('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);
    cle(items[0], "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    cle(items[1], "ArrowUp");
    expect(document.activeElement).toBe(items[0]);
    cle(items[0], "Escape");
    expect(document.querySelector(".ya-menu")).toBeNull();
    expect(bt.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(bt);
    // Entrée choisit la commande.
    const surChoix = vi.fn();
    const m2 = menu({ nom: "x", ancre: bt, ancrage: "rail-gauche", surFermeture: () => {}, groupes: [[{ libelle: "prod", surChoix }]] });
    ouverts.push(m2);
    cle(m2.racine.querySelector('[role="menuitem"]'), "Enter");
    expect(surChoix).toHaveBeenCalledTimes(1);
  });
});

test("REQ183_AC7_menu_du_rail_droit_en_miroir_et_remonte_pour_tenir_dans_800_x_480", () => {
  // Rail droit : bord droit du menu à 4 px du bord gauche du bouton (752) → gauche = 752 - 4 - 200.
  dansFenetre({ left: 752, top: 100 }, (bt) => {
    const m = menu({ nom: "Nouvelle session Claude avec un environnement", ancre: bt, ancrage: "rail-droit", surFermeture: () => {}, groupes: groupesEnv });
    ouverts.push(m);
    expect(m.racine.style.left).toBe("548px");
    expect(m.racine.style.top).toBe("100px");
    m.fermer();
  });
  // Bouton près du bas : remonté pour rester entier (480 - 80 - 4).
  dansFenetre({ left: 0, top: 432 }, (bt) => {
    const m = menu({ nom: "x", ancre: bt, ancrage: "rail-gauche", surFermeture: () => {}, groupes: groupesEnv });
    ouverts.push(m);
    expect(m.racine.style.top).toBe("396px");
    m.fermer();
  });
});

test("REQ183_AC7_menu_du_rail_largeur_de_la_plus_longue_et_coupure_avec_title", () => {
  expect(regle(".ya-menu-rail")).toMatch(/width: max-content/);
  expect(regle(".ya-menu-rail")).toMatch(/max-width: calc\(100vw - 2 \* var\(--space-1\)\)/);
  expect(regle(".ya-menu-rail .menu-libelle")).toMatch(/text-overflow: ellipsis/);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function () {
    return this.textContent.length > 20 ? 500 : 50;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  try {
    dansFenetre({ left: 0, top: 100 }, (bt) => {
      const longue = "variable-tres-longue-pour-la-fenetre";
      const m = menu({ nom: "x", ancre: bt, ancrage: "rail-gauche", surFermeture: () => {}, groupes: [[{ libelle: "dev" }, { libelle: longue }]] });
      ouverts.push(m);
      const l = [...m.racine.querySelectorAll(".menu-libelle")];
      expect(l[0].hasAttribute("title")).toBe(false);
      expect(l[1].title).toBe(longue);
      m.fermer();
    });
  } finally {
    vi.restoreAllMocks();
  }
  expect(() => menu({ nom: "x", ancrage: "rail-gauche", position: { x: 1, y: 1 }, surFermeture: () => {}, groupes: [[{ libelle: "a" }]] })).toThrow(/ancrage/);
});

test("REQ183_AC7_commandes_par_promesse_le_menu_s_ouvre_a_l_arrivee_un_second_appel_n_en_ouvre_pas_un_autre", async () => {
  await dansFenetre({ left: 0, top: 100 }, async (bt) => {
    let rendre;
    const commandes = vi.fn(() => new Promise((r) => (rendre = r)));
    const premier = menuDuRail({ nom: "x", commandes, ancre: bt, ancrage: "rail-gauche" });
    const second = await menuDuRail({ nom: "x", commandes, ancre: bt, ancrage: "rail-gauche" });
    expect(second).toBeNull();
    expect(commandes).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".ya-menu")).toBeNull();
    rendre(groupesEnv);
    const m = await premier;
    ouverts.push(m);
    expect(document.querySelectorAll(".ya-menu")).toHaveLength(1);
    expect(m.racine.textContent).not.toMatch(/Chargement/);
    // Relues à chaque ouverture.
    m.fermer();
    commandes.mockResolvedValueOnce([[{ libelle: "delta" }]]);
    const m2 = await menuDuRail({ nom: "x", commandes, ancre: bt, ancrage: "rail-gauche" });
    ouverts.push(m2);
    expect(commandes).toHaveBeenCalledTimes(2);
    expect(m2.racine.textContent).toBe("delta");
  });
});

test("REQ183_AC8_commande_desactivee_seule_prend_le_focus_avec_contour_entree_ne_fait_rien", () => {
  dansFenetre({ left: 0, top: 100 }, (bt) => {
    const surChoix = vi.fn();
    const m = menu({ nom: "x", ancre: bt, ancrage: "rail-gauche", surFermeture: () => {}, groupes: [[{ libelle: "Aucun environnement. Créez-en un avec Ctrl+P, puis > Environnements.", desactive: true, surChoix }]] });
    ouverts.push(m);
    const c = m.racine.querySelector('[role="menuitem"]');
    expect(c.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(c);
    expect(regle('.ya-menu .menu-commande[aria-disabled="true"]:focus')).toMatch(/outline: var\(--trait\) solid var\(--accent-fg\)/);
    cle(c, "Enter");
    expect(surChoix).not.toHaveBeenCalled();
    expect(document.querySelector(".ya-menu")).not.toBeNull();
  });
});

test("REQ204_AC7_detail_lu_avec_le_libelle_et_menu_aligne_sur_le_bord_droit_du_bouton", () => {
  const b = bouton({ libelle: "Modèles", variante: "secondaire", ouvreMenu: true });
  document.body.append(b);
  b.style.cssText = "position:fixed;left:40px;top:10px;width:100px";
  b.getBoundingClientRect = () => ({ left: 40, right: 400, top: 10, bottom: 36, width: 360, height: 26 });
  const largeur = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 200 });
  const m = menu({ nom: "Modèles", ancre: b, alignement: "droite", groupes: [[{ libelle: "Chaque lundi à 9 h", detail: "0 9 * * 1", surChoix: () => {} }, { libelle: "Autre", touche: "Ctrl+X" }]], surFermeture: () => {} });
  ouverts.push(m);
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", largeur);
  // bord droit du menu = bord droit du bouton (400) : coin gauche à 400 - 200
  expect(m.racine.style.left).toBe("200px");
  const [a, autre] = m.racine.querySelectorAll('[role="menuitem"]');
  expect(a.getAttribute("aria-label")).toBe("Chaque lundi à 9 h, 0 9 * * 1");
  expect(a.querySelector(".menu-detail").textContent).toBe("0 9 * * 1");
  expect(a.querySelector(".menu-detail").hasAttribute("aria-hidden")).toBe(false);
  expect(autre.hasAttribute("aria-label")).toBe(false);
  expect(m.racine.classList.contains("ya-menu-detail")).toBe(true);
  expect(regle(".ya-menu-detail")).toContain("width: max-content");
  expect(regle(".ya-menu .menu-detail")).toContain("var(--font-mono)");
  expect(regle(".ya-menu .menu-detail")).toContain("var(--ink-muted)");
  expect(regle(".ya-menu .menu-commande:focus .menu-detail")).toContain("var(--on-accent)");
  // `alignement` demande une ancre
  expect(() => menu({ nom: "x", position: { x: 0, y: 0 }, alignement: "droite", groupes: [[{ libelle: "a" }]], surFermeture: () => {} })).toThrow(/alignement/);
});

test("REQ208_AC9_menu_au_clavier_sous_la_cellule_de_l_onglet_puis_retourne_au_dessus", () => {
  const c = document.createElement("span");
  c.className = "onglet-cellule";
  c.getBoundingClientRect = () => ({ left: 90, right: 190, top: 500, bottom: 522, width: 100, height: 22 });
  document.body.append(c);
  const hauteur = window.innerHeight;
  const espion = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(40);
  try {
    window.innerHeight = 800;
    const m = menu({ nom: "Actions sur shell 2", ancre: c, surFermeture: () => {}, groupes: [[{ libelle: "Renommer l'onglet…" }]] });
    ouverts.push(m);
    expect(m.racine.style.left).toBe("90px");
    expect(m.racine.style.top).toBe("526px");
    expect(document.activeElement.textContent).toBe("Renommer l'onglet…");
    m.fermer();
    // Plus de place en bas : retourné 4 px au-dessus de la cellule.
    window.innerHeight = 540;
    const n = menu({ nom: "Actions sur shell 2", ancre: c, surFermeture: () => {}, groupes: [[{ libelle: "Renommer l'onglet…" }]] });
    ouverts.push(n);
    expect(n.racine.style.top).toBe("456px");
    n.fermer();
  } finally {
    espion.mockRestore();
    window.innerHeight = hauteur;
  }
});

// --- Commande à sous-menu (REQ-034, DEC-133) ---
function ouvrirSous({ surChoix = vi.fn() } = {}) {
  const m = menu({
    nom: "Actions sur src/main.rs",
    position: { x: 10, y: 10 },
    surFermeture: vi.fn(),
    groupes: [
      [
        {
          libelle: "Nouveau…",
          sousMenu: [
            { libelle: "Nouveau fichier", surChoix: () => surChoix("nf") },
            { libelle: "Nouveau dossier", surChoix: () => surChoix("nd") },
            { libelle: "Nouveau whiteboard", surChoix: () => surChoix("nw") },
          ],
        },
      ],
      [{ libelle: "Copier", touche: "Ctrl+C", surChoix: () => surChoix("copier") }, { libelle: "Coller", surChoix: () => surChoix("coller") }],
    ],
  });
  ouverts.push(m);
  const [nouveau, copier, coller] = m.racine.querySelectorAll('[role="menuitem"]');
  const sousMenu = () => document.querySelector('[role="menu"][aria-labelledby]');
  const sousItems = () => [...(sousMenu()?.querySelectorAll('[role="menuitem"]') ?? [])];
  return { m, nouveau, copier, coller, sousMenu, sousItems, surChoix };
}

test("REQ034_AC14_commande_a_sous_menu_roles_aria_chevron_sans_touche", () => {
  const { nouveau, copier, sousMenu, sousItems } = ouvrirSous();
  expect(nouveau.getAttribute("aria-haspopup")).toBe("menu");
  expect(nouveau.getAttribute("aria-expanded")).toBe("false");
  expect(copier.hasAttribute("aria-haspopup")).toBe(false);
  expect(nouveau.querySelector(".menu-touche")).toBeNull();
  expect(sousMenu()).toBeNull();
  cle(nouveau, "ArrowRight");
  expect(nouveau.getAttribute("aria-expanded")).toBe("true");
  const s = sousMenu();
  expect(s.getAttribute("role")).toBe("menu");
  expect(s.getAttribute("aria-labelledby")).toBe(nouveau.id);
  expect(sousItems().map((i) => i.textContent)).toEqual(["Nouveau fichier", "Nouveau dossier", "Nouveau whiteboard"]);
  expect(sousItems().every((i) => i.tabIndex === -1)).toBe(true);
  expect(s.querySelector('[role="separator"]')).toBeNull();
  expect(s.getAttribute("popover")).toBe("manual");
});

test("REQ034_AC28_chevron_aria_hidden_nom_inchange_clic_focus_premiere_survol_focus_reste", () => {
  const { nouveau, sousItems } = ouvrirSous();
  const chevron = nouveau.querySelector(".menu-chevron");
  expect(chevron.getAttribute("aria-hidden")).toBe("true");
  expect(chevron.querySelector("svg").getAttribute("data-icone")).toBe("chevron");
  expect(nouveau.querySelector(".menu-libelle").textContent).toBe("Nouveau…");
  expect(nouveau.hasAttribute("aria-label")).toBe(false);
  // Survol : le sous-menu s'ouvre, le focus reste sur « Nouveau… ».
  evt(nouveau, "mouseenter");
  expect(nouveau.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(nouveau);
  // Clic : le focus va sur la première commande, et nouveau n'a plus le focus donc pas l'aplat.
  nouveau.click();
  expect(document.activeElement).toBe(sousItems()[0]);
  expect(document.activeElement).not.toBe(nouveau);
  expect(regle(".ya-menu .menu-chevron")).toContain("opacity: .75");
  expect(regle(".ya-menu .menu-commande:focus .menu-chevron")).toContain("opacity: 1");
});

test("REQ034_AC20_un_seul_aplat_accent_et_etat_ouverte_sur_bg_400", () => {
  const { nouveau, copier, sousItems } = ouvrirSous();
  expect(regle('.ya-menu .menu-commande[aria-expanded="true"]:not(:focus)')).toContain("background: var(--bg-400)");
  expect(regle('.ya-menu .menu-commande[aria-expanded="true"]:not(:focus)')).toContain("color: var(--ink)");
  cle(nouveau, "Enter");
  evt(sousItems()[1], "mouseenter");
  // Un seul élément a le focus, menu et sous-menu confondus.
  const focus = [...document.querySelectorAll('[role="menuitem"]')].filter((e) => e === document.activeElement);
  expect(focus).toEqual([sousItems()[1]]);
  expect(nouveau.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).not.toBe(nouveau);
  expect(document.activeElement).not.toBe(copier);
});

test("REQ034_AC26_clavier_ouverture_navigation_fermetures_et_choix", () => {
  const { m, nouveau, sousMenu, sousItems, surChoix } = ouvrirSous();
  for (const touche of ["ArrowRight", "Enter", " "]) {
    cle(nouveau, touche);
    expect(document.activeElement).toBe(sousItems()[0]);
    cle(document.activeElement, "ArrowLeft");
    expect(sousMenu()).toBeNull();
    expect(document.activeElement).toBe(nouveau);
    expect(nouveau.getAttribute("aria-expanded")).toBe("false");
  }
  nouveau.click();
  const [a, b, c] = sousItems();
  cle(a, "ArrowUp");
  expect(document.activeElement).toBe(c);
  cle(c, "ArrowDown");
  expect(document.activeElement).toBe(a);
  cle(a, "ArrowDown");
  expect(document.activeElement).toBe(b);
  cle(b, "End");
  expect(document.activeElement).toBe(c);
  cle(c, "Home");
  expect(document.activeElement).toBe(a);
  // Droite ne fait rien dans le sous-menu.
  cle(a, "ArrowRight");
  expect(document.activeElement).toBe(a);
  // Échap ferme le seul sous-menu, le menu reste.
  cle(a, "Escape");
  expect(sousMenu()).toBeNull();
  expect(document.body.contains(m.racine)).toBe(true);
  expect(document.activeElement).toBe(nouveau);
  // Tab depuis le sous-menu ferme les deux.
  nouveau.click();
  cle(document.activeElement, "Tab");
  expect(sousMenu()).toBeNull();
  expect(document.body.contains(m.racine)).toBe(false);
  expect(surChoix).not.toHaveBeenCalled();
});

test("REQ034_AC26_choix_ferme_les_deux_puis_agit_et_un_seul_sous_menu", () => {
  const ordre = [];
  const { m, nouveau, sousMenu, sousItems } = ouvrirSous({ surChoix: (n) => ordre.push([n, document.body.contains(m.racine), sousMenu() !== null]) });
  nouveau.click();
  cle(sousItems()[0], "ArrowDown");
  cle(sousItems()[1], "Enter");
  expect(ordre).toEqual([["nd", false, false]]);
  expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
  // Clic dans le sous-menu.
  const r = ouvrirSous();
  r.nouveau.click();
  r.sousItems()[2].click();
  expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
  // Un clic ailleurs ferme les deux ; un clic dans le sous-menu ne ferme rien.
  const t = ouvrirSous();
  t.nouveau.click();
  evt(t.sousItems()[0], "pointerdown");
  expect(t.sousMenu()).not.toBeNull();
  evt(document.body, "pointerdown");
  expect(document.querySelectorAll('[role="menu"]').length).toBe(0);
});

test("REQ034_AC26_Bas_depuis_le_menu_ferme_le_sous_menu_ouvert_au_survol", () => {
  const { nouveau, copier, sousMenu } = ouvrirSous();
  evt(nouveau, "mouseenter");
  expect(sousMenu()).not.toBeNull();
  cle(nouveau, "ArrowDown");
  expect(document.activeElement).toBe(copier);
  expect(sousMenu()).toBeNull();
});

test("REQ034_AC27_AC29_placerSousMenu_haut_aligne_retourne_et_remonte", () => {
  const fenetre = { largeur: 1280, hauteur: 800 };
  const taille = { largeur: 220, hauteur: 100 };
  // Bord gauche au bord droit de la commande, 4 px plus haut.
  expect(placerSousMenu({ left: 10, right: 230, top: 40, bottom: 66 }, taille, fenetre)).toEqual({ left: 230, top: 36 });
  // Sans place à droite (à 4 px du bord) : retourné à gauche de la commande.
  expect(placerSousMenu({ left: 900, right: 1100, top: 40, bottom: 66 }, taille, fenetre)).toEqual({ left: 680, top: 36 });
  expect(placerSousMenu({ left: 900, right: 1056, top: 40, bottom: 66 }, taille, fenetre).left).toBe(1056);
  expect(placerSousMenu({ left: 900, right: 1057, top: 40, bottom: 66 }, taille, fenetre).left).toBe(680);
  // Dépasse en bas : remonté à 4 px du bas.
  expect(placerSousMenu({ left: 10, right: 230, top: 760, bottom: 786 }, taille, fenetre)).toEqual({ left: 230, top: 696 });
  // Jamais au-dessus de 4 px du haut.
  expect(placerSousMenu({ left: 10, right: 230, top: 0, bottom: 26 }, taille, fenetre).top).toBe(4);
});

test("REQ034_AC29_sous_menu_place_par_la_commande_le_menu_immobile", () => {
  const { m, nouveau, sousMenu } = ouvrirSous();
  const avant = [m.racine.style.left, m.racine.style.top];
  nouveau.getBoundingClientRect = () => ({ left: 14, right: 234, top: 40, bottom: 66, width: 220, height: 26 });
  cle(nouveau, "ArrowRight");
  expect(sousMenu().style.left).toBe("234px");
  expect(sousMenu().style.top).toBe("36px");
  expect([m.racine.style.left, m.racine.style.top]).toEqual(avant);
});

test("REQ034_AC30_survol_d_une_autre_commande_ferme_le_sous_menu_apres_300_ms_sauf_entree", () => {
  vi.useFakeTimers();
  try {
    const { nouveau, copier, coller, sousMenu, sousItems } = ouvrirSous();
    evt(nouveau, "mouseenter");
    evt(copier, "mouseenter");
    expect(document.activeElement).toBe(copier);
    vi.advanceTimersByTime(200);
    expect(sousMenu()).not.toBeNull();
    vi.advanceTimersByTime(200);
    expect(sousMenu()).toBeNull();
    expect(nouveau.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(copier);
    // Entrée dans le sous-menu avant 300 ms : il reste.
    evt(nouveau, "mouseenter");
    evt(copier, "mouseenter");
    vi.advanceTimersByTime(100);
    evt(sousItems()[2], "mouseenter");
    vi.advanceTimersByTime(1000);
    expect(sousMenu()).not.toBeNull();
    expect(document.activeElement).toBe(sousItems()[2]);
    // Entrée par le conteneur du sous-menu : il reste aussi.
    evt(copier, "mouseenter");
    vi.advanceTimersByTime(100);
    evt(sousMenu(), "mouseenter");
    vi.advanceTimersByTime(1000);
    expect(sousMenu()).not.toBeNull();
    // Sortie des deux menus sans survoler de commande : ils restent.
    evt(sousMenu(), "mouseleave");
    evt(document.body, "mouseleave");
    vi.advanceTimersByTime(1000);
    expect(sousMenu()).not.toBeNull();
    // Un nouveau survol de « Nouveau… » annule la fermeture en attente.
    evt(coller, "mouseenter");
    vi.advanceTimersByTime(100);
    evt(nouveau, "mouseenter");
    vi.advanceTimersByTime(1000);
    expect(sousMenu()).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("REQ034_AC14_sousMenu_invalide_ou_avec_touche_est_refuse", () => {
  const base = { nom: "n", position: { x: 0, y: 0 }, surFermeture: () => {} };
  expect(() => menu({ ...base, groupes: [[{ libelle: "A", sousMenu: [] }]] })).toThrow(/sousMenu/);
  expect(() => menu({ ...base, groupes: [[{ libelle: "A", touche: "x", sousMenu: [{ libelle: "B" }] }]] })).toThrow(/sousMenu/);
});

test("REQ034_AC26_Echap_sur_le_menu_avec_sous_menu_ouvert_au_survol_ferme_les_deux", () => {
  const { m, nouveau, sousMenu } = ouvrirSous();
  evt(nouveau, "mouseenter");
  expect(sousMenu()).not.toBeNull();
  cle(nouveau, "Escape");
  expect(sousMenu()).toBeNull();
  expect(document.body.contains(m.racine)).toBe(false);
});

test("REQ034_AC26_un_seul_sous_menu_a_la_fois", () => {
  const m = menu({
    nom: "n",
    position: { x: 0, y: 0 },
    surFermeture: vi.fn(),
    groupes: [[{ libelle: "Un…", sousMenu: [{ libelle: "A" }] }, { libelle: "Deux…", sousMenu: [{ libelle: "B" }] }]],
  });
  ouverts.push(m);
  const [un, deux] = m.racine.querySelectorAll('[role="menuitem"]');
  evt(un, "mouseenter");
  evt(deux, "mouseenter");
  const menus = document.querySelectorAll('[role="menu"][aria-labelledby]');
  expect(menus.length).toBe(1);
  expect(menus[0].getAttribute("aria-labelledby")).toBe(deux.id);
  expect(un.getAttribute("aria-expanded")).toBe("false");
  expect(deux.getAttribute("aria-expanded")).toBe("true");
});

// C-013 « Actions de code » (REQ-231) : menu sous la ligne du curseur.
const actionsCode = [[{ libelle: "Importer foo" }, { libelle: "Ignorer" }]];
function avecTaille(largeur, hauteur, f) {
  const w = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(largeur);
  const h = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(hauteur);
  try {
    f();
  } finally {
    w.mockRestore();
    h.mockRestore();
  }
}

test("REQ231_AC8_menu_sous_la_ligne_du_curseur_a_sa_colonne_puis_retourne_au_dessus_pres_du_bas", () => {
  avecTaille(260, 80, () => {
    const m = menu({ nom: "Actions de code", ligne: { x: 300, haut: 100, bas: 120 }, surFermeture: () => {}, groupes: actionsCode });
    ouverts.push(m);
    expect(m.racine.style.left).toBe("300px");
    expect(m.racine.style.top).toBe("124px");
    expect(m.racine.classList.contains("ya-menu-ligne")).toBe(true);
    m.fermer();
    // Près du bas (fenêtre de 768 px) : le bas du menu est 4 px au-dessus du haut de la ligne.
    const bas = menu({ nom: "Actions de code", ligne: { x: 300, haut: 700, bas: 720 }, surFermeture: () => {}, groupes: actionsCode });
    ouverts.push(bas);
    expect(bas.racine.style.top).toBe("616px");
    bas.fermer();
    // Près du bord droit : décalé vers la gauche.
    const droite = menu({ nom: "Actions de code", ligne: { x: 1000, haut: 100, bas: 120 }, surFermeture: () => {}, groupes: actionsCode });
    ouverts.push(droite);
    expect(droite.racine.style.left).toBe("764px");
    droite.fermer();
  });
});

test("REQ231_AC8_haut_sur_la_premiere_action_donne_la_derniere_et_tab_ferme", () => {
  const surFermeture = vi.fn();
  const m = menu({ nom: "Actions de code", ligne: { x: 10, haut: 10, bas: 30 }, surFermeture, groupes: actionsCode });
  ouverts.push(m);
  const [a, b] = m.racine.querySelectorAll('[role="menuitem"]');
  expect(document.activeElement).toBe(a);
  cle(a, "ArrowUp");
  expect(document.activeElement).toBe(b);
  cle(b, "Tab");
  expect(surFermeture).toHaveBeenCalledTimes(1);
  expect(m.racine.isConnected).toBe(false);
});

test("REQ231_AC8_titre_de_200_caracteres_coupe_largeur_au_plus_480_px_et_title_entier", () => {
  expect(regle(".ya-menu-ligne")).toMatch(/width: max-content/);
  expect(regle(".ya-menu-ligne")).toMatch(/max-width: var\(--largeur-info-bulle-max\)/);
  expect(regle(".ya-menu-ligne .menu-libelle")).toMatch(/text-overflow: ellipsis/);
  expect(regle(".menu")).toMatch(/min-width: var\(--largeur-menu-min\)/);
  const titre = "Add `use crate::reseau::serveur::Serveur` ".repeat(5).slice(0, 200);
  expect(titre).toHaveLength(200);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function () {
    return this.textContent.length > 20 ? 900 : 50;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  try {
    const m = menu({ nom: "Actions de code", ligne: { x: 10, haut: 10, bas: 30 }, surFermeture: () => {}, groupes: [[{ libelle: "Ignorer" }, { libelle: titre }]] });
    ouverts.push(m);
    const l = [...m.racine.querySelectorAll(".menu-libelle")];
    expect(l[0].hasAttribute("title")).toBe(false);
    expect(l[1].title).toBe(titre);
    m.fermer();
  } finally {
    vi.restoreAllMocks();
  }
});

test("REQ231_AC8_ligne_incomplete_ou_avec_ancre_refusee", () => {
  const g = actionsCode;
  expect(() => menu({ nom: "x", ligne: { x: 1, haut: 2 }, surFermeture: () => {}, groupes: g })).toThrow(/ligne/);
  expect(() => menu({ nom: "x", ligne: { x: 1, haut: 2, bas: 3 }, position: { x: 1, y: 1 }, surFermeture: () => {}, groupes: g })).toThrow(/ligne/);
});
