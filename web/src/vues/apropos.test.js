import { expect, test, vi } from "vitest";
import { simulerServeur, attendre, monter, barreTitre, avecHorloge, jsonOk } from "./principale.aides.js";

vi.mock("../couleurs-markdown.js", async (orig) => ({ ...(await orig()), charger: vi.fn(async () => ({ illisible: false })), lire: vi.fn(async () => ({ sombre: {}, clair: {} })) }));
vi.mock("../stockage.js", () => ({ lire: vi.fn(async () => undefined), ecrire: vi.fn(async () => undefined) }));

const PHRASE = "Yaide est l'IDE de l'ère des agents : specs, agents, workflows et code réunis dans un même espace de travail. Un seul binaire Rust, lancé sur votre projet sous Linux ou WSL, et tout s'ouvre dans votre navigateur.";
const EVOLUTIONS = { liste: [], installee: "v0.9.1" };
const dialogue = () => document.querySelector("dialog[open]");
const ouvrirParClic = (options) => {
  const m = monter({ evolutions: EVOLUTIONS, ...options });
  const b = barreTitre(m.vue, "À propos de Yaide");
  b.click();
  return { ...m, b };
};

test("REQ251_AC2_clic_ouvre_le_dialogue_avec_nom_version_phrase_et_chemin_sans_requete", async () => {
  simulerServeur();
  const { vue } = monter({ evolutions: EVOLUTIONS });
  const b = barreTitre(vue, "À propos de Yaide");
  await attendre();
  const avant = vi.mocked(fetch).mock.calls.length;
  b.click();
  await attendre();
  const requetes = vi.mocked(fetch).mock.calls.length - avant;
  const d = dialogue();
  expect(d.querySelector("h2").textContent).toBe("À propos de Yaide");
  expect(d.querySelector(".ya-apropos-nom").textContent).toBe("yaide");
  expect(d.querySelector(".ya-apropos-version").textContent).toBe("v0.9.1");
  expect(d.querySelector(".ya-apropos-phrase").textContent).toBe(PHRASE);
  expect(d.querySelector(".ya-apropos-chemin").textContent).toBe("/home/x/projet");
  expect(requetes).toBe(0);
  expect(b.hasAttribute("title")).toBe(false);
});

test("REQ251_AC2_Entree_et_Espace_le_bouton_est_un_bouton_natif", () => {
  const { vue } = monter({ evolutions: EVOLUTIONS });
  const b = barreTitre(vue, "À propos de Yaide");
  // Un <button> natif : Entrée et Espace y déclenchent un clic (comportement du navigateur, vérifié en e2e pour Entrée).
  expect([b.tagName, b.type]).toEqual(["BUTTON", "button"]);
});

test("REQ251_AC2_s_ouvre_pendant_une_coupure_sans_requete", () =>
  avecHorloge(async () => {
    let coupe = false;
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const u = String(url);
      if (u === "/api/session") {
        if (coupe) throw new Error("coupé");
        return { status: 204 };
      }
      if (u.startsWith("/api/git/etat")) return jsonOk({ branche: "main", detachee: false, branches: ["main"], changements: [] });
      return { ok: false, status: 500, text: async () => "", json: async () => ({ message: "" }) };
    }));
    const { vue } = monter({ evolutions: EVOLUTIONS });
    await vi.advanceTimersByTimeAsync(10);
    coupe = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(vue.querySelector("[data-connexion]").dataset.connexion).toBe("deconnecte");
    const avant = vi.mocked(fetch).mock.calls.length;
    barreTitre(vue, "À propos de Yaide").click();
    expect(dialogue().querySelector(".ya-apropos-version").textContent).toBe("v0.9.1");
    expect(vi.mocked(fetch).mock.calls.length).toBe(avant);
  }));

test("REQ251_AC3_symbole_du_dialogue_a_la_couleur_des_reglages", () => {
  simulerServeur();
  ouvrirParClic({ couleur: "#2e7d32" });
  const svg = dialogue().querySelector("svg");
  expect(svg.getAttribute("width")).toBe("48");
  expect(svg.querySelector("rect").getAttribute("fill")).toBe("#2e7d32");
  expect(svg.querySelector("path").getAttribute("stroke")).toBe("#ffffff");
  expect(svg.querySelector("circle").getAttribute("fill")).toBe("#ffffff");
});

test("REQ251_AC4_Fermer_Echap_et_voile_ferment_et_rendent_le_focus_au_bouton", () => {
  simulerServeur();
  const fermetures = {
    Fermer: (d) => [...d.querySelectorAll("button")].find((x) => x.textContent === "Fermer").click(),
    Echap: (d) => d.dispatchEvent(new Event("cancel", { cancelable: true })),
    voile: (d) => d.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: -5, clientY: -5 })),
  };
  for (const [nom, fermer] of Object.entries(fermetures)) {
    const { b, vue } = ouvrirParClic();
    const d = dialogue();
    expect(d.getAttribute("aria-modal"), nom).toBe("true");
    expect(d.getAttribute("role") ?? "dialog", nom).toBe("dialog");
    expect(b.getAttribute("aria-haspopup")).toBe("dialog");
    fermer(d);
    expect(dialogue(), nom).toBeNull();
    expect(document.activeElement, nom).toBe(b);
    vue.remove();
  }
});

test("REQ251_AC7_data_ouvert_tant_que_le_dialogue_est_ouvert_retire_a_la_fermeture", () => {
  simulerServeur();
  const { b } = ouvrirParClic();
  expect(b.hasAttribute("data-ouvert")).toBe(true);
  [...dialogue().querySelectorAll("button")].find((x) => x.textContent === "Fermer").click();
  expect(b.hasAttribute("data-ouvert")).toBe(false);
  expect(b.classList.contains("ya-focus-garde")).toBe(true);
});
