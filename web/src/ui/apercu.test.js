import { test, expect, vi, afterEach } from "vitest";
import { apercu, rendreMarkdown, rendreReponse } from "./apercu.js";
import { resoudreImage } from "../images-md.js";
import { zoneCode } from "./zone-code.js";
import { readFileSync } from "node:fs";
import { ecrireJdiag } from "../jdiag.js";
import { adresseDiagramme } from "./diagramme.js";
import { dessinerWhiteboard } from "./whiteboard-image.js";
import { dessinerFichier } from "./dessin-md.js";

const TEXTE = [
  "[Lire](../README.md) [l. 3](../src/main.rs#L3) [doc](https://exemple.org/a) [Tests](#lancer-les-tests) [absent](#absent)",
  "",
  "[x](javascript:alert(1)) [y][ref]",
  "",
  "## Lancer les tests !",
  "",
  "[Suite](https://exemple.org/b)",
].join("\n");

function creer(surLien = vi.fn()) {
  const el = apercu({ document: "docs/guide.md", surLien });
  document.body.append(el);
  el.maj(TEXTE);
  return { el, surLien };
}
const lien = (el, texte) => [...el.querySelectorAll("a")].find((a) => a.textContent === texte);

test("REQ101_AC15_title_target_rel_href_data-lien_des_sortes", () => {
  const { el } = creer();
  const f = lien(el, "Lire");
  expect(f.getAttribute("title")).toBe("Ouvrir ../README.md dans l'éditeur.");
  expect(f.getAttribute("href")).toBe("../README.md");
  expect(f.getAttribute("data-lien")).toBe("../README.md");
  expect(f.hasAttribute("target")).toBe(false);
  expect(lien(el, "l. 3").getAttribute("title")).toBe("Ouvrir ../src/main.rs à la ligne 3 dans l'éditeur.");
  const w = lien(el, "doc");
  expect(w.getAttribute("title")).toBe("S'ouvre dans un nouvel onglet du navigateur.");
  expect(w.getAttribute("target")).toBe("_blank");
  expect(w.getAttribute("rel")).toBe("noopener noreferrer");
  expect(w.getAttribute("data-lien")).toBe("https://exemple.org/a");
  const a = lien(el, "Tests");
  expect(a.hasAttribute("title")).toBe(false);
  expect(a.getAttribute("href")).toBe("#lancer-les-tests");
  expect(a.getAttribute("data-lien")).toBe("#lancer-les-tests");
});

test("REQ101_AC1_clic_ctrl_maj_milieu_sur_un_fichier_appelle_surLien_une_fois", () => {
  const { el, surLien } = creer();
  const a = lien(el, "Lire");
  const essais = [
    ["click", {}],
    ["click", { ctrlKey: true }],
    ["click", { shiftKey: true }],
    ["auxclick", { button: 1 }],
  ];
  essais.forEach(([type, init], n) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    a.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(surLien).toHaveBeenCalledTimes(n + 1);
    expect(surLien).toHaveBeenLastCalledWith({ adresse: "../README.md", element: a });
  });
});

test("REQ101_AC5_lien_web_laisse_au_navigateur", () => {
  const { el, surLien } = creer();
  for (const type of ["click", "auxclick"]) {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: type === "auxclick" ? 1 : 0 });
    lien(el, "doc").dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  }
  expect(surLien).not.toHaveBeenCalled();
});

test("REQ101_AC4_AC14_ancre_met_le_focus_sur_le_titre", () => {
  const { el, surLien } = creer();
  const h = el.querySelector("h2");
  h.scrollIntoView = vi.fn();
  const a = lien(el, "Tests");
  const e = new MouseEvent("click", { bubbles: true, cancelable: true });
  a.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(h);
  expect(h.textContent).toBe("Lancer les tests !");
  expect(h.getAttribute("tabindex")).toBe("-1");
  expect(h.hasAttribute("id")).toBe(false);
  expect(h.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  expect(surLien).not.toHaveBeenCalled();
  // le tabindex reste, et Tab suivant va (ordre DOM) au premier lien après le titre
  a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(h.getAttribute("tabindex")).toBe("-1");
  const apres = [...el.querySelectorAll("a, h2[tabindex]")];
  expect(apres[apres.indexOf(h) + 1]).toBe(lien(el, "Suite"));
});

test("REQ101_AC4_ancre_absente_ne_bouge_rien", () => {
  const { el, surLien } = creer();
  const a = lien(el, "absent");
  a.focus();
  const e = new MouseEvent("click", { bubbles: true, cancelable: true });
  a.dispatchEvent(e);
  expect(document.activeElement).toBe(a);
  expect(e.defaultPrevented).toBe(true);
  expect(surLien).not.toHaveBeenCalled();
});

test("REQ101_AC1_auxclick_autre_que_le_milieu_est_ignore", () => {
  const { el, surLien } = creer();
  const e = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2 });
  lien(el, "Lire").dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
  expect(surLien).not.toHaveBeenCalled();
});

test("REQ101_AC8_javascript_et_reference_sans_definition_ne_font_pas_de_lien", () => {
  const { el, surLien } = creer();
  expect([...el.querySelectorAll("a")].some((a) => /javascript:/i.test(a.getAttribute("href") ?? ""))).toBe(false);
  expect(lien(el, "y")).toBeUndefined();
  expect(surLien).not.toHaveBeenCalled();
});

test("REQ101_AC1_AC14_zoneCode_branche_l_apercu_et_laisse_le_curseur", () => {
  const surLien = vi.fn();
  const z = zoneCode({ contenu: TEXTE, langage: "markdown", apercu: true, document: "docs/guide.md", surLien });
  document.body.append(z);
  z.vue.dispatch({ selection: { anchor: 5 } });
  const a = lien(z, "Lire");
  a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(surLien).toHaveBeenCalledWith({ adresse: "../README.md", element: a });
  lien(z, "Tests").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(z.querySelector("h2"));
  expect(z.vue.state.selection.main.head).toBe(5);
});

// --- Diagrammes mermaid (REQ-122) ---
const dessinerMock = vi.hoisted(() => vi.fn());
const chargerMock = vi.hoisted(() => vi.fn());
vi.mock("./diagramme.js", async (orig) => ({ ...(await orig()), chargerMermaid: chargerMock }));

const dess = (nom) => ({ svg: `<svg>${nom}</svg>`, largeur: 120, hauteur: 80 });
const texteSvg = (img) => decodeURIComponent(img.src.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
const FLUX = "avant\n\n```mermaid\ngraph TD; A --> B\n```\n\n```rust\nfn main() {}\n```\n\n```mermaid\ngraph LR; C --> D\n```\n";

async function creerDiag(texte = FLUX) {
  vi.useFakeTimers();
  dessinerMock.mockReset().mockImplementation(async (t) => dess(t.split("\n")[0]));
  chargerMock.mockReset().mockResolvedValue({ dessiner: dessinerMock });
  const el = apercu({ document: "a.md" });
  document.body.append(el);
  el.maj(texte);
  return el;
}
const passer = (ms = 150) => vi.advanceTimersByTimeAsync(ms);
afterEach(() => vi.useRealTimers());

test("REQ122_AC1_AC5_AC10_img_a_la_place_du_bloc_dans_l_ordre_bloc_rust_colore", async () => {
  const el = await creerDiag();
  expect(el.querySelectorAll("pre[data-diagramme]").length).toBe(2); // tant que mermaid charge : pre, rien d'autre
  expect(el.textContent).not.toMatch(/Chargement/);
  await passer();
  const imgs = [...el.querySelectorAll(".ya-diagramme img")];
  expect(imgs.length).toBe(2);
  expect(texteSvg(imgs[0])).toContain("graph TD; A --> B");
  expect(texteSvg(imgs[1])).toContain("graph LR; C --> D");
  expect(el.textContent).not.toContain("graph TD");
  expect(el.querySelector("pre code.language-rust")).not.toBeNull();
  expect(el.querySelector("pre span[class]")).not.toBeNull();
  const img = imgs[0];
  expect(img.getAttribute("alt")).toBe("Diagramme");
  expect(img.getAttribute("draggable")).toBe("false");
  expect(img.getAttribute("width")).toBe("120");
  expect(img.getAttribute("height")).toBe("80");
  expect(img.hasAttribute("tabindex")).toBe(false);
  expect(el.querySelectorAll(".ya-diagramme a, .ya-diagramme [tabindex]").length).toBe(0);
});

test("REQ122_AC3_nouveau_dessin_apres_la_frappe_src_au_load_et_taper_ailleurs_ne_redessine_pas", async () => {
  const el = await creerDiag();
  await passer();
  const img = el.querySelector(".ya-diagramme img");
  const avant = img.src;
  dessinerMock.mockClear();
  el.maj(FLUX.replace("avant", "autre"));
  await passer();
  expect(dessinerMock).not.toHaveBeenCalled();
  expect(el.querySelector(".ya-diagramme img")).toBe(img);
  let charge;
  const Vrai = globalThis.Image;
  globalThis.Image = class { set src(v) { charge = this; } };
  el.maj(FLUX.replace("A --> B", "A --> Z"));
  expect(el.querySelector(".ya-diagramme img")).toBe(img); // ancien dessin gardé pendant la frappe
  await passer(99);
  expect(dessinerMock).not.toHaveBeenCalled();
  await passer(2);
  expect(dessinerMock).toHaveBeenCalledTimes(1);
  expect(img.src).toBe(avant); // pas encore chargé
  globalThis.Image = Vrai;
  charge.onload();
  expect(texteSvg(img)).toContain("A --> Z");
});

test("REQ122_AC3_nouveau_dessin_contenant_Suite_pendant_une_coupure_sans_aucune_requete", async () => {
  const el = await creerDiag();
  await passer();
  const img = el.querySelector(".ya-diagramme img");
  const fetchVrai = globalThis.fetch;
  const Vrai = globalThis.Image;
  globalThis.fetch = vi.fn(() => Promise.reject(new TypeError("coupure")));
  globalThis.Image = class { set src(v) { setTimeout(() => this.onload()); } };
  try {
    el.maj(FLUX.replace("A --> B", "S --> A[Suite]"));
    await passer();
    expect(texteSvg(img)).toContain("Suite");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  } finally {
    globalThis.fetch = fetchVrai;
    globalThis.Image = Vrai;
  }
});

test("REQ122_AC4_null_garde_le_dessin_et_bloc_jamais_lu_reste_en_pre", async () => {
  const el = await creerDiag();
  await passer();
  const img = el.querySelector(".ya-diagramme img");
  const avant = img.src;
  const texteAvant = el.textContent;
  dessinerMock.mockClear();
  dessinerMock.mockImplementation(async (t) => (t.includes("A -->\n") ? null : dess(t.split("\n")[0])));
  el.maj(FLUX.replace("A --> B", "A -->"));
  await passer();
  expect(dessinerMock).toHaveBeenCalledWith("graph TD; A -->\n");
  expect(el.querySelector(".ya-diagramme img")).toBe(img);
  expect(img.src).toBe(avant);
  expect(el.querySelector("pre[data-diagramme]")).toBeNull();
  expect(el.textContent).toBe(texteAvant);
  // le texte redevient lisible : le dessin suit de nouveau
  const Vrai = globalThis.Image;
  globalThis.Image = class { set src(v) { setTimeout(() => this.onload()); } };
  try {
    el.maj(FLUX.replace("A --> B", "A --> Q"));
    await passer();
  } finally {
    globalThis.Image = Vrai;
  }
  expect(texteSvg(img)).toContain("A --> Q");
  const el2 = await creerDiag("```mermaid\nn'importe quoi\n```\n");
  dessinerMock.mockImplementation(async () => null);
  await passer();
  expect(el2.querySelector("img")).toBeNull();
  expect(el2.textContent).toBe("n'importe quoi\n\n");
  expect(el2.querySelector("pre").className).toBe("");
  expect(el2.querySelector("code").className).toBe("");
});

test("REQ122_AC4_coupure_avant_le_chargement_pre_puis_dessin_au_retour", async () => {
  const el = await creerDiag("```mermaid\ngraph TD; A --> B\n```\n");
  chargerMock.mockRejectedValueOnce(new Error("coupé"));
  el.maj("```mermaid\ngraph TD; A --> B\n```\n");
  await passer();
  expect(el.querySelector("pre[data-diagramme]")).not.toBeNull();
  await passer(1600);
  expect(el.querySelector(".ya-diagramme img")).not.toBeNull();
});

test("REQ122_AC6_clic_sur_l_img_ne_navigue_pas", async () => {
  const surLien = vi.fn();
  const el = await creerDiag();
  el.remove();
  const el2 = apercu({ document: "a.md", surLien });
  document.body.append(el2);
  el2.maj(FLUX);
  await passer();
  const e = new MouseEvent("click", { bubbles: true, cancelable: true });
  el2.querySelector(".ya-diagramme img").dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
  expect(surLien).not.toHaveBeenCalled();
  expect(el2.querySelectorAll(".ya-diagramme a").length).toBe(0);
});

test("REQ169_AC6_apercu_souligne_u_et_echappe_les_autres_balises", () => {
  const el = apercu({ document: "a.md" });
  document.body.append(el);
  el.maj("un <u>mot</u> et **<u>gras</u>**, `<u>code</u>`, <b>x</b> <script>y</script> <u>seul \\<u>a\\</u> &lt;u&gt;b&lt;/u&gt;");
  const u = [...el.querySelectorAll("u")].map((n) => n.textContent);
  expect(u).toEqual(["mot", "gras"]);
  expect(el.querySelector("b, script")).toBeNull();
  expect(el.textContent).toContain("<b>x</b>");
  expect(el.textContent).toContain("<script>y</script>");
  expect(el.textContent).toContain("<u>seul");
  expect(el.textContent).toContain("<u>a</u> <u>b</u>");
  expect(el.querySelector("code").textContent).toBe("<u>code</u>");
});

const cases = (el) => [...el.querySelectorAll("input[type=checkbox]")];

test("REQ171_AC1_AC8_cases_actives_sans_crochets_et_texte_restant", () => {
  const el = apercu({ document: "a.md" });
  document.body.append(el);
  el.maj("- [ ] à faire\n- [x] fait\n\n1. [ ] num\n\n- [ab] autre\n\n```\n- [ ] code\n```\n");
  const c = cases(el);
  expect(c.length).toBe(2);
  expect(c.map((i) => [i.disabled, i.checked, i.hasAttribute("tabindex")])).toEqual([[false, false, false], [false, true, false]]);
  expect(c.map((i) => i.getAttribute("aria-label"))).toEqual(["à faire", "fait"]);
  const li = [...el.querySelectorAll("li.ya-tache")].map((l) => l.textContent.trim());
  expect(li).toEqual(["à faire", "fait"]);
  expect(el.textContent).toContain("1. [ ] num".replace("1. ", "")); // « [ ] num » reste du texte
  expect(el.textContent).toContain("[ab] autre");
  expect(el.textContent).toContain("- [ ] code");
});

test("REQ171_AC3_AC8_ligne_source_imbriquee_citation_et_nom_sans_sous_liste", () => {
  const surCase = vi.fn();
  const el = apercu({ document: "a.md", surCase });
  document.body.append(el);
  el.maj("- [ ] a\n  - [x] b\n\n> - [ ] c\n");
  const c = cases(el);
  expect(c.map((i) => i.dataset.ligne)).toEqual(["0", "1", "3"]);
  expect(c[0].getAttribute("aria-label")).toBe("a");
  c[2].click();
  expect(surCase).toHaveBeenCalledWith(3);
  c[1].click();
  expect(surCase).toHaveBeenLastCalledWith(1);
});

test("REQ171_AC8_focus_rendu_a_la_case_de_meme_rang_apres_le_rendu", () => {
  const el = apercu({ document: "a.md", surCase: () => el.maj("- [ ] a\n- [x] b\n") });
  document.body.append(el);
  el.maj("- [ ] a\n- [ ] b\n");
  cases(el)[1].click();
  expect(document.activeElement).toBe(cases(el)[1]);
  expect(cases(el)[1].checked).toBe(true);
});

test("REQ044_AC11_tab_seulement_liens_et_cases", () => {
  const el = apercu({ document: "a.md" });
  document.body.append(el);
  el.maj("[l](https://x.org)\n\n- [ ] a\n\n```\ncode\n```\n\n| a |\n|---|\n| b |\n");
  const arrets = [...el.querySelectorAll("a, input, pre, table, [tabindex]")].filter((n) => n.tabIndex >= 0);
  expect(arrets.map((n) => n.tagName)).toEqual(["A", "INPUT"]);
});

// Images `![[nom]]` (REQ-175) : `load` et `error` sont simulés, jsdom ne charge rien.
function imagesSimulees() {
  const creees = [];
  vi.stubGlobal("Image", class {
    constructor() {
      const img = document.createElement("img");
      creees.push(img);
      return img;
    }
  });
  return creees;
}
afterEach(() => vi.unstubAllGlobals());
const adresse = (nom) => (nom === "logo.png" ? "/apercu/j/img/logo.png" : nom === "casse.png" ? "/apercu/j/casse.png" : null);

test("REQ175_AC3_balises_sans_image_gardent_leur_texte", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresse });
  document.body.append(el);
  el.maj("![[absent.png]] ![[notes.md]] ![[logo.png|300]] `![[logo.png]]`\n\n```\n![[logo.png]]\n```");
  expect(el.querySelectorAll("img").length).toBe(0);
  expect(creees.length).toBe(0);
  expect(el.textContent).toContain("![[absent.png]] ![[notes.md]] ![[logo.png|300]]");
  expect(el.querySelector("code").textContent).toBe("![[logo.png]]");
  expect(el.querySelector("pre").textContent).toContain("![[logo.png]]");
  el.remove();
});

test("REQ175_AC12_texte_jusqu_au_load_puis_image_texte_si_error", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresse });
  document.body.append(el);
  el.maj("Voici ![[logo.png]] et ![[casse.png]].");
  expect(creees.length).toBe(2);
  expect(el.querySelector("img")).toBe(null);
  expect(el.textContent.trim()).toBe("Voici ![[logo.png]] et ![[casse.png]].");
  creees[0].dispatchEvent(new Event("load"));
  creees[1].dispatchEvent(new Event("error"));
  const img = el.querySelector("img");
  expect(el.querySelectorAll("img").length).toBe(1);
  expect(img.getAttribute("src")).toBe("/apercu/j/img/logo.png");
  expect(el.textContent.trim()).toBe("Voici  et ![[casse.png]].");
  el.remove();
});

test("REQ175_AC1_meme_image_trois_fois_dans_le_document_s_affiche_trois_fois", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresse });
  // Aperçu pas encore dans la page (zone masquée) : la même image doit quand même être clonée.
  el.maj("![[logo.png]]\n\n![[logo.png]]\n\n![[logo.png]]");
  creees[0].dispatchEvent(new Event("load"));
  expect(el.querySelectorAll("img").length).toBe(3);
  expect(el.querySelectorAll("p")[0].querySelector("img")).not.toBe(null);
});

test("REQ175_AC9_attributs_de_l_image", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresse });
  document.body.append(el);
  el.maj("![[logo.png]]");
  creees[0].dispatchEvent(new Event("load"));
  const img = el.querySelector("img");
  expect(img.className).toBe("ya-image-md");
  expect(img.getAttribute("alt")).toBe("logo.png");
  expect(img.getAttribute("draggable")).toBe("false");
  for (const a of ["title", "tabindex", "width", "height"]) expect(img.hasAttribute(a)).toBe(false);
  el.remove();
});

test("REQ175_AC10_meme_element_sans_nouvelle_requete", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresse });
  document.body.append(el);
  el.maj("![[logo.png]]\n\nun");
  creees[0].dispatchEvent(new Event("load"));
  const img = el.querySelector("img");
  el.maj("![[logo.png]]\n\nun deux");
  expect(el.querySelector("img")).toBe(img);
  expect(el.querySelectorAll("img").length).toBe(1);
  expect(creees.length).toBe(1);
  el.remove();
});

test("REQ175_AC10_meme_img_apres_apercu_masque_puis_reaffiche", () => {
  const creees = imagesSimulees();
  const z = zoneCode({ contenu: "![[logo.png]]", document: "a.md", images: adresse, apercu: true });
  document.body.append(z);
  creees[0].dispatchEvent(new Event("load"));
  const img = z.querySelector(".zone-code-apercu img");
  expect(img).not.toBe(null);
  z.definirApercu(false);
  z.definirApercu(true);
  expect(z.querySelector(".zone-code-apercu img")).toBe(img);
  expect(creees.length).toBe(1);
  z.remove();
});

// Whiteboard `![[plan.jdiag]]` (REQ-179) : l'adresse est celle du dessin que Yaide fait du fichier.
const WB = (...boites) => ecrireJdiag({ version: 1, boxes: boites.map(([id, x, y, text]) => ({ id, x, y, width: 100, height: 60, shape: "rectangle", color: "default", text })), links: [], arrows: [] });
const FICHIERS_WB = { "plan.jdiag": WB(["a", 0, 0, "Début"], ["b", 200, 100, "Fin"]), "vide.jdiag": WB(), "casse.jdiag": "pas du json" };
const adresseWb = (nom) => {
  const d = Object.hasOwn(FICHIERS_WB, nom) ? dessinerWhiteboard(FICHIERS_WB[nom]) : null;
  return d ? adresseDiagramme(d.svg) : null;
};

test("REQ179_AC1_AC12_dessin_a_la_place_de_la_balise_unique_img_sans_marque", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "docs/guide.md", images: adresseWb });
  document.body.append(el);
  el.maj("avant\n\n![[plan.jdiag]]\n\nfin");
  expect(el.textContent).toContain("![[plan.jdiag]]"); // pas chargé : texte
  creees[0].dispatchEvent(new Event("load"));
  const imgs = el.querySelectorAll("img");
  expect(imgs.length).toBe(1);
  expect(imgs[0].className).toBe("ya-image-md");
  expect(imgs[0].getAttribute("alt")).toBe("plan.jdiag");
  expect(imgs[0].getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
  expect(decodeURIComponent(imgs[0].getAttribute("src"))).toContain('width="332"');
  expect(el.textContent).not.toMatch(/!\[\[|\]\]/);
  expect(el.querySelector("a, button, input, [tabindex]")).toBeNull();
  el.remove();
});

test("REQ179_AC3_vide_illisible_absent_barre_et_code_gardent_la_balise", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresseWb });
  document.body.append(el);
  el.maj("![[vide.jdiag]] ![[casse.jdiag]] ![[absent.jdiag]] ![[plan.jdiag|300]] `![[plan.jdiag]]`");
  expect(creees.length).toBe(0);
  expect(el.querySelector("img")).toBeNull();
  expect(el.textContent.trim()).toBe("![[vide.jdiag]] ![[casse.jdiag]] ![[absent.jdiag]] ![[plan.jdiag|300]] ![[plan.jdiag]]");
  el.remove();
});

test("REQ179_AC9_AC11_attributs_meme_img_en_frappant_clic_et_ctrl_clic_sans_effet", () => {
  const creees = imagesSimulees();
  const surLien = vi.fn();
  const el = apercu({ document: "a.md", images: adresseWb, surLien });
  document.body.append(el);
  el.maj("![[plan.jdiag]]\n\nun");
  creees[0].dispatchEvent(new Event("load"));
  const img = el.querySelector("img");
  expect(img.draggable).toBe(false);
  for (const a of ["title", "tabindex"]) expect(img.hasAttribute(a)).toBe(false);
  el.maj("![[plan.jdiag]]\n\nun deux");
  expect(el.querySelector("img")).toBe(img);
  expect(creees.length).toBe(1);
  img.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  img.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
  expect(surLien).not.toHaveBeenCalled();
  expect(el.querySelector("img")).toBe(img);
  el.remove();
});

test("REQ179_AC12_dessin_sans_bordure_ombre_ni_contour_dans_la_feuille", () => {
  const css = readFileSync("web/src/ui/composants.css", "utf8");
  const regle = css.match(/\n\.ya-image-md \{([^}]*)\}/)[1];
  expect(regle).toMatch(/border: 0/);
  expect(regle).not.toMatch(/box-shadow|outline/);
});

test("REQ179_AC10_dessin_pret_plus_tard_la_balise_reste_en_texte_puis_il_la_remplace", () => {
  const creees = imagesSimulees();
  let pret = false;
  const el = apercu({ document: "a.md", images: (nom) => (pret ? adresseWb(nom) : null) });
  document.body.append(el);
  el.maj("![[plan.jdiag]]");
  expect(el.textContent.trim()).toBe("![[plan.jdiag]]");
  expect(el.querySelector("img")).toBeNull();
  pret = true;
  el.majImages();
  creees[0].dispatchEvent(new Event("load"));
  expect(el.querySelector("img")).not.toBeNull();
  expect(el.textContent.trim()).toBe("");
  el.remove();
});

// Kanban `![[suivi.jkbn]]` (REQ-261) : l'adresse est celle du dessin que Yaide fait du fichier.
const KB = (colonnes) => JSON.stringify({ version: 1, columns: colonnes.map((nom, i) => ({ id: `c${i}`, name: nom })), cards: [] });
const FICHIERS_KB = { "suivi.jkbn": KB(["À faire", "Fait"]), "vide.jkbn": KB([]), "casse.jkbn": '{"cards": 3}' };
const adresseKb = (nom) => {
  const d = Object.hasOwn(FICHIERS_KB, nom) ? dessinerFichier(nom, FICHIERS_KB[nom]) : null;
  return d ? adresseDiagramme(d.svg) : null;
};

test("REQ261_AC1_AC3_dessin_a_la_place_de_la_balise_et_texte_exact_sans_dessin", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "docs/guide.md", images: adresseKb });
  document.body.append(el);
  el.maj("avant\n\n![[suivi.jkbn]]\n\nfin");
  creees[0].dispatchEvent(new Event("load"));
  const imgs = el.querySelectorAll("img");
  expect(imgs.length).toBe(1);
  expect(imgs[0].className).toBe("ya-image-md");
  expect(imgs[0].getAttribute("alt")).toBe("suivi.jkbn");
  expect(decodeURIComponent(imgs[0].getAttribute("src"))).toContain('width="588"');
  expect(el.textContent).not.toMatch(/!\[\[|\]\]/);
  el.maj("![[vide.jkbn]] ![[casse.jkbn]] ![[absent.jkbn]] ![[suivi.jkbn|300]] `![[suivi.jkbn]]`");
  expect(el.querySelector("img")).toBeNull();
  expect(el.textContent.trim()).toBe("![[vide.jkbn]] ![[casse.jkbn]] ![[absent.jkbn]] ![[suivi.jkbn|300]] ![[suivi.jkbn]]");
  el.remove();
});

// Classeur `![[calc.xlsx:Stats]]` (REQ-266) : le dessin remplace la balise, `alt` est le nom du fichier.
test("REQ266_AC3_dessin_alt_nom_du_fichier_et_texte_exact_sans_dessin", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "docs/guide.md", images: (nom) => (nom.startsWith("calc.xlsx") && !nom.includes("|") ? `data:image/svg+xml,${encodeURIComponent(nom)}` : null) });
  document.body.append(el);
  el.maj("avant\n\n![[calc.xlsx:Stats:A1:C4]]\n\nfin");
  creees[0].dispatchEvent(new Event("load"));
  const imgs = el.querySelectorAll("img");
  expect(imgs.length).toBe(1);
  expect(imgs[0].className).toBe("ya-image-md");
  expect(imgs[0].getAttribute("alt")).toBe("calc.xlsx");
  el.maj("![[calc.xlsx|300]] `![[calc.xlsx]]` ![[absent.xlsx]]");
  expect(el.querySelector("img")).toBeNull();
  expect(el.textContent.trim()).toBe("![[calc.xlsx|300]] ![[calc.xlsx]] ![[absent.xlsx]]");
  el.remove();
});

// Options de placement `![[nom:options]]` (REQ-175) : l'adresse vient de `resoudreImage`, une écriture fausse n'a ni image ni requête.
const adresseOptions = (nom) => (resoudreImage(nom, "a.md", ["logo.png", "ok.png", "plan.jdiag", "suivi.jkbn"]) ? "/apercu/j/img/logo.png" : null);
const naturelle = (img, l, h) => {
  Object.defineProperty(img, "naturalWidth", { value: l });
  Object.defineProperty(img, "naturalHeight", { value: h });
};

test("REQ175_AC25_options_style_rangee_et_attributs_dans_l_apercu", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresseOptions });
  document.body.append(el);
  el.maj("![[logo.png:w=320px;h=200px;align=center]]\n\n![[logo.png:w=320]]\n\n![[logo.png:h=100px]]\n\n![[logo.png:w=50%]]\n\n![[logo.png:w=50%;h=80px;align=right]]\n\n![[logo.png : W = 320PX ; Align = left]]\n\n![[logo.png:align=right]]");
  naturelle(creees[0], 640, 400);
  creees[0].dispatchEvent(new Event("load"));
  const rangees = [...el.querySelectorAll(".ya-image-md-rangee")];
  expect(rangees.map((r) => r.className)).toEqual(["ya-image-md-rangee ya-aligne-centre", "ya-image-md-rangee ya-aligne-droite", "ya-image-md-rangee ya-aligne-gauche", "ya-image-md-rangee ya-aligne-droite"]);
  const imgs = [...el.querySelectorAll("img")];
  expect(imgs.length).toBe(7);
  expect(imgs[6].style.width).toBe("");
  const [centre, ligne, haut, pour, pourH, gauche] = imgs;
  expect(centre.parentElement).toBe(rangees[0]);
  expect(centre.style.width).toBe("320px");
  expect(centre.style.aspectRatio).toBe("320 / 200");
  expect(centre.style.height).toBe("auto");
  expect(centre.style.maxWidth).toBe("100%");
  expect(centre.getAttribute("alt")).toBe("logo.png");
  expect(centre.getAttribute("draggable")).toBe("false");
  for (const a of ["title", "tabindex", "width", "height"]) expect(centre.hasAttribute(a)).toBe(false);
  expect(ligne.closest(".ya-image-md-rangee")).toBeNull();
  expect(ligne.style.width).toBe("320px");
  expect(ligne.style.aspectRatio).toBe("640 / 400");
  expect(haut.style.width).toBe("160px");
  expect(haut.style.aspectRatio).toBe("640 / 400");
  expect(pour.style.width).toBe("50%");
  expect(pour.style.aspectRatio).toBe("640 / 400");
  expect(pourH.style.width).toBe("50%");
  expect(pourH.style.height).toBe("80px");
  expect(pourH.style.aspectRatio).toBe("");
  expect(gauche.style.width).toBe("320px");
  expect(gauche.getAttribute("alt")).toBe("logo.png");
  el.remove();
});

test("REQ175_AC21_AC25_ecriture_fausse_reste_du_texte_sans_requete_dans_l_apercu", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresseOptions });
  document.body.append(el);
  const balises = ["![[logo.png:w=0]]", "![[logo.png:w=abc]]", "![[logo.png:h=50%]]", "![[logo.png:align=top]]", "![[logo.png:float=left]]", "![[logo.png:]]", "![[absent.png:w=320]]"];
  el.maj(balises.join("\n\n"));
  expect(creees.length).toBe(0);
  expect(el.querySelectorAll("img").length).toBe(0);
  expect([...el.querySelectorAll("p")].map((p) => p.textContent)).toEqual(balises);
  el.remove();
});

test("REQ175_AC25_deux_balises_meme_image_options_differentes_ne_se_melangent_pas", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresseOptions });
  document.body.append(el);
  el.maj("![[logo.png:w=100]]\n\n![[logo.png]]");
  naturelle(creees[0], 640, 400);
  creees[0].dispatchEvent(new Event("load"));
  const [a, b] = el.querySelectorAll("img");
  expect(a.style.width).toBe("100px");
  expect(b.hasAttribute("style")).toBe(false);
  el.remove();
});

test("REQ179_AC13_AC15_AC18_REQ261_AC12_AC13_jdiag_et_jkbn_options_et_ecriture_fausse_dans_l_apercu", () => {
  const creees = imagesSimulees();
  const el = apercu({ document: "a.md", images: adresseOptions });
  document.body.append(el);
  el.maj("![[plan.jdiag:w=50%;align=center]]\n\n![[suivi.jkbn:w=294px]]\n\n![[plan.jdiag:w=600px;h=100px;align=right]]");
  for (const c of creees) {
    naturelle(c, 400, 200);
    c.dispatchEvent(new Event("load"));
  }
  const imgs = [...el.querySelectorAll("img")];
  expect(imgs.length).toBe(3);
  expect(imgs[0].style.width).toBe("50%");
  expect(imgs[0].style.aspectRatio).toBe("400 / 200");
  expect(imgs[0].parentElement.className).toBe("ya-image-md-rangee ya-aligne-centre");
  expect(imgs[0].getAttribute("alt")).toBe("plan.jdiag");
  expect(imgs[1].style.width).toBe("294px");
  expect(imgs[1].getAttribute("alt")).toBe("suivi.jkbn");
  expect(imgs[1].closest(".ya-image-md-rangee")).toBeNull();
  expect(imgs[2].style.aspectRatio).toBe("600 / 100");
  expect(imgs[2].parentElement.className).toBe("ya-image-md-rangee ya-aligne-droite");
  el.maj("");
  const fausses = ["![[plan.jdiag:w=0]]", "![[plan.jdiag:h=50%]]", "![[plan.jdiag:align=top]]", "![[plan.jdiag:float=left]]", "![[plan.jdiag:]]", "![[absent.jdiag:w=320]]", "![[suivi.jkbn:w=abc]]", "![[suivi.jkbn:w=120%]]", "![[suivi.jkbn:align=centre]]", "![[suivi.jkbn:]]"];
  const avant = creees.length;
  el.maj(fausses.join("\n\n"));
  expect(creees.length).toBe(avant);
  expect(el.querySelectorAll("img").length).toBe(0);
  expect([...el.querySelectorAll("p")].map((p) => p.textContent)).toEqual(fausses);
  el.remove();
});

// GHSA-jhpg-x5vq-g93g : des références répétées recopiaient l'adresse à chaque usage (25 millions de caractères).
test("T756_references_repetees_ne_gonflent_pas_le_rendu", () => {
  const piege = "[a]: /" + "x".repeat(10000) + "\n\n" + "[a] ".repeat(2500);
  // La longueur seule : un échec n'affiche pas le HTML.
  expect(rendreMarkdown(piege).length).toBeLessThan(1_000_000);
});

// GHSA-fr4w-pm8g-6jv6 : images et crochets imbriqués, environ 3 s d'analyse avec markdown-it 15.1.0. Avec `a` au lieu de `a*`, pas de lenteur.
test("REQ012_AC6_images_et_crochets_imbriques_rendus_en_moins_d_une_seconde", () => {
  const piege = "![".repeat(50) + "[".repeat(49) + "a*".repeat(32500) + "]".repeat(49) + "](u)".repeat(50);
  for (const rendre of [rendreMarkdown, rendreReponse]) {
    const debut = performance.now();
    rendre(piege);
    expect(performance.now() - debut, rendre.name).toBeLessThan(1000);
  }
});
