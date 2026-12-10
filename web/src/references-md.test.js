import { test, expect } from "vitest";
import { deciderReferences, fichiersCites } from "./references-md.js";

const CHEMINS = ["docs/suivi.jkbn", "docs/plan.jdiag", "docs/calc.xlsx", "docs/logo.png", "autre.md"];

test("REQ281_AC1_fichiers_cites_resolus_une_fois_chacun", () => {
  const texte = "# T\n![[suivi.jkbn]] ![[plan.jdiag]]\n![[calc.xlsx:Stats]] ![[logo.png]] ![[logo.png]]\n![[absent.png]] ![[autre.md]] ![[https://x.org/a.png]]";
  expect([...fichiersCites(texte, "docs/guide.md", CHEMINS)].sort()).toEqual(["docs/calc.xlsx", "docs/logo.png", "docs/plan.jdiag", "docs/suivi.jkbn"]);
  expect(fichiersCites(texte, "docs/guide.md", null).size).toBe(0);
  expect(fichiersCites("![[logo.png]]", "../wt/docs/guide.md", CHEMINS).size).toBe(0);
});

test("REQ281_AC1_version_changee_est_relue", () => {
  const d = deciderReferences(new Map([["a.png", "1-10"], ["b.jkbn", "1-5"]]), { "a.png": "2-10", "b.jkbn": "1-5" }, ["a.png", "b.jkbn"]);
  expect(d.relire).toEqual(["a.png"]);
  expect(d.supprimes).toEqual([]);
  expect(d.suivantes.get("a.png")).toBe("2-10");
});

test("REQ281_AC4_fichier_inchange_non_relu_et_premiere_vue_sans_relecture", () => {
  const d = deciderReferences(new Map([["a.png", "1-10"]]), { "a.png": "1-10", "b.png": "7-7" }, ["a.png", "b.png"]);
  expect(d.relire).toEqual([]);
  expect(d.suivantes.get("b.png")).toBe("7-7");
});

test("REQ281_AC4_fichier_supprime_signale_une_fois_et_version_inconnue_gardee", () => {
  const connues = new Map([["a.png", "1-10"], ["b.png", "2-2"]]);
  const d = deciderReferences(connues, { "a.png": null }, ["a.png", "b.png"]);
  expect(d.supprimes).toEqual(["a.png"]);
  expect(d.relire).toEqual([]);
  expect(d.suivantes.get("b.png")).toBe("2-2");
  expect(deciderReferences(d.suivantes, { "a.png": null }, ["a.png"]).supprimes).toEqual([]);
});

test("REQ281_AC4_fichier_plus_cite_oublie", () => {
  const d = deciderReferences(new Map([["a.png", "1-10"]]), { "a.png": "2-10" }, []);
  expect(d.suivantes.size).toBe(0);
  expect(d.relire).toEqual([]);
});
