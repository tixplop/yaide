import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { runScopeHandlers } from "@codemirror/view";
import { abonner, afficher, ariaKeyshortcuts, charger, correspond, depuisEvenement, keymap, regler, retablir, toucheDe, verifier } from "./raccourcis.js";

let disque; // contenu de raccourcis.json côté « serveur »
let ecritures;

const fauxServeur = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, opts = {}) => {
      if (opts.method === "PUT") {
        disque = JSON.parse(opts.body);
        ecritures.push(disque);
      }
      return new Response(JSON.stringify(disque), { status: 200 });
    }),
  );

beforeEach(() => {
  disque = {};
  ecritures = [];
  fauxServeur();
});
afterEach(async () => {
  disque = {};
  fauxServeur();
  await charger();
  vi.unstubAllGlobals();
});

const touche = (key, extra = {}) => ({ key, code: "", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...extra });
const mac = () => vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel" });

test("REQ235_AC5 retablir et regler à la valeur par défaut retirent l'entrée de l'objet envoyé", async () => {
  await regler("renommer", "Ctrl-Shift-r");
  expect(ecritures.at(-1)).toEqual({ renommer: "Ctrl-Shift-r" });
  expect(toucheDe("renommer")).toBe("Ctrl-Shift-r");
  await retablir("renommer");
  expect(ecritures.at(-1)).toEqual({});
  expect(toucheDe("renommer")).toBe("F2");
  await regler("renommer", "Ctrl-Shift-r");
  await regler("renommer", "F2");
  expect(ecritures.at(-1)).toEqual({});
  // « Aucun » : écrit null ; revient au défaut null d'« Aller au type » : rien d'écrit.
  await regler("gras", null);
  expect(ecritures.at(-1)).toEqual({ gras: null });
  expect(toucheDe("gras")).toBeNull();
  await regler("type", null);
  expect(ecritures.at(-1)).toEqual({ gras: null });
});

test("REQ234_AC7 regler prend la touche à l'autre commande, retablir la lui reprend", async () => {
  expect((await regler("formater-document", "F2")).perdus).toEqual(["renommer"]);
  expect(ecritures.at(-1)).toEqual({ "formater-document": "F2", renommer: null });
  const r = await retablir("renommer");
  expect(r.perdus).toEqual(["formater-document"]);
  expect(toucheDe("renommer")).toBe("F2");
  expect(toucheDe("formater-document")).toBeNull();
});

test("REQ235_AC5 une coupure laisse l'ancien raccourci", async () => {
  await regler("renommer", "Ctrl-Shift-r");
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("réseau"))));
  expect(await regler("renommer", "Ctrl-Shift-x")).toEqual({ coupure: true });
  expect(toucheDe("renommer")).toBe("Ctrl-Shift-r");
});

test("REQ235_AC4 charger relit le fichier changé par ailleurs et prévient les abonnés ; l'écouteur du focus est prouvé dans main.test.js", async () => {
  const vu = vi.fn();
  const fin = abonner(vu);
  disque = { renommer: "Ctrl-Shift-r" };
  expect(await charger()).toBe(true);
  expect(toucheDe("renommer")).toBe("Ctrl-Shift-r");
  expect(vu).toHaveBeenCalledTimes(1);
  fin();
});

test("REQ235_AC2_AC3 keymap : la nouvelle touche lance la commande dans tous les éditeurs ouverts, l'ancienne plus", async () => {
  const appels = [];
  const ext = () => keymap({ renommer: () => (appels.push("renommer"), true) });
  const vues = [0, 1].map(() => new EditorView({ state: EditorState.create({ doc: "x", extensions: ext() }), parent: document.body }));
  const frappe = (vue, key, extra) => runScopeHandlers(vue, new KeyboardEvent("keydown", { key, ...extra }), "editor");
  expect(frappe(vues[0], "F2")).toBe(true);
  await regler("renommer", "Ctrl-Shift-r");
  appels.length = 0;
  for (const v of vues) {
    expect(frappe(v, "F2")).toBe(false);
    expect(frappe(v, "R", { ctrlKey: true, shiftKey: true, keyCode: 82 })).toBe(true);
  }
  expect(appels).toEqual(["renommer", "renommer"]);
  vues.forEach((v) => v.destroy());
  await regler("renommer", "Ctrl-x"); // un éditeur détruit n'est plus reconfiguré
});

test("REQ234_AC5 verifier : Ctrl+P et Alt+F10 refusés, a seul refusé, F5 accepté", () => {
  expect(verifier("renommer", "Ctrl-p")).toMatchObject({ etat: "refus", accepte: false, message: "Ctrl+P est déjà pris par Yaide et ne se change pas." });
  expect(verifier("renommer", "Alt-F10").accepte).toBe(false);
  expect(verifier("renommer", "a")).toMatchObject({ etat: "refus", accepte: false, message: "Ajoutez Ctrl, Alt ou une touche F1 à F12." });
  expect(verifier("renommer", "F5")).toMatchObject({ etat: "neutre", accepte: true });
});

test("REQ234_AC4 verifier : Ctrl+S est en conflit avec Enregistrer", () => {
  expect(verifier("renommer", "Ctrl-s")).toMatchObject({ etat: "conflit", accepte: true, autre: "enregistrer", message: "Ctrl+S est déjà le raccourci de « Enregistrer ». Entrée le lui prend." });
  expect(verifier("enregistrer", "Ctrl-s").etat).toBe("neutre");
});

test("REQ234_AC6 verifier : Ctrl+W réservé par le navigateur, Cmd+Q sur macOS", () => {
  expect(verifier("renommer", "Ctrl-w")).toMatchObject({ etat: "conflit", accepte: true, message: "Le navigateur garde Ctrl+W dans un onglet ordinaire : il n'arrive à Yaide que dans une fenêtre d'application." });
  expect(verifier("renommer", "Meta-q").etat).toBe("neutre");
  mac();
  expect(verifier("renommer", "Meta-q")).toMatchObject({ etat: "conflit", message: expect.stringContaining("Cmd+Q") });
});

test("REQ234_AC12 afficher et ariaKeyshortcuts", async () => {
  expect(afficher("Ctrl-Shift-r")).toBe("Ctrl+Maj+R");
  expect(afficher("Shift-Alt-f")).toBe("Maj+Alt+F");
  expect(afficher("Ctrl-.")).toBe("Ctrl+.");
  expect(afficher("Ctrl-Space")).toBe("Ctrl+Espace");
  expect(afficher(null)).toBe("Aucun");
  expect(afficher(toucheDe("enregistrer"))).toBe("Ctrl+S");
  await regler("gras", "Ctrl-Alt-g");
  expect(ariaKeyshortcuts("gras")).toBe("Control+Alt+G");
  await regler("gras", null);
  expect(ariaKeyshortcuts("gras")).toBeNull();
  mac();
  expect(afficher(toucheDe("enregistrer"))).toBe("Cmd+S");
  expect(afficher(toucheDe("actions-code"))).toBe("Ctrl+.");
  expect(afficher(toucheDe("rechercher"))).toBe("Cmd+F");
});

test("depuisEvenement et correspond lisent le caractère tapé, un modificateur seul n'est rien", async () => {
  expect(depuisEvenement(touche("R", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl-Shift-r");
  expect(depuisEvenement(touche("Control", { ctrlKey: true }))).toBeNull();
  expect(correspond(touche("F2"), "renommer")).toBe(true);
  expect(correspond(touche("F2", { ctrlKey: true }), "renommer")).toBe(false);
  expect(correspond(touche("b", { ctrlKey: true }), "gras")).toBe(true);
});

test("REQ235_AC3 chacune des 21 commandes passée à un nouveau raccourci : le nouveau la lance, l'ancien non", async () => {
  const { COMMANDES } = await import("./raccourcis.js");
  expect(COMMANDES).toHaveLength(21);
  const lancees = [];
  const liaisons = Object.fromEntries(COMMANDES.map((c) => [c.id, () => (lancees.push(c.id), true)]));
  const vue = new EditorView({ state: EditorState.create({ doc: "x", extensions: keymap(liaisons) }), parent: document.body });
  const frappe = (key, extra) => runScopeHandlers(vue, new KeyboardEvent("keydown", { key, ...extra }), "editor");
  for (const [i, c] of COMMANDES.entries()) {
    const ancien = toucheDe(c.id);
    const lettre = String.fromCharCode(97 + i);
    const extra = { ctrlKey: true, altKey: true, keyCode: 65 + i };
    await regler(c.id, `Ctrl-Alt-${lettre}`);
    lancees.length = 0;
    expect(frappe(lettre, extra)).toBe(true);
    expect(lancees).toEqual([c.id]);
    expect(correspond({ key: lettre, ...extra, shiftKey: false, metaKey: false }, c.id)).toBe(true);
    if (ancien !== null) expect(correspond({ key: ancien.split("-").pop(), ctrlKey: /Ctrl|Mod/.test(ancien), shiftKey: /Shift/.test(ancien), altKey: /Alt/.test(ancien), metaKey: false }, c.id)).toBe(false);
  }
  vue.destroy();
});
