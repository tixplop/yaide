import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { bouton } from "../ui/bouton.js";
import { vueGuide } from "./guide.js";

const PNG = "data:image/png;base64,AAAA";
const GUIDE = {
  chapitres: [
    "# Démarrer et se connecter\n\nTexte un.\n\n![L'écran de connexion.](images/connexion.png)\n",
    "# L'écran de Yaide\n\nTexte deux.\n",
    "# Les kanbans\n\nTexte trois.\n",
  ],
  images: { "images/connexion.png": PNG },
};
const TEXTE_COUPURE = "Connexion perdue. Réessayez au retour.";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  document.body.replaceChildren();
});

const touche = (el, key, extra = {}) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
const options = (d) => [...d.querySelectorAll('[role="option"]')];

function monter({ coupe = false, charger = vi.fn(async () => GUIDE) } = {}) {
  const declencheur = bouton({ icone: "circle-help", nomAccessible: "Guide utilisateur", ouvreDialogue: true });
  document.body.append(declencheur.enveloppe);
  const dire = vi.fn();
  const etat = { coupe };
  const guide = vueGuide({ declencheur, dire, coupe: () => etat.coupe, charger });
  declencheur.addEventListener("click", () => guide.ouvrir());
  declencheur.focus();
  return { declencheur, dire, etat, guide, charger, dlg: () => document.querySelector("dialog.ya-guide") };
}
const ouvert = async (m) => {
  m.declencheur.click();
  await vi.waitFor(() => expect(m.dlg()?.open).toBe(true));
  return m.dlg();
};

test("REQ217_AC6_coupure_guide_jamais_ouvert_toast_sans_dialogue_puis_ouvre_pendant_une_coupure_une_fois_charge", async () => {
  const m = monter({ coupe: true });
  m.declencheur.click();
  await Promise.resolve();
  expect(m.dire).toHaveBeenCalledWith({ texte: TEXTE_COUPURE, variante: "alerte" });
  expect(m.charger).not.toHaveBeenCalled();
  expect(m.dlg()).toBeNull();
  expect(m.declencheur.hasAttribute("aria-busy")).toBe(false);
  // Retour de la connexion : il s'ouvre ; puis une nouvelle coupure ne l'empêche plus.
  m.etat.coupe = false;
  const d = await ouvert(m);
  d.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(d.open).toBe(false);
  m.etat.coupe = true;
  m.declencheur.click();
  await vi.waitFor(() => expect(m.dlg().open).toBe(true));
  expect(m.charger).toHaveBeenCalledTimes(1);
  expect(m.dire).toHaveBeenCalledTimes(1);
});

test("REQ217_AC6_echec_du_chargement_toast_sans_dialogue_bouton_libere_et_nouvel_essai_possible", async () => {
  const charger = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(GUIDE);
  const m = monter({ charger });
  m.declencheur.click();
  await vi.waitFor(() => expect(m.dire).toHaveBeenCalledWith({ texte: TEXTE_COUPURE, variante: "alerte" }));
  expect(m.dlg()).toBeNull();
  expect(m.declencheur.hasAttribute("aria-busy")).toBe(false);
  expect(m.declencheur.hasAttribute("aria-disabled")).toBe(false);
  expect(document.activeElement).toBe(m.declencheur);
  await ouvert(m);
  expect(charger).toHaveBeenCalledTimes(2);
});

test("REQ217_AC9_ouverture_liste_Chapitres_focus_selection_et_courant_texte_nomme_par_son_titre", async () => {
  const m = monter();
  const d = await ouvert(m);
  expect(m.declencheur.getAttribute("aria-haspopup")).toBe("dialog");
  expect(d.getAttribute("aria-modal")).toBe("true");
  expect(d.querySelector("h2").textContent).toBe("Guide utilisateur");
  expect(d.getAttribute("aria-labelledby")).toBe(d.querySelector("h2").id);
  const l = d.querySelector('[role="listbox"]');
  expect(l.getAttribute("aria-label")).toBe("Chapitres");
  expect(document.activeElement).toBe(l);
  expect(options(d).map((o) => o.textContent)).toEqual(["Démarrer et se connecter", "L'écran de Yaide", "Les kanbans"]);
  expect(options(d)[0].getAttribute("aria-selected")).toBe("true");
  expect(options(d)[0].getAttribute("aria-current")).toBe("true");
  const texte = d.querySelector("article");
  expect(texte.tabIndex).toBe(0);
  expect(texte.querySelector("h1").textContent).toBe("Démarrer et se connecter");
  expect(texte.getAttribute("aria-labelledby")).toBe(texte.querySelector("h1").id);
  expect(texte.classList.contains("zone-code-apercu")).toBe(true);
  expect(d.querySelectorAll("button")).toHaveLength(1);
  expect(d.querySelector("button").textContent).toBe("Fermer");
});

test("REQ217_AC9_bas_deplace_la_selection_seulement_entree_change_de_chapitre_defile_en_haut_focus_sur_la_liste", async () => {
  const m = monter();
  const d = await ouvert(m);
  const l = d.querySelector('[role="listbox"]');
  const texte = d.querySelector("article");
  texte.scrollTop = 80;
  touche(l, "ArrowDown");
  expect(options(d)[1].getAttribute("aria-selected")).toBe("true");
  expect(options(d)[1].hasAttribute("aria-current")).toBe(false);
  expect(options(d)[0].getAttribute("aria-current")).toBe("true");
  expect(texte.querySelector("h1").textContent).toBe("Démarrer et se connecter");
  expect(texte.scrollTop).toBe(80);
  touche(l, "Enter");
  expect(options(d)[1].getAttribute("aria-current")).toBe("true");
  expect(texte.querySelector("h1").textContent).toBe("L'écran de Yaide");
  expect(texte.textContent).toContain("Texte deux.");
  expect(texte.scrollTop).toBe(0);
  expect(document.activeElement).toBe(l);
});

test("REQ217_AC9_tab_liste_texte_fermer_puis_liste_fermer_ou_voile_rendent_le_focus_au_bouton", async () => {
  const m = monter();
  let d = await ouvert(m);
  const l = d.querySelector('[role="listbox"]');
  const texte = d.querySelector("article");
  const fermer = d.querySelector("button");
  touche(l, "Tab");
  expect(document.activeElement).toBe(texte);
  touche(texte, "Tab");
  expect(document.activeElement).toBe(fermer);
  touche(fermer, "Tab");
  expect(document.activeElement).toBe(l);
  fermer.click();
  expect(d.open).toBe(false);
  expect(document.activeElement).toBe(m.declencheur);
  d = await ouvert(m);
  d.getBoundingClientRect = () => ({ left: 100, right: 200, top: 100, bottom: 200 });
  d.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
  expect(d.open).toBe(false);
  expect(document.activeElement).toBe(m.declencheur);
});

test("REQ217_AC9_le_texte_ne_porte_ni_lien_ni_case_et_l_image_a_son_alt_sans_title_ni_tabindex", async () => {
  const m = monter();
  const d = await ouvert(m);
  const img = d.querySelector("article img");
  expect(img.getAttribute("src")).toBe(PNG);
  expect(img.alt).toBe("L'écran de connexion.");
  expect(img.getAttribute("draggable")).toBe("false");
  expect(img.hasAttribute("title")).toBe(false);
  expect(img.hasAttribute("tabindex")).toBe(false);
  expect(d.querySelector("article a, article input")).toBeNull();
});

test("REQ217_AC10_fond_du_bouton_tant_que_le_dialogue_est_ouvert_aria_busy_pendant_le_chargement_un_seul_dialogue", async () => {
  let fin;
  const charger = vi.fn(() => new Promise((ok) => (fin = ok)));
  const m = monter({ charger });
  m.declencheur.click();
  expect(m.declencheur.getAttribute("aria-busy")).toBe("true");
  expect(m.declencheur.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(m.declencheur);
  m.declencheur.click();
  m.declencheur.click();
  expect(charger).toHaveBeenCalledTimes(1);
  expect(m.dlg()).toBeNull();
  fin(GUIDE);
  const d = await vi.waitFor(() => {
    expect(m.dlg().open).toBe(true);
    return m.dlg();
  });
  expect(document.querySelectorAll("dialog.ya-guide")).toHaveLength(1);
  expect(m.declencheur.hasAttribute("aria-busy")).toBe(false);
  expect(m.declencheur.hasAttribute("aria-disabled")).toBe(false);
  expect(m.declencheur.hasAttribute("data-ouvert")).toBe(true);
  d.querySelector("button").click();
  expect(m.declencheur.hasAttribute("data-ouvert")).toBe(false);
});

test("REQ217_AC10_rouvert_sur_le_meme_chapitre_au_meme_defilement_et_une_page_rechargee_revient_au_premier", async () => {
  const m = monter();
  let d = await ouvert(m);
  const l = d.querySelector('[role="listbox"]');
  touche(l, "End");
  touche(l, "Enter");
  const texte = d.querySelector("article");
  texte.scrollTop = 120;
  d.dispatchEvent(new Event("cancel", { cancelable: true }));
  texte.scrollTop = 0; // le navigateur perd le défilement d'un élément caché
  await ouvert(m);
  expect(texte.querySelector("h1").textContent).toBe("Les kanbans");
  expect(options(d)[2].getAttribute("aria-current")).toBe("true");
  expect(texte.scrollTop).toBe(120);
  expect(m.charger).toHaveBeenCalledTimes(1);
  // Page rechargée : une nouvelle vue repart du chapitre 1, en haut.
  document.body.replaceChildren();
  const n = monter();
  d = await ouvert(n);
  expect(d.querySelector("article h1").textContent).toBe("Démarrer et se connecter");
  expect(d.querySelector("article").scrollTop).toBe(0);
});

test("REQ217_AC5_ouvrir_et_choisir_un_chapitre_ne_font_aucune_requete_et_les_images_sont_des_data_url", async () => {
  const fetchEspion = vi.fn();
  vi.stubGlobal("fetch", fetchEspion);
  const xhr = vi.spyOn(XMLHttpRequest.prototype, "open");
  try {
    const m = monter();
    const d = await ouvert(m);
    touche(d.querySelector('[role="listbox"]'), "ArrowDown");
    touche(d.querySelector('[role="listbox"]'), "Enter");
    expect(fetchEspion).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(document.querySelector("script[src]")).toBeNull();
    touche(d.querySelector('[role="listbox"]'), "Home");
    touche(d.querySelector('[role="listbox"]'), "Enter");
    expect(d.querySelector("article img").src).toMatch(/^data:image\/png;base64,/);
  } finally {
    vi.unstubAllGlobals();
    xhr.mockRestore();
  }
});

test("REQ217_AC5_le_vrai_chargeur_ajoute_une_seule_balise_guide_js_et_se_remet_a_zero_apres_une_erreur", async () => {
  vi.resetModules();
  document.head.innerHTML = "";
  delete window.yaideGuide;
  const { chargerGuide } = await import("./guide.js");
  const balises = () => document.querySelectorAll('script[src="/guide.js"]');
  const a = chargerGuide();
  expect(chargerGuide()).toBe(a);
  expect(balises()).toHaveLength(1);
  balises()[0].onerror();
  await expect(a).rejects.toThrow();
  expect(balises()).toHaveLength(0);
  const b = chargerGuide();
  expect(balises()).toHaveLength(1);
  window.yaideGuide = GUIDE;
  balises()[0].onload();
  expect(await b).toBe(GUIDE);
  await expect(chargerGuide()).resolves.toBe(GUIDE);
  expect(balises()).toHaveLength(1);
  delete window.yaideGuide;
});
