import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fermerInfoBulleDans, infoBulle, placer } from "./info-bulle.js";

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.theme;
});

function ancre(nom = "a") {
  const b = document.createElement("button");
  b.textContent = nom;
  document.body.append(b);
  return b;
}
const visible = () => [...document.querySelectorAll('[role="tooltip"]')].filter((e) => e.dataset.ouverte === "true");

test("REQ031_AC8_role_tooltip_popover_manual_et_texte", () => {
  const a = ancre();
  const b = infoBulle({ texte: "Fichiers (F)", ancre: a });
  expect(b.getAttribute("role")).toBe("tooltip");
  expect(b.getAttribute("popover")).toBe("manual");
  expect(b.textContent).toBe("Fichiers (F)");
  expect(a.hasAttribute("title")).toBe(false);
  expect(a.hasAttribute("aria-describedby")).toBe(false);
});

test("REQ031_AC8_survol_affiche_apres_400_ms_pas_avant", () => {
  const a = ancre();
  infoBulle({ texte: "Renommer", ancre: a });
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(399);
  expect(visible()).toHaveLength(0);
  vi.advanceTimersByTime(1);
  expect(visible()).toHaveLength(1);
});

test("REQ031_AC8_sortie_avant_400_ms_n_affiche_rien_et_apres_ferme", () => {
  const a = ancre();
  infoBulle({ texte: "Renommer", ancre: a });
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(200);
  a.dispatchEvent(new Event("pointerleave"));
  vi.advanceTimersByTime(1000);
  expect(visible()).toHaveLength(0);
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(visible()).toHaveLength(1);
  a.dispatchEvent(new Event("pointerleave"));
  expect(visible()).toHaveLength(0);
});

test("REQ031_AC8_focus_affiche_tout_de_suite_et_la_perte_ferme", () => {
  const a = ancre();
  infoBulle({ texte: "Git (G)", ancre: a });
  a.focus();
  expect(visible()).toHaveLength(1);
  a.blur();
  expect(visible()).toHaveLength(0);
});

test("REQ031_AC8_clic_sur_l_ancre_ferme", () => {
  const a = ancre();
  infoBulle({ texte: "Git (G)", ancre: a });
  a.focus();
  a.dispatchEvent(new Event("click"));
  expect(visible()).toHaveLength(0);
});

test("REQ031_AC8_une_seule_info_bulle_a_la_fois", () => {
  const a = ancre("a");
  const c = ancre("c");
  infoBulle({ texte: "A", ancre: a });
  infoBulle({ texte: "C", ancre: c });
  a.focus();
  c.focus();
  const v = visible();
  expect(v).toHaveLength(1);
  expect(v[0].textContent).toBe("C");
});

test("REQ031_AC8_echap_ferme_sans_preventDefault_ni_stopPropagation", () => {
  const a = ancre();
  infoBulle({ texte: "Git (G)", ancre: a });
  a.focus();
  const recu = [];
  document.body.addEventListener("keydown", (e) => recu.push(e));
  const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  a.dispatchEvent(e);
  expect(visible()).toHaveLength(0);
  expect(e.defaultPrevented).toBe(false);
  expect(recu).toHaveLength(1);
});

test("REQ031_AC8_echap_sans_info_bulle_ouverte_ne_fait_rien", () => {
  const a = ancre();
  infoBulle({ texte: "Git (G)", ancre: a });
  const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  a.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
});

test("REQ031_AC9_bouton_desactive_ecoute_sur_l_enveloppe", () => {
  const env = document.createElement("span");
  const a = document.createElement("button");
  a.disabled = true;
  env.append(a);
  document.body.append(env);
  infoBulle({ texte: "Renommer ou déplacer (F2)", ancre: a, enveloppe: env });
  env.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(visible()).toHaveLength(1);
  expect(visible()[0].textContent).toBe("Renommer ou déplacer (F2)");
  env.dispatchEvent(new Event("pointerleave"));
  expect(visible()).toHaveLength(0);
});

test("REQ031_AC8_la_bulle_reste_quand_le_pointeur_passe_de_l_ancre_a_elle", () => {
  const a = ancre();
  const b = infoBulle({ texte: "Git (G)", ancre: a });
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  const sortie = new Event("pointerleave");
  Object.defineProperty(sortie, "relatedTarget", { value: b });
  a.dispatchEvent(sortie);
  expect(visible()).toHaveLength(1);
  b.dispatchEvent(new Event("pointerleave"));
  expect(visible()).toHaveLength(0);
});

test("REQ031_AC8_texte_et_ancre_requis_position_connue", () => {
  expect(() => infoBulle({ ancre: ancre() })).toThrow(/texte/);
  expect(() => infoBulle({ texte: "x" })).toThrow(/ancre/);
  expect(() => infoBulle({ texte: "x", ancre: ancre(), position: "ailleurs" })).toThrow(/position/);
});

const fen = { largeur: 800, hauteur: 480 };
const bulle = { largeur: 100, hauteur: 20 };

test("REQ031_AC8_placer_dessous_dessus_droite", () => {
  const r = { left: 100, top: 100, right: 124, bottom: 124, width: 24, height: 24 };
  expect(placer(r, bulle, "dessous", fen)).toEqual({ left: 62, top: 124 });
  expect(placer(r, bulle, "dessus", fen)).toEqual({ left: 62, top: 80 });
  expect(placer(r, bulle, "droite", fen)).toEqual({ left: 124, top: 102 });
});

test("REQ031_AC8_placer_se_retourne_et_reste_entiere_dans_la_fenetre", () => {
  const bas = { left: 100, top: 450, right: 124, bottom: 474, width: 24, height: 24 };
  expect(placer(bas, bulle, "dessous", fen).top).toBe(430);
  const gauche = { left: 0, top: 100, right: 24, bottom: 124, width: 24, height: 24 };
  expect(placer(gauche, bulle, "dessous", fen).left).toBe(0);
  const droite = { left: 790, top: 100, right: 800, bottom: 124, width: 10, height: 24 };
  expect(placer(droite, bulle, "dessous", fen).left).toBe(700);
  const rail = { left: 780, top: 100, right: 800, bottom: 124, width: 20, height: 24 };
  expect(placer(rail, bulle, "droite", fen).left).toBe(680);
});

test("REQ031_AC8_sortie_du_pointeur_garde_la_bulle_si_le_focus_clavier_reste_sur_l_ancre", () => {
  const a = ancre();
  infoBulle({ texte: "Git (G)", ancre: a });
  a.focus();
  a.dispatchEvent(new Event("pointerenter"));
  a.dispatchEvent(new Event("pointerleave"));
  expect(visible()).toHaveLength(1);
  a.blur();
  expect(visible()).toHaveLength(0);
});

test("REQ031_AC8_echap_ferme_meme_si_un_ecouteur_arrete_la_propagation", () => {
  const a = ancre();
  infoBulle({ texte: "Git (G)", ancre: a });
  a.focus();
  let recue = false;
  a.addEventListener("keydown", (e) => {
    recue = true;
    e.stopPropagation();
  });
  const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  a.dispatchEvent(e);
  expect(recue).toBe(true);
  expect(visible()).toHaveLength(0);
  expect(e.defaultPrevented).toBe(false);
});

test("REQ031_AC8_ecouteurs_du_document_poses_une_seule_fois_pour_toutes_les_bulles", async () => {
  vi.resetModules();
  const ajout = vi.spyOn(document, "addEventListener");
  const { infoBulle: neuve } = await import("./info-bulle.js");
  for (let i = 0; i < 50; i++) neuve({ texte: "x", ancre: ancre() });
  const types = ajout.mock.calls.map((c) => c[0]);
  ajout.mockRestore();
  expect(types.filter((t) => t === "keydown")).toHaveLength(1);
  expect(types.filter((t) => t === "pointermove")).toHaveLength(1);
});

test("REQ031_AC8_ancre_retiree_du_dom_pas_d_affichage_et_fermeture_au_mouvement", () => {
  const a = ancre("a");
  const c = ancre("c");
  infoBulle({ texte: "A", ancre: a });
  infoBulle({ texte: "C", ancre: c });
  a.dispatchEvent(new Event("pointerenter"));
  a.remove();
  vi.advanceTimersByTime(400);
  expect(visible()).toHaveLength(0);
  c.focus();
  expect(visible()).toHaveLength(1);
  c.remove();
  expect(visible()).toHaveLength(1);
  document.dispatchEvent(new Event("pointermove"));
  expect(visible()).toHaveLength(0);
});

test("REQ036_AC1_aspect_ya_tooltip", () => {
  const b = infoBulle({ texte: "Fichiers (F)", ancre: ancre() });
  expect(b.classList.contains("ya-tooltip")).toBe(true);
  expect(b.classList.contains("info-bulle")).toBe(true);
  const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
  const r = css.match(/\.ya-tooltip\s*\{([^}]*)\}/)[1].replace(/\s+/g, " ");
  for (const d of ["background: var(--bg-300)", "color: var(--ink)", "box-shadow: var(--shadow-popover)", "border-radius: var(--radius-md)", "font-size: 12.5px", "line-height: 18px", "padding: 3px 8px", "white-space: nowrap"]) expect(r, d).toContain(d);
});

test("REQ046_AC17_definirTexte_bulle_fermee_donne_le_nouveau_texte_a_l_ouverture", () => {
  const a = ancre();
  const bulle = infoBulle({ texte: "Avant", ancre: a });
  bulle.definirTexte("Après");
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(500);
  expect(visible()[0].textContent).toBe("Après");
});

test("REQ046_AC17_definirTexte_bulle_ouverte_change_le_texte_affiche", () => {
  const a = ancre();
  const bulle = infoBulle({ texte: "Avant", ancre: a });
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(500);
  expect(visible()[0].textContent).toBe("Avant");
  bulle.definirTexte("Après");
  expect(visible()[0].textContent).toBe("Après");
});

test("REQ048_AC9_ancre_sous_un_hidden_pendant_le_delai_n_ouvre_rien", () => {
  const zone = document.createElement("div");
  document.body.append(zone);
  const a = document.createElement("button");
  zone.append(a);
  infoBulle({ texte: "Replier", ancre: a });
  a.dispatchEvent(new Event("pointerenter"));
  zone.hidden = true;
  vi.advanceTimersByTime(400);
  expect(visible()).toHaveLength(0);
});

test("REQ048_AC9_fermerInfoBulleDans_ferme_une_ancre_dedans_pas_une_dehors", () => {
  const zone = document.createElement("div");
  document.body.append(zone);
  const dedans = document.createElement("button");
  zone.append(dedans);
  const dehors = ancre("dehors");
  infoBulle({ texte: "Dedans", ancre: dedans });
  infoBulle({ texte: "Dehors", ancre: dehors });
  dehors.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  fermerInfoBulleDans(zone);
  expect(visible()).toHaveLength(1);
  dedans.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(visible()[0].textContent).toBe("Dedans");
  fermerInfoBulleDans(zone);
  expect(visible()).toHaveLength(0);
});

test("REQ048_AC9_focus_sur_une_ancre_ya_focus_garde_n_ouvre_rien", () => {
  const a = ancre();
  infoBulle({ texte: "Déplier le panneau", ancre: a });
  a.classList.add("ya-focus-garde");
  a.matches = () => true;
  a.dispatchEvent(new Event("focus"));
  expect(visible()).toHaveLength(0);
  a.classList.remove("ya-focus-garde");
  a.dispatchEvent(new Event("focus"));
  expect(visible()).toHaveLength(1);
});

test("REQ059_AC1_placer_gauche_et_retournement", () => {
  const rail = { left: 752, top: 100, right: 800, bottom: 148, width: 48, height: 48 };
  expect(placer(rail, bulle, "gauche", fen)).toEqual({ left: 652, top: 114 });
  const bord = { left: 0, top: 100, right: 48, bottom: 148, width: 48, height: 48 };
  expect(placer(bord, bulle, "gauche", fen).left).toBe(48);
});

test("REQ112_texte_long_info_bulle_passe_a_la_ligne_au_dela_du_token", () => {
  const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
  const r = css.match(/\.info-bulle\.ya-tooltip\s*\{([^}]*)\}/)[1].replace(/\s+/g, " ");
  for (const d of ["max-width: var(--largeur-info-bulle-max)", "white-space: normal", "overflow-wrap: anywhere", "width: max-content"]) expect(r, d).toContain(d);
  // L'info-bulle courte garde son aspect : la règle de base est inchangée.
  expect(css.match(/\.ya-tooltip\s*\{([^}]*)\}/)[1]).toContain("white-space: nowrap");
});

test("REQ143_AC5_la_bulle_prend_le_theme_de_la_zone_de_son_ancre_sinon_aucun", () => {
  document.documentElement.dataset.theme = "dark";
  const zone = document.createElement("div");
  zone.dataset.theme = "light";
  document.body.append(zone);
  const dedans = document.createElement("button");
  zone.append(dedans);
  const dehors = ancre("dehors");
  const b1 = infoBulle({ texte: "dedans", ancre: dedans });
  const b2 = infoBulle({ texte: "dehors", ancre: dehors });
  dedans.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(b1.dataset.theme).toBe("light");
  dehors.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(b2.hasAttribute("data-theme")).toBe(false);
});

test("REQ251_AC8_placer_calee_a_gauche_bord_gauche_sur_celui_de_l_ancre", () => {
  const r = { left: 5, top: 4, right: 29, bottom: 28, width: 24, height: 24 };
  expect(placer(r, bulle, "dessous", fen, "gauche")).toEqual({ left: 5, top: 28 });
});

test("REQ275_AC10_texte_a_plusieurs_lignes_sauts_gardes_et_entete_atténué", () => {
  const a = ancre();
  const b = infoBulle({ texte: "Corrige le bug\n\nDétail sur deux lignes", entete: "a41c2e7 · Marie Dupont · 9 déc. 2026 à 10:42", ancre: a, position: "droite" });
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(visible()).toEqual([b]);
  expect(b.textContent).toBe("a41c2e7 · Marie Dupont · 9 déc. 2026 à 10:42\nCorrige le bug\n\nDétail sur deux lignes");
  expect(b.querySelector(".ya-tooltip-entete").textContent).toBe("a41c2e7 · Marie Dupont · 9 déc. 2026 à 10:42\n");
  expect(b.classList.contains("ya-tooltip-lignes")).toBe(true);
  const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
  expect(css.match(/\.info-bulle\.ya-tooltip\.ya-tooltip-lignes\s*\{([^}]*)\}/)[1]).toContain("white-space: pre-line");
  expect(css.match(/\.ya-tooltip-entete\s*\{([^}]*)\}/)[1]).toContain("color: var(--ink-muted)");
  // Une info-bulle courte ne change pas.
  expect(infoBulle({ texte: "Court", ancre: ancre("b") }).classList.contains("ya-tooltip-lignes")).toBe(false);
});

test("REQ275_AC10_montrer_et_cacher_sans_pointeur", () => {
  const a = ancre();
  const b = infoBulle({ texte: "x", ancre: a });
  b.montrer();
  expect(visible()).toEqual([b]);
  b.cacher();
  expect(visible()).toEqual([]);
});

test("REQ287_AC13_seconde_ligne_dans_un_element_a_part_ajoutee_changee_retiree_et_bulle_replacee", () => {
  const a = ancre();
  const rect = (o) => ({ x: o.left, y: o.top, left: o.left, top: o.top, right: o.left + o.width, bottom: o.top + o.height, width: o.width, height: o.height });
  let hauteur = 18;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
    if (this === a) return rect({ left: 100, top: 300, width: 20, height: 20 });
    return rect({ left: 0, top: 0, width: 200, height: hauteur });
  });
  const b = infoBulle({ texte: "Processus", ancre: a, position: "dessus", calee: "gauche" });
  a.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  expect(b.style.left).toBe("100px");
  expect(b.style.top).toBe("282px");
  hauteur = 36;
  b.definirTexte("Processus", undefined, "Yaide : CPU 2,3 % · mémoire 0,4 % (0,05 Go)");
  const [un, deux] = b.children;
  expect([un.textContent, deux.textContent]).toEqual(["Processus", "Yaide : CPU 2,3 % · mémoire 0,4 % (0,05 Go)"]);
  expect(un).not.toBe(deux);
  expect(deux.className).toBe("ya-tooltip-detail");
  expect(b.style.left).toBe("100px");
  expect(b.style.top).toBe("264px");
  b.definirTexte("Processus", undefined, "Yaide : CPU 9,9 %");
  expect(b.querySelector(".ya-tooltip-detail").textContent).toBe("Yaide : CPU 9,9 %");
  hauteur = 18;
  b.definirTexte("Processus");
  expect(b.children).toHaveLength(0);
  expect(b.textContent).toBe("Processus");
  expect(b.style.top).toBe("282px");
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  const regleDetail = css.match(/\.ya-tooltip-detail \{([^}]*)\}/)[1];
  expect(regleDetail).toContain("color: var(--ink-muted)");
  expect(regleDetail).toContain("font-variant-numeric: tabular-nums");
  vi.restoreAllMocks();
});

test("REQ287_AC14_rappels_d_affichage_et_de_fermeture_a_chaque_fermeture", () => {
  const a = ancre();
  const surAffichage = vi.fn();
  const surFermeture = vi.fn();
  infoBulle({ texte: "Processus", ancre: a, surAffichage, surFermeture });
  const ouvrir = () => {
    a.dispatchEvent(new Event("pointerenter"));
    vi.advanceTimersByTime(400);
  };
  ouvrir();
  expect(surAffichage).toHaveBeenCalledTimes(1);
  expect(surFermeture).not.toHaveBeenCalled();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(surFermeture).toHaveBeenCalledTimes(1);
  ouvrir();
  a.dispatchEvent(new Event("pointerleave"));
  expect(surFermeture).toHaveBeenCalledTimes(2);
  ouvrir();
  a.click();
  expect(surFermeture).toHaveBeenCalledTimes(3);
  ouvrir();
  a.dispatchEvent(new Event("blur"));
  expect(surFermeture).toHaveBeenCalledTimes(4);
  ouvrir();
  a.remove();
  document.dispatchEvent(new Event("pointermove"));
  expect(surFermeture).toHaveBeenCalledTimes(5);
  expect(surAffichage).toHaveBeenCalledTimes(5);
});
