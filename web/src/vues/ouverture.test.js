import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { filtrer, vueOuverture } from "./ouverture.js";

// jsdom n'implémente pas <dialog> modal : on simule ouverture et fermeture.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test("REQ027_AC1_filtre_sans_casse_dans_le_chemin", () => {
  const r = filtrer(["src/main.rs", "README.md", "src/lib.rs"], "MAIN");
  expect(r.map((x) => x.chemin)).toEqual(["src/main.rs"]);
  expect(r[0]).toMatchObject({ debut: 4, fin: 8 });
});

test("REQ027_AC2_read_propose_readme", () => {
  expect(filtrer(["src/main.rs", "README.md"], "read").map((x) => x.chemin)).toEqual(["README.md"]);
});

test("REQ027_AC5_texte_vide_ou_sans_correspondance", () => {
  expect(filtrer(["a.rs"], "")).toEqual([]);
  expect(filtrer(["a.rs"], "zzz")).toEqual([]);
});

test("REQ027_AC8_nom_avant_dossier_puis_plus_court", () => {
  const r = filtrer(["docs/main/notes.txt", "src/main.rs", "a/b/c/main.rs"], "main");
  expect(r.map((x) => x.chemin)).toEqual(["src/main.rs", "a/b/c/main.rs", "docs/main/notes.txt"]);
  expect(r[2]).toMatchObject({ debut: 5, fin: 9 });
});

test("REQ027_limite_de_50_resultats", () => {
  const chemins = Array.from({ length: 80 }, (_, i) => `f${i}.rs`);
  expect(filtrer(chemins, "f")).toHaveLength(50);
});

function simuler(reponse) {
  vi.stubGlobal("fetch", vi.fn(async () => reponse));
}
const json = (corps, status = 200) => ({ ok: status < 400, status, json: async () => corps });
const attendre = () => new Promise((r) => setTimeout(r, 0));
const taper = (entree, texte) => {
  entree.value = texte;
  entree.dispatchEvent(new Event("input", { bubbles: true }));
};
const touche = (el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

async function ouvrir(options = {}) {
  const surOuvrir = vi.fn();
  const dire = vi.fn();
  const surLecture = vi.fn();
  const v = vueOuverture({ dire, surOuvrir, surLecture, ...options });
  const declencheur = document.createElement("button");
  document.body.append(declencheur);
  declencheur.focus();
  v.ouvrir();
  await attendre();
  return { v, surOuvrir, dire, declencheur, entree: document.querySelector("dialog input") };
}

test("REQ027_AC5_focus_dans_le_champ_et_aide_a_vide", async () => {
  simuler(json({ chemins: ["a.rs"] }));
  const { entree, v } = await ouvrir();
  const dlg = document.querySelector("dialog");
  expect(dlg.getAttribute("aria-label")).toBe("Ouvrir un fichier");
  expect(document.activeElement).toBe(entree);
  expect(dlg.textContent).toContain("Tapez une partie du chemin.");
  v.detruire();
});

test("REQ036_AC9_ouverture_en_palette_caracteres_trouves_en_gras", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const { entree, v } = await ouvrir();
  const dlg = document.querySelector("dialog");
  expect(dlg.classList.contains("ya-palette")).toBe(true);
  taper(entree, "MAIN");
  expect(dlg.querySelector("[role=option] b.liste-trouve").textContent).toBe("main");
  expect(dlg.querySelector("[role=option]").classList.contains("liste-courante")).toBe(true);
  v.detruire();
});

test("REQ027_AC5_aucun_fichier_trouve", async () => {
  simuler(json({ chemins: ["a.rs"] }));
  const { entree, v } = await ouvrir();
  taper(entree, "zzz");
  expect(document.querySelector("dialog").textContent).toContain("Aucun fichier trouvé.");
  v.detruire();
});

test("REQ027_AC6_ligne_courante_et_navigation", async () => {
  simuler(json({ chemins: ["src/main.rs", "src/main2.rs"] }));
  const { entree, v } = await ouvrir();
  taper(entree, "main");
  const lignes = [...document.querySelectorAll("dialog [role=option]")];
  expect(lignes).toHaveLength(2);
  expect(entree.getAttribute("aria-activedescendant")).toBe(lignes[0].id);
  touche(entree, "ArrowDown");
  expect(entree.getAttribute("aria-activedescendant")).toBe(lignes[1].id);
  touche(entree, "ArrowUp");
  expect(entree.getAttribute("aria-activedescendant")).toBe(lignes[0].id);
  v.detruire();
});

test("REQ054_AC3_REQ027_AC1_entree_ouvre_le_fichier_courant", async () => {
  const fetch = vi.fn(async (url) =>
    url.startsWith("/api/chemins")
      ? json({ chemins: ["README.md", "src/main.rs"] })
      : { ok: true, status: 200, text: async () => "fn main() {}", headers: new Headers({ "x-version": "v1" }) },
  );
  vi.stubGlobal("fetch", fetch);
  const { entree, surOuvrir, v } = await ouvrir();
  taper(entree, "main");
  touche(entree, "Enter");
  await attendre();
  await attendre();
  expect(fetch).toHaveBeenCalledWith("/api/fichier?chemin=src%2Fmain.rs", expect.anything());
  expect(surOuvrir).toHaveBeenCalledWith({ chemin: "src/main.rs", contenu: "fn main() {}", version: "v1" });
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});

test("REQ027_AC3_AC7_echap_ferme_sans_ouvrir_et_rend_le_focus", async () => {
  simuler(json({ chemins: ["a.rs"] }));
  const { entree, surOuvrir, declencheur, v } = await ouvrir();
  taper(entree, "a");
  document.querySelector("dialog").dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(document.querySelector("dialog")).toBeNull();
  expect(surOuvrir).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(declencheur);
  v.detruire();
});

test("REQ027_AC1_ctrl_p_ouvre_et_pas_dans_un_shell", async () => {
  simuler(json({ chemins: [] }));
  const v = vueOuverture({ dire: vi.fn(), surOuvrir: vi.fn() });
  const terminal = document.createElement("div");
  terminal.className = "terminal";
  document.body.append(terminal);
  const ctrlP = (cible) => cible.dispatchEvent(new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true }));
  ctrlP(terminal);
  expect(document.querySelector("dialog")).toBeNull();
  ctrlP(document.body);
  expect(document.querySelector("dialog")).not.toBeNull();
  v.detruire();
});

test("REQ027_erreur_de_lecture_de_la_liste", async () => {
  simuler(json({ cause: "erreur", message: "disque cassé." }, 500));
  const { v } = await ouvrir();
  expect(document.querySelector("dialog").textContent).toContain("Impossible de lire les fichiers : disque cassé.");
  v.detruire();
});

test("REQ027_fichier_binaire_ferme_le_dialogue_et_dit_pourquoi", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => (url.startsWith("/api/chemins") ? json({ chemins: ["notes.bin"] }) : json({ cause: "binaire", message: "x" }, 415))),
  );
  const { entree, dire, v } = await ouvrir();
  taper(entree, "notes");
  touche(entree, "Enter");
  await attendre();
  await attendre();
  expect(dire).toHaveBeenCalledWith(expect.objectContaining({ texte: "notes.bin est un fichier binaire. Yaide ne l'ouvre pas." }));
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});

test("REQ008_AC5_ouverture_rapide_d_un_gros_whiteboard_dit_20_Mo", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => (url.startsWith("/api/chemins") ? json({ chemins: ["gros.jdiag"] }) : json({ cause: "trop-gros", message: "x" }, 413))),
  );
  const { entree, dire, v } = await ouvrir();
  taper(entree, "gros");
  touche(entree, "Enter");
  await attendre();
  await attendre();
  expect(dire).toHaveBeenCalledWith({ texte: "gros.jdiag dépasse 20 Mo. Yaide ne l'ouvre pas.", variante: "alerte", fermable: true });
  v.detruire();
});

test("REQ008_AC7_ouverture_transmet_le_geste_de_la_lecture", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url) =>
    url.startsWith("/api/chemins")
      ? json({ chemins: ["src/main.rs"] })
      : { ok: true, status: 200, text: async () => "x", headers: new Headers({ "x-version": "v1" }) },
  ));
  const surLecture = vi.fn((oui) => (oui ? 7 : undefined));
  const { entree, surOuvrir, v } = await ouvrir({ surLecture });
  taper(entree, "main");
  touche(entree, "Enter");
  await attendre();
  await attendre();
  expect(surOuvrir).toHaveBeenCalledWith({ chemin: "src/main.rs", contenu: "x", version: "v1", geste: 7 });
  v.detruire();
});

test("REQ054_AC1_chevron_liste_les_commandes_sans_fichier", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const { entree, v } = await ouvrir();
  taper(entree, ">");
  const lignes = [...document.querySelectorAll("dialog [role=option]")];
  expect(lignes.map((l) => l.querySelector(".liste-libelle").textContent)).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier"]);
  expect(document.querySelector("dialog").textContent).not.toContain("main.rs");
  v.detruire();
});

test("REQ054_AC2_AC6_entree_ouvre_le_dialogue", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const surCommande = vi.fn();
  const { entree, declencheur, v } = await ouvrir({ surCommande });
  taper(entree, ">prof");
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("profils", declencheur);
  expect(document.querySelector("dialog")).toBeNull();
  v.ouvrir();
  const e2 = document.querySelector("dialog input");
  taper(e2, ">PROV");
  // Clic sur la ligne : même effet que Entrée.
  document.querySelector("dialog [role=option]").click();
  expect(surCommande).toHaveBeenLastCalledWith("providers", expect.anything());
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});

test("REQ054_AC5_gras_aucune_commande_et_fleches", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const surCommande = vi.fn();
  const { entree, v } = await ouvrir({ surCommande });
  taper(entree, ">pro");
  const lignes = [...document.querySelectorAll("dialog [role=option]")];
  expect(lignes).toHaveLength(2);
  expect(lignes[0].querySelector("b.liste-trouve").textContent).toBe("Pro");
  expect(lignes[0].querySelector(".liste-icone, .liste-parent")).toBeNull();
  expect(entree.getAttribute("aria-activedescendant")).toBe(lignes[0].id);
  touche(entree, "ArrowDown");
  expect(entree.getAttribute("aria-activedescendant")).toBe(lignes[1].id);
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("profils", expect.anything());
  v.ouvrir();
  taper(document.querySelector("dialog input"), ">xyz");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  expect(document.querySelector("dialog [role=option]")).toBeNull();
  v.detruire();
});

test("REQ054_AC1_AC2_AC7_trois_commandes_et_configuration", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const surCommande = vi.fn();
  const { entree, declencheur, v } = await ouvrir({ surCommande });
  taper(entree, ">");
  const toutes = [...document.querySelectorAll("dialog [role=option]")];
  expect(toutes).toHaveLength(6);
  expect(toutes.map((l) => l.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false", "false", "false"]);
  touche(entree, "ArrowDown");
  touche(entree, "ArrowDown");
  expect(entree.getAttribute("aria-activedescendant")).toBe(toutes[2].id);
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenLastCalledWith("configuration", declencheur);
  expect(document.querySelector("dialog")).toBeNull();
  v.ouvrir();
  const e2 = document.querySelector("dialog input");
  taper(e2, ">conf");
  const lignes = [...document.querySelectorAll("dialog [role=option]")];
  expect(lignes.map((l) => l.querySelector(".liste-libelle").textContent)).toEqual(["Configuration"]);
  expect(lignes[0].querySelector("b.liste-trouve").textContent).toBe("Conf");
  touche(e2, "Enter");
  expect(surCommande).toHaveBeenCalledTimes(2);
  v.ouvrir();
  const e3 = document.querySelector("dialog input");
  taper(e3, ">env");
  const env = [...document.querySelectorAll("dialog [role=option]")];
  expect(env.map((l) => l.querySelector(".liste-libelle").textContent)).toEqual(["Environnements"]);
  expect(env[0].querySelector("b.liste-trouve").textContent).toBe("Env");
  touche(e3, "Enter");
  expect(surCommande).toHaveBeenLastCalledWith("environnements", expect.anything());
  v.detruire();
});

test("REQ054_AC8_REQ070_AC5_AC19_agents_desactives_configuration_puis_environnements", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const surCommande = vi.fn();
  const { entree, v } = await ouvrir({ surCommande, commandes: [{ id: "configuration", nom: "Configuration" }, { id: "environnements", nom: "Environnements" }] });
  taper(entree, ">");
  const lignes = [...document.querySelectorAll("dialog [role=option]")];
  expect(lignes.map((l) => l.querySelector(".liste-libelle").textContent)).toEqual(["Configuration", "Environnements"]);
  expect(lignes[0].getAttribute("aria-selected")).toBe("true");
  expect(entree.getAttribute("aria-activedescendant")).toBe(lignes[0].id);
  taper(entree, ">prov");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  taper(entree, ">env");
  const seule = [...document.querySelectorAll("dialog [role=option]")];
  expect(seule.map((l) => l.querySelector(".liste-libelle").textContent)).toEqual(["Environnements"]);
  expect(seule[0].querySelector("b.liste-trouve").textContent).toBe("Env");
  taper(entree, "main");
  expect(document.querySelector("dialog [role=listbox]").textContent).toContain("src/main.rs");
  taper(entree, ">");
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("configuration", expect.anything());
  v.detruire();
});

test("REQ118_AC9_AC10_AC11_formater_en_dernier_seulement_si_l_onglet_peut_se_formater", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const surCommande = vi.fn();
  let peut = false;
  const { entree, declencheur, v } = await ouvrir({ surCommande, peutFormater: () => peut });
  taper(entree, ">");
  expect([...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent)).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier"]);
  taper(entree, ">form");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  peut = true;
  taper(entree, ">");
  const lignes = [...document.querySelectorAll("dialog [role=option]")];
  expect(lignes.map((l) => l.querySelector(".liste-libelle").textContent)).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier", "Formater le document"]);
  taper(entree, ">form");
  const une = [...document.querySelectorAll("dialog [role=option]")];
  expect(une).toHaveLength(1);
  expect(une[0].getAttribute("aria-selected")).toBe("true");
  expect(une[0].querySelector("b.liste-trouve").textContent).toBe("Form");
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("formater", declencheur);
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});

test("REQ118_AC10_formater_suit_les_agents_desactives", async () => {
  simuler(json({ chemins: [] }));
  const { entree, v } = await ouvrir({ commandes: [{ id: "configuration", nom: "Configuration" }, { id: "environnements", nom: "Environnements" }], peutFormater: () => true });
  taper(entree, ">");
  expect([...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent)).toEqual(["Configuration", "Environnements", "Formater le document"]);
  v.detruire();
});

test("REQ177_AC6_AC7_AC9_REQ118_AC9_AC10_AC11_exporter_en_dernier_apres_formater", async () => {
  simuler(json({ chemins: ["src/main.rs"] }));
  const surCommande = vi.fn();
  let formate = false;
  let exporte = false;
  const { entree, declencheur, v } = await ouvrir({ surCommande, peutFormater: () => formate, peutExporter: () => exporte });
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  taper(entree, ">pdf");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  exporte = true;
  taper(entree, ">");
  expect(noms()).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier", "Exporter en PDF"]);
  formate = true;
  taper(entree, ">");
  expect(noms()).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier", "Formater le document", "Exporter en PDF"]);
  taper(entree, ">pdf");
  const une = [...document.querySelectorAll("dialog [role=option]")];
  expect(une).toHaveLength(1);
  expect(une[0].getAttribute("aria-selected")).toBe("true");
  expect(une[0].querySelector("b.liste-trouve").textContent).toBe("pdf".toUpperCase());
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("exporter", declencheur);
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});

test("REQ177_AC7_REQ118_AC10_agents_desactives_configuration_puis_exporter", async () => {
  simuler(json({ chemins: [] }));
  const { entree, v } = await ouvrir({ commandes: [{ id: "configuration", nom: "Configuration" }, { id: "environnements", nom: "Environnements" }], peutExporter: () => true });
  taper(entree, ">");
  expect([...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent)).toEqual(["Configuration", "Environnements", "Exporter en PDF"]);
  v.detruire();
});

test("REQ120_AC2_ctrl_p_ouvre_une_image_sans_la_lire", async () => {
  const fetch = vi.fn(async () => json({ chemins: ["img/logo.png", "src/main.rs"] }));
  vi.stubGlobal("fetch", fetch);
  const surLecture = vi.fn(() => 9);
  const { entree, surOuvrir, v } = await ouvrir({ surLecture });
  taper(entree, "logo");
  touche(entree, "Enter");
  await attendre();
  await attendre();
  expect(surOuvrir).toHaveBeenCalledWith({ chemin: "img/logo.png", geste: 9 });
  expect(fetch.mock.calls.some(([u]) => String(u).startsWith("/api/fichier"))).toBe(false);
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});

test("REQ189_AC15_serveur_mcp_suit_environnements_et_precede_formater_et_exporter_meme_sans_agents", async () => {
  simuler(json({ chemins: [] }));
  const surCommande = vi.fn();
  const a = await ouvrir({ surCommande, peutFormater: () => true, peutExporter: () => true });
  taper(a.entree, ">");
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  expect(noms()).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier", "Formater le document", "Exporter en PDF"]);
  taper(a.entree, ">mcp");
  expect(noms()).toEqual(["Serveur MCP de Yaide"]);
  touche(a.entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("serveur-mcp", a.declencheur);
  a.v.detruire();
  const sans = [{ id: "configuration", nom: "Configuration" }, { id: "environnements", nom: "Environnements" }, { id: "serveur-mcp", nom: "Serveur MCP de Yaide" }, { id: "raccourcis", nom: "Raccourcis clavier" }];
  const b = await ouvrir({ commandes: sans });
  taper(b.entree, ">");
  expect(noms()).toEqual(["Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier"]);
  b.v.detruire();
});

test("REQ234_AC1_racc_ouvre_Raccourcis_clavier_juste_apres_Serveur_MCP_de_Yaide_meme_sans_agents", async () => {
  simuler(json({ chemins: [] }));
  const surCommande = vi.fn();
  const a = await ouvrir({ surCommande, peutFormater: () => true });
  taper(a.entree, ">");
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  expect(noms().slice(-3)).toEqual(["Serveur MCP de Yaide", "Raccourcis clavier", "Formater le document"]);
  taper(a.entree, ">racc");
  expect(noms()).toEqual(["Raccourcis clavier"]);
  touche(a.entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("raccourcis", a.declencheur);
  a.v.detruire();
});

test("REQ226_AC5_AC7_onglet_de_code_relie_quatre_commandes_en_dernier_sinon_aucune_et_entree_agit", async () => {
  simuler(json({ chemins: [] }));
  const surCommande = vi.fn();
  let code = true;
  const { entree, declencheur, v } = await ouvrir({ surCommande, peutExporter: () => true, peutAllerCode: () => code });
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  taper(entree, ">");
  expect(noms()).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier", "Exporter en PDF", "Aller à la définition", "Aller à l'implémentation", "Aller au type", "Trouver toutes les références"]);
  taper(entree, ">type");
  expect(noms()).toEqual(["Aller au type"]);
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("type", declencheur);
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();

  code = false;
  const b = await ouvrir({ peutAllerCode: () => code });
  taper(b.entree, ">");
  expect(noms()).toEqual(["Providers LLM", "Profils de modèle", "Configuration", "Environnements", "Serveur MCP de Yaide", "Raccourcis clavier"]);
  taper(b.entree, ">déf");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  b.v.detruire();
});

test("REQ230_AC7_Renommer_le_symbole_suit_les_commandes_du_code_seulement_si_le_serveur_sait_renommer_et_Entree_agit", async () => {
  simuler(json({ chemins: [] }));
  const surCommande = vi.fn();
  let renommer = true;
  const { entree, declencheur, v } = await ouvrir({ surCommande, peutAllerCode: () => true, peutRenommer: () => renommer });
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  taper(entree, ">");
  expect(noms().slice(-5)).toEqual(["Aller à la définition", "Aller à l'implémentation", "Aller au type", "Trouver toutes les références", "Renommer le symbole"]);
  taper(entree, ">renom");
  expect(noms()).toEqual(["Renommer le symbole"]);
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("renommer", declencheur);
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();

  renommer = false;
  const b = await ouvrir({ peutAllerCode: () => true, peutRenommer: () => renommer });
  taper(b.entree, ">renom");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  b.v.detruire();
});

test("REQ231_AC6_REQ232_AC3_Actions_de_code_et_Organiser_les_imports_suivent_Renommer_seulement_si_le_serveur_propose_des_actions", async () => {
  simuler(json({ chemins: [] }));
  const surCommande = vi.fn();
  const a = await ouvrir({ surCommande, peutAllerCode: () => true, peutRenommer: () => true, peutActions: () => true });
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  taper(a.entree, ">");
  expect(noms().slice(-3)).toEqual(["Renommer le symbole", "Actions de code", "Organiser les imports"]);
  taper(a.entree, ">organ");
  touche(a.entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("organiser-imports", a.declencheur);
  a.v.detruire();

  const b = await ouvrir({ peutAllerCode: () => true, peutRenommer: () => true });
  taper(b.entree, ">");
  expect(noms().slice(-1)).toEqual(["Renommer le symbole"]);
  taper(b.entree, ">actions");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  b.v.detruire();
});

test("REQ233_AC1_AC5_Formater_la_selection_suit_Formater_le_document_avant_Exporter_en_PDF_et_Entree_agit", async () => {
  simuler(json({ chemins: [] }));
  const surCommande = vi.fn();
  const a = await ouvrir({ surCommande, peutFormater: () => true, peutFormaterSelection: () => true, peutExporter: () => true });
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  taper(a.entree, ">form");
  expect(noms()).toEqual(["Formater le document", "Formater la sélection"]);
  taper(a.entree, ">");
  expect(noms().slice(-3)).toEqual(["Formater le document", "Formater la sélection", "Exporter en PDF"]);
  taper(a.entree, ">sélec");
  touche(a.entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("formater-selection", a.declencheur);
  a.v.detruire();

  const b = await ouvrir({});
  taper(b.entree, ">form");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  b.v.detruire();
});

// ---- REQ-228 : symboles du fichier (@) et du projet (#) ----
const touches = (init) => document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const SYMBOLES = [
  { nom: "Options", sorte: 23, ligne: 0, colonne: 11 },
  { nom: "fois", parent: "Options", sorte: 8, ligne: 5, colonne: 4 },
  { nom: "aide", sorte: 12, ligne: 9, colonne: 3 },
];
const lignesSymboles = () => [...document.querySelectorAll("dialog [role=option]")].map((l) => ({ nom: l.querySelector(".liste-libelle").textContent, parent: l.querySelector(".liste-parent")?.textContent, fin: l.querySelector(".liste-fin")?.textContent }));

test("REQ228_AC1_AC4_Ctrl_Maj_O_ouvre_avec_arobase_liste_les_symboles_avec_sorte_filtre_et_Entree_va_au_symbole", async () => {
  simuler(json({ chemins: [] }));
  const surSymbole = vi.fn();
  const v = vueOuverture({ dire: vi.fn(), surSymbole, symbolesFichier: () => Promise.resolve(SYMBOLES) });
  touches({ key: "O", ctrlKey: true, shiftKey: true });
  await attendre();
  const entree = document.querySelector("dialog input");
  expect(entree.value).toBe("@");
  expect(document.activeElement).toBe(entree);
  expect(document.querySelector("dialog [role=listbox]").getAttribute("aria-label")).toBe("Symboles du fichier");
  expect(lignesSymboles()).toEqual([
    { nom: "Options", parent: undefined, fin: "structure" },
    { nom: "fois", parent: "Options", fin: "champ" },
    { nom: "aide", parent: undefined, fin: "fonction" },
  ]);
  taper(entree, "@AI");
  await attendre();
  expect(lignesSymboles()).toEqual([{ nom: "aide", parent: undefined, fin: "fonction" }]);
  expect(document.querySelector("dialog [role=option] b.liste-trouve").textContent).toBe("ai");
  touche(entree, "Enter");
  expect(surSymbole).toHaveBeenCalledWith(SYMBOLES[2]);
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});

test("REQ228_AC2_AC4_Ctrl_T_ouvre_avec_diese_la_requete_part_au_serveur_les_lignes_montrent_le_fichier_et_Entree_ouvre_le_symbole", async () => {
  simuler(json({ chemins: [] }));
  const surSymbole = vi.fn();
  const symbolesProjet = vi.fn(async () => [{ nom: "aide", chemin: "src/outils.rs", absolu: "/p/src/outils.rs", sorte: 12, ligne: 2, colonne: 7 }]);
  const v = vueOuverture({ dire: vi.fn(), surSymbole, symbolesProjet });
  touches({ key: "t", ctrlKey: true });
  await attendre();
  const entree = document.querySelector("dialog input");
  expect(entree.value).toBe("#");
  expect(symbolesProjet).toHaveBeenLastCalledWith("");
  taper(entree, "#ai");
  await attendre();
  expect(symbolesProjet).toHaveBeenLastCalledWith("ai");
  expect(document.querySelector("dialog [role=listbox]").getAttribute("aria-label")).toBe("Symboles du projet");
  expect(lignesSymboles()).toEqual([{ nom: "aide", parent: "src/outils.rs", fin: "fonction" }]);
  expect(document.querySelector("dialog [role=option] .liste-libelle b").textContent).toBe("ai");
  touche(entree, "Enter");
  expect(surSymbole).toHaveBeenCalledWith(expect.objectContaining({ absolu: "/p/src/outils.rs", ligne: 2, colonne: 7 }));
  v.detruire();
});

test("REQ228_AC3_AC5_sans_serveur_sans_symbole_sans_correspondance_et_Echap_sans_rien_ouvrir", async () => {
  simuler(json({ chemins: [] }));
  const surSymbole = vi.fn();
  const a = await ouvrir({ surSymbole });
  taper(a.entree, "@");
  expect(document.querySelector("dialog").textContent).toContain("Aucun serveur de langage pour ce fichier.");
  document.querySelector("dialog").dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(document.querySelector("dialog")).toBeNull();
  expect(surSymbole).not.toHaveBeenCalled();
  a.v.detruire();

  const b = await ouvrir({ surSymbole, symbolesFichier: () => Promise.resolve([]), symbolesProjet: async () => [] });
  taper(b.entree, "@");
  await attendre();
  expect(document.querySelector("dialog").textContent).toContain("Aucun symbole trouvé.");
  taper(b.entree, "#zz");
  await attendre();
  expect(document.querySelector("dialog").textContent).toContain("Aucun symbole trouvé.");
  b.v.detruire();

  const c = await ouvrir({ symbolesFichier: () => Promise.resolve(SYMBOLES) });
  taper(c.entree, "@zzz");
  await attendre();
  expect(document.querySelector("dialog").textContent).toContain("Aucun symbole trouvé.");
  c.v.detruire();
});

test("REQ228_refus_du_serveur_et_coupure_dits_dans_le_dialogue", async () => {
  simuler(json({ chemins: [] }));
  const a = await ouvrir({ symbolesFichier: () => Promise.reject(new Error("boum.")) });
  taper(a.entree, "@");
  await attendre();
  expect(document.querySelector("dialog").textContent).toContain("Impossible de lire les symboles : boum.");
  a.v.detruire();
  const b = await ouvrir({ symbolesProjet: () => Promise.reject(Object.assign(new Error("x"), { coupure: true })) });
  taper(b.entree, "#a");
  await attendre();
  expect(document.querySelector("dialog").textContent).toContain("Connexion perdue. Réessayez au retour.");
  b.v.detruire();
});

test("REQ235_AC3 Symboles du fichier et du projet : le nouveau raccourci ouvre la palette, l'ancien plus", async () => {
  const { regler } = await import("../raccourcis.js");
  vi.stubGlobal("fetch", vi.fn(async (_u, o = {}) => (o.method === "PUT" ? json(JSON.parse(o.body)) : json({ chemins: [] }))));
  const v = vueOuverture({ dire: vi.fn(), surSymbole: vi.fn(), symbolesFichier: () => Promise.resolve([]), symbolesProjet: async () => [] });
  await regler("symboles-fichier", "Ctrl-Alt-o");
  await regler("symboles-projet", "Ctrl-Alt-t");
  touches({ key: "O", ctrlKey: true, shiftKey: true });
  touches({ key: "t", ctrlKey: true });
  expect(document.querySelector("dialog")).toBeNull();
  touches({ key: "o", ctrlKey: true, altKey: true });
  await attendre();
  expect(document.querySelector("dialog input").value).toBe("@");
  document.querySelector("dialog input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  v.detruire();
  const w = vueOuverture({ dire: vi.fn(), surSymbole: vi.fn(), symbolesProjet: async () => [] });
  document.querySelector("dialog")?.remove();
  touches({ key: "t", ctrlKey: true, altKey: true });
  await attendre();
  expect(document.querySelector("dialog input").value).toBe("#");
  w.detruire();
  await regler("symboles-fichier", "Ctrl-Shift-o");
  await regler("symboles-projet", "Ctrl-t");
});

test("REQ260_AC9_AC10_exporter_en_html_derniere_commande_seulement_pour_un_markdown", async () => {
  simuler(json({ chemins: [] }));
  const surCommande = vi.fn();
  let md = false;
  const { entree, declencheur, v } = await ouvrir({ surCommande, peutExporter: () => true, peutExporterHtml: () => md });
  const noms = () => [...document.querySelectorAll("dialog [role=option] .liste-libelle")].map((l) => l.textContent);
  taper(entree, ">html");
  expect(document.querySelector("dialog").textContent).toContain("Aucune commande trouvée.");
  md = true;
  taper(entree, ">");
  expect(noms().slice(-2)).toEqual(["Exporter en PDF", "Exporter en HTML"]);
  taper(entree, ">html");
  const une = [...document.querySelectorAll("dialog [role=option]")];
  expect(une).toHaveLength(1);
  expect(une[0].getAttribute("aria-selected")).toBe("true");
  expect(une[0].querySelector("b.liste-trouve").textContent).toBe("HTML");
  touche(entree, "Enter");
  expect(surCommande).toHaveBeenCalledWith("exporter-html", declencheur);
  expect(document.querySelector("dialog")).toBeNull();
  v.detruire();
});
