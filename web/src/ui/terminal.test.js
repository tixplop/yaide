import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { terminal } from "./terminal.js";

const tokens = readFileSync("web/src/ui/tokens.css", "utf8");
for (const [, nom, val] of tokens.matchAll(/(--[\w-]+):\s*([^;]+);/g)) document.documentElement.style.setProperty(nom, val.trim());
const jeton = (nom) => document.documentElement.style.getPropertyValue(nom).trim();

// jsdom n'a pas matchMedia, dont xterm a besoin.
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });

HTMLCanvasElement.prototype.getContext = () => null;

class FauxFlux extends EventTarget {
  envoyes = [];
  send(d) {
    this.envoyes.push(d);
  }
  recevoir(d) {
    this.dispatchEvent(new MessageEvent("message", { data: d }));
  }
}

// Un terminal laissé en place garde son écoute de « yaide-theme » : chaque changement de thème relit alors les styles de tous les précédents (8 s à la fin du fichier).
const montes = [];
afterEach(() => {
  for (const t of montes.splice(0)) t.detruire();
  document.body.replaceChildren();
});
function monter(options = {}) {
  const flux = new FauxFlux();
  const t = terminal({ flux, nom: "Shell 1", ...options });
  montes.push(t);
  document.body.append(t);
  return { flux, t };
}
const clavier = (t, init) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  t.querySelector("textarea").dispatchEvent(e);
  return e;
};

test("REQ019_AC4_ctrl_s_et_ctrl_p_sont_envoyes_au_shell", () => {
  const { flux, t } = monter();
  clavier(t, { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true });
  clavier(t, { key: "p", code: "KeyP", keyCode: 80, ctrlKey: true });
  expect(flux.envoyes).toEqual(["\x13", "\x10"]);
});

test("REQ019_AC7_ctrl_maj_f_n_envoie_rien_et_remonte_au_document", () => {
  const { flux, t } = monter();
  const vus = vi.fn();
  document.addEventListener("keydown", vus);
  const e = clavier(t, { key: "F", code: "KeyF", keyCode: 70, ctrlKey: true, shiftKey: true });
  document.removeEventListener("keydown", vus);
  expect(flux.envoyes).toEqual([]);
  expect(vus).toHaveBeenCalled();
  expect(e.defaultPrevented).toBe(false);
  // une simple lettre passe bien
  clavier(t, { key: "f", code: "KeyF", keyCode: 70 });
  t.term.input("x");
  expect(flux.envoyes).toContain("x");
});

test("REQ019_AC5_zone_nommee_shell_n_et_focus_programmatique", () => {
  const { t } = monter({ nom: "Shell 2" });
  expect(t.querySelector(".terminal-zone").getAttribute("aria-label")).toBe("Shell 2");
  t.focus();
  expect(document.activeElement).toBe(t.querySelector("textarea"));
});

test("REQ019_AC1_sortie_du_flux_affichee_et_frappe_envoyee", async () => {
  const { flux, t } = monter();
  expect(flux.binaryType).toBe("arraybuffer");
  flux.recevoir("bonjour");
  flux.recevoir(new TextEncoder().encode(" monde").buffer);
  await new Promise((r) => t.term.write("", r));
  const ligne = t.term.buffer.active.getLine(0).translateToString(true);
  expect(ligne).toBe("bonjour monde");
  t.term.input("ls\r");
  expect(flux.envoyes).toEqual(["ls\r"]);
});

const TABLE = {
  background: "--bg-000", foreground: "--ink", cursor: "--accent-fg", cursorAccent: "--bg-000", selectionBackground: "--selection",
  black: "--bg-400", brightBlack: "--ink-faint", red: "--git-deleted", brightRed: "--syn-string", green: "--git-added", brightGreen: "--syn-number",
  yellow: "--git-modified", brightYellow: "--syn-function", blue: "--accent-fg", brightBlue: "--syn-variable",
  magenta: "--git-conflict", brightMagenta: "--syn-control", cyan: "--git-untracked", brightCyan: "--syn-type", white: "--ink-muted", brightWhite: "--ink",
};

test("REQ036_AC5_theme_sorti_des_tokens_avec_tableau_ansi", () => {
  const { t } = monter();
  const th = t.term.options.theme;
  for (const [cle, token] of Object.entries(TABLE)) expect([cle, th[cle]]).toEqual([cle, jeton(token)]);
  expect(t.term.options.cursorBlink).toBe(false);
  expect(t.term.options.cursorStyle).toBe("block");
  expect(t.term.options.fontFamily).toBe(jeton("--font-mono"));
  expect(t.term.options.fontSize).toBe(12.5);
  expect(t.term.options.lineHeight).toBe(1);
});

test("REQ038_AC2_changer_de_theme_repose_le_theme_sans_toucher_a_l_affichage", async () => {
  const { flux, t } = monter();
  flux.recevoir("bonjour");
  await new Promise((r) => t.term.write("", r));
  const avant = t.term.options.theme.background;
  document.documentElement.style.setProperty("--bg-000", "#123456");
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: "light" }));
  expect(t.term.options.theme.background).toBe("#123456");
  expect(avant).not.toBe("#123456");
  expect(t.term.buffer.active.getLine(0).translateToString(true)).toBe("bonjour");
  t.detruire();
  const apres = t.term.options.theme;
  document.documentElement.style.setProperty("--bg-000", "#654321");
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: "dark" }));
  expect(t.term.options.theme).toBe(apres); // l'écouteur est retiré
  document.documentElement.style.setProperty("--bg-000", avant);
});

test("REQ036_AC12_la_mesure_attend_la_police_puis_se_refait", async () => {
  let charge;
  const ecoute = [];
  const fonts = { load: vi.fn(() => new Promise((r) => (charge = r))), addEventListener: (_, f) => ecoute.push(f) };
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
  try {
    const surTaille = vi.fn();
    const { t } = monter({ surTaille });
    expect(fonts.load).toHaveBeenCalledWith('12.5px "JetBrains Mono"');
    const zone = t.querySelector(".terminal-zone");
    Object.defineProperty(zone, "clientWidth", { value: 800 });
    Object.defineProperty(zone, "clientHeight", { value: 400 });
    const cellule = (width, height) => Object.assign(t.term._core._renderService.dimensions.css.cell, { width, height });
    cellule(8, 18);
    t.ajuster();
    expect(surTaille).not.toHaveBeenCalled(); // police pas encore là
    charge();
    await new Promise((r) => setTimeout(r));
    expect(surTaille).toHaveBeenCalledWith(100, 22);
    surTaille.mockClear();
    cellule(10, 18);
    ecoute[0](); // la police arrive plus tard : nouvelle mesure
    expect(surTaille).toHaveBeenCalledWith(80, 22);
  } finally {
    delete document.fonts;
  }
});

test("REQ019_AC6_attente_visible_et_saisie_coupee_hors_connexion", () => {
  const { flux, t } = monter({ connecte: false });
  const att = t.querySelector(".terminal-attente");
  expect(att.textContent).toBe("(en attente de la connexion)");
  expect(att.hidden).toBe(false);
  expect(t.term.options.disableStdin).toBe(true);
  t.term.input("a");
  expect(flux.envoyes).toEqual([]);
  t.definirConnecte(true);
  expect(att.hidden).toBe(true);
  expect(t.term.options.disableStdin).toBe(false);
});

test("REQ019_AC1_flux_requis", () => {
  expect(() => terminal({})).toThrow("flux requis");
  expect(() => terminal({ flux: new FauxFlux() })).toThrow("nom requis");
});

test("REQ028_AC7_focus_du_terminal_a_contour_accent", () => {
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  expect(css).toMatch(/\.terminal-zone:focus-within\s*{[^}]*outline:\s*var\(--trait\) solid var\(--accent-fg\)/);
});

test("REQ033_AC8_fond_de_la_zone_des_shells", () => {
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  expect(css).toMatch(/\.terminal-zone\s*{[^}]*background:\s*var\(--bg-000\)/);
  expect(css).toMatch(/\.terminal\s*{[^}]*background:\s*var\(--bg-000\)/);
});

test("REQ032_AC3_ajustement_au_plus_toutes_les_100_ms_puis_un_dernier", () => {
  vi.useFakeTimers();
  let rappel;
  vi.stubGlobal("ResizeObserver", class { constructor(f) { rappel = f; } observe() {} disconnect() {} });
  try {
    const { t } = monter();
    t.ajuster = vi.fn();
    for (let i = 0; i < 5; i++) rappel();
    expect(t.ajuster).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(99);
    rappel();
    expect(t.ajuster).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(t.ajuster).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(100);
    expect(t.ajuster).toHaveBeenCalledTimes(2);
    rappel();
    expect(t.ajuster).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test("REQ032_AC3_la_nouvelle_taille_est_transmise_au_shell", () => {
  const surTaille = vi.fn();
  const { t } = monter({ surTaille });
  t.term.resize(100, 30);
  expect(surTaille).toHaveBeenCalledWith(100, 30);
});

test("REQ068_AC14_terminal_aria_label_du_nom_et_contour_au_focus", () => {
  const { t } = monter({ nom: "Claude 1" });
  expect(t.querySelector(".terminal-zone").getAttribute("aria-label")).toBe("Claude 1");
  const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
  expect(css).toMatch(/\.terminal-zone:focus-within\s*\{[^}]*outline: var\(--trait\) solid var\(--accent-fg\)/);
});

test("REQ068_AC15_terminal_arrete_n_envoie_plus_rien", async () => {
  const { flux, t } = monter({ nom: "Claude 1" });
  flux.recevoir("dernière sortie");
  t.term.input("a");
  expect(flux.envoyes).toEqual(["a"]);
  await new Promise((r) => t.term.write("", r));
  t.definirArrete({ code: 1 });
  expect(t.term.options.disableStdin).toBe(true);
  expect(t.term.options.cursorBlink).toBe(false);
  expect(t.querySelector(".terminal-zone").classList.contains("terminal-arrete")).toBe(true);
  t.term.input("b");
  expect(flux.envoyes).toEqual(["a"]);
  await new Promise((r) => t.term.write("", r));
  // L'affichage est gardé.
  expect(t.term.buffer.active.getLine(0).translateToString(true)).toContain("dernière sortie");
  // Une reconnexion ne rouvre pas la saisie.
  t.definirConnecte(true);
  expect(t.term.options.disableStdin).toBe(true);
});

test("REQ068_AC15_terminal_arrete_ne_reaffiche_pas_l_attente", () => {
  const { t } = monter({ nom: "Claude 1" });
  t.definirArrete({ code: 1 });
  t.definirConnecte(false);
  expect(t.querySelector(".terminal-attente").hidden).toBe(true);
});

test("REQ068_AC15_terminal_arrete_des_la_creation", () => {
  const { t } = monter({ arrete: { code: 2 } });
  expect(t.term.options.disableStdin).toBe(true);
});

const ctrl = (t, key, init = {}) => clavier(t, { key, code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), ctrlKey: true, ...init });

test("REQ102_AC2_ctrl_c_sans_selection_envoie_l_interruption", () => {
  const { flux, t } = monter();
  ctrl(t, "c");
  expect(flux.envoyes).toEqual(["\x03"]);
});

test("REQ102_AC1_ctrl_c_avec_selection_n_envoie_rien_et_garde_la_selection", async () => {
  const { flux, t } = monter();
  flux.recevoir("bonjour");
  await new Promise((r) => t.term.write("", r));
  t.term.select(0, 0, 7);
  ctrl(t, "c");
  expect(flux.envoyes).toEqual([]);
  expect(t.term.hasSelection()).toBe(true);
});

test("REQ102_AC3_ctrl_v_n_envoie_pas_le_caractere_de_controle", () => {
  const { flux, t } = monter();
  ctrl(t, "v");
  expect(flux.envoyes).toEqual([]);
});

test("REQ102_AC5_terminal_arrete_copie_possible_collage_muet", async () => {
  const { flux, t } = monter({ arrete: { code: 0 } });
  flux.recevoir("fini");
  await new Promise((r) => t.term.write("", r));
  t.term.select(0, 0, 4);
  ctrl(t, "c");
  ctrl(t, "v");
  t.term.paste("texte");
  expect(flux.envoyes).toEqual([]);
  expect(t.term.hasSelection()).toBe(true);
});

test("REQ102_AC6_macos_ctrl_c_envoie_l_interruption_meme_avec_selection", async () => {
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  try {
    const { flux, t } = monter();
    flux.recevoir("bonjour");
    await new Promise((r) => t.term.write("", r));
    t.term.select(0, 0, 7);
    ctrl(t, "c");
    expect(flux.envoyes).toEqual(["\x03"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

// ---- Copie OSC 52 (REQ-246)
const b64 = (t) => btoa(String.fromCharCode(...new TextEncoder().encode(t)));
function presse(ecrire) {
  const writeText = vi.fn(ecrire ?? (() => Promise.resolve()));
  const readText = vi.fn(() => Promise.resolve("secret"));
  Object.defineProperty(navigator, "clipboard", { value: { writeText, readText }, configurable: true });
  return { writeText, readText };
}
const ecrire = (t, d) => new Promise((r) => t.term.write(d, r));
const ligne0 = (t) => t.term.buffer.active.getLine(0).translateToString(true);

test("REQ246_AC1_copie_osc52_cible_c_ou_vide_fin_bel_ou_st", async () => {
  const { writeText } = presse();
  const { flux, t } = monter();
  const texte = "bonjour é";
  await ecrire(t, `\x1b]52;c;${b64(texte)}\x07`);
  await ecrire(t, `\x1b]52;c;${b64(texte)}\x1b\\`);
  await ecrire(t, `\x1b]52;;${b64(texte)}\x07`);
  expect(writeText.mock.calls).toEqual([[texte], [texte], [texte]]);
  expect(ligne0(t)).toBe("");
  expect(flux.envoyes).toEqual([]);
});

test("REQ246_AC2_demande_de_lecture_ignoree", async () => {
  const { writeText, readText } = presse();
  const { flux, t } = monter();
  await ecrire(t, "\x1b]52;c;?\x07suite");
  expect(readText).not.toHaveBeenCalled();
  expect(writeText).not.toHaveBeenCalled();
  expect(flux.envoyes).toEqual([]);
  expect(ligne0(t)).toBe("suite");
});

test("REQ246_AC3_ecriture_refusee_sans_erreur_et_le_texte_suit", async () => {
  const { writeText } = presse(() => Promise.reject(new Error("refusé")));
  const non = vi.fn();
  process.on("unhandledRejection", non);
  const { t } = monter();
  await ecrire(t, `\x1b]52;c;${b64("x")}\x07après`);
  await new Promise((r) => setTimeout(r, 0));
  process.off("unhandledRejection", non);
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(non).not.toHaveBeenCalled();
  expect(ligne0(t)).toBe("après");
});

test("REQ246_AC4_affichage_recent_ne_copie_rien_puis_la_copie_reprend", async () => {
  const { writeText } = presse();
  const { flux, t } = monter();
  t.attendreRejeu();
  flux.recevoir(`ancien\x1b]52;c;${b64("vieux")}\x07`);
  await ecrire(t, "");
  expect(writeText).not.toHaveBeenCalled();
  expect(ligne0(t)).toBe("ancien");
  flux.recevoir(`\x1b]52;c;${b64("neuf")}\x07`);
  await ecrire(t, "");
  expect(writeText.mock.calls).toEqual([["neuf"]]);
  // Affichage récent vide : le rejeu se lève quand même.
  t.attendreRejeu();
  flux.recevoir(new ArrayBuffer(0));
  await ecrire(t, "");
  flux.recevoir(`\x1b]52;c;${b64("encore")}\x07`);
  await ecrire(t, "");
  expect(writeText.mock.calls).toEqual([["neuf"], ["encore"]]);
});

test("REQ248_AC5_REQ249_AC5_la_zone_porte_data_theme_et_color_scheme_sans_toucher_html", () => {
  document.documentElement.setAttribute("data-theme", "dark");
  document.documentElement.style.colorScheme = "dark";
  const { t } = monter({ theme: "light" });
  expect(t.dataset.theme).toBe("light");
  expect(t.style.colorScheme).toBe("light");
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  expect(document.documentElement.style.colorScheme).toBe("dark");
  t.definirTheme("dark");
  expect(t.dataset.theme).toBe("dark");
  expect(t.style.colorScheme).toBe("dark");
  t.definirTheme(undefined);
  expect(t.dataset.theme).toBeUndefined();
  expect(t.style.colorScheme).toBe("");
  expect(() => t.definirTheme("rose")).toThrow("theme inconnu");
  expect(() => terminal({ flux: new FauxFlux(), nom: "x", theme: "rose" })).toThrow("theme inconnu");
  // Sans option, rien ne change.
  const { t: libre } = monter();
  expect(libre.dataset.theme).toBeUndefined();
  expect(libre.style.colorScheme).toBe("");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.colorScheme = "";
});

test("REQ248_AC5_REQ249_AC5_le_theme_xterm_est_lu_sur_la_zone_et_suit_chaque_changement", () => {
  const { t } = monter({ theme: "light" });
  t.style.setProperty("--bg-000", "#abcdef");
  t.style.setProperty("--ink", "#111111");
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: "dark" }));
  expect(t.term.options.theme.background).toBe("#abcdef");
  expect(t.term.options.theme.foreground).toBe("#111111");
  t.style.setProperty("--bg-000", "#fedcba");
  t.definirTheme("dark");
  expect(t.term.options.theme.background).toBe("#fedcba");
});

// ---- Maj+Entrée et Ctrl+Retour arrière d'une session Claude (REQ-278)
const entree = (t, init = {}) => clavier(t, { key: "Enter", code: "Enter", keyCode: 13, ...init });
const retour = (t, init = {}) => clavier(t, { key: "Backspace", code: "Backspace", keyCode: 8, ...init });

test("REQ278_AC1_maj_entree_envoie_lf_seul_dans_claude_entree_reste_cr", () => {
  const { flux, t } = monter({ codesClaude: true });
  entree(t, { shiftKey: true });
  expect(flux.envoyes).toEqual(["\n"]);
  entree(t);
  expect(flux.envoyes).toEqual(["\n", "\r"]);
});

test("REQ278_AC2_ctrl_retour_arriere_envoie_alt_retour_arriere_seul_dans_claude", () => {
  const { flux, t } = monter({ codesClaude: true });
  retour(t, { ctrlKey: true });
  expect(flux.envoyes).toEqual(["\x1b\x7f"]);
  retour(t);
  expect(flux.envoyes).toEqual(["\x1b\x7f", "\x7f"]);
});

test("REQ278_AC3_shell_garde_les_codes_d_avant", () => {
  const { flux, t } = monter();
  entree(t, { shiftKey: true });
  retour(t, { ctrlKey: true });
  expect(flux.envoyes).toEqual(["\r", "\x08"]);
});

// ---- Image collée dans une session Claude (REQ-285)
function coller(t, { texte = "", types = [] } = {}) {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  e.clipboardData = {
    getData: (m) => (m === "text/plain" ? texte : ""),
    items: types.map((type) => ({ type, kind: "file" })),
  };
  t.querySelector("textarea").dispatchEvent(e);
  return e;
}

test("REQ285_AC1_image_seule_envoie_ctrl_v_une_fois_dans_claude", () => {
  const { flux, t } = monter({ codesClaude: true });
  const e = coller(t, { types: ["image/png"] });
  expect(flux.envoyes).toEqual(["\x16"]);
  expect(e.defaultPrevented).toBe(true);
});

test("REQ285_AC2_texte_colle_reste_celui_de_xterm_avec_ou_sans_image", () => {
  const { flux, t } = monter({ codesClaude: true });
  coller(t, { texte: "echo collé" });
  expect(flux.envoyes).toEqual(["echo collé"]);
  coller(t, { texte: "echo collé", types: ["text/plain", "image/png"] });
  expect(flux.envoyes).toEqual(["echo collé", "echo collé"]);
});

test("REQ285_AC3_shell_ordinaire_image_seule_n_envoie_pas_ctrl_v", () => {
  const { flux, t } = monter();
  coller(t, { types: ["image/png"] });
  expect(flux.envoyes).not.toContain("\x16");
});

test("REQ285_AC4_session_arretee_image_seule_n_envoie_rien", () => {
  const { flux, t } = monter({ codesClaude: true, arrete: { code: 0 } });
  coller(t, { types: ["image/png"] });
  expect(flux.envoyes).toEqual([]);
});

test("REQ285_AC5_macos_image_seule_n_envoie_pas_ctrl_v", () => {
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  try {
    const { flux, t } = monter({ codesClaude: true });
    coller(t, { types: ["image/png"] });
    expect(flux.envoyes).not.toContain("\x16");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("REQ289_detruire_retire_l_ecoute_du_relachement_sur_window", () => {
  const ajoutes = [];
  const ajout = vi.spyOn(window, "addEventListener").mockImplementation((type, f) => ajoutes.push([type, f]));
  const retrait = vi.spyOn(window, "removeEventListener");
  try {
    const { t } = monter();
    const haut = ajoutes.find(([type]) => type === "mouseup");
    expect(haut).toBeDefined();
    t.detruire();
    expect(retrait).toHaveBeenCalledWith("mouseup", haut[1]);
  } finally {
    ajout.mockRestore();
    retrait.mockRestore();
  }
});
