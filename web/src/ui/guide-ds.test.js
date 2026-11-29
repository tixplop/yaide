import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import { bouton } from "./bouton.js";
import { dialogue } from "./dialogue.js";
import { NOMS, icone } from "./icones.js";
import { liste } from "./liste.js";

const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
const tokens = readFileSync("web/src/ui/tokens.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
const regle = (sel) => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) if (m[1].split(",").map((s) => s.trim()).includes(sel)) return m[2].replace(/\s+/g, " ");
  throw new Error(`règle absente : ${sel}`);
};
const touche = (el, key, extra = {}) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  el.dispatchEvent(ev);
  return ev;
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

// Icône et tokens.
test("REQ217_AC7_icone_circle_help_et_tokens_du_guide", () => {
  expect(NOMS).toContain("circle-help");
  const s = icone("circle-help");
  expect(s.getAttribute("aria-hidden")).toBe("true");
  for (const p of ['cx="12" cy="12" r="9"', "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3", "M12 17h.01"]) expect(s.innerHTML).toContain(p);
  expect(s.innerHTML).not.toBe(icone("info").innerHTML);
  expect(readFileSync("web/src/ui/icones.js", "utf8")).toMatch(/Icônes? Lucide \(ISC\)[^\n]*circle-help/);
  expect(tokens).toMatch(/--largeur-guide:\s*1040px;/);
  expect(tokens).toMatch(/--hauteur-guide:\s*720px;/);
  expect(tokens).toMatch(/--largeur-chapitres:\s*240px;/);
  expect(tokens).toMatch(/--largeur-actions-titre:\s*154px;/);
});

// C-001 : commande « Guide utilisateur ».
function boutonGuide() {
  return bouton({ icone: "circle-help", nomAccessible: "Guide utilisateur", ouvreDialogue: true });
}

test("REQ217_AC7_bouton_nom_haspopup_sans_title_ni_expanded_et_24_px", () => {
  const b = boutonGuide();
  expect(b.getAttribute("aria-label")).toBe("Guide utilisateur");
  expect(b.getAttribute("aria-haspopup")).toBe("dialog");
  for (const a of ["title", "aria-expanded", "aria-pressed", "aria-keyshortcuts", "disabled", "aria-busy", "aria-disabled"]) expect(b.hasAttribute(a), a).toBe(false);
  expect(b.querySelector("svg").dataset.icone).toBe("circle-help");
  expect(b.textContent).toBe("");
  expect(b.classList.contains("ya-icon-btn")).toBe(true);
  expect(b.classList.contains("ya-icon-btn-ligne")).toBe(false);
  expect(regle(".ya-icon-btn")).toContain("width: 24px");
  expect(regle(".ya-icon-btn")).toContain("height: 24px");
});

test("REQ217_AC7_bouton_info_bulle_dessous_au_survol", () => {
  vi.useFakeTimers();
  try {
    const b = boutonGuide();
    document.body.append(b.enveloppe);
    b.enveloppe.getBoundingClientRect = () => ({ left: 900, right: 924, top: 4, bottom: 28, width: 24, height: 24 });
    b.enveloppe.dispatchEvent(new Event("pointerenter"));
    vi.advanceTimersByTime(400);
    const t = document.querySelector("[role=tooltip]");
    expect(t.textContent).toBe("Guide utilisateur");
    expect(parseFloat(t.style.top)).toBe(28);
    b.enveloppe.dispatchEvent(new Event("pointerleave"));
  } finally {
    vi.useRealTimers();
  }
});

test("REQ217_AC7_bouton_fond_bg_400_tant_que_le_dialogue_est_ouvert", () => {
  const r = regle('.ya-icon-btn[data-ouvert]');
  expect(r).toContain("background: var(--bg-400)");
  expect(r).toContain("color: var(--ink)");
  const b = boutonGuide();
  b.toggleAttribute("data-ouvert", true);
  expect(b.matches(".ya-icon-btn[data-ouvert]")).toBe(true);
});

test("REQ217_AC7_bouton_en_chargement_aria_busy_et_disabled_sans_disabled_garde_le_focus_et_ignore_le_clic", () => {
  const b = boutonGuide();
  document.body.append(b.enveloppe);
  const clic = vi.fn();
  b.addEventListener("click", clic);
  b.focus();
  b.definirOccupe(true);
  expect(b.getAttribute("aria-busy")).toBe("true");
  expect(b.getAttribute("aria-disabled")).toBe("true");
  expect(b.disabled).toBe(false);
  expect(document.activeElement).toBe(b);
  expect(regle('.ya-icon-btn[aria-busy="true"]')).toContain("cursor: progress");
  b.click();
  expect(clic).not.toHaveBeenCalled();
  b.definirOccupe(false);
  expect(b.hasAttribute("aria-busy")).toBe(false);
  expect(b.hasAttribute("aria-disabled")).toBe(false);
  b.click();
  expect(clic).toHaveBeenCalledTimes(1);
});

// C-006 : ligne de chapitre.
const CHAPITRES = [
  { id: "c1", libelle: "Démarrer et se connecter", courant: true },
  { id: "c2", libelle: "L'écran de Yaide" },
  { id: "c3", libelle: "Les kanbans" },
  { id: "c4", libelle: "Configuration et environnements" },
];
const options = (l) => [...l.querySelectorAll('[role="option"]')];

function chapitres(surActiver = () => {}) {
  const l = liste({ variante: "plate", nom: "Chapitres", lignes: CHAPITRES, selection: "c1", focusSurListe: true, surActiver });
  document.body.append(l);
  return l;
}

test("REQ217_AC7_liste_de_chapitres_roles_selection_et_courant_distincts", () => {
  const l = chapitres();
  expect(l.getAttribute("role")).toBe("listbox");
  expect(l.getAttribute("aria-label")).toBe("Chapitres");
  l.focus();
  expect(document.activeElement).toBe(l);
  expect(options(l).map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
  expect(options(l).map((o) => o.getAttribute("aria-current"))).toEqual(["true", null, null, null]);
  expect(options(l)[3].title).toBe("Configuration et environnements");
  expect(options(l).every((o) => !o.querySelector(".liste-fin, .liste-icone"))).toBe(true);
});

test("REQ217_AC7_clavier_haut_bas_debut_fin_deplacent_la_selection_seulement_entree_active", () => {
  const surActiver = vi.fn();
  const l = chapitres(surActiver);
  l.focus();
  const sel = () => options(l).findIndex((o) => o.getAttribute("aria-selected") === "true");
  const cour = () => options(l).findIndex((o) => o.getAttribute("aria-current") === "true");
  touche(l, "ArrowDown");
  expect([sel(), cour()]).toEqual([1, 0]);
  touche(l, "End");
  expect([sel(), cour()]).toEqual([3, 0]);
  touche(l, "ArrowDown");
  expect(sel()).toBe(3);
  touche(l, "ArrowUp");
  expect(sel()).toBe(2);
  touche(l, "Home");
  expect(sel()).toBe(0);
  touche(l, "ArrowUp");
  expect(sel()).toBe(0);
  expect(surActiver).not.toHaveBeenCalled();
  touche(l, "ArrowDown");
  touche(l, "Enter");
  expect(surActiver).toHaveBeenCalledWith("c2");
  expect(document.activeElement).toBe(l);
  l.definirCourant("c2");
  expect(options(l).map((o) => o.getAttribute("aria-current"))).toEqual([null, "true", null, null]);
  expect(sel()).toBe(1);
  expect(() => l.definirCourant("zzz")).toThrow(/inconnu/);
});

test("REQ217_AC7_clic_sur_une_ligne_active_et_garde_le_focus_sur_la_liste", () => {
  const surActiver = vi.fn();
  const l = chapitres(surActiver);
  l.focus();
  const o = options(l)[2];
  const down = new Event("pointerdown", { bubbles: true, cancelable: true });
  o.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  o.click();
  expect(surActiver).toHaveBeenCalledWith("c3");
  expect(o.getAttribute("aria-selected")).toBe("true");
});

test("REQ217_AC7_ligne_de_chapitre_aspect_par_tokens", () => {
  expect(regle(".ya-guide-chapitres")).toContain("padding: var(--space-1)");
  const ligne = regle(".ya-guide-chapitres .liste-ligne");
  for (const d of ["height: var(--size-row)", "border-radius: var(--radius-xs)", "padding: 0 var(--space-2) 0 var(--space-3)", "font-size: 12.5px", "line-height: 16px", "color: var(--ink)", "position: relative"]) expect(ligne, d).toContain(d);
  expect(regle(".ya-guide-chapitres .liste-libelle")).toContain("text-overflow: ellipsis");
  const filet = regle('.ya-guide-chapitres .liste-ligne[aria-current="true"]');
  expect(filet).toContain("box-shadow: none");
  const marque = regle('.ya-guide-chapitres .liste-ligne[aria-current="true"]::before');
  for (const d of ["left: 0", "top: 3px", "bottom: 3px", "width: var(--trait-fort)", "background: var(--accent-fg)"]) expect(marque, d).toContain(d);
  expect(regle(".ya-guide-chapitres .liste-ligne:hover")).toContain("background: var(--hover)");
  expect(regle(".ya-guide-chapitres .liste:not(:focus-within) .liste-courante")).toContain("background: var(--bg-400)");
});

// C-007 : dialogue `guide`.
function monterGuide() {
  const declencheur = bouton({ icone: "circle-help", nomAccessible: "Guide utilisateur", ouvreDialogue: true });
  document.body.append(declencheur.enveloppe);
  declencheur.focus();
  const surAnnuler = vi.fn();
  const surActiver = vi.fn();
  const l = chapitres(surActiver);
  const texte = document.createElement("article");
  texte.tabIndex = 0;
  texte.innerHTML = "<h1>Démarrer et se connecter</h1><p>Texte</p>";
  const fermer = bouton({ libelle: "Fermer" });
  const d = dialogue({ titre: "Guide utilisateur", position: "guide", contenu: [l, texte], actions: [fermer], focusInitial: l, surAnnuler });
  return { d, declencheur, l, texte, fermer, surAnnuler };
}

test("REQ217_AC7_dialogue_guide_nom_modal_tete_fermer_seul_et_focus_sur_la_liste", () => {
  const { d, l, texte, fermer } = monterGuide();
  d.ouvrir();
  const el = d.element;
  expect(el.tagName).toBe("DIALOG");
  expect(el.getAttribute("aria-modal")).toBe("true");
  expect(el.classList.contains("ya-guide")).toBe(true);
  const h = el.querySelector("h2");
  expect(h.textContent).toBe("Guide utilisateur");
  expect(el.getAttribute("aria-labelledby")).toBe(h.id);
  const tete = el.querySelector(".ya-guide-tete");
  expect([...tete.children]).toEqual([h, fermer]);
  expect(el.querySelectorAll("button")).toHaveLength(1);
  expect(el.querySelector(".ya-btn-primary, .dialogue-actions")).toBeNull();
  expect(el.querySelector(".ya-guide-chapitres").contains(l)).toBe(true);
  expect(texte.classList.contains("ya-guide-texte")).toBe(true);
  expect(texte.parentElement.contains(tete)).toBe(true);
  expect(document.activeElement).toBe(l);
});

test("REQ217_AC7_dialogue_guide_tab_boucle_liste_texte_fermer_et_maj_tab_en_sens_inverse", () => {
  const { d, l, texte, fermer } = monterGuide();
  d.ouvrir();
  const aller = (de, vers, extra) => {
    de.focus();
    const ev = touche(de, "Tab", extra);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(vers);
  };
  aller(l, texte);
  aller(texte, fermer);
  aller(fermer, l);
  aller(l, fermer, { shiftKey: true });
  aller(fermer, texte, { shiftKey: true });
  aller(texte, l, { shiftKey: true });
});

test("REQ217_AC7_dialogue_guide_echap_fermer_et_voile_ferment_le_focus_revient_et_le_dialogue_reste", () => {
  const { d, declencheur, l, texte, fermer, surAnnuler } = monterGuide();
  d.ouvrir();
  const echap = new Event("cancel", { cancelable: true });
  d.element.dispatchEvent(echap);
  expect(echap.defaultPrevented).toBe(true);
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  // Un clic dans le cadre (sur un enfant, ou sur le dialogue dedans) ne ferme pas.
  texte.click();
  d.element.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 100 });
  d.element.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 50 }));
  expect(surAnnuler).toHaveBeenCalledTimes(1);
  // Le voile : un clic sur le dialogue lui-même, hors de son cadre.
  d.element.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 500, clientY: 50 }));
  expect(surAnnuler).toHaveBeenCalledTimes(2);
  // Caché, pas détruit : même nœud, mêmes enfants, toujours dans le document.
  texte.scrollTop = 120;
  d.fermer();
  expect(d.element.hasAttribute("open")).toBe(false);
  expect(d.element.isConnected).toBe(true);
  expect(document.activeElement).toBe(declencheur);
  d.ouvrir();
  expect(d.element.hasAttribute("open")).toBe(true);
  expect(texte.isConnected).toBe(true);
  expect(texte.scrollTop).toBe(120);
  expect(document.activeElement).toBe(l);
  fermer.click();
});

test("REQ217_AC7_dialogue_guide_refuse_un_contenu_ou_des_actions_autres", () => {
  const l = chapitres();
  const f = bouton({ libelle: "Fermer" });
  const base = { titre: "Guide utilisateur", position: "guide", focusInitial: l, surAnnuler: () => {} };
  expect(() => dialogue({ ...base, contenu: [l], actions: [f] })).toThrow(/guide/);
  expect(() => dialogue({ ...base, contenu: [l, document.createElement("article")], actions: [] })).toThrow(/guide/);
});

test("REQ217_AC7_dialogue_guide_mise_en_page_par_tokens", () => {
  const g = regle(".ya-guide");
  for (const d of ["inset: 0", "margin: auto", "width: min(var(--largeur-guide), 100vw - 2 * var(--space-4))", "height: min(var(--hauteur-guide), 100vh - 2 * var(--space-4))", "padding: 0", "overflow: hidden", "border-radius: var(--radius-lg)", "box-shadow: var(--shadow-popover)", "grid-template-columns: var(--largeur-chapitres) 1fr"]) expect(g, d).toContain(d);
  expect(regle(".ya-guide[open]")).toContain("display: grid");
  const col = regle(".ya-guide-chapitres");
  for (const d of ["background: var(--bg-100)", "border-right: var(--trait) solid var(--line)", "overflow: hidden", "min-height: 0"]) expect(col, d).toContain(d);
  expect(regle(".ya-guide-droite")).toContain("background: var(--bg-200)");
  const tete = regle(".ya-guide-tete");
  for (const d of ["height: 44px", "border-bottom: var(--trait) solid var(--line)", "padding: 0 var(--space-3) 0 var(--space-6)", "justify-content: space-between"]) expect(tete, d).toContain(d);
  const titre = regle(".ya-guide-tete h2");
  for (const d of ["font-size: 14px", "line-height: 20px", "font-weight: 600", "color: var(--ink)"]) expect(titre, d).toContain(d);
  const texte = regle(".ya-guide-texte");
  for (const d of ["overflow-y: auto", "padding: var(--space-4) var(--space-6) var(--space-6)", "min-height: 0"]) expect(texte, d).toContain(d);
  expect(regle(".ya-guide-texte:focus-visible")).toContain("outline: var(--trait-fort) solid var(--accent-fg)");
  expect(regle(".ya-guide-texte:focus-visible")).toContain("outline-offset: -2px");
  const img = regle(".ya-guide-texte img");
  for (const d of ["display: block", "max-width: 100%", "height: auto", "border: var(--trait) solid var(--line)", "border-radius: var(--radius-sm)", "margin: var(--space-3) 0"]) expect(img, d).toContain(d);
});

// Contrastes des paires de tokens utilisées, sombre et clair.
function jetons(theme) {
  const t = {};
  for (const m of tokens.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!m[1].split(",").map((s) => s.trim()).some((s) => s === ":root" || s === `[data-theme="${theme}"]`)) continue;
    for (const x of m[2].matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) t[x[1]] = x[2].trim();
  }
  return t;
}
const rgb = (v) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
const lum = (c) => {
  const [x, y, z] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * x + 0.7152 * y + 0.0722 * z;
};
const rapport = (a, b) => {
  const [p, q] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m);
  return (p + 0.05) / (q + 0.05);
};

test("REQ217_AC7_contrastes_des_paires_du_guide_dans_les_deux_themes", () => {
  const attendus = {
    dark: { "ink|bg-100": 10.72, "ink|hover": 8.64, "ink|list-focus": 7.46, "ink|bg-400": 7.36, "accent-fg|bg-100": 6.94, "accent-fg|list-focus": 4.83, "accent-fg|bg-400": 4.77, "ink|bg-200": 10.26, "accent-fg|bg-200": 6.65 },
    light: { "ink|bg-100": 15.52, "ink|hover": 14.49, "ink|list-focus": 13.58, "ink|bg-400": 13.26, "accent-fg|bg-100": 5.94, "accent-fg|list-focus": 5.2, "accent-fg|bg-400": 5.07, "ink|bg-200": 16.48, "accent-fg|bg-200": 6.31 },
  };
  for (const theme of ["dark", "light"]) {
    const t = jetons(theme);
    for (const [paire, mesure] of Object.entries(attendus[theme])) {
      const [a, b] = paire.split("|");
      const r = rapport(t[`--${a}`], t[`--${b}`]);
      expect(Math.abs(r - mesure), `${paire} (${theme}) : ${r.toFixed(2)}`).toBeLessThan(0.02);
      expect(r, `${paire} (${theme})`).toBeGreaterThanOrEqual(a === "ink" ? 4.5 : 3);
    }
    expect(rapport(t["--ink-muted"], t["--bg-400"]), `icône muted (${theme})`).toBeGreaterThanOrEqual(3);
    expect(rapport(t["--ink"], t["--bg-400"]), `icône ouverte (${theme})`).toBeGreaterThanOrEqual(3);
  }
});
