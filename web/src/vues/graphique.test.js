import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { ouvrirCreation, ouvrirModification, texteAlerte } from "./graphique.js";

// jsdom n'implémente pas <dialog> modal : on simule ouverture et fermeture (l'événement `close` part, comme dans un navigateur).
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

// ventes.csv : `mois`, `ventes`, `coûts` en A1:C1, trois mois en A2:C4.
const TABLE = [["mois", "ventes", "coûts"], ["jan", "10", "4"], ["fév", "20", "6"], ["mar", "15", "5"]];
const CELLULES = { cellule: (l, c) => TABLE[l - 1]?.[c - 1] ?? "", lignes: 4, colonnes: 3 };

let appels;
/** `ecrire` : la réponse de la route d'écriture (`Response`) ou une fonction qui lève (connexion coupée) ; `fichiers` : noms déjà présents dans le dossier. */
function fauxServeur({ ecrire = () => Response.json({ chemin: "ventes-graphique.svg" }), fichiers = ["ventes.csv"] } = {}) {
  appels = [];
  vi.stubGlobal("fetch", async (url, options) => {
    appels.push([String(url), options?.method, options?.body]);
    if (String(url).startsWith("/api/fichiers")) return Response.json({ entrees: fichiers.map((nom) => ({ nom, dossier: false, ignore: false })) });
    return ecrire(JSON.parse(options.body));
  });
}
const attendre = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function ouvrir({ plage = null, modifies = [], source = { chemin: "ventes.csv", feuille: null } } = {}) {
  const cellule = document.createElement("button");
  cellule.textContent = "cellule";
  document.body.append(cellule);
  const retourFocus = vi.fn(() => cellule.focus());
  const ouvrirImage = vi.fn();
  await ouvrirCreation({ source, plage, cellules: CELLULES, retourFocus, modifies, ouvrir: ouvrirImage });
  const el = document.querySelector("dialog");
  const champ = (libelle, racine = el) => [...racine.querySelectorAll("input, select")].find((c) => c.labels[0]?.textContent === libelle);
  const bouton = (nom) => [...el.querySelectorAll("button")].find((b) => b.textContent === nom);
  return { el, champ, bouton, retourFocus, ouvrirImage, cellule };
}
const changer = (c, valeur) => {
  c.value = valeur;
  c.dispatchEvent(new Event(c.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
};
const alerte = (el) => el.querySelector('[role="alert"]')?.textContent;

test("REQ273_AC3_dialogue_rempli_d_apres_toutes_les_cellules_du_csv_et_nom_propose_suivant", async () => {
  fauxServeur();
  const { el, champ } = await ouvrir();
  expect(el.getAttribute("open")).toBe("");
  expect(champ("Type").value).toBe("bar");
  expect(champ("Catégories").value).toBe("ventes.csv:A2:A4");
  const series = [...el.querySelectorAll('[role="group"][aria-label^="Série "]')];
  expect(series.map((s) => [s.querySelector("[data-cle=nom]").value, s.querySelector("[data-cle=plage]").value])).toEqual([
    ["ventes", "ventes.csv:B2:B4"],
    ["coûts", "ventes.csv:C2:C4"],
  ]);
  expect(champ("Fichier").value).toBe("ventes-graphique.svg");
  expect(appels[0][0]).toBe("/api/fichiers?chemin=");
  document.body.replaceChildren();
  // Le nom est pris dans le dossier : `-2`, et la source est dans un dossier.
  fauxServeur({ fichiers: ["ventes.ods", "ventes-graphique.svg"] });
  const b = await ouvrir({ source: { chemin: "docs/ventes.ods", feuille: "Feuil1" }, plage: { ligne1: 1, colonne1: 1, ligne2: 4, colonne2: 3 } });
  expect(b.champ("Catégories").value).toBe("docs/ventes.ods:Feuil1:A2:A4");
  expect(b.champ("Fichier").value).toBe("docs/ventes-graphique-2.svg");
  expect(appels[0][0]).toBe("/api/fichiers?chemin=docs");
});

test("REQ273_AC9_alerte_des_sources_pas_enregistrees_un_fichier_deux_fichiers_ou_aucune", async () => {
  fauxServeur();
  const a = await ouvrir({ modifies: ["ventes.csv"] });
  expect(alerte(a.el)).toBe("ventes.csv a des modifications non enregistrées. Le graphique utilise le fichier enregistré.");
  expect(a.el.querySelector('[role="alert"]').compareDocumentPosition(a.champ("Type")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // en tête du corps
  document.body.replaceChildren();
  // Enregistré, ou un autre onglet modifié : pas de message.
  const b = await ouvrir({ modifies: ["autre.md"] });
  expect(alerte(b.el)).toBeUndefined();
  expect(texteAlerte(["ventes.csv", "docs/calc.xlsx"], ["docs/calc.xlsx", "ventes.csv", "x.md"])).toBe(
    "ventes.csv, calc.xlsx ont des modifications non enregistrées. Le graphique utilise les fichiers enregistrés.",
  );
  expect(texteAlerte(["ventes.csv"], [])).toBeUndefined();
});

test("REQ273_AC4_fonction_illisible_fichier_pris_et_coupure_restent_dans_le_dialogue_sans_rien_ecrire", async () => {
  fauxServeur({ ecrire: () => Response.json({ cause: "refus", message: "Série 3 : fonction illisible au caractère 5. Exemple : sin(x)*2.", partie: "serie-3" }, { status: 400 }) });
  const { el, champ, bouton, ouvrirImage, retourFocus } = await ouvrir();
  bouton("Ajouter une série").click();
  const ligne = el.querySelector('[role="group"][aria-label="Série 3"]');
  changer(ligne.querySelector("[data-cle=source]"), "fonction");
  changer(ligne.querySelector("[data-cle=fonction]"), "sin(");
  changer(ligne.querySelector("[data-cle=de]"), "0");
  changer(ligne.querySelector("[data-cle=a]"), "3");
  bouton("Créer").click();
  await attendre();
  const [, methode, corps] = appels.at(-1);
  expect(methode).toBe("POST");
  const envoye = JSON.parse(corps);
  expect(envoye.remplacer).toBe(false);
  expect(envoye.chemin).toBe("ventes-graphique.svg");
  expect(envoye.parametres.series[2]).toEqual({ function: "sin(", from: 0, to: 3 });
  expect(alerte(el)).toBe("Série 3 : fonction illisible au caractère 5. Exemple : sin(x)*2.");
  expect(el.hasAttribute("open")).toBe(true);
  expect(ouvrirImage).not.toHaveBeenCalled();
  expect(retourFocus).not.toHaveBeenCalled();
  // Fichier qui existe : l'erreur est sous le champ, le focus dedans.
  fauxServeur({ ecrire: () => Response.json({ cause: "existe", message: "Ce nom est déjà pris. Choisissez-en un autre." }, { status: 409 }) });
  bouton("Créer").click();
  await attendre();
  expect(champ("Fichier").getAttribute("aria-invalid")).toBe("true");
  expect(el.textContent).toContain("Ce nom est déjà pris. Choisissez-en un autre.");
  expect(document.activeElement).toBe(champ("Fichier"));
  // Connexion coupée.
  fauxServeur({ ecrire: () => Promise.reject(new TypeError("réseau")) });
  bouton("Créer").click();
  await attendre();
  expect(alerte(el)).toBe("Connexion perdue. Réessayez au retour.");
  expect(el.hasAttribute("open")).toBe(true);
  expect(ouvrirImage).not.toHaveBeenCalled();
});

test("REQ273_AC5_focus_sur_type_echap_et_annuler_rendent_le_focus_a_la_cellule_sans_ecrire", async () => {
  fauxServeur();
  const a = await ouvrir();
  const titre = a.el.querySelector("h2");
  expect(titre.textContent).toBe("Créer un graphique");
  expect(a.el.getAttribute("aria-labelledby")).toBe(titre.id);
  expect(titre.id).not.toBe("");
  expect(document.activeElement).toBe(a.champ("Type"));
  a.el.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(a.el.isConnected).toBe(false);
  expect(a.retourFocus).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(a.cellule);
  document.body.replaceChildren();
  const b = await ouvrir();
  b.bouton("Annuler").click();
  expect(b.retourFocus).toHaveBeenCalledTimes(1);
  expect(b.ouvrirImage).not.toHaveBeenCalled();
  expect(appels.some(([, m]) => m === "POST")).toBe(false);
});

test("REQ273_AC2_changer_le_format_remplace_le_nom_propose_par_celui_du_format_sinon_change_l_extension", async () => {
  fauxServeur({ fichiers: ["ventes.csv", "ventes-graphique.svg"] });
  const { champ } = await ouvrir();
  expect(champ("Fichier").value).toBe("ventes-graphique-2.svg");
  changer(champ("Format"), "png");
  expect(champ("Fichier").value).toBe("ventes-graphique.png");
  changer(champ("Format"), "svg");
  expect(champ("Fichier").value).toBe("ventes-graphique-2.svg");
  // Un nom que l'utilisateur a changé ne garde que l'extension.
  changer(champ("Fichier"), "g/mon.svg");
  changer(champ("Format"), "png");
  expect(champ("Fichier").value).toBe("g/mon.png");
});

test("REQ273_AC1_creation_ferme_le_dialogue_et_ouvre_l_image_sans_rendre_le_focus_a_la_cellule", async () => {
  fauxServeur();
  const { el, bouton, ouvrirImage, retourFocus } = await ouvrir();
  bouton("Créer").click();
  await attendre();
  expect(el.isConnected).toBe(false);
  expect(ouvrirImage).toHaveBeenCalledWith("ventes-graphique.svg");
  expect(retourFocus).not.toHaveBeenCalled();
});

const REGLAGES = {
  type: "line",
  title: "Ventes",
  x_label: "Mois",
  legend: true,
  series: [{ name: "f", function: "sin(x)", from: 0, to: 3 }],
};

function modifier({ ecrire } = {}) {
  appels = [];
  vi.stubGlobal("fetch", async (url, options) => {
    appels.push([String(url), options?.method, options?.body]);
    return ecrire ? ecrire(JSON.parse(options.body)) : Response.json({ chemin: JSON.parse(options.body).chemin });
  });
  const ligne = document.createElement("button");
  document.body.append(ligne);
  const retourFocus = vi.fn(() => ligne.focus());
  const ouvrirImage = vi.fn();
  ouvrirModification("g/v.svg", REGLAGES, { retourFocus, ouvrir: ouvrirImage });
  const el = document.querySelector("dialog");
  const champ = (libelle) => [...el.querySelectorAll("input, select")].find((c) => c.labels[0]?.textContent === libelle);
  const bouton = (nom) => [...el.querySelectorAll("button")].find((b) => b.textContent === nom);
  return { el, champ, bouton, retourFocus, ouvrirImage, ligne };
}

test("REQ274_AC8_AC5_dialogue_Modifier_rempli_avec_aide_role_et_Echap_rend_le_focus_a_la_ligne", () => {
  const { el, champ, bouton, retourFocus, ouvrirImage, ligne } = modifier();
  expect(el.getAttribute("aria-labelledby")).toBe(el.querySelector("h2").id);
  expect(el.querySelector("h2").textContent).toBe("Modifier le graphique");
  expect(bouton("Enregistrer")).toBeDefined();
  expect(bouton("Créer")).toBeUndefined();
  expect(champ("Fichier").value).toBe("g/v.svg");
  expect(el.textContent).toContain("Gardez ce chemin pour redessiner l'image, ou changez-le pour en écrire une autre.");
  expect(champ("Type").value).toBe("line");
  expect(champ("Titre").value).toBe("Ventes");
  expect(el.querySelector("[data-cle=fonction]").value).toBe("sin(x)");
  el.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(retourFocus).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(ligne);
  expect(ouvrirImage).not.toHaveBeenCalled();
  expect(appels).toEqual([]);
});

test("REQ274_AC3_AC8_meme_chemin_remplace_sans_nom_pris_et_ouvre_l_image_ecrite_avec_les_titres_d_axes_gardes", async () => {
  const { el, champ, bouton, ouvrirImage, retourFocus } = modifier();
  changer(champ("Type"), "area");
  changer(el.querySelector("[data-cle=fonction]"), "cos(x)");
  bouton("Enregistrer").click();
  await attendre();
  const corps = JSON.parse(appels[0][2]);
  expect(corps.chemin).toBe("g/v.svg");
  expect(corps.remplacer).toBe(true);
  expect(corps.parametres.type).toBe("area");
  expect(corps.parametres.x_label).toBe("Mois");
  expect(corps.parametres.series).toEqual([{ name: "f", function: "cos(x)", from: 0, to: 3 }]);
  expect(el.isConnected).toBe(false);
  expect(el.textContent).not.toContain("Ce nom est déjà pris");
  expect(ouvrirImage).toHaveBeenCalledWith("g/v.svg");
  expect(retourFocus).not.toHaveBeenCalled();
});

test("REQ274_AC3_autre_chemin_ecrit_une_nouvelle_image_sans_remplacer_et_un_nom_pris_est_refuse_sous_le_champ", async () => {
  const a = modifier();
  changer(a.champ("Fichier"), "g/w.svg");
  a.bouton("Enregistrer").click();
  await attendre();
  const corps = JSON.parse(appels[0][2]);
  expect([corps.chemin, corps.remplacer]).toEqual(["g/w.svg", false]);
  expect(a.ouvrirImage).toHaveBeenCalledWith("g/w.svg");
  document.body.replaceChildren();
  const b = modifier({ ecrire: () => Response.json({ cause: "existe", message: "Ce nom est déjà pris. Choisissez-en un autre." }, { status: 409 }) });
  changer(b.champ("Fichier"), "g/w.svg");
  b.bouton("Enregistrer").click();
  await attendre();
  expect(b.champ("Fichier").getAttribute("aria-invalid")).toBe("true");
  expect(b.el.textContent).toContain("Ce nom est déjà pris. Choisissez-en un autre.");
  expect(b.ouvrirImage).not.toHaveBeenCalled();
});
