import { readFileSync } from "node:fs";
import { bouton } from "./bouton.js";
import { expect, test, vi } from "vitest";
import { onglets } from "./onglets.js";

const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
const regle = (sel) => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) if (m[1].split(",").map((s) => s.trim()).includes(sel)) return m[2].replace(/\s+/g, " ");
  throw new Error(`règle absente : ${sel}`);
};

const rail = () =>
  onglets({
    orientation: "verticale",
    actif: "f",
    onglets: [
      { id: "f", libelle: "F", nomAccessible: "Fichiers" },
      { id: "r", libelle: "R", nomAccessible: "Recherche" },
      { id: "g", libelle: "G", nomAccessible: "Git" },
    ],
  });
const tab = (r, i) => r.querySelectorAll('[role="tab"]')[i];
const touche = (el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

test("REQ028_AC4_rail_tablist_vertical_noms_et_aria_selected", () => {
  const r = rail();
  document.body.append(r);
  expect(r.getAttribute("role")).toBe("tablist");
  expect(r.getAttribute("aria-orientation")).toBe("vertical");
  const t = r.querySelectorAll('[role="tab"]');
  expect([...t].map((x) => x.textContent)).toEqual(["F", "R", "G"]);
  expect([...t].map((x) => x.getAttribute("aria-label"))).toEqual(["Fichiers", "Recherche", "Git"]);
  expect([...t].map((x) => x.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
});

test("REQ028_AC4_horizontale_par_defaut", () => {
  const r = onglets({ onglets: [{ id: "a", libelle: "a.rs" }], actif: "a" });
  expect(r.getAttribute("aria-orientation")).toBe("horizontal");
  expect(tab(r, 0).hasAttribute("aria-label")).toBe(true);
  expect(tab(r, 0).getAttribute("aria-label")).toBe("a.rs");
});

test("REQ028_AC7_un_seul_arret_de_tabulation_sur_l_onglet_actif", () => {
  const r = rail();
  expect([...r.querySelectorAll('[role="tab"]')].map((x) => x.tabIndex)).toEqual([0, -1, -1]);
});

test("REQ028_AC4_fleches_changent_l_onglet_et_le_focus_suit", () => {
  const surChoix = vi.fn();
  const r = onglets({
    orientation: "verticale",
    actif: "f",
    surChoix,
    onglets: [{ id: "f", libelle: "F" }, { id: "r", libelle: "R" }, { id: "g", libelle: "G" }],
  });
  document.body.append(r);
  tab(r, 0).focus();
  touche(tab(r, 0), "ArrowDown");
  expect(surChoix).toHaveBeenLastCalledWith("r");
  expect(document.activeElement).toBe(tab(r, 1));
  expect(tab(r, 1).getAttribute("aria-selected")).toBe("true");
  expect(tab(r, 0).getAttribute("aria-selected")).toBe("false");
  touche(tab(r, 1), "End");
  expect(document.activeElement).toBe(tab(r, 2));
  touche(tab(r, 2), "ArrowDown");
  expect(document.activeElement).toBe(tab(r, 0));
  touche(tab(r, 0), "ArrowUp");
  expect(document.activeElement).toBe(tab(r, 2));
  touche(tab(r, 2), "Home");
  expect(document.activeElement).toBe(tab(r, 0));
  expect(surChoix).toHaveBeenLastCalledWith("f");
});

test("REQ028_AC4_horizontale_utilise_gauche_droite", () => {
  const r = onglets({ actif: "a", onglets: [{ id: "a", libelle: "a" }, { id: "b", libelle: "b" }] });
  document.body.append(r);
  tab(r, 0).focus();
  touche(tab(r, 0), "ArrowDown");
  expect(document.activeElement).toBe(tab(r, 0));
  touche(tab(r, 0), "ArrowRight");
  expect(document.activeElement).toBe(tab(r, 1));
});

test("REQ028_AC4_clic_choisit", () => {
  const surChoix = vi.fn();
  const r = onglets({ actif: "a", surChoix, onglets: [{ id: "a", libelle: "a" }, { id: "b", libelle: "b" }] });
  tab(r, 1).click();
  expect(surChoix).toHaveBeenCalledWith("b");
  expect(tab(r, 1).getAttribute("aria-selected")).toBe("true");
});

test("REQ276_AC10 onglet de comparaison : icône git-compare, info-bulle, point, question, croix, sans couleur de statut", () => {
  const r = onglets({
    actif: "comparaison",
    onglets: [{ id: "comparaison", libelle: "Comparer avec main", icone: "git-compare", titre: "Comparer les fichiers locaux avec main (a41c2e7)", modifie: true, question: true, fermable: true }],
  });
  const t = tab(r, 0);
  expect(t.querySelector("svg")).not.toBeNull();
  expect(t.title).toBe("Comparer les fichiers locaux avec main (a41c2e7)");
  expect(t.hasAttribute("data-modifie")).toBe(true);
  expect(t.querySelector(".onglet-question")).not.toBeNull();
  expect(t.getAttribute("aria-label")).toBe("Comparer avec main, non sauvegardé, question en attente");
  expect(t.querySelector(".onglet-nom").className).toBe("onglet-nom");
  expect(r.querySelector(".onglet-fermer")).not.toBeNull();
});

test("REQ028_AC4_modifie_et_question_dans_le_nom_accessible", () => {
  const r = onglets({
    actif: "a",
    onglets: [
      { id: "a", libelle: "a.rs", modifie: true },
      { id: "b", libelle: "b.rs", question: true },
      { id: "c", libelle: "c.rs", modifie: true, question: true },
    ],
  });
  expect(tab(r, 0).hasAttribute("data-modifie")).toBe(true);
  expect(tab(r, 0).textContent).not.toContain("●");
  expect(tab(r, 1).hasAttribute("data-modifie")).toBe(false);
  expect(tab(r, 0).getAttribute("aria-label")).toBe("a.rs, non sauvegardé");
  expect(tab(r, 1).textContent).toContain("!");
  expect(tab(r, 1).querySelector(".onglet-question")).not.toBeNull();
  expect(tab(r, 1).getAttribute("aria-label")).toBe("b.rs, question en attente");
  expect(tab(r, 2).getAttribute("aria-label")).toBe("c.rs, non sauvegardé, question en attente");
});

test("REQ028_AC4_fermeture_par_bouton_et_par_suppr", () => {
  const surFermer = vi.fn();
  const r = onglets({ actif: "a", surFermer, onglets: [{ id: "a", libelle: "a.rs", fermable: true }, { id: "b", libelle: "b.rs" }] });
  const x = r.querySelector(".onglet-fermer");
  expect(x.getAttribute("aria-label")).toBe("Fermer a.rs");
  expect(x.tabIndex).toBe(-1);
  expect(r.querySelectorAll(".onglet-fermer").length).toBe(1);
  x.click();
  expect(surFermer).toHaveBeenCalledWith("a", "croix");
  surFermer.mockClear();
  touche(tab(r, 0), "Delete");
  expect(surFermer).toHaveBeenCalledWith("a", "touche");
  surFermer.mockClear();
  touche(tab(r, 1), "Delete");
  expect(surFermer).not.toHaveBeenCalled();
});

test("REQ028_AC8_actions_de_droite_apres_les_onglets", () => {
  const apercu = document.createElement("button");
  const r = onglets({ actif: "a", onglets: [{ id: "a", libelle: "a" }], actionsDroite: [apercu] });
  expect(r.contains(apercu)).toBe(true);
  expect(r.querySelector(".onglets-droite").contains(apercu)).toBe(true);
});

test("REQ028_AC4_choisir_depuis_l_exterieur_et_erreurs", () => {
  const r = rail();
  r.choisir("g");
  expect(tab(r, 2).getAttribute("aria-selected")).toBe("true");
  expect(tab(r, 2).tabIndex).toBe(0);
  expect(() => onglets({ orientation: "diagonale", onglets: [] })).toThrow(/orientation/);
  expect(() => onglets({ onglets: [{ id: "a" }] })).toThrow(/libelle/);
});

test("REQ028_AC3_style_onglets_accent_pour_l_actif_et_le_focus", () => {
  expect(regle(".onglet:focus-visible")).toContain("outline: var(--trait-fort) solid var(--accent-fg)");
  expect(regle(".onglet")).toContain("color: var(--ink-muted)");
  expect(regle(".onglet:hover")).toContain("color: var(--ink)");
  expect(regle(".onglet-question")).toContain("color: var(--warning)");
  expect(regle(".onglet-question")).toContain("font-weight: var(--graisse-forte)");
});

test("REQ028_AC4_l_onglet_actif_est_rendu_visible_par_choisir", () => {
  const spy = vi.fn();
  const orig = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = spy;
  try {
    const r = rail();
    document.body.append(r);
    spy.mockClear();
    r.choisir("g");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.contexts[0]).toBe(tab(r, 2));
  } finally {
    Element.prototype.scrollIntoView = orig;
  }
});

test("REQ036_AC7_fichiers_barre_bg_100_actif_bg_200_filet_accent_en_haut_croix_au_survol", () => {
  expect(regle(".ya-tabs")).toContain("height: var(--size-tab)");
  expect(regle(".ya-tabs")).toContain("background: var(--bg-100)");
  expect(regle(".ya-tabs")).toContain("overflow-x: auto");
  expect(regle(".ya-tabs")).toContain("scrollbar-width: none");
  const actif = regle(".ya-tabs .onglet-cellule:has(> .onglet[aria-selected=\"true\"])");
  expect(actif).toContain("background: var(--bg-200)");
  expect(actif).toContain("inset 0 var(--trait-fort) 0 var(--accent-fg)");
  expect(regle(".ya-tabs .onglet-cellule .bouton-enveloppe")).toContain("opacity: 0");
  expect(regle(".ya-tabs .onglet-cellule:hover .bouton-enveloppe")).toContain("opacity: 1");
});

test("REQ013_AC4_le_point_est_un_pseudo_element_de_7_px_qui_prend_la_place_de_la_croix", () => {
  const point = regle(".ya-tabs .onglet-cellule:has(> .onglet[data-modifie])::after");
  expect(point).toContain("width: 7px");
  expect(point).toContain("height: 7px");
  expect(point).toContain("background: var(--ink-muted)");
  expect(regle(".ya-tabs .onglet-cellule:has(> .onglet[data-modifie]) .bouton-enveloppe")).toContain("opacity: 0");
  expect(regle(".ya-tabs .onglet-cellule:has(> .onglet[data-modifie]):hover .bouton-enveloppe")).toContain("opacity: 1");
  expect(regle(".ya-tabs .onglet-cellule:has(> .onglet[data-modifie]):has(> .bouton-enveloppe):hover::after")).toContain("display: none");
});

test("REQ013_AC7_le_point_n_entre_pas_dans_le_nom_de_la_fermeture", () => {
  const r = onglets({ actif: "a", onglets: [{ id: "a", libelle: "main.rs", modifie: true, fermable: true }] });
  expect(r.querySelector(".onglet-fermer").getAttribute("aria-label")).toBe("Fermer main.rs");
  expect(tab(r, 0).getAttribute("aria-label")).toBe("main.rs, non sauvegardé");
});

test("REQ039_AC8_nom_accessible_statut_puis_non_sauvegarde_puis_question", () => {
  const r = onglets({
    actif: "a",
    onglets: [
      { id: "a", libelle: "main.rs", statut: "M", modifie: true },
      { id: "b", libelle: "b.rs", statut: "A" },
      { id: "c", libelle: "c.rs", statut: "U", modifie: true, question: true },
    ],
  });
  expect(tab(r, 0).getAttribute("aria-label")).toBe("main.rs, modifié, non sauvegardé");
  expect(tab(r, 1).getAttribute("aria-label")).toBe("b.rs, ajouté");
  expect(tab(r, 2).getAttribute("aria-label")).toBe("c.rs, nouveau, non sauvegardé, question en attente");
  expect(tab(r, 0).querySelector(".onglet-nom").className).toContain("onglet-statut-M");
  expect(regle(".onglet-statut-M")).toContain("color: var(--git-modified)");
  expect(regle(".onglet-statut-A")).toContain("color: var(--git-added)");
  expect(regle(".onglet-statut-U")).toContain("color: var(--git-untracked)");
  expect(() => onglets({ onglets: [{ id: "a", libelle: "a", statut: "D" }] })).toThrow(/statut/);
});

test("REQ036_AC7_presentations_fichiers_shells_rail", () => {
  const f = onglets({ presentation: "fichiers", actif: "a", onglets: [{ id: "a", libelle: "a.rs", icone: "file-code" }] });
  expect(f.classList.contains("ya-tabs")).toBe(true);
  expect(f.getAttribute("aria-orientation")).toBe("horizontal");
  expect(tab(f, 0).querySelector("svg").getAttribute("data-icone")).toBe("file-code");
  expect(tab(f, 0).textContent).toBe("a.rs");
  const s = onglets({ presentation: "shells", actif: "a", onglets: [{ id: "a", libelle: "Shell 1", icone: "terminal" }] });
  expect(s.classList.contains("ya-term-tabs")).toBe(true);
  expect(tab(s, 0).textContent).toBe("Shell 1");
  const r = onglets({ presentation: "rail", actif: "a", onglets: [{ id: "a", icone: "files", nomAccessible: "Fichiers" }] });
  expect(r.classList.contains("ya-activity")).toBe(true);
  expect(r.getAttribute("aria-orientation")).toBe("vertical");
  expect(() => onglets({ presentation: "x", onglets: [] })).toThrow(/presentation/);
  expect(regle(".ya-term-tabs")).toContain("height: 30px");
  expect(regle(".ya-term-tabs")).toContain("background: var(--bg-000)");
  expect(regle(".ya-term-tabs .onglet")).toContain("height: 22px");
  expect(regle(".ya-term-tabs .onglet-cellule:has(> .onglet[aria-selected=\"true\"])")).toContain("background: var(--bg-300)");
  expect(regle(".ya-term-tabs .onglet[aria-selected=\"true\"]")).not.toContain("background");
  expect(regle(".ya-activity")).toContain("width: var(--size-activity)");
  expect(regle(".ya-activity")).toContain("background: var(--bg-000)");
  // Le filet du rail est celui du cadre (un seul).
  expect(regle(".ya-activity")).not.toContain("border");
  expect(regle(".ya-activity .onglet")).toContain("height: var(--size-activity)");
  expect(regle(".ya-activity .onglet")).toContain("color: var(--teinte)");
  expect(regle(".ya-activity .onglet[aria-selected=\"true\"]")).toContain("inset var(--trait-fort) 0 0 var(--accent-fg)");
});

test("REQ036_AC3_barre_en_border_box_et_tailles_d_icones_et_de_texte", () => {
  expect(regle(".onglets")).toContain("box-sizing: border-box");
  expect(regle(".ya-activity .onglet")).not.toContain("width");
  expect(regle(".ya-tabs .onglet svg")).toContain("width: 15px");
  expect(regle(".ya-term-tabs")).toContain("font-size: 12px");
  expect(regle(".ya-term-tabs .onglet svg")).toContain("width: 14px");
});

test("REQ036_AC7_le_rail_porte_un_compteur_accent_hors_du_nom_accessible", () => {
  const r = onglets({ presentation: "rail", actif: "g", onglets: [{ id: "g", icone: "branch", nomAccessible: "Git", compteur: 3 }, { id: "f", icone: "files", nomAccessible: "Fichiers", compteur: 0 }] });
  const c = tab(r, 0).querySelector(".ya-badge");
  expect(c.textContent).toBe("3");
  expect(c.classList.contains("ya-badge-accent")).toBe(true);
  expect(c.getAttribute("aria-hidden")).toBe("true");
  expect(tab(r, 0).getAttribute("aria-label")).toBe("Git");
  expect(tab(r, 1).querySelector(".ya-badge").hidden).toBe(true);
  expect(() => onglets({ onglets: [{ id: "a", libelle: "a", compteur: -1 }] })).toThrow(/compteur/);
});

const railIcones = () =>
  onglets({
    orientation: "verticale",
    actif: "f",
    onglets: [
      { id: "f", icone: "files", nomAccessible: "Fichiers", raccourci: "F" },
      { id: "r", icone: "search", nomAccessible: "Recherche", raccourci: "R" },
    ],
  });

test("REQ031_AC1_rail_a_icones_sans_texte_noms_et_info_bulle", () => {
  vi.useFakeTimers();
  const r = railIcones();
  document.body.append(r);
  const t = r.querySelectorAll('[role="tab"]');
  expect([...t].map((x) => x.textContent)).toEqual(["", ""]);
  expect([...t].map((x) => x.querySelector("svg").getAttribute("data-icone"))).toEqual(["files", "search"]);
  expect([...t].map((x) => x.getAttribute("aria-label"))).toEqual(["Fichiers", "Recherche"]);
  expect(t[0].getAttribute("aria-keyshortcuts")).toBe("F");
  expect(t[0].hasAttribute("title")).toBe(false);
  t[0].dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(document.querySelector("[role=tooltip]").textContent).toBe("Fichiers (F)");
  vi.useRealTimers();
});

test("REQ031_AC1_fermeture_d_onglet_par_icone_x_sans_texte", () => {
  const r = onglets({ actif: "a", onglets: [{ id: "a", libelle: "main.rs", fermable: true, titre: "src/main.rs" }] });
  const x = r.querySelector(".onglet-fermer");
  expect(x.textContent).toBe("");
  expect(x.querySelector("svg").getAttribute("data-icone")).toBe("x");
  expect(x.getAttribute("aria-label")).toBe("Fermer main.rs");
  expect(x.hasAttribute("title")).toBe(false);
  expect(tab(r, 0).title).toBe("src/main.rs");
});

test("REQ031_AC4_onglet_a_icone_exige_un_nom_accessible", () => {
  expect(() => onglets({ onglets: [{ id: "a", icone: "files" }] })).toThrow(/nomAccessible/);
  expect(() => onglets({ onglets: [{ id: "a" }] })).toThrow(/libelle/);
});

test("REQ041_AC1_shells_fermables_une_croix_par_onglet_a_opacite_1", () => {
  const surFermer = vi.fn();
  const surChoix = vi.fn();
  const r = onglets({ presentation: "shells", actif: "1", surFermer, surChoix, onglets: [{ id: "1", libelle: "shell 1", icone: "terminal", fermable: true }, { id: "2", libelle: "shell 2", icone: "terminal", fermable: true }] });
  const croix = r.querySelectorAll(".onglet-fermer");
  expect(croix.length).toBe(2);
  expect(croix[1].getAttribute("aria-label")).toBe("Fermer shell 2");
  expect(croix[1].tabIndex).toBe(-1);
  croix[1].click();
  expect(surFermer).toHaveBeenCalledWith("2", "croix");
  expect(surChoix).not.toHaveBeenCalled();
  expect(tab(r, 0).getAttribute("aria-selected")).toBe("true");
  touche(tab(r, 0), "Delete");
  expect(surFermer).toHaveBeenCalledWith("1", "touche");
  expect(regle(".ya-term-tabs .onglet-cellule .bouton-enveloppe")).toContain("opacity: 1");
  expect(regle(".ya-term-tabs")).toContain("flex: none");
  expect(regle(".ya-term-tabs")).toContain("scrollbar-width: none");
  expect(regle(".ya-term-tabs .onglet-cellule")).toContain("height: 22px");
  expect(regle(".ya-term-tabs .onglet-cellule")).toContain("padding-right");
  expect(regle(".ya-term-tabs")).toContain("overflow-x: auto");
  expect(regle(".ya-term-tabs .onglet-cellule:hover .onglet")).toContain("color: var(--ink)");
  expect(regle(".ya-term-tabs .onglet:focus-visible")).toContain("outline: none");
  expect(regle(".ya-term-tabs .onglet")).toContain("padding: 0 var(--space-1) 0 var(--space-2)");
  expect(regle(".ya-term-tabs .onglet-cellule:has(> .onglet:focus-visible)")).toContain("outline: var(--trait-fort) solid var(--accent-fg)");
});

const fichiers = (extra = {}) =>
  onglets({
    actif: "a",
    actionsDroite: [Object.assign(document.createElement("button"), { textContent: "Aperçu" })],
    onglets: [
      { id: "a", libelle: "a.rs", fermable: true },
      { id: "b", libelle: "b.rs", fermable: true, modifie: true },
    ],
    ...extra,
  });
const clicDroit = (el) => {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 12, clientY: 34 });
  el.dispatchEvent(e);
  return e;
};

test("REQ061_AC11_aria_haspopup_avec_surMenu_seulement_et_pas_sur_shells", () => {
  const avec = fichiers({ surMenu: () => {} });
  expect([...avec.querySelectorAll('[role="tab"]')].every((t) => t.getAttribute("aria-haspopup") === "menu")).toBe(true);
  expect(tab(fichiers(), 0).hasAttribute("aria-haspopup")).toBe(false);
  // Sans `surMenu`, les onglets de shells n'ont ni popup ni menu (REQ-208 : il faut le demander).
  const sh = onglets({ presentation: "shells", actif: "a", onglets: [{ id: "a", libelle: "sh" }] });
  expect(tab(sh, 0).hasAttribute("aria-haspopup")).toBe(false);
  expect(clicDroit(tab(sh, 0)).defaultPrevented).toBe(false);
});

test("REQ208_AC9_shells_aria_haspopup_et_surMenu_cellule_croix_comprise_et_clavier", () => {
  const surMenu = vi.fn();
  const sh = onglets({ presentation: "shells", surMenu, actif: "a", onglets: [{ id: "a", libelle: "shell 1", fermable: true }, { id: "b", libelle: "Logs" }] });
  document.body.append(sh);
  expect([...sh.querySelectorAll('[role="tab"]')].every((t) => t.getAttribute("aria-haspopup") === "menu")).toBe(true);
  const cellule = sh.querySelector(".onglet-cellule");
  for (const cible of [tab(sh, 0), sh.querySelector(".onglet-fermer"), cellule]) {
    surMenu.mockClear();
    const e = clicDroit(cible);
    expect(e.defaultPrevented).toBe(true);
    expect(surMenu).toHaveBeenCalledExactlyOnceWith("a", { x: expect.any(Number), y: expect.any(Number) });
  }
  for (const [key, shiftKey] of [["ContextMenu", false], ["F10", true]]) {
    surMenu.mockClear();
    tab(sh, 1).dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true }));
    expect(surMenu).toHaveBeenCalledExactlyOnceWith("b", null);
  }
  // F10 sans Maj ne fait rien.
  surMenu.mockClear();
  tab(sh, 1).dispatchEvent(new KeyboardEvent("keydown", { key: "F10", bubbles: true }));
  expect(surMenu).not.toHaveBeenCalled();
});

test("REQ078_AC26_avatar_a_la_place_de_l_icone_et_numero_apres_le_libelle", () => {
  const r = onglets({
    actif: "a",
    onglets: [
      { id: "a", libelle: "Relecteur, Testeur", numero: 1, icone: "bot", avatar: { avatar: "R", nom: "Relecteur", couleur: "vert" }, titre: "Agent dans ~/code/projet", fermable: true },
      { id: "b", libelle: "Agent", numero: 2, icone: "bot", fermable: true },
    ],
  });
  document.body.append(r);
  const [a, b] = r.querySelectorAll(".onglet");
  const av = a.querySelector(".ya-avatar");
  expect(av.textContent).toBe("R");
  expect(a.querySelector("svg")).toBeNull();
  expect(av.nextElementSibling.className).toBe("onglet-nom");
  expect(a.querySelector(".onglet-nom").textContent).toBe("Relecteur, Testeur");
  expect(a.querySelector(".onglet-nom").nextElementSibling.className).toBe("onglet-numero");
  expect(a.querySelector(".onglet-numero").textContent).toBe("1");
  expect(a.title).toBe("Agent dans ~/code/projet");
  expect(r.querySelectorAll(".onglet-fermer")[0].getAttribute("aria-label")).toBe("Fermer Relecteur, Testeur 1");
  // Sans avatar : l'icône reste.
  expect(b.querySelector(".ya-avatar")).toBeNull();
  expect(b.querySelector("svg")).not.toBeNull();
  expect(b.getAttribute("aria-label")).toBe("Agent 2");
  // L'avatar ne vaut qu'en `fichiers` ; le numéro doit être entier.
  const sh = onglets({ presentation: "shells", actif: "a", onglets: [{ id: "a", libelle: "x", icone: "terminal", avatar: { avatar: "R", nom: "R" } }] });
  expect(sh.querySelector(".ya-avatar")).toBeNull();
  expect(() => onglets({ actif: "a", onglets: [{ id: "a", libelle: "x", numero: "3" }] })).toThrow(/numero/);
  expect(() => onglets({ actif: "a", onglets: [{ id: "a", libelle: "x", numero: 1.5 }] })).toThrow(/numero/);
});

test("REQ078_AC28_nom_accessible_entier_avatar_aria_hidden_et_regles_de_coupure", () => {
  const libelle = "Relecteur, Testeur, Documentaliste, Traducteur";
  const r = onglets({ actif: "a", onglets: [{ id: "a", libelle, numero: 3, avatar: { avatar: "R", nom: "Relecteur" }, fermable: true }] });
  const t = r.querySelector(".onglet");
  expect(t.getAttribute("aria-label")).toBe("Relecteur, Testeur, Documentaliste, Traducteur 3");
  expect(t.querySelector(".ya-avatar").getAttribute("aria-hidden")).toBe("true");
  expect(t.querySelector(".onglet-nom").textContent).toBe(libelle);
  expect(r.querySelector(".onglet-fermer").getAttribute("aria-label")).toBe(`Fermer ${libelle} 3`);
  for (const d of ["overflow: hidden", "text-overflow: ellipsis", "white-space: nowrap", "min-width: 0"]) expect(regle(".ya-tabs .onglet-nom")).toContain(d);
  expect(regle(".ya-tabs .onglet-nom")).toContain("overflow: hidden");
  expect(regle(".ya-term-tabs .onglet-nom")).toContain("text-overflow: ellipsis");
  expect(css).toMatch(/\.ya-tabs \.onglet-nom \{[^}]*max-width: 240px/);
  expect(css).toMatch(/\.ya-term-tabs \.onglet-nom \{[^}]*max-width: 160px/);
  expect(regle(".onglet-numero")).toContain("flex: none");
  // Renommé : pas de numéro, nom accessible = libellé.
  const n = onglets({ actif: "a", onglets: [{ id: "a", libelle: "Revue" }] });
  expect(n.querySelector(".onglet-numero")).toBeNull();
  expect(n.querySelector(".onglet").getAttribute("aria-label")).toBe("Revue");
});

test("REQ061_AC13_clic_droit_sur_onglet_croix_et_point_appelle_surMenu", () => {
  const surMenu = vi.fn();
  const r = fichiers({ surMenu });
  // Le point est un pseudo-élément de l'onglet : l'événement vise l'onglet.
  for (const cible of [tab(r, 1), r.querySelectorAll(".onglet-fermer")[1]]) {
    expect(clicDroit(cible).defaultPrevented).toBe(true);
    expect(surMenu).toHaveBeenLastCalledWith("b", { x: 12, y: 34 });
  }
  expect(surMenu).toHaveBeenCalledTimes(2);
});

test("REQ061_AC10_Menu_et_Maj_F10_appellent_surMenu_sans_position_une_seule_fois", () => {
  const surMenu = vi.fn();
  const r = fichiers({ surMenu });
  for (const [key, shiftKey] of [["ContextMenu", false], ["F10", true]]) {
    surMenu.mockClear();
    const e = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    tab(r, 0).dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(surMenu).toHaveBeenCalledExactlyOnceWith("a", null);
    // contextmenu envoyé par le navigateur après la touche : ignoré
    tab(r, 0).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 0 }));
    expect(surMenu).toHaveBeenCalledTimes(1);
  }
  const e = new KeyboardEvent("keydown", { key: "F10", bubbles: true, cancelable: true });
  tab(r, 0).dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
});

test("REQ061_AC13_partie_vide_et_actionsDroite_laissent_le_menu_du_navigateur", () => {
  const surMenu = vi.fn();
  const r = fichiers({ surMenu });
  document.body.append(r);
  expect(clicDroit(r).defaultPrevented).toBe(false);
  expect(clicDroit(r.querySelector(".onglets-droite button")).defaultPrevented).toBe(false);
  expect(surMenu).not.toHaveBeenCalled();
});

test("REQ068_AC13_onglet_claude_icone_croix_title_sans_statut", () => {
  const r = onglets({
    actif: "claude-1",
    onglets: [
      { id: "a", libelle: "a.rs", fermable: true },
      { id: "claude-1", libelle: "Claude 1", icone: "asterisk", titre: "Claude Code dans ~/code/projet", fermable: true },
    ],
  });
  const t = tab(r, 1);
  expect(t.querySelector("svg").getAttribute("data-icone")).toBe("asterisk");
  expect(t.textContent).toBe("Claude 1");
  expect(t.title).toBe("Claude Code dans ~/code/projet");
  expect(t.getAttribute("aria-label")).toBe("Claude 1");
  expect(t.getAttribute("aria-selected")).toBe("true");
  expect(t.hasAttribute("data-modifie")).toBe(false);
  expect(t.querySelector(".onglet-question")).toBeNull();
  expect(t.querySelector(".onglet-nom").className).toBe("onglet-nom");
  expect(r.querySelectorAll(".onglet-cellule")[1].querySelector('[aria-label="Fermer Claude 1"]')).not.toBeNull();
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  expect(css).toMatch(/\.ya-tabs \.onglet svg\s*\{[^}]*width: 15px/);
});

const ocOnglets = (extra = {}, surs = {}) =>
  onglets({
    actif: "oc-1",
    ...surs,
    onglets: [
      { id: "a", libelle: "a.rs", fermable: true },
      { id: "oc-1", libelle: "opencode 1", icone: "code-xml", titre: "opencode dans ~/code/projet", fermable: true, ...extra },
      { id: "sa-1", libelle: "explore", nomAccessible: "explore, sous-agent : Chercher les usages", icone: "code-xml", titre: "opencode dans ~/code/projet", fermable: true },
    ],
  });

test("REQ072_AC18_onglet_opencode_session_et_sous_agent", () => {
  const r = ocOnglets();
  const s = tab(r, 1);
  expect(s.querySelector("svg").getAttribute("data-icone")).toBe("code-xml");
  expect(s.textContent).toBe("opencode 1");
  expect(s.title).toBe("opencode dans ~/code/projet");
  expect(s.getAttribute("aria-label")).toBe("opencode 1");
  expect(s.hasAttribute("data-modifie")).toBe(false);
  expect(s.querySelector(".onglet-question")).toBeNull();
  expect(s.querySelector(".onglet-nom").className).toBe("onglet-nom");
  const sa = tab(r, 2);
  expect(sa.querySelector("svg").getAttribute("data-icone")).toBe("code-xml");
  expect(sa.textContent).toBe("explore");
  expect(sa.getAttribute("aria-label")).toBe("explore, sous-agent : Chercher les usages");
  const cell = r.querySelectorAll(".onglet-cellule");
  expect(cell[1].querySelector('[aria-label="Fermer opencode 1"]')).not.toBeNull();
  expect(cell[2].querySelector('[aria-label="Fermer explore, sous-agent : Chercher les usages"]')).not.toBeNull();
  expect(regle(".ya-tabs .onglet svg")).toContain("width: 15px");
});

test("REQ072_AC24_onglet_question_marque_et_nom_accessible", () => {
  const surFermer = vi.fn();
  const surMenu = vi.fn();
  const r = ocOnglets({ question: true }, { surFermer, surMenu });
  const s = tab(r, 1);
  expect(s.querySelector(".onglet-question").textContent.trim()).toBe("!");
  expect(s.getAttribute("aria-label")).toBe("opencode 1, question en attente");
  expect(s.hasAttribute("data-modifie")).toBe(false);
  // Le nom de la croix ne porte pas la question : l'onglet se ferme sans confirmation, comme sans modification.
  const croix = r.querySelectorAll(".onglet-cellule")[1].querySelector(".onglet-fermer");
  expect(croix.getAttribute("aria-label")).toBe("Fermer opencode 1");
  croix.click();
  expect(surFermer).toHaveBeenLastCalledWith("oc-1", "croix");
  touche(s, "Delete");
  expect(surFermer).toHaveBeenLastCalledWith("oc-1", "touche");
  s.parentElement.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 6, button: 2 }));
  expect(surMenu).toHaveBeenLastCalledWith("oc-1", { x: 5, y: 6 });
  // Sous-agent avec question.
  const r2 = onglets({ actif: "sa", onglets: [{ id: "sa", libelle: "explore", nomAccessible: "explore, sous-agent : T", icone: "code-xml", fermable: true, question: true }] });
  expect(tab(r2, 0).getAttribute("aria-label")).toBe("explore, sous-agent : T, question en attente");
});

test("REQ078_AC11_onglet_agent_icone_bot_croix_sans_statut", () => {
  const surFermer = vi.fn();
  const r = onglets({
    actif: "ag-1",
    surFermer,
    onglets: [
      { id: "a", libelle: "a.rs", fermable: true },
      { id: "ag-1", libelle: "Agent", icone: "bot", titre: "Agent dans ~/code/projet", fermable: true },
    ],
  });
  const s = tab(r, 1);
  expect(s.textContent).toBe("Agent");
  expect(s.title).toBe("Agent dans ~/code/projet");
  expect(s.getAttribute("aria-label")).toBe("Agent");
  expect(s.querySelector('[data-icone="bot"]')).not.toBeNull();
  expect(s.hasAttribute("data-modifie")).toBe(false);
  expect(s.querySelector(".onglet-question")).toBeNull();
  expect(s.querySelector('[class*="onglet-statut-"]')).toBeNull();
  const croix = r.querySelectorAll(".onglet-cellule")[1].querySelector(".onglet-fermer");
  expect(croix.getAttribute("aria-label")).toBe("Fermer Agent");
  croix.click();
  expect(surFermer).toHaveBeenLastCalledWith("ag-1", "croix");
});

const barreFichiers = (extra = {}) =>
  onglets({
    presentation: "fichiers",
    actif: "a",
    onglets: [
      { id: "a", libelle: "a.rs", fermable: true },
      { id: "b", libelle: "b.rs", fermable: true },
    ],
    ...extra,
  });

test("REQ079_AC15_croix_ne_glisse_pas", () => {
  const surGlisser = vi.fn();
  const r = barreFichiers({ surGlisser });
  document.body.append(r);
  const croix = r.querySelector(".onglet-fermer");
  const ev = new Event("dragstart", { bubbles: true, cancelable: true });
  croix.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  expect(surGlisser).not.toHaveBeenCalled();
  const ev2 = new Event("dragstart", { bubbles: true, cancelable: true });
  tab(r, 1).dispatchEvent(ev2);
  expect(surGlisser).toHaveBeenCalledWith("b", ev2);
  expect(ev2.defaultPrevented).toBe(false);
  r.remove();
});

test("REQ079_AC17_onglet_du_rail_non_glissable_et_shell_glissable_depuis_REQ201", () => {
  const liste = [{ id: "a", libelle: "a" }];
  const surGlisser = vi.fn();
  expect(barreFichiers({ surGlisser }).querySelector('[role="tab"]').draggable).toBe(true);
  expect(barreFichiers().querySelector('[role="tab"]').draggable).toBe(false);
  for (const presentation of ["rail"]) {
    const r = onglets({ presentation, onglets: liste, actif: "a", surGlisser });
    expect(r.querySelector('[draggable="true"]')).toBeNull();
    tab(r, 0).dispatchEvent(new Event("dragstart", { bubbles: true }));
    expect(surGlisser).not.toHaveBeenCalled();
  }
});

test("REQ079_AC26_filet_du_seul_groupe_courant", () => {
  expect(regle('.ya-tabs .onglet-cellule:has(> .onglet[aria-selected="true"])')).toContain("inset 0 var(--trait-fort) 0 var(--accent-fg)");
  const autre = regle('.ya-tabs[data-courant="false"] .onglet-cellule:has(> .onglet[aria-selected="true"])');
  expect(autre).toContain("box-shadow: none");
  expect(autre).not.toContain("background");
  const r = barreFichiers();
  document.body.append(r);
  expect(r.dataset.courant).toBeUndefined();
  tab(r, 1).focus();
  const t = tab(r, 1);
  r.definirCourant(false);
  expect(r.dataset.courant).toBe("false");
  expect(tab(r, 1)).toBe(t);
  expect(document.activeElement).toBe(t);
  r.definirCourant(true);
  expect(r.dataset.courant).toBeUndefined();
  expect(barreFichiers({ courant: false }).dataset.courant).toBe("false");
  r.remove();
});

test("REQ079_AC27_nom_de_la_barre", () => {
  expect(barreFichiers({ nomBarre: "Fichiers ouverts, groupe 2" }).getAttribute("aria-label")).toBe("Fichiers ouverts, groupe 2");
  expect(barreFichiers({ nomBarre: "Fichiers ouverts" }).getAttribute("aria-label")).toBe("Fichiers ouverts");
  expect(barreFichiers().hasAttribute("aria-label")).toBe(false);
});

// C-005 `sections` (V-013, REQ-103).
const sections = (extra = {}) => {
  const panneaux = { c: document.createElement("div"), l: document.createElement("div"), r: document.createElement("div") };
  const o = onglets({
    presentation: "sections",
    nomBarre: "Base de connaissance",
    actif: "c",
    onglets: [{ id: "c", libelle: "Configuration" }, { id: "l", libelle: "Collections" }, { id: "r", libelle: "Recherche" }],
    panneaux,
    surChoix: extra.surChoix,
  });
  document.body.append(o, ...Object.values(panneaux));
  o.choisir("c");
  return { o, panneaux };
};

test("REQ103_AC9_sections_tablist_nommee_onglets_relies_a_leur_tabpanel_un_seul_visible", () => {
  const { o, panneaux } = sections();
  expect(o.getAttribute("role")).toBe("tablist");
  expect(o.getAttribute("aria-label")).toBe("Base de connaissance");
  expect(o.classList.contains("ya-sections")).toBe(true);
  const t = [...o.querySelectorAll('[role="tab"]')];
  expect(t.map((x) => x.textContent)).toEqual(["Configuration", "Collections", "Recherche"]);
  expect(o.querySelector("svg, .onglet-fermer")).toBeNull();
  [panneaux.c, panneaux.l, panneaux.r].forEach((p, i) => {
    expect(p.getAttribute("role")).toBe("tabpanel");
    expect(t[i].getAttribute("aria-controls")).toBe(p.id);
    expect(p.getAttribute("aria-labelledby")).toBe(t[i].id);
  });
  expect([panneaux.c, panneaux.l, panneaux.r].map((p) => p.hidden)).toEqual([false, true, true]);
  expect(t.map((x) => x.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
  expect(t.map((x) => x.tabIndex)).toEqual([0, -1, -1]);
});

test("REQ103_AC9_sections_gauche_droite_en_bouclant_debut_fin_et_activation_au_focus", () => {
  const surChoix = vi.fn();
  const { o, panneaux } = sections({ surChoix });
  const t = [...o.querySelectorAll('[role="tab"]')];
  t[0].focus();
  touche(t[0], "ArrowLeft");
  expect(document.activeElement).toBe(t[2]);
  expect(panneaux.r.hidden).toBe(false);
  expect(panneaux.c.hidden).toBe(true);
  touche(t[2], "ArrowRight");
  expect(document.activeElement).toBe(t[0]);
  touche(t[0], "ArrowRight");
  expect(document.activeElement).toBe(t[1]);
  expect(panneaux.l.hidden).toBe(false);
  touche(t[1], "End");
  expect(document.activeElement).toBe(t[2]);
  touche(t[2], "Home");
  expect(document.activeElement).toBe(t[0]);
  expect(surChoix).toHaveBeenLastCalledWith("c");
  t[1].click();
  expect(panneaux.l.hidden).toBe(false);
  expect(t[1].getAttribute("aria-selected")).toBe("true");
  // Aucune fermeture : Suppr ne fait rien.
  const surFermer = vi.fn();
  const avecFermer = onglets({ presentation: "sections", actif: "a", onglets: [{ id: "a", libelle: "A", fermable: true }], panneaux: { a: document.createElement("div") }, surFermer });
  document.body.append(avecFermer);
  touche(tab(avecFermer, 0), "Delete");
  expect(surFermer).toHaveBeenCalled();
  const surFermer2 = vi.fn();
  const sans = onglets({ presentation: "sections", actif: "a", onglets: [{ id: "a", libelle: "A" }], panneaux: { a: document.createElement("div") }, surFermer: surFermer2 });
  document.body.append(sans);
  touche(tab(sans, 0), "Delete");
  expect(surFermer2).not.toHaveBeenCalled();
});

test("REQ103_AC9_sections_style_texte_32px_filet_actif_2px_sans_defilement", () => {
  expect(regle(".ya-sections")).toContain("border-bottom: var(--trait) solid var(--line)");
  expect(regle(".ya-sections")).toContain("padding: 0 var(--space-3)");
  expect(regle(".ya-sections .onglet")).toContain("height: 32px");
  expect(regle(".ya-sections .onglet")).toContain("padding: 0 var(--space-2)");
  expect(regle(".ya-sections .onglet")).toContain("font: 13px/20px var(--font-sans)");
  expect(regle(".ya-sections")).toContain("gap: var(--space-1)");
  expect(regle(".ya-sections")).not.toContain("overflow-x");
  const actif = regle('.ya-sections .onglet-cellule:has(> .onglet[aria-selected="true"])');
  expect(actif).toContain("var(--trait-fort)");
  expect(actif).toContain("var(--accent-fg)");
  expect(actif).not.toContain("background");
  expect(regle('.ya-sections .onglet[aria-selected="true"]')).toContain("color: var(--ink)");
});

test("REQ103_AC9_sections_refuse_un_panneau_inconnu", () => {
  expect(() => onglets({ presentation: "sections", actif: "a", onglets: [{ id: "a", libelle: "A" }], panneaux: {} })).toThrow(/panneau/);
});

test("REQ199_AC6_boutons_a_texte_a_droite_des_onglets_avant_le_zoom_26_px_4_px_entre_eux", () => {
  const arreter = bouton({ libelle: "Arrêter" });
  const publier = bouton({ libelle: "Publier" });
  const zoom = bouton({ icone: "zoom-out", variante: "discret", nomAccessible: "Zoom arrière" });
  const r = onglets({ actif: "w", onglets: [{ id: "w", libelle: "Revue des notes", icone: "waypoints", fermable: true }], actionsDroite: [arreter, publier, zoom.enveloppe] });
  document.body.append(r);
  const droite = [...r.querySelector(".onglets-droite").children];
  expect(droite.slice(0, 2).map((e) => e.textContent)).toEqual(["Arrêter", "Publier"]);
  expect(droite[2]).toBe(zoom.enveloppe);
  expect(zoom.getAttribute("aria-label")).toBe("Zoom arrière");
  expect(arreter.textContent).toBe("Arrêter");
  expect(arreter.hasAttribute("title")).toBe(false);
  const sans = css.replace(/\s+/g, " ");
  expect(sans).toMatch(/\.onglets-droite:has\(\.ya-btn\) \{ gap: 2px; flex: none; position: sticky; right: 0; background: var\(--bg-100\); \}/);
  expect(sans).toMatch(/\.onglets-droite > \.ya-btn \{ height: 26px; margin-right: 2px; \}/);
  expect(sans).toMatch(/\.onglets-droite > \.ya-btn:not\(:has\(\+ \.ya-btn\)\) \{ margin-right: 6px; \}/);
});

// REQ-200, REQ-201 : place visée d'un glissé (`insertion`) et glissé d'un onglet de shell.
// Les barres des shells sont posées dans un conteneur : la marque en est l'enfant, hors de la tablist.
const trois = (presentation, extra = {}) => {
  const r = onglets({
    presentation,
    actif: "a",
    onglets: [
      { id: "a", libelle: "a", fermable: true },
      { id: "b", libelle: "b", fermable: true },
      { id: "c", libelle: "c", fermable: true },
    ],
    ...extra,
  });
  const conteneur = document.createElement("div");
  conteneur.append(r);
  r.conteneur = conteneur;
  return r;
};
const marques = (r) => [...r.conteneur.querySelectorAll(".ya-insertion")];
// Index de la cellule qui porte la marque (fichiers), et bord de la cellule où elle se tient.
const place = (r) => {
  const m = marques(r);
  expect(m.length).toBe(1);
  return [[...r.querySelectorAll(".onglet-cellule")].indexOf(m[0].closest(".onglet-cellule")), m[0].dataset.bord];
};

test("REQ200_AC7_marque_avant_le_premier_entre_deux_et_apres_le_dernier_sans_rien_pousser", () => {
  expect(marques(trois("fichiers"))).toHaveLength(0);
  [[0, "debut"], [1, "avant"], [2, "avant"], [2, "apres"]].forEach(([c, bord], i) => {
    const r = trois("fichiers", { insertion: i });
    expect(place(r)).toEqual([c, bord]);
    expect(r.contains(marques(r)[0])).toBe(true);
  });
  for (const presentation of ["fichiers", "shells"]) {
    [0, 1, 2, 3].forEach((i) => {
      const r = trois(presentation);
      r.definirInsertion(i);
      const [m] = marques(r);
      expect(m.getAttribute("data-depot")).toBe("barre");
      expect(m.getAttribute("aria-hidden")).toBe("true");
      expect(m.getAttribute("role")).toBeNull();
      expect(m.tabIndex).toBe(-1);
      expect(m.dataset.bord).toBe(["debut", "avant", "avant", "apres"][i]);
      // Rien n'est poussé : ni onglet ajouté, ni rôle changé.
      expect(r.querySelectorAll('[role="tab"]')).toHaveLength(3);
      expect(r.querySelectorAll(".onglet-cellule")).toHaveLength(3);
    });
  }
});

test("REQ201_AC10_marque_des_shells_enfant_du_conteneur_hors_de_la_tablist_au_milieu_de_l_ecart", () => {
  const r = trois("shells");
  const geo = { offsetLeft: 8, offsetTop: 4, offsetWidth: 0 };
  Object.defineProperty(r, "offsetLeft", { value: 0 });
  Object.defineProperty(r, "offsetTop", { value: 0 });
  r.querySelectorAll(".onglet-cellule").forEach((c, i) => {
    Object.defineProperty(c, "offsetLeft", { value: geo.offsetLeft + i * 54 });
    Object.defineProperty(c, "offsetTop", { value: geo.offsetTop });
    Object.defineProperty(c, "offsetWidth", { value: 50 });
  });
  const centre = (i) => {
    r.definirInsertion(i);
    const [m] = marques(r);
    expect(m.parentElement).toBe(r.conteneur);
    expect(m.closest('[role="tablist"]')).toBeNull();
    expect(m.classList.contains("ya-insertion")).toBe(true);
    expect(m.style.top).toBe("4px");
    return parseFloat(m.style.left) + 3;
  };
  // Cellules : 8-58, 62-112, 116-166 ; écart de 4 px entre deux.
  expect(centre(0)).toBe(6);
  expect(centre(1)).toBe(60);
  expect(centre(2)).toBe(114);
  expect(centre(3)).toBe(168);
  r.definirInsertion(null);
  expect(marques(r)).toHaveLength(0);
});

test("REQ201_AC10_marque_des_shells_sans_conteneur_n_est_pas_posee_et_sans_cellule_non_plus", () => {
  const r = trois("shells");
  r.remove();
  r.definirInsertion(1);
  expect(document.querySelector(".ya-insertion")).toBeNull();
  expect(marques(trois("shells", { onglets: [] , insertion: 0 }))).toHaveLength(0);
});

test("REQ200_AC7_definirInsertion_deplace_et_retire_la_marque_et_refuse_une_place_invalide", () => {
  for (const presentation of ["fichiers", "shells"]) {
    const r = trois(presentation);
    r.definirInsertion(1);
    expect(marques(r)).toHaveLength(1);
    r.definirInsertion(3);
    expect(marques(r)).toHaveLength(1);
    expect(marques(r)[0].dataset.bord).toBe("apres");
    r.definirInsertion(null);
    expect(marques(r)).toHaveLength(0);
    r.definirInsertion(undefined);
    expect(marques(r)).toHaveLength(0);
    for (const mauvais of [-1, 4, 1.5, "1"]) expect(() => r.definirInsertion(mauvais), String(mauvais)).toThrow(/insertion/);
    expect(() => trois(presentation, { insertion: 9 })).toThrow(/insertion/);
  }
});

test("REQ200_AC7_la_marque_ne_change_ni_le_nom_ni_l_etat_des_onglets", () => {
  const avant = trois("shells");
  const apres = trois("shells", { insertion: 1 });
  const noms = (r) => [...r.querySelectorAll('[role="tab"]')].map((t) => [t.getAttribute("aria-label"), t.getAttribute("aria-selected"), t.textContent]);
  expect(noms(apres)).toEqual(noms(avant));
});

test("REQ200_AC11_REQ201_AC10_css_de_la_marque_en_I_hauteurs_et_forced_colors", () => {
  const m = regle(".ya-insertion");
  expect(m).toContain("position: absolute");
  expect(m).toContain("pointer-events: none");
  expect(m).toContain("z-index: 1");
  expect(m).toContain("--marque: var(--accent-fg)");
  // Trait de 2 px fermé par deux barrettes de 6 × 2 px : trois couches.
  expect(m).toMatch(/linear-gradient\(var\(--marque\), var\(--marque\)\)/);
  expect(m).toContain("var(--trait-fort) 100%, 100% var(--trait-fort), 100% var(--trait-fort)");
  expect(m).not.toMatch(/\d+px/);
  expect(m).not.toMatch(/transition/);
  expect(regle(".ya-tabs .ya-insertion")).toMatch(/top: var\(--space-1\).*height: 26px/);
  expect(regle(".ya-insertion-shells")).toContain("height: 22px");
  expect(regle(".ya-term-tabs .onglet-cellule").replace(/\s+/g, " ")).toContain("height: 22px");
  expect(regle('.ya-tabs .ya-insertion[data-bord="debut"]')).toContain("background-position: left");
  // Après le dernier onglet, la marque reste dans la barre : elle ne dépasse pas à droite.
  const apres = regle('.ya-tabs .ya-insertion[data-bord="apres"]');
  expect(apres).toContain("right: 0");
  expect(apres).toContain("background-position: right");
  expect(apres).not.toMatch(/margin-right/);
  expect(regle(":has(> .ya-term-tabs)")).toContain("position: relative");
  const brut = readFileSync("web/src/ui/composants.css", "utf8");
  const forcee = brut.slice(brut.indexOf("@media (forced-colors: active) {\n  .ya-noeud-etiquette"));
  expect(forcee.slice(0, forcee.indexOf("\n}"))).toMatch(/\.ya-insertion\s*{\s*--marque: Highlight/);
});

// Dans un vrai navigateur, `dragstart` part de la cellule draggable (cible = la cellule), même si la pression était sur l'onglet.
const dragstart = (cible, dt) => {
  const ev = new Event("dragstart", { bubbles: true, cancelable: true });
  if (dt) ev.dataTransfer = dt;
  cible.dispatchEvent(ev);
  return ev;
};
const faux = () => {
  const donnees = new Map();
  return { effectAllowed: "uninitialized", setData: (t, v) => donnees.set(t, v), get types() { return [...donnees.keys()]; } };
};

test("REQ201_AC7_cellule_glissable_en_shells_jamais_la_croix_dragstart_de_la_croix_annule", () => {
  const surGlisser = vi.fn();
  const r = trois("shells", { surGlisser });
  document.body.append(r);
  const cellules = [...r.querySelectorAll(".onglet-cellule")];
  expect(cellules.map((c) => c.draggable)).toEqual([true, true, true]);
  expect(r.querySelector(".onglet-fermer").draggable).toBe(false);
  expect(r.querySelector('[role="tab"]').draggable).toBe(false);
  // La pression part de la croix, le navigateur envoie `dragstart` à la cellule : annulé.
  cellules[1].querySelector(".onglet-fermer").dispatchEvent(new Event("pointerdown", { bubbles: true }));
  const ev = dragstart(cellules[1], faux());
  expect(ev.defaultPrevented).toBe(true);
  expect(surGlisser).not.toHaveBeenCalled();
  // Pression sur l'onglet, `dragstart` de la cellule : l'onglet part.
  tab(r, 2).dispatchEvent(new Event("pointerdown", { bubbles: true }));
  const dt = faux();
  const ev2 = dragstart(cellules[2], dt);
  expect(surGlisser).toHaveBeenCalledTimes(1);
  expect(surGlisser).toHaveBeenCalledWith("c", ev2);
  expect(ev2.defaultPrevented).toBe(false);
  expect(dt.effectAllowed).toBe("move");
  // Rôle, nom et sélection ne changent pas.
  expect([...r.querySelectorAll('[role="tab"]')].map((t) => [t.getAttribute("aria-label"), t.getAttribute("aria-selected")])).toEqual([["a", "true"], ["b", "false"], ["c", "false"]]);
  expect(r.getAttribute("role")).toBe("tablist");
  r.remove();
});

test("REQ201_AC7_sans_surGlisser_aucune_cellule_glissable_en_shells", () => {
  expect(trois("shells").querySelector("[draggable]")).toBeNull();
});

test("REQ201_AC8_dragstart_d_un_shell_ne_porte_que_le_type_shell_jamais_text_plain", () => {
  const surGlisser = vi.fn();
  const r = trois("shells", { surGlisser });
  const dt = faux();
  dragstart(r.querySelectorAll(".onglet-cellule")[2], dt);
  expect(surGlisser).toHaveBeenCalledWith("c", expect.anything());
  expect(dt.effectAllowed).toBe("move");
  expect(dt.types).toEqual(["application/x-yaide-shell"]);
});

test("REQ229_AC5_le_compteur_du_rail_peut_etre_neutre_aria_hidden_et_absent_a_zero", () => {
  const r = onglets({ presentation: "rail", actif: "g", onglets: [{ id: "g", icone: "branch", nomAccessible: "Git" }, { id: "p", icone: "triangle-alert", nomAccessible: "Problèmes", compteurNeutre: true }] });
  r.definirCompteur("p", 3);
  r.definirCompteur("g", 2);
  const c = tab(r, 1).querySelector(".ya-badge");
  expect(c.textContent).toBe("3");
  expect(c.classList.contains("ya-badge-accent")).toBe(false);
  expect(c.getAttribute("aria-hidden")).toBe("true");
  expect(tab(r, 1).getAttribute("aria-label")).toBe("Problèmes");
  expect(tab(r, 0).querySelector(".ya-badge").classList.contains("ya-badge-accent")).toBe(true);
  r.definirCompteur("p", 0);
  expect(tab(r, 1).querySelector(".ya-badge")).toBeNull();
});

test("REQ247_AC2_AC6_AC7_onglet_du_rail_a_sa_teinte_et_un_etat_distinct_au_repos_au_survol_et_actif", () => {
  const r = onglets({
    presentation: "rail",
    actif: "r",
    onglets: [
      { id: "f", icone: "files", nomAccessible: "Fichiers", teinte: "jaune" },
      { id: "r", icone: "search", nomAccessible: "Recherche", teinte: "sarcelle" },
    ],
  });
  expect([...r.querySelectorAll("[role=tab]")].map((t) => t.dataset.teinte)).toEqual(["jaune", "sarcelle"]);
  expect(() => onglets({ presentation: "rail", actif: "f", onglets: [{ id: "f", icone: "files", nomAccessible: "F", teinte: "bleu" }] })).toThrow(/teinte/);
  // Une seule règle par teinte, qui pose les deux variables ; chaque état n'écrit que ces variables.
  for (const t of ["jaune", "sarcelle", "orange", "rose", "vert", "violet"]) {
    expect(regle(`[data-teinte="${t}"]`)).toContain(`--teinte: var(--icone-${t})`);
    expect(regle(`[data-teinte="${t}"]`)).toContain(`--teinte-vif: var(--icone-${t}-vif)`);
  }
  expect(regle(".ya-activity .onglet:hover")).toContain("background: var(--bg-400)");
  expect(regle(".ya-activity .onglet:hover")).toContain("color: var(--teinte-vif)");
  const actif = regle('.ya-activity .onglet[aria-selected="true"]');
  expect(actif).toContain("color: var(--teinte-vif)");
  expect(actif).toContain("inset var(--trait-fort) 0 0 var(--accent-fg)");
  expect(actif).not.toContain("background");
  expect(r.querySelector('[aria-selected="true"]').getAttribute("aria-selected")).toBe("true");
  // forced-colors : icône en couleur système, filet gardé.
  const forces = readFileSync("web/src/ui/composants.css", "utf8").match(/@media \(forced-colors: active\) \{[^@]*--teinte: CanvasText[^@]*\}/)?.[0] ?? "";
  expect(forces).toContain("--teinte-vif: CanvasText");
  expect(forces).toContain(".ya-activity .onglet[aria-selected=\"true\"]");
  expect(forces).toMatch(/\.ya-activity \.onglet\[aria-selected="true"\] \{[^}]*border-left: var\(--trait-fort\) solid Highlight/);
});

test("REQ249_AC6_actionsDroite_des_shells_hors_de_la_tablist_qui_defile_et_apres_elle_dans_le_DOM", () => {
  const bouton = Object.assign(document.createElement("button"), { textContent: "Thème" });
  const r = onglets({ presentation: "shells", actif: "a", actionsDroite: [bouton], onglets: [{ id: "a", libelle: "a" }, { id: "b", libelle: "b" }] });
  const tablist = r.tablist;
  expect(tablist.getAttribute("role")).toBe("tablist");
  expect(tablist.classList.contains("ya-term-tabs")).toBe(true);
  expect(tablist.contains(bouton)).toBe(false);
  expect(tablist.querySelectorAll('[role="tab"]')).toHaveLength(2);
  expect(r.contains(bouton)).toBe(true);
  expect(bouton.closest(".onglets-droite").previousElementSibling).toBe(tablist);
  expect(r.lastElementChild).toBe(bouton.closest(".onglets-droite"));
  // Les méthodes de la barre restent sur l'élément rendu.
  r.choisir("b");
  expect(tablist.querySelector('[aria-selected="true"]').textContent).toBe("b");
  // Fond --bg-000, 8 px du bord, la tablist prend la place qui reste et défile seule.
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  expect(css).toMatch(/\.ya-term-barre \{[^}]*padding-right: var\(--space-2\)[^}]*background: var\(--bg-000\)/);
  expect(css).toMatch(/\.ya-term-barre > \.ya-term-tabs \{[^}]*min-width: 0/);
  expect(css).toMatch(/\.ya-term-tabs \{[^}]*overflow-x: auto/);
  // Sans actions, la barre reste la tablist.
  const seule = onglets({ presentation: "shells", actif: "a", onglets: [{ id: "a", libelle: "a" }] });
  expect(seule.getAttribute("role")).toBe("tablist");
  expect(seule.tablist).toBeUndefined();
});

test("REQ262_AC10_AC11_feuilles_tablist_nommee_bouton_ajouter_hors_de_la_liste_et_un_seul_arret_de_tab", () => {
  const surAjouter = vi.fn();
  const surChoix = vi.fn();
  const b = onglets({ presentation: "feuilles", nomBarre: "Feuilles", actif: "1", surAjouter, surChoix, onglets: [{ id: "0", libelle: "Stats" }, { id: "1", libelle: "Notes" }, { id: "2", libelle: "Feuil1" }] });
  document.body.replaceChildren(b);
  expect(b.className).toBe("ya-feuilles");
  const liste = b.querySelector('[role="tablist"]');
  expect(liste.getAttribute("aria-label")).toBe("Feuilles");
  expect(b.firstElementChild.querySelector("button").getAttribute("aria-label")).toBe("Ajouter une feuille");
  expect(liste.contains(b.querySelector('button[aria-label="Ajouter une feuille"]'))).toBe(false);
  b.querySelector('button[aria-label="Ajouter une feuille"]').click();
  expect(surAjouter).toHaveBeenCalledTimes(1);
  expect([...liste.querySelectorAll('[role="tab"]')].map((t) => [t.textContent, t.tabIndex, t.getAttribute("aria-selected")])).toEqual([["Stats", -1, "false"], ["Notes", 0, "true"], ["Feuil1", -1, "false"]]);
  // Activation automatique : Droite change de feuille, le focus suit l'onglet.
  tab(b, 1).focus();
  touche(tab(b, 1), "ArrowRight");
  expect(surChoix).toHaveBeenLastCalledWith("2");
  expect(document.activeElement).toBe(tab(b, 2));
  touche(tab(b, 2), "Home");
  expect(surChoix).toHaveBeenLastCalledWith("0");
  expect(regle(".ya-feuilles")).toContain("background: var(--bg-100)");
  expect(regle(".ya-feuilles-liste .onglet-cellule:has(> .onglet[aria-selected=\"true\"])")).toContain("box-shadow: inset 0 var(--trait-fort) 0 var(--accent-fg)");
});
