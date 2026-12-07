import { afterEach, expect, test, vi } from "vitest";
import { analyser, charger, lire, serialiser } from "./reglages-interface.js";

afterEach(() => vi.unstubAllGlobals());

const TOUT = { recherche: true, git: true, shells: true, agents: true, claude: true };

test("REQ069_AC8_analyser_refuse_json_casse_vide_non_objet_cle_inconnue_valeur_non_booleenne", () => {
  const mauvais = [
    "{",
    "",
    "[]",
    "null",
    '"x"',
    "3",
    '{"gti":{}}',
    '{"replis":[]}',
    '{"replis":null}',
    '{"fonctions":true}',
    '{"replis":{"menu":true}}',
    '{"fonctions":{"gti":false}}',
    '{"replis":{"panneau":"oui"}}',
    '{"replis":{"panneau":1}}',
    '{"fonctions":{"git":null}}',
    '{"replis":{"panneau":true},"autre":1}',
  ];
  for (const texte of mauvais) expect(analyser(texte), texte).toEqual({ illisible: true });
});

test("REQ069_analyser_garde_les_cles_presentes", () => {
  expect(analyser("{}")).toEqual({ replis: {}, fonctions: TOUT });
  expect(analyser('{"replis":{"panneau":false,"shells":true},"fonctions":{"git":false}}')).toEqual({
    replis: { panneau: false, shells: true },
    fonctions: { ...TOUT, git: false },
  });
});

test("REQ069_AC1_charger_sans_fichier_reglages_vides_sans_ecriture", async () => {
  const vide = { replis: {}, fonctions: TOUT };
  for (const reponse of [
    { ok: false, status: 404, json: async () => ({ cause: "introuvable", message: "absent" }) },
    { ok: false, status: 500, json: async () => ({ cause: "erreur", message: "x" }) },
    null,
  ]) {
    const fetch = vi.fn(async () => {
      if (!reponse) throw new TypeError("coupure");
      return reponse;
    });
    vi.stubGlobal("fetch", fetch);
    expect(await charger()).toEqual(vide);
    for (const [, opts] of fetch.mock.calls) expect(opts?.method ?? "GET").toBe("GET");
  }
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, text: async () => '{"replis":{"agent":false}}', headers: { get: () => "v1" } })));
  expect(await charger()).toEqual({ replis: { agent: false }, fonctions: TOUT });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, text: async () => "", headers: { get: () => "v1" } })));
  expect(await charger()).toEqual({ illisible: true });
});

test("REQ071_AC3_AC4_serialiser_fichier_minimal_indente", () => {
  expect(serialiser({ replis: {}, fonctions: TOUT })).toBe("{}\n");
  expect(serialiser({ replis: { panneau: true }, fonctions: { ...TOUT, shells: false } })).toBe(
    '{\n  "replis": {\n    "panneau": true\n  },\n  "fonctions": {\n    "shells": false\n  }\n}\n',
  );
  expect(serialiser({ replis: { agent: false, shells: true }, fonctions: TOUT })).toBe('{\n  "replis": {\n    "agent": false,\n    "shells": true\n  }\n}\n');
  expect(serialiser({ replis: {}, fonctions: { ...TOUT, git: false } })).toBe('{\n  "fonctions": {\n    "git": false\n  }\n}\n');
});

test("REQ071_AC19_serialiser_couleur_apres_fonctions_absente_si_vide", () => {
  expect(serialiser({ replis: {}, fonctions: { ...TOUT, shells: false }, couleur: "#2E7D32" })).toBe(
    '{\n  "fonctions": {\n    "shells": false\n  },\n  "couleur": "#2e7d32"\n}\n',
  );
  expect(serialiser({ replis: {}, fonctions: TOUT, couleur: "" })).toBe("{}\n");
});

test("REQ071_lire_distingue_absent_illisible_coupure_et_autre_erreur", async () => {
  const repondre = (reponse) =>
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (!reponse) throw new TypeError("coupure");
      return reponse;
    }));
  repondre({ ok: false, status: 404, json: async () => ({ cause: "introuvable", message: "absent" }) });
  expect(await lire()).toEqual({ replis: {}, fonctions: TOUT });
  repondre(null);
  expect(await lire()).toEqual({ coupure: true });
  repondre({ ok: false, status: 500, json: async () => ({ cause: "erreur", message: "Disque plein." }) });
  expect(await lire()).toEqual({ raison: "Disque plein" });
  repondre({ ok: true, status: 200, text: async () => "{", headers: { get: () => "v1" } });
  expect(await lire()).toEqual({ illisible: true });
  repondre({ ok: true, status: 200, text: async () => '{"fonctions":{"git":false}}', headers: { get: () => "v1" } });
  expect(await lire()).toEqual({ replis: {}, fonctions: { ...TOUT, git: false } });
});

const reponseFichier = (texte) => vi.fn(async () => ({ ok: true, status: 200, text: async () => texte, headers: { get: () => "v1" } }));
const MOT = ".yaide/interface.json : couleur ignorée, format attendu #rrggbb.";

test("REQ250_AC4_analyser_couleur_en_minuscules_avec_replis", () => {
  const attendu = { replis: { panneau: true }, fonctions: TOUT, couleur: "#2e7d32" };
  expect(analyser('{ "couleur": "#2e7d32", "replis": { "panneau": true } }')).toEqual(attendu);
  expect(analyser('{ "couleur": "#2E7D32", "replis": { "panneau": true } }')).toEqual(attendu);
});

test("REQ250_AC5_analyser_couleur_invalide_ignoree_seule", () => {
  for (const c of ['"vert"', '"#2e7d3"', '"#ggghhh"', "12", "null", '"#2e7d32 "']) {
    const r = analyser(`{ "couleur": ${c}, "fonctions": { "git": false } }`);
    expect(r, c).toEqual({ replis: {}, fonctions: { ...TOUT, git: false }, couleurInvalide: true });
    expect(r.couleur).toBeUndefined();
  }
});

test("REQ250_AC5_AC10_charger_journalise_une_fois_par_chargement_sans_toast", async () => {
  vi.resetModules();
  const { charger: chargerNeuf, lire: lireNeuf } = await import("./reglages-interface.js");
  const journal = await import("./journal.js");
  journal.reinitialiser();
  vi.stubGlobal("fetch", reponseFichier('{"couleur":"vert","fonctions":{"git":false}}'));
  const r = await chargerNeuf();
  expect(r).toEqual({ replis: {}, fonctions: { ...TOUT, git: false }, couleurInvalide: true });
  expect(await lireNeuf()).toEqual(r);
  expect(await lireNeuf()).toEqual(r);
  const lignes = journal.lignes().filter((l) => l.message === MOT);
  expect(lignes).toHaveLength(1);
  expect(lignes[0].severite).toBe("avertissement");
  expect(document.querySelector('[role="status"], [role="alert"]')).toBeNull();
});

test("REQ250_AC5_charger_couleur_valide_ne_journalise_rien", async () => {
  vi.resetModules();
  const { charger: chargerNeuf } = await import("./reglages-interface.js");
  const journal = await import("./journal.js");
  journal.reinitialiser();
  vi.stubGlobal("fetch", reponseFichier('{"couleur":"#2E7D32"}'));
  expect((await chargerNeuf()).couleur).toBe("#2e7d32");
  expect(journal.lignes()).toEqual([]);
});

test("REQ069_AC12_analyser_mcpYaide_booleen_lisible_sinon_illisible", () => {
  expect(analyser('{ "mcpYaide": true }')).toEqual({ replis: {}, fonctions: TOUT, mcpYaide: true });
  expect(analyser('{ "mcpYaide": false }')).toEqual({ replis: {}, fonctions: TOUT, mcpYaide: false });
  expect(analyser('{ "mcpYaide": "oui" }')).toEqual({ illisible: true });
});

test("REQ069_AC12_charger_mcpYaide_sans_avertissement_ni_ecriture", async () => {
  vi.stubGlobal("fetch", reponseFichier('{ "mcpYaide": true }'));
  const r = await charger();
  expect(r).toEqual({ replis: {}, fonctions: TOUT, mcpYaide: true });
  expect(fetch.mock.calls.every(([, o]) => (o?.method ?? "GET") === "GET")).toBe(true);
});

test("REQ071_AC22_serialiser_mcpYaide_apres_couleur_absent_si_faux", () => {
  expect(serialiser({ replis: {}, fonctions: TOUT, mcpYaide: true })).toBe('{\n  "mcpYaide": true\n}\n');
  expect(serialiser({ replis: {}, fonctions: TOUT, mcpYaide: false })).toBe("{}\n");
  expect(serialiser({ replis: {}, fonctions: TOUT, couleur: "#2E7D32", mcpYaide: true })).toBe('{\n  "couleur": "#2e7d32",\n  "mcpYaide": true\n}\n');
});
