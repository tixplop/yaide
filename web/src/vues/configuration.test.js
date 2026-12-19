import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { ouvrirConfiguration } from "./configuration.js";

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
  vi.unstubAllGlobals();
});

const attendre = () => new Promise((r) => setTimeout(r, 0));

const REGLAGES_AGENT = { providers: [], profils: [], demanderAvantCommande: "toujours", fichierConfig: "/home/ana/.config/yaide/config.json", configIllisible: false };

/** Faux serveur : `lecture` rend la réponse à un GET, `ecriture` à un PUT ; `ecritures` garde les corps écrits. */
function faux({ lecture, ecriture } = {}) {
  const etat = { ecritures: [], lectures: 0, fichier: lecture };
  const fetch = vi.fn(async (url, opts = {}) => {
    if (String(url) === "/api/agent/reglages") return { ok: true, status: 200, json: async () => REGLAGES_AGENT };
    if (String(url).startsWith("/api/fichier?chemin=") && decodeURIComponent(String(url)).endsWith("interface.json")) {
      if (opts.method === "PUT") {
        if (ecriture) return ecriture(opts);
        etat.ecritures.push(opts.body);
        etat.fichier = opts.body;
        return { ok: true, status: 200, json: async () => ({ version: "v2" }) };
      }
      etat.lectures++;
      if (typeof etat.fichier === "string") return { ok: true, status: 200, text: async () => etat.fichier, headers: { get: () => "v1" } };
      if (etat.fichier instanceof Error) throw etat.fichier;
      if (etat.fichier) return etat.fichier;
      return { ok: false, status: 404, json: async () => ({ cause: "introuvable", message: "Fichier introuvable." }) };
    }
    if (String(url).startsWith("/api/fichier?chemin=")) return { ok: false, status: 404, json: async () => ({ cause: "introuvable", message: "Fichier introuvable." }) };
    return { ok: false, status: 500, json: async () => ({ cause: "erreur", message: "x" }) };
  });
  vi.stubGlobal("fetch", fetch);
  return etat;
}

const dlg = () => document.querySelector("dialog");
const select = (nom) => [...dlg().querySelectorAll("select")].find((s) => s.labels[0].textContent === nom);
const caseA = (nom) => [...dlg().querySelectorAll("input[type=checkbox]")].find((s) => s.labels[0].textContent === nom);
const bouton = (nom) => [...dlg().querySelectorAll("button")].find((b) => b.textContent === nom);
const choisir = (s, texte) => {
  s.value = texte;
  s.dispatchEvent(new Event("change", { bubbles: true }));
};
const cocher = (c) => c.click();
const MCP = "Brancher Claude et opencode lancés par Yaide";
const OK = "Préférences enregistrées. Rechargez la page pour les appliquer.";

async function ouvrir(options = {}) {
  const p = ouvrirConfiguration({ couleurParDefaut: "#1f9391", ...options });
  await attendre();
  await attendre();
  return p;
}

test("REQ071_AC1_sans_fichier_valeurs_par_defaut_sans_ecriture", async () => {
  const etat = faux();
  await ouvrir();
  for (const n of ["Panneau de gauche", "Zone des shells", "Colonne de l'agent"]) expect(select(n).value).toBe("Comme la dernière fois");
  for (const n of ["Recherche", "Git", "Shells", "Agents", "Claude"]) expect(caseA(n).checked).toBe(true);
  expect(dlg().querySelector("[role=alert]")).toBeNull();
  expect(etat.ecritures).toEqual([]);
  expect(fetch.mock.calls.every(([, o]) => (o?.method ?? "GET") === "GET")).toBe(true);
});

test("REQ071_AC2_AC6_valeurs_lues_sur_le_disque_a_chaque_ouverture", async () => {
  const etat = faux({ lecture: '{ "replis": { "panneau": true, "agent": false }, "fonctions": { "git": false } }' });
  let p = await ouvrir();
  expect(select("Panneau de gauche").value).toBe("Replié");
  expect(select("Colonne de l'agent").value).toBe("Déplié");
  expect(select("Zone des shells").value).toBe("Comme la dernière fois");
  expect(["Recherche", "Git", "Shells", "Agents", "Claude"].filter((n) => !caseA(n).checked)).toEqual(["Git"]);
  p.fermer();
  etat.fichier = '{ "fonctions": { "claude": false } }';
  p = await ouvrir();
  expect(select("Panneau de gauche").value).toBe("Comme la dernière fois");
  expect(caseA("Git").checked).toBe(true);
  expect(caseA("Claude").checked).toBe(false);
  expect(etat.lectures).toBe(2);
});

test("REQ071_AC7_AC14_illisible_defauts_alerte_et_remplacement", async () => {
  const etat = faux({ lecture: '{ "gti": {} }' });
  const surFermeture = vi.fn();
  let p = await ouvrir({ surFermeture });
  const alerte = dlg().querySelector("[role=alert]");
  expect(alerte.textContent).toBe(".yaide/interface.json est illisible. « Enregistrer » le remplacera par ces réglages.");
  expect(dlg().querySelector(".dialogue-contenu").firstElementChild.contains(alerte)).toBe(true);
  expect(select("Panneau de gauche").value).toBe("Comme la dernière fois");
  expect(caseA("Git").checked).toBe(true);
  expect(document.activeElement).toBe(select("Panneau de gauche"));
  p.fermer();
  expect(etat.ecritures).toEqual([]);
  expect(surFermeture).toHaveBeenCalledTimes(1);
  p = await ouvrir();
  bouton("Enregistrer").click();
  await attendre();
  expect(etat.ecritures).toEqual(["{}\n"]);
  expect(dlg().querySelector("[role=alert]")).toBeNull();
  expect(dlg().querySelector("[role=tabpanel] [role=status]:not([aria-busy])").textContent).toBe(OK);
});

test("REQ071_AC9_AC16_coupure_a_l_enregistrement_saisie_gardee", async () => {
  const etat = faux({ lecture: "{ nope", ecriture: async () => { throw new TypeError("coupure"); } });
  await ouvrir();
  caseA("Git").click();
  choisir(select("Zone des shells"), "Replié");
  const avant = bouton("Enregistrer");
  avant.focus();
  avant.click();
  await attendre();
  await attendre();
  const alertes = [...dlg().querySelectorAll("[role=alert]")].map((a) => a.textContent);
  expect(alertes).toEqual([expect.stringContaining("illisible"), "Connexion perdue. Réessayez au retour."]);
  // Le message est sous les cases.
  const msg = dlg().querySelectorAll("[role=alert]")[1];
  const derniereCase = caseA("Claude");
  expect(derniereCase.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(caseA("Git").checked).toBe(false);
  expect(select("Zone des shells").value).toBe("Replié");
  expect(etat.ecritures).toEqual([]);
  expect(document.activeElement).toBe(bouton("Enregistrer"));
  expect(bouton("Enregistrer").disabled).toBe(false);
  expect(bouton("Fermer").disabled).toBe(false);
  expect(champCouleur().disabled).toBe(false);
  expect(pastille().disabled).toBe(false);
});

test("REQ071_AC9_echec_serveur_dit_la_raison", async () => {
  faux({ ecriture: async () => ({ ok: false, status: 403, json: async () => ({ cause: "interdit", message: "Écriture refusée." }) }) });
  await ouvrir();
  bouton("Enregistrer").click();
  await attendre();
  expect(dlg().querySelector("[role=alert]").textContent).toBe("Enregistrement impossible : Écriture refusée.");
});

test("REQ071_AC17_coupure_a_l_ouverture", async () => {
  faux({ lecture: new TypeError("coupure") });
  await ouvrir();
  expect(dlg().querySelector("[role=tabpanel]:not([hidden]) [role=alert]").textContent).toBe("Connexion perdue. Réessayez au retour.");
  expect(dlg().querySelector("[role=tabpanel]:not([hidden])").querySelector("select, input[type=checkbox], fieldset")).toBeNull();
  expect(bouton("Enregistrer").disabled).toBe(true);
  expect(document.activeElement).toBe(bouton("Fermer"));
  document.body.replaceChildren();
  faux({ lecture: { ok: false, status: 500, json: async () => ({ cause: "erreur", message: "Disque plein." }) } });
  await ouvrir();
  expect(dlg().querySelector("[role=tabpanel]:not([hidden]) [role=alert]").textContent).toBe("Impossible de lire .yaide/interface.json : Disque plein.");
  expect(bouton("Enregistrer").disabled).toBe(true);
  expect(document.activeElement).toBe(bouton("Fermer"));
});

test("REQ071_AC10_AC12_AC13_role_nom_ordre_et_focus", async () => {
  faux();
  const p = ouvrirConfiguration({ couleurParDefaut: "#1f9391" });
  const d = dlg();
  expect(d.textContent).toContain("Chargement…");
  expect(bouton("Enregistrer").disabled).toBe(true);
  await attendre();
  await attendre();
  expect(d.getAttribute("aria-labelledby")).toBeTruthy();
  expect(document.getElementById(d.getAttribute("aria-labelledby")).textContent).toBe("Configuration");
  expect(d.querySelector("h2").textContent).toBe("Configuration");
  expect(document.getElementById(d.querySelector("[role=tabpanel]").getAttribute("aria-describedby")).textContent).toBe("Dans .yaide/interface.json. Appliquées au prochain chargement de la page.");
  const fieldsets = d.querySelectorAll("[role=tabpanel]:not([hidden]) fieldset");
  expect([...fieldsets].map((f) => f.querySelector("legend").textContent)).toEqual(["À l'ouverture de la page", "Fonctions", "Onglet du navigateur", "Serveur MCP de Yaide"]);
  expect([...fieldsets[2].querySelectorAll("input[type=text]")].map((i) => i.labels[0].textContent)).toEqual(["Couleur de l'onglet"]);
  expect([...fieldsets[0].querySelectorAll("select")].map((s) => s.labels[0].textContent)).toEqual(["Panneau de gauche", "Zone des shells", "Colonne de l'agent"]);
  for (const s of fieldsets[0].querySelectorAll("select")) expect([...s.options].map((o) => o.textContent)).toEqual(["Comme la dernière fois", "Déplié", "Replié"]);
  expect([...fieldsets[1].querySelectorAll("input")].map((i) => i.labels[0].textContent)).toEqual(["Recherche", "Git", "Shells", "Agents", "Claude"]);
  expect(document.getElementById(fieldsets[1].getAttribute("aria-describedby")).textContent).toBe("Une fonction décochée disparaît de l'interface. Rien n'est effacé.");
  expect([...d.querySelectorAll(".dialogue-actions button")].map((b) => b.textContent)).toEqual(["Fermer", "Enregistrer"]);
  expect(d.querySelectorAll(":disabled")).toHaveLength(0);
  expect(document.activeElement).toBe(select("Panneau de gauche"));
  // REQ071_AC12 : l'ordre de Tab suit l'ordre affiché, le champ de couleur après « Claude » puis « Fermer ».
  const tabulables = [...d.querySelectorAll("[role=tabpanel]:not([hidden]) :is(select, input, button), .dialogue-actions button")].filter((e) => e.tabIndex >= 0);
  expect(tabulables.map((e) => e.labels?.[0]?.textContent ?? e.textContent)).toEqual([
    "Panneau de gauche", "Zone des shells", "Colonne de l'agent", "Recherche", "Git", "Shells", "Agents", "Claude", "Couleur de l'onglet", MCP, "Fermer", "Enregistrer",
  ]);
  // Entrée n'enregistre pas.
  const entree = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  caseA("Git").dispatchEvent(entree);
  expect(entree.defaultPrevented).toBe(true);
  expect(fetch.mock.calls.every(([, o]) => (o?.method ?? "GET") === "GET")).toBe(true);
  // Échap ferme sans écrire.
  const surAnnuler = new Event("cancel", { cancelable: true });
  d.dispatchEvent(surAnnuler);
  expect(document.querySelector("dialog")).toBeNull();
  p.fermer();
});

test("REQ071_AC3_enregistre_le_fichier_minimal_pendant_l_ecriture_boutons_gardes", async () => {
  let fin;
  const etat = faux({
    ecriture: (opts) => new Promise((r) => { fin = () => r({ ok: true, status: 200, json: async () => ({ version: "v2" }) }); etat.ecritures.push(opts.body); }),
  });
  await ouvrir();
  cocher(caseA("Shells"));
  choisir(select("Panneau de gauche"), "Replié");
  bouton("Enregistrer").click();
  await attendre();
  expect(bouton("Enregistrement…").disabled).toBe(true);
  expect(bouton("Fermer").disabled).toBe(true);
  expect(champCouleur().disabled).toBe(true);
  expect(pastille().disabled).toBe(true);
  expect(etat.ecritures).toEqual(['{\n  "replis": {\n    "panneau": true\n  },\n  "fonctions": {\n    "shells": false\n  }\n}\n']);
  fin();
  await attendre();
  expect(bouton("Enregistrer").disabled).toBe(false);
  expect(bouton("Fermer").disabled).toBe(false);
});

test("REQ071_AC11_AC15_reussite_focus_et_message_retire", async () => {
  const etat = faux({ lecture: "{ cassé" });
  await ouvrir();
  const b = bouton("Enregistrer");
  b.focus();
  b.click();
  await attendre();
  await attendre();
  const statut = dlg().querySelector("[role=tabpanel] [role=status]:not([aria-busy])");
  expect(statut.textContent).toBe(OK);
  expect(dlg().querySelector("[role=alert]")).toBeNull();
  expect(document.activeElement).toBe(bouton("Enregistrer"));
  expect(dlg().isConnected && dlg().hasAttribute("open")).toBe(true);
  expect(etat.ecritures).toEqual(["{}\n"]);
  // Un changement de case, puis de choix, retire le message.
  caseA("Git").click();
  expect(dlg().querySelector("[role=tabpanel] [role=status]:not([aria-busy])")).toBeNull();
  bouton("Enregistrer").click();
  await attendre();
  await attendre();
  expect(dlg().querySelector("[role=tabpanel] [role=status]:not([aria-busy])")).not.toBeNull();
  choisir(select("Colonne de l'agent"), "Déplié");
  expect(dlg().querySelector("[role=tabpanel] [role=status]:not([aria-busy])")).toBeNull();
});

test("REQ116_AC5_dialogue_nomme_deux_onglets_fleches_et_fermeture_rend_le_focus", async () => {
  faux();
  const avant = document.createElement("button");
  document.body.append(avant);
  avant.focus();
  const surFermeture = vi.fn(() => avant.focus());
  ouvrirConfiguration({ surFermeture });
  await attendre();
  await attendre();
  const d = dlg();
  expect(d.getAttribute("aria-modal")).toBe("true");
  expect(d.getAttribute("aria-labelledby")).toBeTruthy();
  const onglets = [...d.querySelectorAll("[role=tab]")];
  expect(onglets.map((o) => o.textContent)).toEqual(["Interface", "Couleurs markdown", "Agent"]);
  const panneaux = onglets.map((o) => document.getElementById(o.getAttribute("aria-controls")));
  panneaux.forEach((p, i) => {
    expect(p.getAttribute("role")).toBe("tabpanel");
    expect(p.getAttribute("aria-labelledby")).toBe(onglets[i].id);
  });
  expect(onglets[0].getAttribute("aria-selected")).toBe("true");
  expect(panneaux[0].hidden).toBe(false);
  expect(panneaux[1].hidden).toBe(true);
  onglets[0].focus();
  onglets[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  expect(onglets[1].getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(onglets[1]);
  expect(panneaux[1].hidden).toBe(false);
  expect(panneaux[1].textContent).toContain("Palettes suggérées");
  expect([...d.querySelectorAll(".dialogue-actions button")].map((b) => b.textContent)).toEqual(["Fermer", "Enregistrer"]);
  onglets[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  expect(onglets[0].getAttribute("aria-selected")).toBe("true");
  expect([...d.querySelectorAll(".dialogue-actions button")].map((b) => b.textContent)).toEqual(["Fermer", "Enregistrer"]);
  bouton("Fermer").click();
  expect(surFermeture).toHaveBeenCalledTimes(1);
  expect(document.querySelector("dialog")).toBeNull();
  expect(document.activeElement).toBe(avant);
});

test("REQ116_AC5_echap_ferme", async () => {
  faux();
  const surFermeture = vi.fn();
  ouvrirConfiguration({ surFermeture });
  await attendre();
  dlg().dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(surFermeture).toHaveBeenCalledTimes(1);
  expect(document.querySelector("dialog")).toBeNull();
});

const champCouleur = () => [...dlg().querySelectorAll("input[type=text]")].find((i) => i.labels[0]?.textContent === "Couleur de l'onglet");
const pastille = () => dlg().querySelector("input[type=color]");
const REFUS = "Saisissez une couleur au format #rrggbb, ou laissez le champ vide.";
const taper = (c, v) => {
  c.value = v;
  c.dispatchEvent(new Event("input", { bubbles: true }));
};

test("REQ071_AC18_couleur_lue_en_minuscules_ou_vide_sans_message", async () => {
  faux({ lecture: '{ "couleur": "#2E7D32" }' });
  await ouvrir();
  expect(champCouleur().value).toBe("#2e7d32");
  expect(pastille().value).toBe("#2e7d32");
  document.body.replaceChildren();
  faux({ lecture: '{ "couleur": "vert", "fonctions": { "git": false } }' });
  await ouvrir();
  expect(champCouleur().value).toBe("");
  expect(caseA("Git").checked).toBe(false);
  expect(dlg().querySelector("[role=alert]")).toBeNull();
});

test("REQ071_AC19_enregistre_la_couleur_en_minuscules_apres_fonctions_et_la_retire_si_videe", async () => {
  const etat = faux();
  await ouvrir();
  caseA("Shells").click();
  taper(champCouleur(), "#2E7D32");
  bouton("Enregistrer").click();
  await attendre();
  await attendre();
  expect(etat.ecritures).toEqual(['{\n  "fonctions": {\n    "shells": false\n  },\n  "couleur": "#2e7d32"\n}\n']);
  taper(champCouleur(), "");
  bouton("Enregistrer").click();
  await attendre();
  await attendre();
  expect(etat.ecritures[1]).toBe('{\n  "fonctions": {\n    "shells": false\n  }\n}\n');
});

test("REQ071_AC20_AC21_refus_sans_ecriture_message_alerte_focus_et_depart_a_la_frappe", async () => {
  const etat = faux({ lecture: '{ "couleur": "#2e7d32" }' });
  await ouvrir({ couleurParDefaut: "#1f9391" });
  for (const mauvaise of ["vert", "#2e7d3", "#2e7"]) {
    taper(champCouleur(), mauvaise);
    expect(pastille().classList.contains("vide")).toBe(true);
    bouton("Enregistrer").focus();
    bouton("Enregistrer").click();
    await attendre();
    expect(etat.ecritures).toEqual([]);
    const c = champCouleur();
    expect(c.value).toBe(mauvaise);
    expect(c.getAttribute("aria-invalid")).toBe("true");
    const alerte = dlg().querySelector("[role=alert]");
    expect(alerte.textContent).toBe(REFUS);
    expect(c.getAttribute("aria-describedby").split(" ")[0]).toBe(alerte.id);
    expect(document.activeElement).toBe(bouton("Enregistrer"));
    expect(dlg().querySelector("[role=status]")).toBeNull();
    taper(champCouleur(), mauvaise + "0");
    expect(dlg().querySelector("[role=alert]")).toBeNull();
    expect(champCouleur().hasAttribute("aria-invalid")).toBe(false);
  }
  // Un refus n'est pas un succès : une couleur valide s'enregistre ensuite.
  taper(champCouleur(), "#2e7d33");
  bouton("Enregistrer").click();
  await attendre();
  await attendre();
  expect(etat.ecritures).toEqual(['{\n  "couleur": "#2e7d33"\n}\n']);
});

test("REQ071_AC21_champ_etiquette_pastille_hors_tab_aide_et_couleur_calculee", async () => {
  faux();
  await ouvrir({ couleurParDefaut: "#1f9391" });
  const c = champCouleur();
  expect(c.type).toBe("text");
  expect(c.value).toBe("");
  expect(c.placeholder).toBe("calculée");
  expect(pastille().value).toBe("#1f9391");
  expect(pastille().classList.contains("vide")).toBe(false);
  expect(pastille().tabIndex).toBe(-1);
  expect(pastille().getAttribute("aria-label")).toBe("Choisir : Couleur de l'onglet");
  expect(document.getElementById(c.getAttribute("aria-describedby")).textContent).toBe("Le fond de l'icône de l'onglet, pour reconnaître ce projet. Vide : la couleur calculée, #1f9391.");
  taper(c, "#2e7");
  expect(pastille().classList.contains("vide")).toBe(true);
});

test("REQ071_AC22_AC23_AC24_case_mcp_lue_enregistree_et_decrite", async () => {
  const etat = faux();
  await ouvrir();
  const c = caseA(MCP);
  // AC-071-24 : checkbox liée à son label, seule dans le dernier fieldset.
  const groupes = dlg().querySelectorAll("[role=tabpanel]:not([hidden]) fieldset");
  const dernier = groupes[groupes.length - 1];
  expect(dernier.querySelector("legend").textContent).toBe("Serveur MCP de Yaide");
  expect([...dernier.querySelectorAll("input")]).toEqual([c]);
  expect(c.disabled).toBe(false);
  // AC-071-23 : aide liée.
  expect(document.getElementById(c.getAttribute("aria-describedby")).textContent).toBe(
    "Les sessions Claude et opencode lancées par Yaide reçoivent ses outils. Compte pour les sessions ouvertes ensuite ; pour opencode, après une relance de Yaide.",
  );
  // AC-071-22 : décochée sans fichier ; cocher, enregistrer.
  expect(c.checked).toBe(false);
  c.focus();
  c.click();
  expect(c.checked).toBe(true);
  bouton("Enregistrer").click();
  await attendre();
  await attendre();
  expect(etat.ecritures).toEqual(['{\n  "mcpYaide": true\n}\n']);
  expect(dlg().querySelector("[role=status]").textContent).toBe(OK);
  // changer la case retire le message ; décocher retire la clé.
  c.click();
  expect(dlg().querySelector("[role=status]")).toBeNull();
  bouton("Enregistrer").click();
  await attendre();
  await attendre();
  expect(etat.ecritures[1]).toBe("{}\n");
});

test("REQ071_AC22_case_mcp_suit_le_fichier_et_garde_les_autres_reglages", async () => {
  const etat = faux({ lecture: '{ "fonctions": { "claude": false }, "mcpYaide": true }' });
  await ouvrir();
  expect(caseA(MCP).checked).toBe(true);
  // AC-071-24 : jamais désactivée, même avec Claude désactivé.
  expect(caseA("Claude").checked).toBe(false);
  expect(caseA(MCP).disabled).toBe(false);
  choisir(select("Panneau de gauche"), "Replié");
  bouton("Enregistrer").click();
  await attendre();
  await attendre();
  expect(etat.ecritures).toEqual(['{\n  "replis": {\n    "panneau": true\n  },\n  "fonctions": {\n    "claude": false\n  },\n  "mcpYaide": true\n}\n']);
  document.body.replaceChildren();
  faux({ lecture: '{ "mcpYaide": false }' });
  await ouvrir();
  expect(caseA(MCP).checked).toBe(false);
});
