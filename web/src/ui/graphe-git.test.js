import { expect, test } from "vitest";
import { dessinerVoie, voies } from "./graphe-git.js";

test("REQ275_AC2_la_fusion_est_reliee_a_ses_deux_parents", () => {
  // M fusionne A (voie 0) et B (voie 1) ; les deux ont R pour parent.
  const v = voies([
    { id: "M", parents: ["A", "B"] },
    { id: "A", parents: ["R"] },
    { id: "B", parents: ["R"] },
    { id: "R", parents: [] },
  ]);
  expect(v[0]).toEqual({ colonne: 0, entrants: [], traversantes: [], sortants: [0, 1] });
  expect(v[1]).toEqual({ colonne: 0, entrants: [0], traversantes: [1], sortants: [0] });
  expect(v[2]).toEqual({ colonne: 1, entrants: [1], traversantes: [0], sortants: [0] });
  expect(v[3]).toEqual({ colonne: 0, entrants: [0], traversantes: [], sortants: [] });
});

test("REQ275_AC2_historique_lineaire_une_seule_voie_et_depart_de_branche", () => {
  const v = voies([
    { id: "E", parents: ["B"] },
    { id: "C", parents: ["B"] },
    { id: "B", parents: ["A"] },
    { id: "A", parents: [] },
  ]);
  expect(v.map((l) => l.colonne)).toEqual([0, 1, 0, 0]);
  expect(v[1].sortants).toEqual([0]);
  expect(v[2].entrants).toEqual([0]);
  expect(v[0].sortants).toEqual([0]);
  expect(voies([])).toEqual([]);
});

test("REQ275_AC2_dessin_d_une_ligne_aria_hidden_96_px_et_huit_voies_au_plus", () => {
  const svg = dessinerVoie({ colonne: 1, entrants: [], traversantes: [0], sortants: [1, 2] });
  expect(svg.getAttribute("aria-hidden")).toBe("true");
  expect(svg.getAttribute("width")).toBe("96");
  expect(svg.querySelectorAll("path")).toHaveLength(3);
  expect(svg.querySelector("circle").getAttribute("cx")).toBe("18");
  expect(svg.querySelector("circle").getAttribute("r")).toBe("3.5");
  // Courbe vers une autre voie, trait droit sur la même.
  const d = [...svg.querySelectorAll("path")].map((p) => p.getAttribute("d"));
  expect(d[0]).toBe("M6 0V22");
  expect(d[1]).toBe("M18 11V22");
  expect(d[2]).toMatch(/^M18 11C/);
  const loin = dessinerVoie({ colonne: 12, entrants: [], traversantes: [], sortants: [] });
  expect(loin.querySelector("circle").getAttribute("cx")).toBe("90");
  const head = dessinerVoie({ colonne: 0, entrants: [0], traversantes: [], sortants: [0] }, { head: true });
  expect(head.querySelector("circle").getAttribute("r")).toBe("4");
  expect([...head.querySelectorAll("path")].map((p) => p.getAttribute("d"))).toEqual(["M6 0V7", "M6 15V22"]);
});
