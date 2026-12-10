import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { ensureSyntaxTree } from "@codemirror/language";
import { zoneCode } from "./zone-code.js";
import { langagePourFichier, IDENTIFIANTS } from "./langages.js";
import { rendreMarkdown } from "./apercu.js";
import { changerTheme } from "./theme.js";

const mm = vi.hoisted(() => ({ charger: null, dessiner: null }));
vi.mock("./diagramme.js", async (orig) => ({
  ...(await orig()),
  chargerMermaid: () => mm.charger(),
  adresseDiagramme: (svg) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg),
}));

// jsdom n'a pas de mise en page : CodeMirror mesure avec ces deux méthodes.
Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });

const css = readFileSync("web/src/ui/composants.css", "utf8");

const EXEMPLES = {
  "main.rs": ["rust", 'fn main() { let x = 1; }'],
  "a.js": ["javascript", "const x = 1;"],
  "a.ts": ["javascript", "const x: number = 1;"],
  "a.tsx": ["javascript", "const x = <div/>;"],
  "a.py": ["python", "def f():\n  return 1"],
  "a.go": ["go", "package main\nfunc main() {}"],
  "a.c": ["cpp", "int main() { return 0; }"],
  "a.cpp": ["cpp", "int main() { return 0; }"],
  "a.html": ["html", "<p class=\"a\">x</p>"],
  "a.css": ["css", "a { color: red; }"],
  "a.json": ["json", '{"a": 1}'],
  "a.yaml": ["yaml", "a: 1\nb: [x]"],
  "a.yml": ["yaml", "a: 1"],
  "a.toml": ["toml", 'a = "x"\n[t]\nb = 1'],
  "a.md": ["markdown", "# Titre\n\ntexte"],
  "a.sh": ["shell", 'echo "x" | grep y'],
  "A.java": ["java", "class A { int x = 1; }"],
  "a.kt": ["kotlin", "fun main() { val x = 1 }"],
  "a.cs": ["csharp", "class A { int x = 1; }"],
  "a.swift": ["swift", "let x = 1\nfunc f() {}"],
  "a.rb": ["ruby", "def f\n  1\nend"],
  "a.lua": ["lua", "local x = 1\nfunction f() end"],
  "a.sql": ["sql", "SELECT a FROM t WHERE b = 1;"],
  "a.xml": ["xml", '<a b="c">x</a>'],
  "a.svg": ["xml", '<svg width="1"></svg>'],
  "a.ini": ["properties", "[s]\na = 1"],
  "a.env": ["properties", "A=1"],
  "a.patch": ["diff", "@@ -1 +1 @@\n-a\n+b"],
  Dockerfile: ["dockerfile", "FROM alpine\nRUN echo x"],
};

test.each(Object.entries(EXEMPLES))("REQ011_AC2_%s_reconnu_et_colore", (fichier, [id, texte]) => {
  expect(langagePourFichier(fichier)).toBe(id);
  const z = zoneCode({ contenu: texte, langage: id, nom: fichier });
  document.body.append(z);
  ensureSyntaxTree(z.vue.state, z.vue.state.doc.length, 5000);
  z.vue.dispatch({}); // force le rendu avec l'arbre complet
  const mots = z.querySelectorAll(".cm-line span");
  expect(mots.length).toBeGreaterThan(0);
  const styles = [...document.querySelectorAll("style")].map((x) => x.textContent).join("");
  const colore = [...mots].some((m) => m.className && [...m.classList].some((c) => new RegExp("\\." + c + "\\s*{[^}]*var\\(--syn-").test(styles)));
  if (id !== "markdown") expect(colore).toBe(true);
  z.detruire();
});

test("REQ011_AC9_Dockerfile_par_son_nom_et_php_en_texte", () => {
  expect(["Dockerfile", "dockerfile", "sous/Dockerfile"].map(langagePourFichier)).toEqual(["dockerfile", "dockerfile", "dockerfile"]);
  expect(langagePourFichier("index.php")).toBeNull();
});

test("REQ011_AC2_AC9_tous_les_langages_sont_couverts", () => {
  expect(IDENTIFIANTS.sort()).toEqual(["cpp", "css", "go", "html", "json", "javascript", "markdown", "python", "rust", "shell", "toml", "yaml", "java", "kotlin", "csharp", "swift", "ruby", "lua", "sql", "xml", "properties", "diff", "dockerfile"].sort());
});

test("REQ011_AC1_rust_colore_avec_les_tokens", () => {
  const z = zoneCode({ contenu: 'fn main() { let s = "a"; }', langage: "rust", nom: "main.rs" });
  document.body.append(z);
  ensureSyntaxTree(z.vue.state, z.vue.state.doc.length, 5000);
  z.vue.dispatch({});
  const cls = new Set([...z.querySelectorAll(".cm-line span")].map((s) => s.className).filter(Boolean));
  expect(cls.size).toBeGreaterThanOrEqual(2);
  const styles = [...document.querySelectorAll("style")].map((s) => s.textContent).join("");
  expect(styles).toContain("var(--syn-keyword)");
  expect(styles).toContain("var(--syn-string)");
  expect(styles).toContain("background-color: var(--bg-200)");
  expect(styles).toMatch(/\.cm-activeLine\s*{background-color: var\(--ligne-active\)/);
  expect(styles).toMatch(/cm-cursorLayer\s*{animation: none !important/);
  z.detruire();
});

test("REQ011_AC3_extension_inconnue_en_texte_simple_sans_erreur", () => {
  for (const n of ["notes.xyz", "Makefile", "", ".gitignore2", "archive.tar.gz"]) expect(langagePourFichier(n)).toBeNull();
  const z = zoneCode({ contenu: "du texte", nom: "notes.xyz" });
  document.body.append(z);
  expect(z.contenu()).toBe("du texte");
  expect(z.querySelectorAll(".cm-line span").length).toBe(0);
  z.detruire();
});

test("REQ011_AC2_extension_insensible_a_la_casse_et_langage_inconnu_refuse", () => {
  expect(langagePourFichier("MAIN.RS")).toBe("rust");
  expect(() => zoneCode({ langage: "cobol" })).toThrow(/langage inconnu/);
  expect(() => zoneCode({ mode: "autre" })).toThrow(/mode inconnu/);
});

test("REQ011_AC7_tab_indente_et_echap_tab_sort", () => {
  const z = zoneCode({ contenu: "x", langage: "rust" });
  document.body.append(z);
  // indentWithTab est dans la keymap : Tab insère une indentation.
  const c = z.querySelector(".cm-content");
  c.focus();
  z.vue.dispatch({ selection: { anchor: 0 } });
  c.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", keyCode: 9, bubbles: true }));
  expect(z.contenu()).not.toBe("x");
  expect(z.contenu().endsWith("x")).toBe(true);
  z.detruire();
});

test("REQ011_AC1_nom_accessible_editeur_et_diff", () => {
  const e = zoneCode({ contenu: "", nom: "main.rs" });
  expect(e.querySelector(".cm-content").getAttribute("aria-label")).toBe("Éditeur main.rs");
  const d = zoneCode({ contenu: "+a", nom: "main.rs", mode: "diff" });
  expect(d.querySelector(".cm-content").getAttribute("aria-label")).toBe("Diff main.rs");
});

test("REQ011_AC4_le_texte_non_sauvegarde_est_signale_et_conserve", () => {
  const surChangement = vi.fn();
  const z = zoneCode({ contenu: "ab", surChangement });
  z.vue.dispatch({ changes: { from: 2, insert: "c" } });
  expect(surChangement).toHaveBeenCalledWith("abc");
  expect(z.contenu()).toBe("abc");
});

test("REQ012_AC1_apercu_suit_la_frappe", () => {
  const z = zoneCode({ contenu: "", langage: "markdown", nom: "README.md" });
  document.body.append(z);
  expect(z.querySelector(".zone-code-apercu")).toBeNull();
  z.definirApercu(true);
  const ap = z.querySelector(".zone-code-apercu");
  expect(ap.getAttribute("aria-label")).toBe("Aperçu");
  z.vue.dispatch({ changes: { from: 0, insert: "# Titre" } });
  expect(ap.querySelector("h1").textContent).toBe("Titre");
  z.definirApercu(false);
  expect(z.querySelector(".zone-code-apercu")).toBeNull();
});

test("REQ012_AC1_apercu_initial_rend_le_contenu", () => {
  const z = zoneCode({ contenu: "## Sous", langage: "markdown", apercu: true });
  expect(z.querySelector(".zone-code-apercu h2").textContent).toBe("Sous");
});

test("REQ012_AC2_html_brut_et_liens_dangereux_non_interpretes", () => {
  const h = rendreMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[l](javascript:alert(1))');
  const d = document.createElement("div");
  d.innerHTML = h;
  expect(d.querySelector("script")).toBeNull();
  expect(d.querySelector("img")).toBeNull();
  expect(d.querySelector("[onerror]")).toBeNull();
  expect(d.querySelector("a")).toBeNull();
  expect(d.textContent).toContain("<script>");
});

test("REQ012_AC1_image_remplacee_par_son_texte", () => {
  const d = document.createElement("div");
  d.innerHTML = rendreMarkdown("![un chat](http://x/y.png) et ![<b>](z.png)");
  expect(d.querySelector("img")).toBeNull();
  expect(d.textContent).toContain("un chat et <b>");
  expect(d.querySelector("b")).toBeNull();
});

test("REQ012_AC1_liens_et_code_rendus", () => {
  const d = document.createElement("div");
  d.innerHTML = rendreMarkdown("[a](https://x.org) `c`");
  expect(d.querySelector("a").getAttribute("href")).toBe("https://x.org");
  expect(d.querySelector("code").textContent).toBe("c");
});

test("REQ011_AC1_diff_lecture_seule_lignes_colorees_prefixe_conserve", () => {
  const z = zoneCode({ contenu: "+ajout\n-retrait\n contexte", mode: "diff", langage: "rust", nom: "a.rs" });
  document.body.append(z);
  const lignes = [...z.querySelectorAll(".cm-line")];
  expect(lignes[0].classList.contains("cm-ligne-ajout")).toBe(true);
  expect(lignes[0].textContent).toBe("+ajout");
  expect(lignes[1].classList.contains("cm-ligne-retrait")).toBe(true);
  expect(lignes[1].textContent).toBe("-retrait");
  expect(lignes[2].className).not.toMatch(/ligne-(ajout|retrait)/);
  expect(z.vue.state.readOnly).toBe(true);
  expect(z.querySelectorAll(".cm-line span").length).toBe(0); // pas de coloration du langage
  z.detruire();
});

test("REQ011_AC1_ligne_place_le_curseur_et_est_bornee", () => {
  const txt = "a\nb\nc\nd";
  expect(zoneCode({ contenu: txt, ligne: 3 }).vue.state.selection.main.head).toBe(4);
  expect(zoneCode({ contenu: txt, ligne: 99 }).vue.state.selection.main.head).toBe(6);
  expect(zoneCode({ contenu: txt, ligne: 0 }).vue.state.selection.main.head).toBe(0);
});

test("REQ011_AC1_style_zone_de_code_par_tokens_seulement", () => {
  const bloc = css.slice(css.indexOf(".zone-code {"));
  expect(bloc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(bloc).not.toMatch(/\d+px/);
  expect(bloc).toMatch(/\.zone-code:focus-within\s*{[^}]*outline:\s*var\(--trait\) solid var\(--accent-fg\)/);
  expect(bloc).toMatch(/\.zone-code-apercu a(?:,[^{]*)?\s*{[^}]*text-decoration:\s*underline/);
});

test("REQ017_AC1_remplacer_garde_le_curseur_sur_la_meme_ligne_bornee_au_nouveau_texte", () => {
  const z = zoneCode({ contenu: "a\nbcd\ne\nf\ng" });
  z.vue.dispatch({ selection: { anchor: 5 } }); // position 5 : ligne 2, colonne 3
  z.remplacer("1\n2345\n6\n7");
  const l = z.vue.state.doc.lineAt(z.vue.state.selection.main.head);
  expect([l.number, z.vue.state.selection.main.head - l.from]).toEqual([2, 3]);
  z.vue.dispatch({ selection: { anchor: z.vue.state.doc.length } }); // dernière ligne
  z.remplacer("x\ny");
  expect(z.vue.state.doc.lineAt(z.vue.state.selection.main.head).number).toBe(2);
  z.remplacer("");
  expect(z.vue.state.selection.main.head).toBe(0);
});

const styles = () => [...document.querySelectorAll("style")].map((x) => x.textContent).join("");

test("REQ036_AC4_theme_cm_police_13_5_ligne_21_curseur_2px", () => {
  const z = zoneCode({ contenu: "x" });
  document.body.append(z);
  const st = styles();
  expect(st).toContain("font-size: 13.5px");
  expect(st).toContain("line-height: 21px");
  expect(st).toMatch(/\.cm-cursor[^{]*{border-left: 2px solid var\(--accent-fg\)/);
  expect(st).toContain("var(--ink-faint)");
  z.detruire();
});

test("REQ036_AC4_changer_de_theme_ne_reconstruit_pas_l_editeur_et_garde_le_texte", () => {
  const z = zoneCode({ contenu: "texte", langage: "rust" });
  document.body.append(z);
  const vue = z.vue;
  const content = z.querySelector(".cm-content");
  z.vue.dispatch({ changes: { from: 5, insert: " saisi" } });
  expect(vue.state.facet(EditorView.darkTheme)).toBe(true);
  changerTheme("light");
  expect(z.vue).toBe(vue);
  expect(z.querySelector(".cm-content")).toBe(content);
  expect(vue.state.facet(EditorView.darkTheme)).toBe(false);
  expect(z.contenu()).toBe("texte saisi");
  changerTheme("dark");
  expect(vue.state.facet(EditorView.darkTheme)).toBe(true);
  z.detruire();
  changerTheme("light");
  expect(vue.state.facet(EditorView.darkTheme)).toBe(true); // l'écouteur est retiré
  changerTheme("dark");
});

test("REQ037_AC5_sur_position_recoit_ligne_et_colonne", () => {
  const surPosition = vi.fn();
  const z = zoneCode({ contenu: "ab\ncde", surPosition });
  expect(surPosition).toHaveBeenLastCalledWith(1, 1);
  z.vue.dispatch({ selection: { anchor: 5 } });
  expect(surPosition).toHaveBeenLastCalledWith(2, 3);
  z.vue.dispatch({ changes: { from: 5, insert: "xy" } });
  expect(surPosition).toHaveBeenLastCalledWith(2, 3);
  z.vue.dispatch({ selection: { anchor: 7 } });
  expect(surPosition).toHaveBeenLastCalledWith(2, 5);
  z.detruire();
});

test("REQ036_AC4_diff_entete_de_bloc_en_ink_muted", () => {
  const z = zoneCode({ contenu: "@@ -1 +1 @@\n+a\n-b", mode: "diff" });
  document.body.append(z);
  const l = [...z.querySelectorAll(".cm-line")];
  expect(l[0].classList.contains("cm-ligne-entete")).toBe(true);
  expect(l[1].classList.contains("cm-ligne-ajout")).toBe(true);
  expect(styles()).toMatch(/\.cm-ligne-entete\s*{color: var\(--ink-muted\)/);
  z.detruire();
});

// T-054 : coloration des blocs de code de l'aperçu.
function htmlDe(md) {
  const d = document.createElement("div");
  d.innerHTML = rendreMarkdown(md);
  return d;
}

test("REQ044_AC1_le_texte_du_bloc_est_celui_de_la_source_et_fn_est_colore", () => {
  const source = "fn main() {\n\n    let a = 1; // <b>\n}\n";
  const d = htmlDe("```rust\n" + source + "```");
  expect(d.querySelector("pre").textContent).toBe(source);
  const fn = [...d.querySelectorAll("pre span")].find((s) => s.textContent === "fn");
  expect(fn).toBeTruthy();
  expect(d.querySelector("pre b")).toBeNull();
});

const EXEMPLES_APERCU = {
  rust: ["rust", "rs", "fn main() {}"],
  javascript: ["javascript", "js", "const a = 1;"],
  typescript: ["typescript", "ts", "const a: number = 1;"],
  python: ["python", "py", "def f(): return 1"],
  go: ["go", "go", "func main() {}"],
  c: ["c", "h", "int main() { return 0; }"],
  cpp: ["c++", "cpp", "class A { int x; };"],
  html: ["html", "htm", '<a href="x">y</a>'],
  css: ["css", "css", "a { color: red; }"],
  json: ["json", "json", '{"a": 1}'],
  yaml: ["yaml", "yml", "a: 1\nb: [x]"],
  toml: ["toml", "toml", 'a = 1\n[t]\nb = "x"'],
  markdown: ["markdown", "md", "# Titre\n\n*x*"],
  shell: ["shell", "sh", 'echo "a" | grep a'],
  bash: ["bash", "bash", "if true; then echo 1; fi"],
  java: ["java", "java", "class A { int x = 1; }"],
  kotlin: ["kotlin", "kt", "fun main() { val x = 1 }"],
};

for (const [langue, [nom, ext, code]] of Object.entries(EXEMPLES_APERCU)) {
  test(`REQ044_AC2_${langue}_colore_par_son_nom_et_par_une_extension`, () => {
    for (const mot of [nom, ext, nom.toUpperCase()]) {
      const d = htmlDe("```" + mot + "\n" + code + "\n```");
      expect(d.querySelectorAll("pre span").length, mot).toBeGreaterThan(0);
      expect(d.querySelector("pre").textContent).toBe(code + "\n");
    }
  });
}

test("REQ044_AC3_sans_langage_ou_langage_inconnu_aucune_couleur_et_texte_exact", () => {
  for (const ouverture of ["```", "```inconnu", "```a.rs"]) {
    const d = htmlDe(ouverture + "\nfn main() { <i>x</i> }\n```");
    expect(d.querySelectorAll("pre span").length, ouverture).toBe(0);
    expect(d.querySelector("pre").textContent).toBe("fn main() { <i>x</i> }\n");
    expect(d.querySelector("pre i")).toBeNull();
  }
});

test("REQ044_AC4_script_et_img_dans_un_bloc_restent_du_texte", () => {
  for (const mot of ["html", "rust", "inconnu"]) {
    const d = htmlDe("```" + mot + '\n<script>alert(1)</script><img src=x onerror="alert(1)">\n```');
    expect(d.querySelector("script"), mot).toBeNull();
    expect(d.querySelector("img"), mot).toBeNull();
    expect(d.querySelector("[onerror]"), mot).toBeNull();
    expect(d.querySelector("pre").textContent).toContain('<script>alert(1)</script><img src=x onerror="alert(1)">');
  }
});

test("REQ044_le_code_en_ligne_n_est_pas_colore", () => {
  const d = htmlDe("voir `fn main() {}` ici");
  expect(d.querySelector("code").textContent).toBe("fn main() {}");
  expect(d.querySelectorAll("code span").length).toBe(0);
});

test("REQ058_AC8_apercu_html_est_un_iframe_et_markdown_un_div", () => {
  const h = zoneCode({ contenu: "<h1>T</h1>", langage: "html", apercu: true, adresseApercu: async () => "/apercu/j/a.html" });
  expect(h.querySelector("iframe.zone-code-cadre").title).toBe("Aperçu");
  expect(h.querySelector(".zone-code-apercu")).toBeNull();
  const m = zoneCode({ contenu: "# T", langage: "markdown", apercu: true });
  expect(m.querySelector(".zone-code-apercu").tagName).toBe("DIV");
  expect(m.querySelector("iframe")).toBeNull();
});

const MD = "# Titre\n\nun **gras** et [lien](https://x.org)\n\n## Suite\n\n- puce";
const estHybride = (z) => z.vue.dom.classList.contains("cm-hybride");

test("REQ062_AC8_definirHybride_pose_puis_retire_sans_toucher_au_texte", () => {
  const surChangement = vi.fn();
  const z = zoneCode({ contenu: MD, langage: "markdown", nom: "a.md", surChangement });
  document.body.append(z);
  expect(estHybride(z)).toBe(false);
  expect(z.vue.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
  z.definirHybride(true);
  expect(estHybride(z)).toBe(true);
  expect(z.vue.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
  z.definirHybride(false);
  expect(estHybride(z)).toBe(false);
  expect(z.vue.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
  expect(z.contenu()).toBe(MD);
  expect(surChangement).not.toHaveBeenCalled();
  z.detruire();
  z.remove();
});

test("REQ062_AC8_option_hybride_et_historique_conserve_apres_bascule", async () => {
  const { undo } = await import("@codemirror/commands");
  const z = zoneCode({ contenu: "a", langage: "markdown", hybride: true });
  document.body.append(z);
  expect(estHybride(z)).toBe(true);
  z.vue.dispatch({ changes: { from: 1, insert: "b" }, selection: { anchor: 2 }, userEvent: "input.type" });
  z.definirHybride(false);
  expect(z.contenu()).toBe("ab");
  expect(z.vue.state.selection.main.head).toBe(2);
  expect(undo(z.vue)).toBe(true);
  expect(z.contenu()).toBe("a");
  z.detruire();
  z.remove();
});

test("REQ062_AC11_hybride_et_apercu_a_jour_a_la_frappe", () => {
  const z = zoneCode({ contenu: "# Un", langage: "markdown", hybride: true, apercu: true });
  document.body.append(z);
  z.vue.dispatch({ changes: { from: 4, insert: "\n\n## Deux" } });
  expect(z.querySelector(".zone-code-apercu h2").textContent).toBe("Deux");
  expect(z.vue.dom.querySelector(".cm-hy-titre2")).not.toBeNull();
  z.definirApercu(false);
  expect(estHybride(z)).toBe(true);
  z.detruire();
  z.remove();
});

test("REQ062_AC1_ignore_hors_markdown_et_en_diff", () => {
  const r = zoneCode({ contenu: "fn main() {}", langage: "rust", hybride: true });
  r.definirHybride(true);
  expect(estHybride(r)).toBe(false);
  const d = zoneCode({ contenu: "+# a", mode: "diff", langage: "markdown", hybride: true });
  d.definirHybride(true);
  expect(estHybride(d)).toBe(false);
  expect(d.vue.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
  r.detruire();
  d.detruire();
});

test("REQ062_AC18_numero_de_titre_a_la_hauteur_du_titre", () => {
  const z = zoneCode({ contenu: "# T\n\ntexte\n\n## S\n\nfin", langage: "markdown", hybride: true });
  document.body.append(z);
  ensureSyntaxTree(z.vue.state, z.vue.state.doc.length, 5000);
  z.vue.dispatch({});
  const classe = (n) => [...z.vue.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find((e) => e.textContent === String(n)).className;
  expect(classe(1)).toContain("cm-hy-numero-titre1");
  expect(classe(5)).toContain("cm-hy-numero-titre2");
  expect(classe(3)).not.toContain("cm-hy-numero-titre");
  expect(classe(7)).not.toContain("cm-hy-numero-titre");
  z.definirHybride(false);
  expect(z.vue.dom.querySelector(".cm-hy-numero-titre1")).toBeNull();
  z.detruire();
  z.remove();
});

test("REQ063_AC8_numero_du_tableau_seul_avec_sa_classe_puis_celui_de_la_ligne_suivante", () => {
  const z = zoneCode({ contenu: "# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nfin", langage: "markdown", hybride: true });
  document.body.append(z);
  ensureSyntaxTree(z.vue.state, z.vue.state.doc.length, 5000);
  z.vue.dispatch({});
  const nums = () => [...z.vue.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].filter((e) => /^\d+$/.test(e.textContent));
  const texte = nums().map((e) => e.textContent);
  expect(texte).toContain("3");
  expect(texte).not.toContain("4");
  expect(texte).not.toContain("5");
  expect(texte).toContain("6");
  expect(nums().find((e) => e.textContent === "3").className).toContain("cm-hy-numero-tableau");
  expect(nums().find((e) => e.textContent === "6").className).not.toContain("cm-hy-numero-tableau");
  z.vue.dispatch({ selection: { anchor: z.vue.state.doc.line(3).from } });
  expect(z.vue.dom.querySelector(".cm-hy-numero-tableau")).toBeNull();
  z.detruire();
  z.remove();
});

test("REQ152_AC9_numero_du_diagramme_seul_celui_de_la_ligne_mermaid_avec_sa_classe_puis_celui_de_la_ligne_suivante", avecMermaid(async () => {
  const z = zoneCode({ contenu: "# T\n\n```mermaid\ngraph TD\n  A --> B\n```\n\nfin", langage: "markdown", hybride: true });
  document.body.append(z);
  ensureSyntaxTree(z.vue.state, z.vue.state.doc.length, 5000);
  z.vue.dispatch({});
  await attendre();
  expect(z.querySelector(".ya-diagramme img")).not.toBeNull();
  const nums = () => [...z.vue.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].filter((e) => /^\d+$/.test(e.textContent));
  const texte = nums().map((e) => e.textContent);
  expect(texte).toContain("3");
  for (const n of ["4", "5", "6"]) expect(texte).not.toContain(n);
  expect(texte).toContain("7");
  expect(nums().find((e) => e.textContent === "3").className).toContain("cm-hy-numero-diagramme");
  expect(nums().find((e) => e.textContent === "7").className).not.toContain("cm-hy-numero-diagramme");
  z.vue.dispatch({ selection: { anchor: z.vue.state.doc.line(4).from } });
  expect(z.vue.dom.querySelector(".cm-hy-numero-diagramme")).toBeNull();
  z.detruire();
  z.remove();
}));

test("REQ152_AC5_bas_depuis_la_ligne_au_dessus_entre_sur_la_ligne_mermaid_haut_depuis_celle_en_dessous_sur_la_cloture", avecMermaid(async () => {
  const z = zoneCode({ contenu: "# T\n\n```mermaid\ngraph TD\n  A --> B\n```\nfin", langage: "markdown", hybride: true });
  document.body.append(z);
  ensureSyntaxTree(z.vue.state, z.vue.state.doc.length, 5000);
  z.vue.dispatch({ selection: { anchor: z.vue.state.doc.line(2).from } });
  await attendre();
  expect(z.querySelector(".ya-diagramme img")).not.toBeNull();
  const touche = (key) => z.vue.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const ligne = () => z.vue.state.doc.lineAt(z.vue.state.selection.main.head).number;
  touche("ArrowDown");
  expect(ligne()).toBe(3);
  expect(z.querySelector(".ya-diagramme")).toBeNull();
  z.vue.dispatch({ selection: { anchor: z.vue.state.doc.line(7).from } });
  await attendre();
  expect(z.querySelector(".ya-diagramme img")).not.toBeNull();
  touche("ArrowUp");
  expect(ligne()).toBe(6);
  expect(z.querySelector(".ya-diagramme")).toBeNull();
  z.detruire();
  z.remove();
}));

// Suivre un lien en mode hybride (REQ-101)
const DOC_LIENS = "# Début\n\n[Tests](#lancer-les-tests) [web](https://exemple.org/a) [f](docs/x.md#L3) [absent](#absent)\n\n" + "ligne\n".repeat(30) + "## Lancer les tests !\n\nfin";
function ctrlClic(z, pos, cible) {
  z.vue.posAtCoords = () => pos;
  cible.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
}

test("REQ101_AC4_ancre_du_meme_document_curseur_au_debut_du_titre_focus_gardé", () => {
  const z = zoneCode({ contenu: DOC_LIENS, langage: "markdown", hybride: true, nom: "a.md" });
  document.body.append(z);
  const ligneTitre = DOC_LIENS.slice(0, DOC_LIENS.indexOf("## Lancer")).split("\n").length;
  ctrlClic(z, DOC_LIENS.indexOf("Tests") + 1, z.vue.contentDOM);
  const sel = z.vue.state.selection.main;
  expect(sel.empty).toBe(true);
  expect(z.vue.state.doc.lineAt(sel.head)).toMatchObject({ number: ligneTitre, from: sel.head });
  expect(z.vue.hasFocus).toBe(true);
  // Ancre absente : rien ne bouge.
  ctrlClic(z, DOC_LIENS.indexOf("absent]") + 1, z.vue.contentDOM);
  expect(z.vue.state.selection.main.head).toBe(sel.head);
  z.detruire();
  z.remove();
});

test("REQ101_AC5_web_s_ouvre_avec_noopener_sans_toucher_au_texte_clic_simple_n_ouvre_rien", () => {
  const ouvrir = vi.spyOn(window, "open").mockImplementation(() => null);
  const z = zoneCode({ contenu: DOC_LIENS, langage: "markdown", hybride: true, nom: "a.md" });
  document.body.append(z);
  const pos = DOC_LIENS.indexOf("web]");
  z.vue.posAtCoords = () => pos;
  z.vue.contentDOM.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  expect(ouvrir).not.toHaveBeenCalled();
  ctrlClic(z, pos, z.vue.contentDOM);
  expect(ouvrir).toHaveBeenCalledTimes(1);
  expect(ouvrir).toHaveBeenCalledWith("https://exemple.org/a", "_blank", "noopener,noreferrer");
  expect(z.contenu()).toBe(DOC_LIENS);
  z.detruire();
  z.remove();
  ouvrir.mockRestore();
});

test("REQ101_AC3_fichier_passe_par_surLien_et_survol_par_surSurvolLien", () => {
  const surLien = vi.fn();
  const surSurvolLien = vi.fn();
  const z = zoneCode({ contenu: DOC_LIENS, langage: "markdown", hybride: true, nom: "a.md", surLien, surSurvolLien });
  document.body.append(z);
  const pos = DOC_LIENS.indexOf("[f]") + 1;
  ctrlClic(z, pos, z.vue.contentDOM);
  expect(surLien).toHaveBeenCalledWith({ adresse: "docs/x.md#L3", element: z.vue.contentDOM });
  z.vue.contentDOM.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  expect(surSurvolLien).toHaveBeenLastCalledWith({ geste: "Ctrl+clic", suite: "pour ouvrir docs/x.md" });
  z.detruire();
  z.remove();
});

test("REQ101_AC2_mode_hybride_eteint_rien_ne_se_suit", () => {
  const surLien = vi.fn();
  const z = zoneCode({ contenu: DOC_LIENS, langage: "markdown", nom: "a.md", surLien });
  document.body.append(z);
  ctrlClic(z, DOC_LIENS.indexOf("[f]") + 1, z.vue.contentDOM);
  expect(surLien).not.toHaveBeenCalled();
  z.definirHybride(true);
  ctrlClic(z, DOC_LIENS.indexOf("[f]") + 1, z.vue.contentDOM);
  expect(surLien).toHaveBeenCalledTimes(1);
  z.definirHybride(false);
  ctrlClic(z, DOC_LIENS.indexOf("[f]") + 1, z.vue.contentDOM);
  expect(surLien).toHaveBeenCalledTimes(1);
  z.detruire();
  z.remove();
});

function evenementPresse(type, donnees) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const appels = [];
  e.clipboardData = { clearData() {}, setData: (t, v) => appels.push([t, v]), getData: (t) => donnees?.[t] ?? "", types: Object.keys(donnees ?? {}), files: [], items: [] };
  return { e, appels };
}

test.each([false, true])("REQ102_AC10_copie_en_texte_simple_marques_comprises_hybride_%s", (hybride) => {
  const z = zoneCode({ contenu: "Un mot en **gras**", langage: "markdown", nom: "a.md", hybride });
  document.body.append(z);
  z.vue.focus();
  z.vue.dispatch({ selection: { anchor: 0, head: z.vue.state.doc.length } });
  const { e, appels } = evenementPresse("copy");
  z.vue.contentDOM.dispatchEvent(e);
  expect(appels).toEqual([["text/plain", "Un mot en **gras**"]]);
  z.detruire();
  z.remove();
});

test("REQ102_AC11_collage_html_insere_le_texte_simple", () => {
  const z = zoneCode({ contenu: "", langage: "markdown", nom: "a.md" });
  document.body.append(z);
  z.vue.focus();
  const { e } = evenementPresse("paste", { "text/html": "<b>gras</b>", "text/plain": "gras" });
  z.vue.contentDOM.dispatchEvent(e);
  expect(z.contenu()).toBe("gras");
  z.detruire();
  z.remove();
});

// ---- REQ-011 AC-11 : macros, annotations, diff ----

import { highlightTree } from "@lezer/highlight";
import { rustLanguage } from "@codemirror/lang-rust";
import { pythonLanguage } from "@codemirror/lang-python";
import { couleurs } from "./couleurs-code.js";
import { supportLangage } from "./langages.js";

// Texte -> [{ mot, regle }] : la règle CSS de chaque morceau coloré.
function colorations(langage, texte) {
  const arbre = langage.parser.parse(texte);
  const sortie = [];
  highlightTree(arbre, couleurs, (from, to, classe) => sortie.push({ mot: texte.slice(from, to), classe }));
  const css = (couleurs.module?.getRules?.() ?? "");
  return sortie.map(({ mot, classe }) => {
    const c = classe.split(" ").find((x) => css.includes("." + x)) ?? classe;
    const m = new RegExp("\\." + c.replace(/[^\w-]/g, "\\$&") + "\\s*{([^}]*)}").exec(css);
    return { mot, regle: m?.[1] ?? "" };
  });
}
const langageDe = (id) => {
  const s = supportLangage(id);
  return s.language ?? s;
};
const couleurDe = (cs, mot) => cs.filter((c) => c.mot === mot).map((c) => c.regle);
const jetons = (cs, mot, token) => couleurDe(cs, mot).some((r) => r.includes(`var(${token})`));

test("REQ011_AC11_macros_et_attributs_rust_et_python", () => {
  const rs = colorations(rustLanguage, 'println!("a");\nlet v = vec![1];\n#[derive(Debug)]\nstruct A;');
  expect(jetons(rs, "println", "--syn-function")).toBe(true);
  expect(jetons(rs, "!", "--syn-function")).toBe(true);
  expect(jetons(rs, "vec", "--syn-function")).toBe(true);
  expect(jetons(rs, "#", "--syn-control")).toBe(true);
  const py = colorations(pythonLanguage, "@dataclass\nclass A:\n  pass");
  expect(jetons(py, "@", "--syn-control")).toBe(true);
});

test("REQ011_AC11_annotation_java_et_fichier_diff", () => {
  const java = langageDe("java");
  const j = colorations(java, "class A {\n  @Override\n  void f() {}\n}");
  expect(j.some((c) => c.mot.includes("@Override") && c.regle.includes("var(--syn-control)"))).toBe(true);
  const d = colorations(langageDe("diff"), "@@ -1 +1 @@\n-a\n+b\n");
  expect(d.find((c) => c.mot.startsWith("+")).regle).toContain("var(--syn-number)");
  expect(d.find((c) => c.mot.startsWith("-")).regle).toContain("var(--syn-string)");
  expect(d.find((c) => c.mot.startsWith("@@")).regle).toContain("var(--syn-control)");
});

test("REQ011_AC11_marques_markdown_sans_couleur", () => {
  const md = colorations(langageDe("markdown"), "# Titre\n\n**gras**\n");
  for (const marque of ["#", "**"]) {
    const regles = couleurDe(md, marque);
    expect(regles.length, marque).toBeGreaterThan(0);
    for (const r of regles) expect(r, marque).not.toMatch(/color:\s*var\(--syn/);
  }
});

// ---- Aperçu SVG (REQ-121) ----
const donnees = (t) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(t)}`;
const SVG_ROUGE = '<svg xmlns="http://www.w3.org/2000/svg"><circle fill="red" r="5"/></svg>';

function avecSondes(f) {
  const origine = globalThis.Image;
  const sondes = [];
  globalThis.Image = class {
    constructor() {
      sondes.push(this);
    }
  };
  try {
    f(sondes);
  } finally {
    globalThis.Image = origine;
  }
}

test("REQ121_AC1_AC8_AC7_apercu_svg_present_source_en_data_alt_et_aucun_focusable", () => {
  avecSondes((sondes) => {
    const z = zoneCode({ contenu: SVG_ROUGE, langage: "xml", nom: "logo.svg", apercu: true });
    sondes[0].onload();
    const ap = z.querySelector(".ya-image");
    expect(ap.getAttribute("aria-label")).toBe("Aperçu");
    const img = ap.querySelector("img");
    expect(img.getAttribute("src")).toBe(donnees(SVG_ROUGE));
    expect(img.alt).toBe("logo.svg");
    expect(ap.hasAttribute("tabindex")).toBe(false);
    expect(ap.querySelector("[tabindex],button,a,input")).toBeNull();
    expect(z.querySelector(".zone-code-apercu, iframe")).toBeNull();
  });
});

test("REQ121_AC2_nouvelle_source_des_la_frappe_sans_ecriture", () => {
  avecSondes((sondes) => {
    const surChangement = vi.fn();
    const z = zoneCode({ contenu: SVG_ROUGE, langage: "xml", nom: "logo.svg", apercu: true, surChangement });
    sondes[0].onload();
    z.vue.dispatch({ changes: { from: SVG_ROUGE.indexOf("red"), to: SVG_ROUGE.indexOf("red") + 3, insert: "blue" } });
    const bleu = SVG_ROUGE.replace("red", "blue");
    expect(sondes.at(-1).src).toBe(donnees(bleu));
    sondes.at(-1).onload();
    expect(z.querySelector("img").getAttribute("src")).toBe(donnees(bleu));
    expect(surChangement).toHaveBeenCalledWith(bleu);
  });
});

test("REQ121_AC3_AC10_texte_invalide_garde_le_dessin_et_vide_n_a_pas_d_image", () => {
  avecSondes((sondes) => {
    const z = zoneCode({ contenu: SVG_ROUGE, langage: "xml", nom: "logo.svg", apercu: true });
    sondes[0].onload();
    z.vue.dispatch({ changes: { from: SVG_ROUGE.length - 6, to: SVG_ROUGE.length } });
    sondes.at(-1).onerror();
    expect(z.querySelector("img").getAttribute("src")).toBe(donnees(SVG_ROUGE));
    expect(z.querySelector(".ya-image").textContent).toBe("");
    z.vue.dispatch({ changes: { from: z.vue.state.doc.length, insert: "</svg>" } });
    sondes.at(-1).onload();
    expect(z.querySelector("img").getAttribute("src")).toBe(donnees(SVG_ROUGE));
    const v = zoneCode({ contenu: "", langage: "xml", nom: "vide.svg", apercu: true });
    sondes.at(-1).onerror();
    expect(v.querySelector("img")).toBeNull();
    expect(v.querySelector(".ya-image").textContent).toBe("");
  });
});

test("REQ121_AC11_AC12_trois_affichages_du_svg_dessin_seul_hybride_editeur_seul_texte_garde", () => {
  avecSondes((sondes) => {
    const z = zoneCode({ contenu: SVG_ROUGE, langage: "xml", nom: "logo.svg", apercu: true });
    const hote = z.querySelector(".zone-code-editeur");
    expect([hote.hidden, !!z.querySelector(".ya-image"), z.classList.contains("zone-code-page-seule")]).toEqual([true, true, true]);
    z.definirHybride(true);
    expect([hote.hidden, !!z.querySelector(".ya-image"), z.classList.contains("zone-code-avec-apercu"), z.classList.contains("zone-code-page-seule")]).toEqual([false, true, true, false]);
    const i = SVG_ROUGE.indexOf("red");
    z.vue.dispatch({ changes: { from: i, to: i + 3, insert: "blue" }, selection: { anchor: i + 5 } });
    const curseur = z.vue.state.selection.main.head;
    expect(z.vue.state.sliceDoc(0, curseur).endsWith('blue"')).toBe(true);
    z.definirApercu(true);
    expect(z.vue.state.selection.main.head).toBe(curseur);
    expect([hote.hidden, !!z.querySelector(".ya-image"), z.classList.contains("zone-code-avec-apercu")]).toEqual([true, true, false]);
    expect(sondes.at(-1).src).toBe(donnees(SVG_ROUGE.replace("red", "blue")));
    z.definirHybride(true);
    expect(z.vue.state.selection.main.head).toBe(curseur);
    z.definirHybride(false);
    expect([hote.hidden, z.querySelector(".ya-image")]).toEqual([false, null]);
    z.definirApercu(true);
    z.definirApercu(false);
    expect([hote.hidden, z.querySelector(".ya-image")]).toEqual([false, null]);
    expect(z.contenu()).toContain('fill="blue"');
  });
});

test("REQ121_AC1_un_xml_qui_n_est_pas_svg_n_a_pas_d_apercu_image", () => {
  const z = zoneCode({ contenu: "<a/>", langage: "xml", nom: "a.xml", apercu: true });
  expect(z.querySelector(".ya-image")).toBeNull();
});

// ---- Aperçu mermaid (REQ-123) ----
const SVG_MMD = (n) => `<svg width="10" height="10">${n}</svg>`;
const adrMmd = (n) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG_MMD(n))}`;

function avecMermaid(f) {
  return async () => {
    const origine = globalThis.Image;
    const sondes = [];
    globalThis.Image = class {
      constructor() {
        sondes.push(this);
      }
    };
    mm.dessiner = vi.fn(async (t) => (t.startsWith("graph") && !t.includes("[") ? { svg: SVG_MMD(t), largeur: 10, hauteur: 10 } : null));
    mm.charger = () => Promise.resolve({ dessiner: mm.dessiner });
    vi.useFakeTimers();
    try {
      await f(sondes);
    } finally {
      vi.useRealTimers();
      globalThis.Image = origine;
    }
  };
}
const attendre = () => vi.advanceTimersByTimeAsync(150);

test("REQ123_AC1_AC8_apercu_mmd_present_dessin_en_data_et_alt", avecMermaid(async (sondes) => {
  const z = zoneCode({ contenu: "graph TD; A-->B", nom: "flux.mmd", apercu: true });
  await attendre();
  sondes.at(-1).onload();
  const ap = z.querySelector(".ya-image");
  expect(ap.getAttribute("aria-label")).toBe("Aperçu");
  expect(ap.hasAttribute("tabindex")).toBe(false);
  expect(ap.querySelector("[tabindex],button,a,input")).toBeNull();
  const img = ap.querySelector("img");
  expect(img.getAttribute("src")).toBe(adrMmd("graph TD; A-->B"));
  expect(img.alt).toBe("flux.mmd");
}));

test("REQ123_AC1_premier_dessin_vide_sans_chargement_pendant_le_chargement_de_mermaid", avecMermaid(async () => {
  let fin;
  mm.charger = () => new Promise((r) => (fin = r));
  const z = zoneCode({ contenu: "graph TD; A-->B", nom: "flux.mmd", apercu: true });
  await attendre();
  expect(z.querySelector(".ya-image img")).toBeNull();
  expect(z.querySelector(".ya-image").textContent).toBe("");
  fin({ dessiner: mm.dessiner });
  await attendre();
  expect(z.querySelector(".ya-image").textContent).toBe("");
  expect(mm.dessiner).toHaveBeenCalledTimes(1);
}));

test("REQ123_AC2_nouvelle_source_apres_la_frappe_sans_ecriture", avecMermaid(async (sondes) => {
  const surChangement = vi.fn();
  const z = zoneCode({ contenu: "graph TD; A-->B", nom: "flux.mmd", apercu: true, surChangement });
  await attendre();
  sondes.at(-1).onload();
  z.vue.dispatch({ changes: { from: z.vue.state.doc.length, insert: "; B-->C" } });
  z.vue.dispatch({ changes: { from: z.vue.state.doc.length, insert: "; C-->D" } });
  await vi.advanceTimersByTimeAsync(99);
  expect(mm.dessiner).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5);
  expect(mm.dessiner).toHaveBeenCalledTimes(2);
  sondes.at(-1).onload();
  expect(z.querySelector("img").getAttribute("src")).toBe(adrMmd("graph TD; A-->B; B-->C; C-->D"));
  expect(surChangement).toHaveBeenCalledTimes(2);
}));

test("REQ123_AC3_texte_illisible_garde_le_dessin_vide_et_inconnu_sans_image", avecMermaid(async (sondes) => {
  const z = zoneCode({ contenu: "graph TD; A-->B", nom: "flux.mmd", apercu: true });
  await attendre();
  sondes.at(-1).onload();
  z.vue.dispatch({ changes: { from: 0, to: z.vue.state.doc.length, insert: "graph TD; A[" } });
  await attendre();
  expect(z.querySelector("img").getAttribute("src")).toBe(adrMmd("graph TD; A-->B"));
  expect(z.querySelector(".ya-image").textContent).toBe("");
  z.vue.dispatch({ changes: { from: 0, to: z.vue.state.doc.length, insert: "graph TD; C-->D" } });
  await attendre();
  sondes.at(-1).onload();
  expect(z.querySelector("img").getAttribute("src")).toBe(adrMmd("graph TD; C-->D"));
  const v = zoneCode({ contenu: "", nom: "vide.mmd", apercu: true });
  const f = zoneCode({ contenu: "n'importe quoi", nom: "faux.mmd", apercu: true });
  await attendre();
  for (const x of [v, f]) {
    expect(x.querySelector("img")).toBeNull();
    expect(x.querySelector(".ya-image").textContent).toBe("");
  }
  expect(mm.dessiner).not.toHaveBeenCalledWith("");
  z.vue.dispatch({ changes: { from: 0, to: z.vue.state.doc.length } });
  await attendre();
  expect(z.querySelector("img")).toBeNull();
}));

test("REQ123_AC2_coupure_avant_le_chargement_vide_puis_dessin_au_retour", avecMermaid(async (sondes) => {
  mm.charger = () => Promise.reject(new Error("coupé"));
  const z = zoneCode({ contenu: "graph TD; A-->B", nom: "flux.mmd", apercu: true });
  z.definirCoupe(true);
  await attendre();
  expect(z.querySelector("img")).toBeNull();
  mm.charger = () => Promise.resolve({ dessiner: mm.dessiner });
  z.definirCoupe(false);
  await attendre();
  sondes.at(-1).onload();
  expect(z.querySelector("img").getAttribute("src")).toBe(adrMmd("graph TD; A-->B"));
}));

test("REQ123_AC6_autres_fichiers_sans_apercu_mermaid", avecMermaid(async () => {
  for (const nom of ["notes.txt", "main.rs"]) {
    const z = zoneCode({ contenu: "graph TD; A-->B", nom });
    await attendre();
    expect(z.querySelector(".ya-image")).toBeNull();
  }
  expect(mm.dessiner).not.toHaveBeenCalled();
}));

test("REQ153_AC1_remplacer_et_validerSaisie_ecrivent_d_abord_la_cellule_en_saisie", () => {
  const doc = "# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nfin";
  const z = zoneCode({ contenu: doc, langage: "markdown", hybride: true, surChangement: () => {} });
  document.body.append(z);
  ensureSyntaxTree(z.vue.state, z.vue.state.doc.length, 5000);
  z.vue.dispatch({});
  z.vue.dom.querySelector(".cm-hy-tableau td").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  z.vue.dom.querySelector(".ya-cellule-saisie").textContent = "neuf";
  z.validerSaisie();
  expect(z.contenu()).toBe(doc.replace("| 1 |", "| neuf |"));
  z.vue.dom.querySelector(".cm-hy-tableau td:last-child").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  z.vue.dom.querySelector(".ya-cellule-saisie").textContent = "deux";
  z.remplacer("# T\n\nautre");
  expect(z.vue.dom.querySelector(".ya-cellule-saisie")).toBeNull();
  expect(z.contenu()).toBe("# T\n\nautre");
  z.detruire();
  z.remove();
});

// Fichier HTML : page seule, côte à côte, éditeur seul (REQ-058)
const htmlZone = (opts = {}) => zoneCode({ contenu: "<h1>Titre</h1>", langage: "html", nom: "index.html", adresseApercu: async () => "/apercu/j/index.html", ...opts });
const editeurHtml = (z) => z.querySelector(".zone-code-editeur");

test("REQ058_AC22_trois_affichages_du_html", () => {
  const z = htmlZone({ apercu: true });
  expect(z.querySelector("iframe.zone-code-cadre")).not.toBeNull();
  expect(editeurHtml(z).hidden).toBe(true);
  expect(z.classList.contains("zone-code-page-seule")).toBe(true);
  expect(z.classList.contains("zone-code-avec-apercu")).toBe(false);
  z.definirHybride(true);
  expect(editeurHtml(z).hidden).toBe(false);
  expect(z.querySelector("iframe")).not.toBeNull();
  expect(z.classList.contains("zone-code-avec-apercu")).toBe(true);
  expect(z.classList.contains("zone-code-page-seule")).toBe(false);
  z.definirHybride(false);
  expect(z.querySelector("iframe")).toBeNull();
  expect(editeurHtml(z).hidden).toBe(false);
  expect(z.classList.contains("zone-code-avec-apercu")).toBe(false);
  expect(htmlZone({ hybride: true }).querySelector("iframe")).not.toBeNull();
  expect(htmlZone().querySelector("iframe")).toBeNull();
});

test("REQ058_AC23_passer_de_l_un_a_l_autre_ne_recree_ni_editeur_ni_cadre", () => {
  const z = htmlZone({ hybride: true });
  const cadre = z.querySelector("iframe");
  const vue = z.vue;
  vue.dispatch({ changes: { from: 14, insert: " !" }, selection: { anchor: 16 } });
  z.definirApercu(true);
  expect(z.querySelector("iframe")).toBe(cadre);
  expect(z.vue).toBe(vue);
  expect(z.contenu()).toBe("<h1>Titre</h1> !");
  z.definirHybride(true);
  expect(z.querySelector("iframe")).toBe(cadre);
  expect(z.vue.state.selection.main.head).toBe(16);
  z.definirHybride(false);
  expect(z.querySelector("iframe")).toBeNull();
  z.definirApercu(true);
  expect(z.querySelector("iframe")).not.toBe(cadre);
  expect(z.contenu()).toBe("<h1>Titre</h1> !");
});

test("REQ062_AC21_html_hybride_sans_theme_hybride_ni_retour_a_la_ligne", () => {
  const z = htmlZone({ contenu: "<h1>Titre</h1>\n<p>fin</p>", hybride: true });
  document.body.append(z);
  z.vue.dispatch({ selection: { anchor: z.contenu().length } });
  const verifier = () => {
    expect(estHybride(z)).toBe(false);
    expect(z.vue.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
    expect(z.vue.contentDOM.textContent).toContain("<h1>Titre</h1>");
  };
  verifier();
  z.definirHybride(false);
  z.definirHybride(true);
  verifier();
  z.detruire();
  z.remove();
});

test("REQ062_AC9_le_mode_hybride_suit_la_frappe", () => {
  const z = zoneCode({ contenu: "", langage: "markdown", hybride: true });
  document.body.append(z);
  z.vue.dispatch({ changes: { from: 0, insert: "## Sous-titre" }, selection: { anchor: 13 } });
  z.vue.dispatch({ changes: { from: 13, insert: "\nsuite" }, selection: { anchor: 19 } });
  const ligne = z.vue.contentDOM.querySelector(".cm-hy-titre2");
  expect(ligne).not.toBeNull();
  expect(ligne.textContent).toContain("Sous-titre");
  expect(ligne.textContent).not.toContain("##");
  z.detruire();
  z.remove();
});

test("REQ171_AC2_AC3_AC4_clic_sur_une_case_ne_change_que_les_crochets_en_un_pas", async () => {
  const { undo } = await import("@codemirror/commands");
  const texte = "- [ ] à faire\n- [X] fait\n  - [ ] sous\n\n> - [ ] c\n1. [ ] num\n";
  const surChangement = vi.fn();
  const fetchEspion = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("coupure"));
  const z = zoneCode({ contenu: texte, langage: "markdown", apercu: true, surChangement });
  document.body.append(z);
  const cases = () => [...z.querySelectorAll(".zone-code-apercu input[type=checkbox]")];
  cases()[0].click();
  expect(z.contenu()).toBe(texte.replace("- [ ] à faire", "- [x] à faire"));
  expect(surChangement).toHaveBeenCalledTimes(1);
  expect(cases()[0].checked).toBe(true);
  cases()[0].click();
  expect(z.contenu()).toBe(texte);
  cases()[1].click(); // `[X]` décoché
  expect(z.contenu()).toBe(texte.replace("[X]", "[ ]"));
  cases()[3].click(); // citation
  expect(z.contenu()).toBe(texte.replace("[X]", "[ ]").replace("> - [ ] c", "> - [x] c"));
  undo(z.vue);
  expect(z.contenu()).toBe(texte.replace("[X]", "[ ]"));
  cases()[2].click(); // imbriquée
  expect(z.contenu()).toContain("  - [x] sous");
  expect(z.contenu()).toContain("1. [ ] num");
  expect(fetchEspion).not.toHaveBeenCalled(); // aucune requête : marche pendant une coupure
  fetchEspion.mockRestore();
});

test("REQ171_AC10_contour_de_focus_de_la_case_de_l_apercu_en_accent_fg_de_2px", () => {
  expect(css).toMatch(/\.zone-code-apercu \.ya-tache input:focus-visible\s*{[^}]*outline:\s*var\(--trait-fort\) solid var\(--accent-fg\)/);
});

test("REQ225_AC7_soulignes_wavy_danger_et_dashed_warning_sans_image_de_fond_ni_transition", () => {
  const z = zoneCode({ contenu: "x" });
  document.body.append(z);
  const st = styles();
  const regle = (sel) => new RegExp(`${sel.replace(/[.]/g, "\\.")}\\s*{([^}]*)}`).exec(st)?.[1] ?? "";
  const erreur = regle(".cm-lintRange-error");
  expect(erreur).toContain("text-decoration: underline wavy var(--danger)");
  expect(erreur).toContain("background-image: none");
  expect(erreur).toContain("text-underline-offset: 3px");
  const avert = regle(".cm-lintRange-warning");
  expect(avert).toContain("text-decoration: underline dashed var(--warning)");
  expect(avert).toContain("background-image: none");
  expect(st).not.toMatch(/transition/);
  z.detruire();
});

test("REQ225_AC10_AC9_bulles_signature_et_liste_de_completion_par_les_tokens", () => {
  const z = zoneCode({ contenu: "x" });
  document.body.append(z);
  const st = styles();
  expect(st).toContain("max-width: var(--largeur-info-bulle-max)");
  expect(st).toMatch(/\.ya-bulle-erreur[^{]*{box-shadow: inset 2px 0 0 var\(--danger\)/);
  expect(st).toMatch(/\.cm-signature-actif[^{]*{[^}]*font-weight: 600[^}]*text-decoration: underline/);
  expect(st).toMatch(/\.cm-completionMatchedText[^{]*{color: var\(--accent-fg\); font-weight: 600/);
  expect(st).toMatch(/li\[aria-selected\][^{]*{background-color: var\(--list-focus\)[^}]*outline: 1px solid var\(--accent-fg\)/);
  expect(st).toMatch(/\.cm-tooltip\.cm-tooltip-autocomplete > ul > li {[^}]*height: var\(--size-row\)/);
  z.detruire();
});

test("REQ273_AC6_csv_en_grille_menu_de_yaide_en_texte_le_menu_du_navigateur", () => {
  const surGraphique = vi.fn();
  const z = zoneCode({ contenu: "nom,ville\nAlice,Paris\n", nom: "ventes.csv", hybride: true, surGraphique });
  document.body.append(z);
  const clicDroit = (el) => {
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 20, clientY: 20 });
    el.dispatchEvent(e);
    return e;
  };
  // En grille : le menu de Yaide.
  const cellule = z.querySelector("table td");
  expect(clicDroit(cellule).defaultPrevented).toBe(true);
  expect(document.querySelector('[role="menu"]').getAttribute("aria-label")).toBe("Actions sur ventes.csv");
  document.querySelector('[role="menu"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  // En texte (« Mode hybride » relâché) : rien de Yaide, le menu du navigateur s'ouvre.
  z.definirHybride(false);
  const e = clicDroit(z.querySelector(".cm-content"));
  expect(e.defaultPrevented).toBe(false);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(surGraphique).not.toHaveBeenCalled();
  z.detruire();
});
