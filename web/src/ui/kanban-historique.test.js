import { expect, test } from "vitest";
import { historiqueKanban } from "./kanban-historique.js";

test("REQ296_AC6_cent_pas_au_plus_le_premier_de_101_reste_et_rien_a_rendre_est_undefined", () => {
  const h = historiqueKanban();
  expect(h.annuler("t")).toBeUndefined();
  expect(h.retablir("t")).toBeUndefined();
  for (let i = 0; i < 101; i++) h.noter(`t${i}`);
  let courant = "t101";
  let defaits = 0;
  for (let t = h.annuler(courant); t !== undefined; t = h.annuler(courant)) {
    courant = t;
    defaits++;
  }
  expect(defaits).toBe(100);
  expect(courant).toBe("t1");
  expect(h.retablir(courant)).toBe("t2");
});

test("REQ296_AC5_un_nouveau_pas_vide_ce_qui_etait_a_retablir_et_vider_oublie_tout", () => {
  const h = historiqueKanban();
  h.noter("a");
  expect(h.annuler("b")).toBe("a");
  h.noter("a");
  expect(h.retablir("c")).toBeUndefined();
  h.vider();
  expect(h.annuler("c")).toBeUndefined();
});
