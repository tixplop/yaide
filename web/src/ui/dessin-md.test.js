import { afterEach, expect, test, vi } from "vitest";
import { dessinerClasseurFichier } from "./dessin-md.js";

afterEach(() => vi.unstubAllGlobals());

test("REQ266_AC5_une_lecture_qui_echoue_leve_au_lieu_de_donner_null_et_une_balise_sans_dessin_donne_null", async () => {
  const lire = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  vi.stubGlobal("fetch", lire);
  await expect(dessinerClasseurFichier("docs/calc.xlsx", "")).rejects.toThrow("Failed to fetch"); // coupure : le dessin déjà connu reste
  vi.stubGlobal("fetch", vi.fn(async () => new Response("erreur", { status: 500 })));
  await expect(dessinerClasseurFichier("docs/calc.xlsx", ":Stats")).rejects.toThrow("Lecture de docs/calc.xlsx impossible (500).");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("illisible", { status: 422 })));
  expect(await dessinerClasseurFichier("docs/casse.xlsx", "")).toBeNull();
  const jamais = vi.fn();
  vi.stubGlobal("fetch", jamais);
  expect(await dessinerClasseurFichier("docs/calc.xlsx", ":Stats:ZZZ")).toBeNull();
  expect(jamais).not.toHaveBeenCalled();
});
