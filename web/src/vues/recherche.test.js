import { afterEach, expect, test, vi } from "vitest";
import { vueRecherche } from "./recherche.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const json = (corps) => ({ ok: true, status: 200, json: async () => corps });
const attendre = () => new Promise((r) => setTimeout(r, 0));

async function chercher(corps) {
  vi.stubGlobal("fetch", vi.fn(async () => json(corps)));
  const v = vueRecherche({ dire: vi.fn() });
  document.body.append(v.corps);
  v.montrer(true);
  const entree = v.corps.querySelector("input");
  entree.value = "main";
  entree.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await attendre();
  await attendre();
  return v;
}
const hit = (chemin, ligne, texte = "fn main() {", debut = 0, fin = 7) => ({ chemin, ligne, texte, debut, fin });

test("REQ037_AC13_resume_au_singulier", async () => {
  const v = await chercher({ resultats: [hit("src/main.rs", 4)], limite: false });
  expect(v.corps.querySelector(".recherche-resume").textContent).toBe("1 résultat dans 1 fichier");
  v.detruire();
});

test("REQ037_AC13_resume_au_pluriel", async () => {
  const v = await chercher({ resultats: [hit("src/main.rs", 4), hit("src/main.rs", 19), hit("src/lib.rs", 8)], limite: false });
  expect(v.corps.querySelector(".recherche-resume").textContent).toBe("3 résultats dans 2 fichiers");
  v.detruire();
});

test("REQ037_AC13_au_dela_de_500_le_message_remplace_le_resume", async () => {
  const v = await chercher({ resultats: [hit("a.rs", 1)], limite: true });
  expect(v.corps.querySelector(".recherche-resume")).toBeNull();
  expect(v.corps.textContent).toContain("500 premiers résultats. Précisez votre recherche.");
  v.detruire();
});

test("REQ026_AC5_AC7_500_resultats_affiches_et_le_message_de_limite", async () => {
  const hits = Array.from({ length: 500 }, (_, i) => hit("gros.txt", i + 1, "motrare", 0, 7));
  const v = await chercher({ resultats: hits, limite: true });
  expect(v.corps.querySelectorAll('[role="option"]')).toHaveLength(500);
  expect(v.corps.textContent).toContain("500 premiers résultats. Précisez votre recherche.");
  v.detruire();
});

test("REQ037_AC8_groupe_nom_dossier_compteur_et_partie_trouvee_en_mark", async () => {
  const v = await chercher({ resultats: [hit("src/main.rs", 4), hit("src/main.rs", 19, "#[test] fn main_x", 8, 15)], limite: false });
  const g = v.corps.querySelector(".liste-groupe");
  expect(g.querySelector(".liste-groupe-nom").textContent).toBe("main.rs");
  expect(g.querySelector(".liste-parent").textContent).toBe("src");
  expect(g.querySelector(".ya-badge").textContent).toBe("2");
  const marques = [...v.corps.querySelectorAll("mark")].map((m) => m.textContent);
  expect(marques).toEqual(["fn main", "fn main"]);
  v.detruire();
});

test("REQ037_AC8_fichier_a_la_racine_sans_dossier", async () => {
  const v = await chercher({ resultats: [hit("README.md", 1)], limite: false });
  const g = v.corps.querySelector(".liste-groupe");
  expect(g.querySelector(".liste-groupe-nom").textContent).toBe("README.md");
  expect(g.querySelector(".liste-parent")).toBeNull();
  v.detruire();
});

test("REQ037_AC8_le_texte_du_fichier_n_est_jamais_du_html", async () => {
  const v = await chercher({ resultats: [hit("a.html", 1, "<img src=x onerror=alert(1)>", 1, 4)], limite: false });
  expect(v.corps.querySelector("img")).toBeNull();
  expect(v.corps.querySelector(".liste-libelle").textContent).toBe("<img src=x onerror=alert(1)>");
  v.detruire();
});

// ---- REQ-227 : trouver toutes les références ----

const ref = (chemin, ligne, colonne, texte = "aide(1);", debut = 0, fin = 4) => ({ chemin, ligne, colonne, texte, debut, fin });
const SIX = [ref("src/main.rs", 3, 13), ref("src/main.rs", 11, 14), ref("src/main.rs", 16, 24), ref("src/outils.rs", 2, 8), ref("tests/aide.rs", 1, 20), ref("tests/aide.rs", 5, 12)];

function avecReferences(refs, identifiant = "aide", dire = vi.fn()) {
  const lecture = { ok: true, status: 200, text: async () => "contenu", headers: { get: () => "v1" }, json: async () => ({ resultats: [hit("a.rs", 1, "main()", 0, 4)], limite: false }) };
  vi.stubGlobal("fetch", vi.fn(async () => lecture));
  const surOuvrir = vi.fn();
  const v = vueRecherche({ dire, surOuvrir });
  document.body.append(v.corps);
  v.montrer(true);
  const editeur = document.createElement("textarea");
  document.body.append(editeur);
  editeur.focus();
  return { v, surOuvrir, editeur, fin: v.references({ identifiant, attente: Promise.resolve(refs) }) };
}
const options = (v) => [...v.corps.querySelectorAll('[role="option"]')];
const touche = (el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

test("REQ227_AC1_AC4_titre_resume_groupes_lignes_et_clic_ouvre_a_la_ligne_et_a_la_colonne", async () => {
  const { v, surOuvrir, fin } = avecReferences(SIX);
  await fin;
  const h3 = v.corps.querySelector("h3");
  expect(h3.textContent).toBe("Références de aide");
  expect(h3.querySelector("code").textContent).toBe("aide");
  expect(v.corps.querySelector(".recherche-resume").textContent).toBe("6 références dans 3 fichiers");
  expect([...v.corps.querySelectorAll(".liste-groupe-nom")].map((g) => g.textContent)).toEqual(["main.rs", "outils.rs", "aide.rs"]);
  expect(options(v)).toHaveLength(6);
  const l = v.corps.querySelector('[role="listbox"]');
  expect(l.getAttribute("aria-labelledby")).toBe(h3.id);
  expect(options(v)[0].getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(options(v)[0]);
  options(v)[3].click();
  await attendre();
  await attendre();
  expect(surOuvrir).toHaveBeenCalledWith(expect.objectContaining({ chemin: "src/outils.rs", ligne: 2, colonne: 8 }));
  v.detruire();
});

test("REQ008_AC5_clic_sur_un_resultat_d_un_gros_whiteboard_dit_20_Mo", async () => {
  const dire = vi.fn();
  const { v, fin } = avecReferences([ref("gros.jdiag", 1, 1)], "aide", dire);
  await fin;
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 413, json: async () => ({ cause: "trop-gros", message: "x" }) })));
  options(v)[0].click();
  await attendre();
  await attendre();
  expect(dire).toHaveBeenCalledWith({ texte: "gros.jdiag dépasse 20 Mo. Yaide ne l'ouvre pas.", variante: "alerte", fermable: true });
  v.detruire();
});

test("REQ227_AC4_un_seul_fichier_au_singulier", async () => {
  const { v, fin } = avecReferences([ref("a.rs", 1, 1)]);
  await fin;
  expect(v.corps.querySelector(".recherche-resume").textContent).toBe("1 référence dans 1 fichier");
  v.detruire();
});

test("REQ227_AC2_Bas_Haut_Entree_ouvrent_et_une_recherche_de_texte_remplace_les_references", async () => {
  const { v, surOuvrir, fin } = avecReferences(SIX);
  await fin;
  touche(options(v)[0], "ArrowDown");
  expect(options(v)[1].getAttribute("aria-selected")).toBe("true");
  touche(options(v)[1], "ArrowUp");
  expect(options(v)[0].getAttribute("aria-selected")).toBe("true");
  touche(options(v)[0], "ArrowDown");
  touche(options(v)[1], "Enter");
  await attendre();
  await attendre();
  expect(surOuvrir).toHaveBeenCalledWith(expect.objectContaining({ chemin: "src/main.rs", ligne: 11, colonne: 14 }));
  const entree = v.corps.querySelector("input");
  entree.value = "main";
  touche(entree, "Enter");
  await attendre();
  await attendre();
  expect(v.corps.querySelector("h3")).toBeNull();
  expect(v.corps.querySelector(".recherche-resume").textContent).toBe("1 résultat dans 1 fichier");
  v.detruire();
});

test("REQ227_AC3_AC5_aucune_reference_titre_seul_status_focus_dans_l_editeur_et_champ_garde", async () => {
  const { v, editeur, fin } = avecReferences([], "");
  const entree = v.corps.querySelector("input");
  entree.value = "texte";
  await fin;
  expect(v.corps.querySelector("h3").textContent).toBe("Références");
  expect(v.corps.querySelector("h3 code")).toBeNull();
  const statut = v.corps.querySelector('[role="status"]');
  expect(statut.textContent).toBe("Aucune référence.");
  expect(document.activeElement).toBe(editeur);
  expect(entree.value).toBe("texte");
  v.detruire();
});

test("REQ227_AC3_identifiant_sans_reference_garde_son_nom_dans_le_titre", async () => {
  const { v, fin } = avecReferences([], "x");
  await fin;
  expect(v.corps.querySelector("h3").textContent).toBe("Références de x");
  expect(v.corps.textContent).toContain("Aucune référence.");
  v.detruire();
});

test("REQ227_AC1_refus_du_serveur_message_sous_le_titre_et_coupure_sans_changement", async () => {
  const { v } = avecReferences([]);
  const refus = Object.assign(new Error("boum."), {});
  await v.references({ identifiant: "aide", attente: Promise.reject(refus) });
  expect(v.corps.textContent).toContain("La recherche des références a échoué : boum.");
  expect(await v.references({ identifiant: "aide", attente: Promise.reject({ coupure: true }) })).toBe(false);
  expect(v.corps.textContent).toContain("La recherche des références a échoué : boum.");
  v.detruire();
});
