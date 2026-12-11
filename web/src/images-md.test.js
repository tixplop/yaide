import { test, expect } from "vitest";
import { resoudreImage, separerNom } from "./images-md.js";
import { mettreAJour } from "./worktree.js";

test("REQ175_AC2_dossier_du_document_d_abord", () => {
  const chemins = ["docs/logo.png", "img/logo.png"];
  expect(resoudreImage("logo.png", "docs/guide.md", chemins)).toBe("docs/logo.png");
});

test("REQ175_AC2_sinon_le_plus_court_puis_l_ordre_alphabetique", () => {
  expect(resoudreImage("logo.png", "docs/guide.md", ["b/c/logo.png", "a/logo.png", "z/logo.png"])).toBe("a/logo.png");
  expect(resoudreImage("logo.png", "guide.md", ["z/logo.png", "a/logo.png"])).toBe("a/logo.png");
  expect(resoudreImage("logo.png", "docs/guide.md", ["mon-logo.png"])).toBe(null);
});

test("REQ175_AC2_chemins_relatifs_et_formats", () => {
  const chemins = ["img/logo.png", "img/PHOTO.JPG", "img/d.svg"];
  expect(resoudreImage("img/logo.png", "guide.md", chemins)).toBe("img/logo.png");
  expect(resoudreImage("../img/logo.png", "docs/guide.md", chemins)).toBe("img/logo.png");
  expect(resoudreImage("PHOTO.JPG", "docs/guide.md", chemins)).toBe("img/PHOTO.JPG");
  expect(resoudreImage("d.svg", "docs/guide.md", chemins)).toBe("img/d.svg");
});

test("REQ175_AC2_worktree_dossier_du_document_seulement", () => {
  expect(resoudreImage("logo.png", "../wt/docs/guide.md", ["img/logo.png"])).toBe("../wt/docs/logo.png");
});

test("REQ175_AC3_balises_laissees_en_texte", () => {
  const chemins = ["notes.md", "logo.png", "casse.txt"];
  expect(resoudreImage("absent.png", "a.md", chemins)).toBe(null);
  expect(resoudreImage("notes.md", "a.md", chemins)).toBe(null);
  expect(resoudreImage("https://exemple.org/x.png", "a.md", chemins)).toBe(null);
  expect(resoudreImage("//exemple.org/x.png", "a.md", chemins)).toBe(null);
  expect(resoudreImage("logo.png|300", "a.md", chemins)).toBe(null);
  expect(resoudreImage("logo.png", "a.md", null)).toBe(null);
  expect(resoudreImage("", "a.md", chemins)).toBe(null);
});

test("REQ179_AC1_jdiag_cherche_comme_une_image_casse_ignoree", () => {
  const chemins = ["schemas/plan.jdiag", "schemas/PLAN.JDIAG", "docs/plan.jdiag"];
  expect(resoudreImage("plan.jdiag", "docs/guide.md", chemins)).toBe("docs/plan.jdiag");
  expect(resoudreImage("plan.jdiag", "guide.md", ["schemas/plan.jdiag"])).toBe("schemas/plan.jdiag");
  expect(resoudreImage("schemas/plan.jdiag", "docs/guide.md", chemins)).toBe("schemas/plan.jdiag");
  expect(resoudreImage("../schemas/plan.jdiag", "docs/guide.md", chemins)).toBe("schemas/plan.jdiag");
  expect(resoudreImage("PLAN.JDIAG", "docs/guide.md", ["schemas/PLAN.JDIAG"])).toBe("schemas/PLAN.JDIAG");
  expect(resoudreImage("plan.jdiag", "../wt/docs/guide.md", ["schemas/plan.jdiag"])).toBe("../wt/docs/plan.jdiag");
});

test("REQ179_AC3_jdiag_balises_laissees_en_texte", () => {
  const chemins = ["plan.jdiag"];
  expect(resoudreImage("plan.jdiag|300", "a.md", chemins)).toBe(null);
  expect(resoudreImage("absent.jdiag", "a.md", chemins)).toBe(null);
  expect(resoudreImage("plan.jdiag", "a.md", null)).toBe(null);
  expect(resoudreImage("plan.jdiagx", "a.md", chemins)).toBe(null);
});

test("REQ261_AC1_jkbn_cherche_comme_une_image_casse_ignoree", () => {
  const chemins = ["projet/suivi.jkbn", "projet/SUIVI.JKBN", "docs/suivi.jkbn"];
  expect(resoudreImage("suivi.jkbn", "docs/guide.md", chemins)).toBe("docs/suivi.jkbn");
  expect(resoudreImage("suivi.jkbn", "guide.md", ["projet/suivi.jkbn"])).toBe("projet/suivi.jkbn");
  expect(resoudreImage("projet/suivi.jkbn", "docs/guide.md", chemins)).toBe("projet/suivi.jkbn");
  expect(resoudreImage("../projet/suivi.jkbn", "docs/guide.md", chemins)).toBe("projet/suivi.jkbn");
  expect(resoudreImage("SUIVI.JKBN", "docs/guide.md", ["projet/SUIVI.JKBN"])).toBe("projet/SUIVI.JKBN");
  expect(resoudreImage("suivi.jkbn", "../wt/docs/guide.md", ["projet/suivi.jkbn"])).toBe("../wt/docs/suivi.jkbn");
  expect(resoudreImage("suivi.jkbn|300", "a.md", chemins)).toBe(null);
  expect(resoudreImage("suivi.jkbnx", "a.md", chemins)).toBe(null);
});

test("REQ266_AC1_classeur_xlsx_ods_casse_et_suite_ignores_pour_la_recherche", () => {
  const chemins = ["docs/guide.md", "calc.xlsx", "calc.ods"];
  for (const nom of ["calc.xlsx", "../calc.xlsx", "calc.xlsx#Notes", "calc.xlsx:Stats:A1:B2", "calc.xlsx#Stats:A1:B:2", "calc.xlsx:Stats:A3"]) {
    expect(resoudreImage(nom, "docs/guide.md", chemins), nom).toBe("calc.xlsx");
  }
  expect(resoudreImage("CALC.XLSX", "docs/guide.md", chemins)).toBe("calc.xlsx");
  expect(resoudreImage("calc.ods:Stats", "docs/guide.md", chemins)).toBe("calc.ods");
  expect(resoudreImage("CALC.XLSX", "docs/guide.md", ["CALC.XLSX"])).toBe("CALC.XLSX");
  expect(resoudreImage("absent.xlsx", "docs/guide.md", chemins)).toBe(null);
  expect(resoudreImage("calc.xlsx|300", "docs/guide.md", chemins)).toBe(null);
  expect(resoudreImage("calc.xlsx:Stats|300", "docs/guide.md", chemins)).toBe(null);
  expect(separerNom("calc.xlsx:Stats:A1")).toEqual({ fichier: "calc.xlsx", suite: ":Stats:A1" });
  expect(separerNom("calc.ods#Notes")).toEqual({ fichier: "calc.ods", suite: "#Notes" });
  expect(separerNom("logo.png")).toEqual({ fichier: "logo.png", suite: "" });
});

test("REQ175_AC15_chemin_depuis_la_racine_du_projet", () => {
  const chemins = ["img/logo.png", "docs/img/logo.png", "schemas/plan.jdiag", "projet/suivi.jkbn"];
  for (const doc of ["docs/guide.md", "docs/a/b/notes.md"]) expect(resoudreImage("/img/logo.png", doc, chemins)).toBe("img/logo.png");
  expect(resoudreImage("/schemas/plan.jdiag", "docs/guide.md", chemins)).toBe("schemas/plan.jdiag");
  expect(resoudreImage("/projet/suivi.jkbn", "docs/guide.md", chemins)).toBe("projet/suivi.jkbn");
  expect(resoudreImage("/logo.png", "docs/guide.md", ["docs/logo.png", "img/logo.png"])).toBe(null);
  expect(resoudreImage("/../img/logo.png", "docs/guide.md", chemins)).toBe(null);
  expect(resoudreImage("/img/../../img/logo.png", "docs/guide.md", chemins)).toBe(null);
  expect(resoudreImage("//img/logo.png", "docs/guide.md", chemins)).toBe(null);
});

test("REQ175_AC16_repli_des_chemins_en_double_point_sur_la_recherche", () => {
  const chemins = ["assets/img/logo.png", "b/assets/img/logo.png"];
  expect(resoudreImage("../img/logo.png", "docs/guide.md", chemins)).toBe("assets/img/logo.png");
  expect(resoudreImage("../../img/logo.png", "docs/guide.md", chemins)).toBe("assets/img/logo.png");
  expect(resoudreImage("../img/logo.png", "docs/guide.md", [...chemins, "img/logo.png"])).toBe("img/logo.png");
  expect(resoudreImage("../img/absent.png", "docs/guide.md", chemins)).toBe(null);
});

test("REQ175_AC17_racine_d_un_document_de_worktree", () => {
  try {
    mettreAJour([
      { chemin: "../essai", nom: "essai", branche: "x", detachee: false },
      { chemin: ".claude/worktrees/x", nom: "x", branche: "y", detachee: false },
    ]);
    expect(resoudreImage("/img/logo.png", "../essai/docs/guide.md", ["img/logo.png"])).toBe("../essai/img/logo.png");
    expect(resoudreImage("/img/logo.png", ".claude/worktrees/x/docs/guide.md", ["img/logo.png"])).toBe(".claude/worktrees/x/img/logo.png");
    expect(resoudreImage("/../img/logo.png", "../essai/docs/guide.md", [])).toBe(null);
    expect(resoudreImage("/img/logo.png", "../autre/docs/guide.md", ["img/logo.png"])).toBe(null);
    expect(resoudreImage("/img/logo.png", "docs/guide.md", ["img/logo.png"])).toBe("img/logo.png");
  } finally {
    mettreAJour([]);
  }
});

test("REQ266_AC11_classeur_depuis_la_racine_casse_ignoree", () => {
  const chemins = ["data/calc.xlsx", "docs/guide.md"];
  expect(resoudreImage("/data/calc.xlsx:Stats:A1:B2", "docs/guide.md", chemins)).toBe("data/calc.xlsx");
  expect(resoudreImage("/DATA/CALC.XLSX", "docs/guide.md", chemins)).toBe("data/calc.xlsx");
  expect(resoudreImage("/calc.xlsx", "docs/guide.md", chemins)).toBe(null);
  expect(resoudreImage("/../data/calc.xlsx", "docs/guide.md", chemins)).toBe(null);
  expect(resoudreImage("../data/calc.xlsx#Notes", "docs/a/guide.md", chemins)).toBe("data/calc.xlsx");
});
