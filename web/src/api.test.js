import { expect, test } from "vitest";
import { adresseApercu } from "./api.js";

test("REQ294_AC1_l_adresse_d_apercu_d_un_fichier_de_worktree_garde_sa_remontee", () => {
  expect(adresseApercu("j", "img/logo.png")).toBe("/apercu/j/img/logo.png");
  expect(adresseApercu("j", "../essai/img/logo.png")).toBe("/apercu/j/..%2Fessai/img/logo.png");
  expect(adresseApercu("j", "../../a b/é#.png")).toBe("/apercu/j/..%2F..%2Fa%20b/%C3%A9%23.png");
  // Le navigateur ne doit plus rien effacer de l'adresse.
  expect(new URL(adresseApercu("j", "../essai/a.png"), "https://h").pathname).toBe("/apercu/j/..%2Fessai/a.png");
});
