import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { surveiller } from "./connexion.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function lancer(reponses) {
  const etats = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url, { signal }) => {
      const r = reponses.shift();
      if (r === "silence") return new Promise((_ok, ko) => signal.addEventListener("abort", () => ko(new Error("délai"))));
      if (r === "echec") return Promise.reject(new Error("réseau"));
      return Promise.resolve({ status: r });
    }),
  );
  const arreter = surveiller({ surEtat: (e) => etats.push(e) });
  return { etats, arreter };
}

test("REQ015_AC1_une_session_valide_donne_connecte_et_un_changement_seulement_est_publie", async () => {
  const { etats, arreter } = lancer([204, 204, "echec", "echec", 204]);
  await vi.advanceTimersByTimeAsync(1500 * 4 + 10);
  expect(etats).toEqual(["connecte", "coupe", "connecte"]);
  arreter();
});

test("REQ015_AC1_pas_de_reponse_en_2_s_est_une_coupure_detectee_en_moins_de_5_s", async () => {
  const { etats, arreter } = lancer(["silence"]);
  await vi.advanceTimersByTimeAsync(2010);
  expect(etats).toEqual(["coupe"]);
  arreter();
});

test("REQ005_AC7_un_401_donne_session_expiree_et_l_interrogation_s_arrete", async () => {
  const { etats } = lancer([204, 401, 204]);
  await vi.advanceTimersByTimeAsync(10000);
  expect(etats).toEqual(["connecte", "expiree"]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("REQ015_arreter_stoppe_l_interrogation", async () => {
  const { arreter } = lancer([204, 204, 204]);
  await vi.advanceTimersByTimeAsync(10);
  arreter();
  await vi.advanceTimersByTimeAsync(10000);
  expect(fetch).toHaveBeenCalledTimes(1);
});

/** Sondes qui réussissent avec ces empreintes de page (`null` : en-tête absent) ; rend le compte des signalements. */
async function sonderPages(empreintes, pageServie) {
  const restantes = [...empreintes];
  vi.stubGlobal("fetch", vi.fn(async () => {
    const page = restantes.shift();
    return { status: 204, headers: new Headers(page ? { "x-yaide-page": page } : {}) };
  }));
  const surAutrePage = vi.fn();
  const arreter = surveiller({ surEtat: () => {}, pageServie, surAutrePage });
  await vi.advanceTimersByTimeAsync(1500 * (empreintes.length - 1) + 10);
  arreter();
  return surAutrePage.mock.calls.length;
}

test("REQ297_AC1_AC2_une_autre_empreinte_est_signalee_a_chaque_sonde_la_meme_ou_aucune_jamais", async () => {
  expect(await sonderPages(["a", "b", "b", "a"], { empreinte: "a" })).toBe(2);
  expect(await sonderPages(["a", "a", null], { empreinte: "a" })).toBe(0);
});

test("REQ297_AC5_sans_empreinte_au_demarrage_la_premiere_recue_reste_la_reference_d_une_surveillance_a_l_autre", async () => {
  const pageServie = {};
  expect(await sonderPages([null, "a", "a"], pageServie)).toBe(0);
  expect(await sonderPages(["b"], pageServie)).toBe(1);
});
