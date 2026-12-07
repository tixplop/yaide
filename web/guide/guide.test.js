import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { expect, test } from "vitest";
import { NOMS } from "../../e2e/guide/captures.mjs";
import { fichiers } from "./chapitres.js";

const lire = (f) => readFileSync(`web/guide/${f}`, "utf8");
/** Le fichier du chapitre qui a ce titre. */
const chapitre = (titre) => fichiers.find((f) => lire(f).startsWith(`# ${titre}\n`));
const images = (texte) => [...texte.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1], chemin: m[2] }));

test("REQ217_AC3_chaque_chapitre_a_un_titre_du_texte_et_une_image_avec_alt_et_fichier_et_aucune_image_orpheline", () => {
  expect(fichiers.length).toBeGreaterThan(0);
  const citees = new Set();
  for (const f of fichiers) {
    const texte = lire(f);
    expect(texte, `${f} : titre`).toMatch(/^# \S.*\n/);
    const sansImages = texte.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/^#.*$/gm, "").trim();
    expect(sansImages.length, `${f} : texte`).toBeGreaterThan(200);
    const liste = images(texte);
    expect(liste.length, `${f} : image`).toBeGreaterThan(0);
    for (const { alt, chemin } of liste) {
      expect(alt.trim(), `${f} : alt de ${chemin}`).not.toBe("");
      expect(chemin, `${f} : chemin`).toMatch(/^images\/[a-z0-9-]+\.png$/);
      expect(existsSync(`web/guide/${chemin}`), `${f} : fichier ${chemin}`).toBe(true);
      citees.add(chemin.replace("images/", ""));
    }
    expect(texte, `${f} : pas de lien`).not.toMatch(/(?<!!)\[[^\]]+\]\([^)]+\)/);
  }
  expect(fichiers.every((f) => existsSync(`web/guide/${f}`))).toBe(true);
  const presentes = readdirSync("web/guide/images");
  expect(presentes.filter((f) => !citees.has(f)), "images orphelines").toEqual([]);
});

test("REQ217_AC4_la_liste_des_captures_du_script_est_celle_des_fichiers_d_image_du_guide", () => {
  const fichiersImage = readdirSync("web/guide/images").filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, ""));
  expect(new Set(NOMS).size).toBe(NOMS.length);
  expect([...NOMS].sort()).toEqual(fichiersImage.sort());
});

test("REQ217_AC5_le_bundle_du_guide_pese_moins_de_8_Mo_et_contient_textes_et_images", () => {
  const bundle = statSync("web/dist/guide.js");
  const taille = bundle.size;
  expect(taille).toBeLessThan(8 * 1024 * 1024);
  const js = readFileSync("web/dist/guide.js", "utf8");
  expect(js).toContain("Démarrer et se connecter");
  expect(js).toContain("data:image/png;base64");
});

const TITRES = [
  "Démarrer et se connecter",
  "L'écran de Yaide",
  "Les fichiers du projet",
  "L'éditeur et ses onglets",
  "Écrire en markdown",
  "Rechercher et remplacer",
  "L'intelligence de code",
  "Les fichiers CSV en tableur",
  "Les whiteboards",
  "Les kanbans",
  "Les shells",
  "Git et les worktrees",
  "L'agent de Yaide",
  "Les agents personnalisés",
  "Claude Code et opencode",
  "La base de connaissance",
  "Les serveurs MCP",
  "Les workflows",
  "Configuration et environnements",
  "Les logs",
];

test("REQ217_AC2_les_20_chapitres_ont_pour_titre_h1_ceux_de_REQ_217_dans_l_ordre", () => {
  expect(fichiers).toHaveLength(20);
  expect(fichiers.map((f) => lire(f).match(/^# (.+)$/m)[1])).toEqual(TITRES);
  expect(fichiers.map((f) => f.slice(0, 2))).toEqual(Array.from({ length: 20 }, (_, k) => String(k + 1).padStart(2, "0")));
});

test("REQ212_AC9_le_chapitre_des_kanbans_parle_du_Mode_Edition_de_la_Complexite_et_de_l_Echeance", () => {
  const texte = lire(chapitre("Les kanbans"));
  expect(texte).toContain("« Mode Édition »");
  expect(texte).toContain("« Complexité »");
  expect(texte).toContain("« Échéance »");
  expect(texte).toContain("« Vider l'échéance »");
  expect(texte).not.toMatch(/«\s*Édition\s*»\s*et\s*«\s*Utilisation\s*»/);
  expect(texte).not.toMatch(/Deux boutons/);
});

test("REQ217_AC12_le_chapitre_des_kanbans_cite_la_numerotation_les_titres_de_colonnes_les_swimlanes_et_ses_trois_images", () => {
  const texte = lire(chapitre("Les kanbans"));
  expect(texte).toContain("Numérotation des cartes");
  expect(texte).toContain("{n}");
  expect(texte).toContain("T-{n}");
  expect(texte).toContain("Le numéro d'une carte ne change plus, même si vous la déplacez.");
  expect(texte).toMatch(/titre d'une colonne s'affiche avec une majuscule/);
  expect(texte).toMatch(/fichier garde le nom tel qu'il est écrit/);
  expect(texte).toMatch(/swimlanes sont posées sur un fond teinté/);
  expect(images(texte).map((i) => i.chemin).sort()).toEqual(["kanban-edition", "kanban-nouvelle-carte", "kanban-tableau"].map((n) => `images/${n}.png`));
});

test("REQ217_AC11_le_chapitre_de_l_intelligence_de_code_cite_les_serveurs_les_commandes_les_raccourcis_et_ses_six_images", () => {
  const f = chapitre("L'intelligence de code");
  expect(f).toBe("07-code.md");
  const texte = lire(f);
  for (const mot of ["rust-analyzer", "typescript-language-server", "clangd", "jdtls", "pyright", "gopls"]) expect(texte, mot).toContain(mot);
  for (const mot of ["Problèmes", "Renommer le symbole", "Actions de code", "Organiser les imports", "Formater la sélection", "Raccourcis clavier", "Installation de rust-analyzer…"]) expect(texte, mot).toContain(mot);
  for (const touche of ["F12", "Ctrl+F12", "Maj+F12", "Ctrl+Maj+O", "Ctrl+T", "F2", "Ctrl+.", "Maj+Alt+O", "Maj+Alt+F"]) expect(texte, touche).toContain(touche);
  expect(texte).not.toMatch(/Shift|Cmd/);
  expect(images(texte).map((i) => i.chemin)).toEqual(["code-survol", "code-problemes", "code-completion", "code-renommer", "code-menu", "raccourcis-clavier"].map((n) => `images/${n}.png`));
  expect(texte.trimEnd().split("\n").at(-1)).toBe("Les agents se servent aussi des serveurs de langage : voir le chapitre « L'agent de Yaide ».");
});

test("REQ217_AC13_l_accroche_du_premier_chapitre_presente_l_ide_de_l_ere_des_agents", () => {
  const paragraphe = lire("01-demarrer.md").split("\n").slice(1).join("\n").trim().split(/\n\s*\n/)[0];
  for (const mot of ["l'IDE de l'ère des agents", "specs, agents, workflows et code", "un seul binaire Rust", "Linux ou WSL", "navigateur"]) expect(paragraphe.toLowerCase(), mot).toContain(mot.toLowerCase());
  for (const f of readdirSync("web/guide").filter((n) => n.endsWith(".md"))) expect(lire(f), f).not.toContain("un éditeur, un shell et un suivi git");
});

test("REQ257_AC5_la_section_dit_que_les_sessions_ouvertes_dans_yaide_n_ont_ses_outils_que_si_la_case_est_cochee", () => {
  const texte = lire("17-mcp.md");
  const section = texte.split("## Utiliser Yaide depuis Claude Code ou opencode\n")[1];
  const premier = section.trim().split(/\n\s*\n/)[0];
  expect(premier).toBe(
    "Les sessions Claude et opencode ouvertes dans Yaide n'ont les outils de Yaide que si la case « Brancher Claude et opencode lancés par Yaide » est cochée, dans Configuration, section « Interface ». Le dialogue ci-dessous sert à un Claude Code ou un opencode lancé hors de Yaide.",
  );
});
