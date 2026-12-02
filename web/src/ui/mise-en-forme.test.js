import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { syntaxTree, ensureSyntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { afterEach, expect, test, vi } from "vitest";
import { runScopeHandlers } from "@codemirror/view";
import { zoneCode } from "./zone-code.js";
import { gras, italique, souligne, codeEnLigne, extensionMiseEnForme, titre, citation, listePuces, listeNumerotee, lien, image, whiteboard, tableau, separateur, blocCode } from "./mise-en-forme.js";

Range.prototype.getClientRects ??= () => [];

// Vue sans DOM visible : le texte, la sélection et l'historique suffisent.
function vue(doc, anchor, head = anchor) {
  const hote = document.createElement("div");
  document.body.append(hote);
  const v = new EditorView({
    parent: hote,
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: [history(), markdown({ base: markdownLanguage }), extensionMiseEnForme] }),
  });
  return v;
}
const texte = (v) => v.state.doc.toString();
const choisi = (v) => v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to);
const appliquer = (v, action) => v.dispatch(action(v.state));
const frappe = (v, c) => {
  const s = v.state.selection.main;
  return inputHandlers(v, s.from, s.to, c);
};
// Les `inputHandler` sont lus dans la configuration de l'état.
function inputHandlers(v, from, to, c) {
  for (const h of v.state.facet(EditorView.inputHandler)) if (h(v, from, to, c, () => v.state.update({ changes: { from, to, insert: c } }))) return true;
  v.dispatch({ changes: { from, to, insert: c }, selection: { anchor: from + c.length }, userEvent: "input.type" });
  return false;
}
afterEach(() => (document.body.innerHTML = ""));

test("REQ169_AC1_gras_entoure_garde_la_selection_et_retire_au_second_appel", () => {
  const v = vue("un mot ici", 3, 6);
  appliquer(v, gras);
  expect(texte(v)).toBe("un **mot** ici");
  expect(choisi(v)).toBe("mot");
  appliquer(v, gras);
  expect(texte(v)).toBe("un mot ici");
  expect(choisi(v)).toBe("mot");
});

test("REQ169_AC2_italique_et_souligne_entourent_et_retirent", () => {
  const v = vue("mot", 0, 3);
  appliquer(v, italique);
  expect(texte(v)).toBe("*mot*");
  appliquer(v, italique);
  expect(texte(v)).toBe("mot");
  appliquer(v, souligne);
  expect(texte(v)).toBe("<u>mot</u>");
  expect(choisi(v)).toBe("mot");
  appliquer(v, souligne);
  expect(texte(v)).toBe("mot");
  expect(choisi(v)).toBe("mot");
});

test("REQ169_AC3_sans_selection_deux_marques_curseur_entre_elles", () => {
  const v = vue("", 0);
  appliquer(v, gras);
  expect(texte(v)).toBe("****");
  expect(v.state.selection.main.head).toBe(2);
  v.dispatch({ changes: { from: 2, insert: "a" }, selection: { anchor: 3 } });
  expect(texte(v)).toBe("**a**");
});

test("REQ169_AC4_accent_grave_ajoute_un_de_chaque_cote_et_garde_la_selection", () => {
  const v = vue("mot", 0, 3);
  expect(frappe(v, "`")).toBe(true);
  expect(texte(v)).toBe("`mot`");
  expect(choisi(v)).toBe("mot");
  frappe(v, "`");
  expect(texte(v)).toBe("``mot``");
  expect(choisi(v)).toBe("mot");
});

test("REQ169_AC4_sans_selection_l_accent_grave_s_ecrit_comme_avant", () => {
  const v = vue("a", 1);
  expect(frappe(v, "`")).toBe(false);
  expect(texte(v)).toBe("a`");
});

test("REQ169_AC4_bouton_code_en_ligne_sans_selection_deux_accents_curseur_entre", () => {
  const v = vue("", 0);
  appliquer(v, codeEnLigne);
  expect(texte(v)).toBe("``");
  expect(v.state.selection.main.head).toBe(1);
});

test("REQ169_AC5_trois_frappes_lignes_entieres_en_bloc_de_code", () => {
  const v = vue("ligne 1\nligne 2", 0, 15);
  frappe(v, "`");
  frappe(v, "`");
  frappe(v, "`");
  expect(texte(v)).toBe("```\nligne 1\nligne 2\n```");
  expect(choisi(v)).toBe("ligne 1\nligne 2");
});

test("REQ169_AC5_trois_frappes_au_milieu_d_une_ligne_separent_avant_et_apres", () => {
  const v = vue("avant mot après", 6, 9);
  frappe(v, "`");
  frappe(v, "`");
  frappe(v, "`");
  expect(texte(v)).toBe("avant\n```\nmot\n```\naprès");
  expect(choisi(v)).toBe("mot");
});

test("REQ169_AC5_les_trois_temps_repartent_de_un_quand_la_selection_a_bouge", () => {
  const v = vue("un mot et un autre", 3, 6);
  frappe(v, "`");
  frappe(v, "`");
  v.dispatch({ selection: { anchor: 17, head: 22 } });
  frappe(v, "`");
  expect(texte(v)).toBe("un ``mot`` et un `autre`");
});

test("REQ169_AC5_le_bouton_code_en_ligne_compte_dans_les_trois_temps", () => {
  const v = vue("mot", 0, 3);
  appliquer(v, codeEnLigne);
  appliquer(v, codeEnLigne);
  appliquer(v, codeEnLigne);
  expect(texte(v)).toBe("```\nmot\n```");
});

test("REQ169_AC7_une_action_une_transaction_un_undo_rend_le_texte_d_avant", () => {
  const v = vue("mot", 0, 3);
  v.dispatch({ changes: { from: 3, insert: "s" }, userEvent: "input.type" });
  const apres = "mots";
  for (const [action, resultat] of [[gras, "**mots**"], [italique, "*mots*"], [souligne, "<u>mots</u>"]]) {
    v.dispatch({ selection: { anchor: 0, head: 4 } });
    appliquer(v, action);
    expect(texte(v)).toBe(resultat);
    undo(v);
    expect(texte(v)).toBe(apres);
  }
  v.dispatch({ selection: { anchor: 0, head: 4 } });
  frappe(v, "`");
  undo(v);
  expect(texte(v)).toBe(apres);
  v.dispatch({ selection: { anchor: 0, head: 4 } });
  frappe(v, "`");
  frappe(v, "`");
  frappe(v, "`");
  expect(texte(v)).toBe("```\nmots\n```");
  undo(v);
  expect(texte(v)).toBe("``mots``");
  undo(v);
  expect(texte(v)).toBe("`mots`");
});

const MD = "un mot ici";
function zone(options) {
  const z = zoneCode({ contenu: MD, langage: "markdown", nom: "a.md", ...options });
  document.body.append(z);
  return z;
}
const touche = (v, key) => {
  const e = new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true });
  v.contentDOM.dispatchEvent(e);
  return { pris: e.defaultPrevented, e };
};

const TOUCHES = ["b", "i", "u"];
function essayer(z) {
  const v = z.vue;
  const avant = v.state.doc.toString();
  const sorties = [];
  for (const k of TOUCHES) {
    v.dispatch({ selection: { anchor: 4, head: 7 } });
    touche(v, k);
    sorties.push(texte(v) === avant);
  }
  v.dispatch({ selection: { anchor: 4, head: 7 } });
  sorties.push(inputHandlers(v, 4, 7, "`"), texte(v));
  return sorties;
}

test("REQ169_AC8_raccourcis_et_accent_grave_poses_et_retires_avec_le_mode_hybride", () => {
  const z = zone({ hybride: false, contenu: "un mot ici" });
  const base = z.vue.state.facet(EditorView.inputHandler).length;
  // Mode éteint : aucune touche prise, texte inchangé, la frappe remplace la sélection comme avant.
  expect(essayer(z)).toEqual([true, true, true, false, "un m`ici"]);
  z.definirHybride(true);
  expect(z.vue.state.facet(EditorView.inputHandler).length).toBe(base + 1);
  z.vue.dispatch({ changes: { from: 0, to: z.vue.state.doc.length, insert: "un mot ici" } });
  z.vue.dispatch({ selection: { anchor: 3, head: 6 } });
  expect(touche(z.vue, "b").pris).toBe(true);
  expect(texte(z.vue)).toBe("un **mot** ici");
  z.definirHybride(false);
  expect(z.vue.state.facet(EditorView.inputHandler).length).toBe(base);
  z.vue.dispatch({ selection: { anchor: 0, head: 2 } });
  expect(touche(z.vue, "b").pris).toBe(false);
  expect(texte(z.vue)).toBe("un **mot** ici");
  z.detruire();
});

test("REQ169_AC8_fichier_de_code_hors_markdown_garde_ses_touches", () => {
  const z = zoneCode({ contenu: "let x = 1;", langage: "rust", nom: "main.rs", hybride: true });
  document.body.append(z);
  expect(z.vue.state.facet(EditorView.inputHandler).length).toBe(0);
  expect(essayer(z)).toEqual([true, true, true, false, "let ` 1;"]);
  z.detruire();
});

test("REQ169_AC9_ctrl_b_i_u_pris_avant_codemirror_navigateur_neutralise_focus_gardé", () => {
  const z = zone({ hybride: true });
  const v = z.vue;
  v.focus();
  for (const [k, attendu] of [["b", "un **mot** ici"], ["i", "un *mot* ici"], ["u", "un <u>mot</u> ici"]]) {
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: MD }, selection: { anchor: 3, head: 6 } });
    const { pris, e } = touche(v, k);
    expect(pris).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(texte(v)).toBe(attendu);
    expect(document.activeElement).toBe(v.contentDOM);
  }
  z.detruire();
});

const posFin = (v) => v.state.selection.main.head;

test("REQ170_AC3_titre_cycle_texte_h1_h2_h3_texte_et_h4_redevient_texte", () => {
  const v = vue("Intro", 2);
  for (const attendu of ["# Intro", "## Intro", "### Intro", "Intro", "# Intro"]) {
    appliquer(v, titre);
    expect(texte(v)).toBe(attendu);
  }
  const w = vue("#### Quatre", 0);
  appliquer(w, titre);
  expect(texte(w)).toBe("Quatre");
  const x = vue("###### Six\n# Un\ntexte", 0, 20);
  appliquer(x, titre);
  expect(texte(x)).toBe("Six\n## Un\n# texte");
});

test("REQ170_AC4_listes_ajout_retrait_numerotation_remplacement_et_lignes_vides", () => {
  const v = vue("a\nb", 0, 3);
  appliquer(v, listePuces);
  expect(texte(v)).toBe("- a\n- b");
  expect(choisi(v)).toBe("a\n- b");
  appliquer(v, listePuces);
  expect(texte(v)).toBe("a\nb");
  appliquer(v, listeNumerotee);
  expect(texte(v)).toBe("1. a\n2. b");
  appliquer(v, listePuces);
  expect(texte(v)).toBe("- a\n- b");
  appliquer(v, listeNumerotee);
  expect(texte(v)).toBe("1. a\n2. b");
  appliquer(v, listeNumerotee);
  expect(texte(v)).toBe("a\nb");
  appliquer(v, citation);
  expect(texte(v)).toBe("> a\n> b");
  appliquer(v, citation);
  expect(texte(v)).toBe("a\nb");
  const w = vue("a\n\nb\n* c", 0, 8);
  appliquer(w, listeNumerotee);
  expect(texte(w)).toBe("1. a\n\n2. b\n3. c");
  const x = vue("a\n\nb", 0, 4);
  appliquer(x, listePuces);
  expect(texte(x)).toBe("- a\n\n- b");
  const y = vue("a\n- b", 0, 5);
  appliquer(y, listePuces);
  expect(texte(y)).toBe("- a\n- b");
  const z = vue("", 0);
  appliquer(z, listePuces);
  expect(texte(z)).toBe("- ");
  expect(posFin(z)).toBe(2);
});

test("REQ170_AC5_lien_choisit_url_ou_texte", () => {
  const v = vue("Yaide", 0, 5);
  appliquer(v, lien);
  expect(texte(v)).toBe("[Yaide](url)");
  expect(choisi(v)).toBe("url");
  const w = vue("a  b", 2);
  appliquer(w, lien);
  expect(texte(w)).toBe("a [texte](url) b");
  expect(choisi(w)).toBe("texte");
});

test("REQ170_AC17_image_entoure_la_selection_ou_insere_image_png_choisi", () => {
  const v = vue("logo", 0, 4);
  appliquer(v, image);
  expect(texte(v)).toBe("![[logo]]");
  expect(choisi(v)).toBe("logo");
  const w = vue("a  b", 2);
  appliquer(w, image);
  expect(texte(w)).toBe("a ![[image.png]] b");
  expect(choisi(w)).toBe("image.png");
  undo(w);
  expect(texte(w)).toBe("a  b");
});

const TABLEAU = "| Colonne 1 | Colonne 2 |\n| --- | --- |\n|  |  |\n|  |  |";

test("REQ170_AC6_tableau_insere_sous_la_ligne_sans_doubler_la_ligne_vide", () => {
  const v = vue("Intro", 2);
  appliquer(v, tableau);
  expect(texte(v)).toBe(`Intro\n\n${TABLEAU}\n`);
  expect(posFin(v)).toBe(texte(v).length);
  const w = vue("Intro\n\nSuite", 2);
  appliquer(w, tableau);
  expect(texte(w)).toBe(`Intro\n\n${TABLEAU}\n\nSuite`);
  expect(w.state.doc.lineAt(posFin(w)).text).toBe("");
  const x = vue("Intro\nSuite", 2);
  appliquer(x, tableau);
  expect(texte(x)).toBe(`Intro\n\n${TABLEAU}\n\nSuite`);
  expect(x.state.doc.lineAt(posFin(x)).text).toBe("");
  const y = vue("", 0);
  appliquer(y, tableau);
  expect(texte(y)).toBe(`\n${TABLEAU}\n`);
});

test("REQ170_AC7_separateur_et_intro_n_est_pas_un_titre_setext", () => {
  const v = vue("Intro", 5);
  appliquer(v, separateur);
  expect(texte(v)).toBe("Intro\n\n---\n");
  expect(posFin(v)).toBe(texte(v).length);
  let setext = false;
  let regle = false;
  ensureSyntaxTree(v.state, v.state.doc.length, 5000);
  syntaxTree(v.state).iterate({ enter: (n) => { if (n.name === "SetextHeading2") setext = true; if (n.name === "HorizontalRule") regle = true; } });
  expect(setext).toBe(false);
  expect(regle).toBe(true);
});

test("REQ170_AC8_bloc_de_code_vide_sous_une_ligne_ou_autour_du_texte_choisi", () => {
  const v = vue("", 0);
  appliquer(v, blocCode);
  expect(texte(v)).toBe("```\n\n```");
  expect(posFin(v)).toBe(4);
  const w = vue("texte", 5);
  appliquer(w, blocCode);
  expect(texte(w)).toBe("texte\n```\n\n```");
  expect(posFin(w)).toBe(10);
  const x = vue("fn", 0, 2);
  appliquer(x, blocCode);
  expect(texte(x)).toBe("```\nfn\n```");
  expect(choisi(x)).toBe("fn");
});

test("REQ170_AC9_une_transaction_isolee_par_action_et_un_undo_rend_le_texte_d_avant", () => {
  const actions = [titre, citation, listePuces, listeNumerotee, lien, image, whiteboard, tableau, separateur, blocCode];
  for (const action of actions) {
    const v = vue("mot", 0, 3);
    v.dispatch({ changes: { from: 3, insert: "s" }, userEvent: "input.type" });
    const avant = texte(v);
    v.dispatch({ selection: { anchor: 0, head: 4 } });
    appliquer(v, action);
    expect(texte(v), action.name).not.toBe(avant);
    undo(v);
    expect(texte(v), action.name).toBe(avant);
  }
});

test("REQ170_AC19_whiteboard_ajoute_jdiag_sauf_s_il_finit_deja_par_jdiag_ou_insere_whiteboard_choisi", () => {
  const v = vue("plan", 0, 4);
  appliquer(v, whiteboard);
  expect(texte(v)).toBe("![[plan.jdiag]]");
  expect(choisi(v)).toBe("plan");
  const m = vue("docs/Plan.JDIAG", 0, 15);
  appliquer(m, whiteboard);
  expect(texte(m)).toBe("![[docs/Plan.JDIAG]]");
  expect(choisi(m)).toBe("docs/Plan.JDIAG");
  const w = vue("a  b", 2);
  appliquer(w, whiteboard);
  expect(texte(w)).toBe("a ![[whiteboard.jdiag]] b");
  expect(choisi(w)).toBe("whiteboard");
  undo(w);
  expect(texte(w)).toBe("a  b");
});

test("REQ235_AC3 Gras, Italique, Souligné : le nouveau raccourci agit dans l'éditeur ouvert et dans un éditeur créé ensuite, l'ancien plus", async () => {
  const { regler, retablir } = await import("../raccourcis.js");
  vi.stubGlobal("fetch", vi.fn(async (_u, o = {}) => new Response(o.body ?? "{}", { status: 200 })));
  const frappe = (vue, key, extra) => runScopeHandlers(vue, new KeyboardEvent("keydown", { key, ...extra }), "editor");
  const creer = () => {
    const z = zoneCode({ contenu: "mot", langage: "markdown", hybride: true });
    document.body.append(z);
    z.vue.dispatch({ selection: { anchor: 0, head: 3 } });
    return z.vue;
  };
  const commandes = [
    ["gras", "b", "g"],
    ["italique", "i", "h"],
    ["souligne", "u", "j"],
  ];
  try {
    const ouvert = creer();
    const attendu = {};
    for (const [id, ancienne] of commandes) {
      const temoin = creer();
      frappe(temoin, ancienne, { ctrlKey: true });
      attendu[id] = temoin.state.doc.toString();
      expect(attendu[id]).not.toBe("mot");
    }
    for (const [id, , nouvelle] of commandes) await regler(id, `Ctrl-Alt-${nouvelle}`);
    const ensuite = creer();
    for (const v of [ouvert, ensuite]) {
      for (const [id, ancienne, nouvelle] of commandes) {
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "mot" }, selection: { anchor: 0, head: 3 } });
        frappe(v, ancienne, { ctrlKey: true });
        expect(v.state.doc.toString()).toBe("mot");
        expect(frappe(v, nouvelle, { ctrlKey: true, altKey: true })).toBe(true);
        expect(v.state.doc.toString()).toBe(attendu[id]);
      }
    }
  } finally {
    for (const [id] of commandes) await retablir(id);
    vi.unstubAllGlobals();
  }
});
