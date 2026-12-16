import { afterEach, expect, test, vi } from "vitest";
import { vueAgents } from "./agents.js";

const prochaines = vi.hoisted(() => vi.fn(async () => ({ dates: [] })));
vi.mock("../api.js", async (orig) => ({ ...(await orig()), prochainesFoisCron: prochaines }));

// jsdom n'implémente pas <dialog> modal : on simule ouverture et fermeture.
HTMLDialogElement.prototype.showModal ??= function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function () {
  this.removeAttribute("open");
};

afterEach(() => document.body.replaceChildren());

const attendre = () => new Promise((r) => setTimeout(r, 0));
const taper = (el, texte) => {
  el.value = texte;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const PROFILS = [
  { id: "p1", nom: "sonnet", defaut: true },
  { id: "p2", nom: "rapide", defaut: false },
];
const RELECTEUR = { dossier: "relecteur", nom: "Relecteur", avatar: "🦉", couleur: "vert", profil: "p1" };
const TESTEUR = { dossier: "testeur", nom: "Testeur", avatar: "", couleur: "orange" };

/** Fausse `api` : l'état est tenu ici, comme le ferait le serveur. */
function fausseApi(initiaux = [], { erreurs = [], profils = PROFILS, refus = {} } = {}) {
  const etat = { agents: structuredClone(initiaux), erreurs, profils, envoyes: [] };
  return {
    etat,
    supprimerAgent: vi.fn(async (dossier) => {
      if (refus[dossier]) return refus[dossier];
      etat.agents = etat.agents.filter((a) => a.dossier !== dossier);
      return {};
    }),
    listerAgents: vi.fn(async () => ({ agents: structuredClone(etat.agents), erreurs: etat.erreurs })),
    reglagesAgent: vi.fn(async () => ({ providers: [], profils: structuredClone(etat.profils), erreur: null })),
    enregistrerAgent: vi.fn(async (saisie) => {
      etat.envoyes.push(saisie);
      const dossier = saisie.dossier ?? saisie.nom.toLowerCase();
      const agent = { ...saisie, dossier };
      const i = etat.agents.findIndex((a) => a.dossier === dossier);
      if (i >= 0) etat.agents[i] = agent;
      else etat.agents.push(agent);
      etat.agents.sort((a, b) => a.nom.toLowerCase().localeCompare(b.nom.toLowerCase()));
      return agent;
    }),
  };
}

async function ouvrir(initiaux, options, extra = {}) {
  const api = options?.api ?? fausseApi(initiaux, options);
  const surFichier = vi.fn();
  const surDemarrer = vi.fn();
  const vue = vueAgents({ api, surFichier, surDemarrer, ...extra });
  document.body.append(vue.corps);
  await vue.afficher();
  await attendre();
  const c = vue.corps;
  const bouton = (nom) => [...c.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === nom || b.textContent === nom);
  const champ = (libelle) => {
    const l = [...c.querySelectorAll("label")].find((x) => x.textContent === libelle);
    return l && c.querySelector(`#${l.htmlFor}`);
  };
  const cases = () => [...c.querySelectorAll("input[type=checkbox]")];
  const erreurDe = (el) => c.querySelector(`#${el.getAttribute("aria-describedby").split(" ").find((i) => i.endsWith("-erreur"))}`)?.textContent;
  return { api, vue, c, bouton, champ, cases, erreurDe, surFichier, surDemarrer };
}

test("REQ064_AC1_AC11_liste_alphabetique_avatar_nom_modifier", async () => {
  const { c, cases, bouton } = await ouvrir([RELECTEUR, TESTEUR]);
  expect(c.querySelector(".ya-agents-compte").textContent).toBe("2 agents");
  expect(cases().map((x) => x.labels[0].textContent)).toEqual(["🦉Relecteur", "TTesteur"]);
  const ligne = cases()[0].closest(".ya-check-row");
  expect(ligne.querySelector(".ya-avatar").getAttribute("aria-hidden")).toBe("true");
  expect(ligne.querySelector(".ya-avatar").style.getPropertyValue("--c")).toBe("var(--agent-vert)");
  expect(ligne.querySelector("button").getAttribute("aria-label")).toBe("Modifier Relecteur");
  expect(bouton("Modifier Testeur")).toBeTruthy();
  expect(bouton("Nouvel agent")).toBeTruthy();
  expect(c.querySelector("h2")).toBeNull();
  // Un clic sur le nom coche la case.
  cases()[1].closest("label").querySelector(".nom").click();
  expect(cases()[1].checked).toBe(true);
  // Un agent seul : « 1 agent ».
  const un = await ouvrir([RELECTEUR]);
  expect(un.c.querySelector(".ya-agents-compte").textContent).toBe("1 agent");
});

test("REQ064_AC2_AC12_aucun_agent_focus_sur_nouvel_agent", async () => {
  const { c, bouton, cases } = await ouvrir([]);
  expect(c.textContent).toContain("Aucun agent.");
  expect(cases()).toHaveLength(0);
  expect(c.querySelector(".ya-agents-pied")).toBeNull();
  const b = c.querySelector(".indication button");
  expect(b.textContent).toBe("Nouvel agent");
  expect(document.activeElement).toBe(b);
  expect(bouton("Nouvel agent")).toBeTruthy();
});

test("REQ064_AC12_ordre_de_tab_de_la_liste", async () => {
  const { c, cases } = await ouvrir([RELECTEUR, TESTEUR]);
  expect(document.activeElement).toBe(cases()[0]);
  const noms = () => [...c.querySelectorAll("button, input")].map((e) => e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent);
  expect(noms()).toEqual(["Nouvel agent", "🦉Relecteur", "Modifier Relecteur", "TTesteur", "Modifier Testeur", "Démarrer une conversation"]);
  expect(c.querySelector(".ya-agents-pied button").disabled).toBe(true);
  cases()[0].click();
  expect(c.querySelector(".ya-agents-pied button").disabled).toBe(false);
});

test("REQ064_AC13_fiche_nouvel_agent", async () => {
  const { c, bouton, champ } = await ouvrir([RELECTEUR]);
  bouton("Nouvel agent").click();
  expect(c.querySelector(".ya-agents-barre").textContent).toBe("Nouvel agent");
  expect(bouton("Retour aux agents")).toBeTruthy();
  expect(document.activeElement).toBe(champ("Nom"));
  expect(champ("Nom").value).toBe("");
  expect(champ("Avatar").value).toBe("");
  expect([...c.querySelectorAll("fieldset input")].map((r) => [r.getAttribute("aria-label"), r.checked])).toEqual([
    ["Violet", true], ["Vert", false], ["Orange", false], ["Rose", false], ["Sarcelle", false], ["Gris", false],
  ]);
  expect(champ("Profil").value).toBe("Profil par défaut");
  expect(bouton("AGENTS.md").disabled).toBe(true);
  expect(bouton("PERSONA.md").disabled).toBe(true);
  expect(bouton("MEMOIRE.md").disabled).toBe(true);
  expect(c.textContent).toContain("Enregistrez l'agent pour créer ses fichiers.");
  expect(bouton("Enregistrer")).toBeTruthy();
});

test("REQ064_AC14_cree_puis_enregistre", async () => {
  const { api, c, bouton, champ } = await ouvrir([]);
  bouton("Nouvel agent").click();
  taper(champ("Nom"), "Relecteur");
  champ("Nom").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await attendre();
  expect(api.etat.envoyes).toEqual([{ nom: "Relecteur", avatar: "", couleur: "violet" }]);
  const msg = c.querySelector(".message");
  expect(msg.textContent).toBe("Agent « Relecteur » créé.");
  expect(msg.getAttribute("role")).toBe("status");
  expect(c.querySelector(".ya-agents-barre .agents-nom").textContent).toBe("Relecteur");
  expect(c.querySelector(".ya-agents-barre .ya-avatar").textContent).toBe("R");
  expect(bouton("AGENTS.md").disabled).toBe(false);
  expect(bouton("PERSONA.md").disabled).toBe(false);
  expect(c.textContent).toContain("S'ouvrent dans l'éditeur.");
  expect(document.activeElement).toBe(champ("Nom"));
  // Le clic sur « Enregistrer » garde le focus sur le bouton, et dit « enregistré ».
  taper(champ("Nom"), "Relecteur 2");
  bouton("Enregistrer").focus();
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[1]).toEqual({ dossier: "relecteur", nom: "Relecteur 2", avatar: "", couleur: "violet" });
  expect(c.querySelector(".message").textContent).toBe("Agent « Relecteur 2 » enregistré.");
  expect(document.activeElement).toBe(bouton("Enregistrer"));
});

test("REQ064_AC5_AC15_erreurs_par_champ_focus_dans_nom_rien_envoye", async () => {
  const { api, bouton, champ, erreurDe } = await ouvrir([RELECTEUR]);
  bouton("Nouvel agent").click();
  taper(champ("Avatar"), "QA!");
  bouton("Enregistrer").click();
  await attendre();
  expect(erreurDe(champ("Nom"))).toBe("Donnez un nom à l'agent.");
  expect(erreurDe(champ("Avatar"))).toBe("Avatar : deux caractères au plus.");
  expect(champ("Nom").getAttribute("aria-invalid")).toBe("true");
  expect(champ("Avatar").getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(champ("Nom"));
  taper(champ("Nom"), "  relecteur ");
  bouton("Enregistrer").click();
  await attendre();
  expect(erreurDe(champ("Nom"))).toBe("Ce nom est déjà pris. Choisissez-en un autre.");
  expect(erreurDe(champ("Avatar"))).toBe("Avatar : deux caractères au plus.");
  expect(champ("Nom").value).toBe("  relecteur ");
  expect(api.enregistrerAgent).not.toHaveBeenCalled();
});

test("REQ064_AC5_refus_du_serveur_et_coupure", async () => {
  const api = fausseApi([]);
  const { bouton, champ, c } = await ouvrir(null, { api });
  bouton("Nouvel agent").click();
  taper(champ("Nom"), "Revue");
  api.enregistrerAgent.mockResolvedValueOnce({ cause: "invalide", message: "valeur refusée (profil)", champs: ["profil"] });
  bouton("Enregistrer").click();
  await attendre();
  expect(c.querySelector(".message").textContent).toBe("Enregistrement impossible : valeur refusée (profil).");
  expect(c.querySelector(".message").getAttribute("role")).toBe("alert");
  api.enregistrerAgent.mockResolvedValueOnce({ coupure: true });
  bouton("Enregistrer").click();
  await attendre();
  expect(c.querySelector(".message").textContent).toBe("Connexion perdue. Réessayez au retour.");
});

test("REQ064_AC16_retour_sans_question_focus_sur_modifier", async () => {
  const { api, c, bouton, champ, cases } = await ouvrir([RELECTEUR, TESTEUR]);
  cases()[1].click();
  bouton("Modifier Relecteur").click();
  expect(champ("Nom").value).toBe("Relecteur");
  expect(c.querySelector(".ya-agents-barre .agents-nom").textContent).toBe("Relecteur");
  expect(document.activeElement).toBe(champ("Nom"));
  taper(champ("Nom"), "Autre");
  bouton("Retour aux agents").click();
  await attendre();
  expect(document.querySelector("dialog")).toBeNull();
  expect(api.enregistrerAgent).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(bouton("Modifier Relecteur"));
  expect(cases()[0].labels[0].textContent).toContain("Relecteur");
  // Les cases cochées restent cochées, fiche comprise.
  expect(cases().map((x) => x.checked)).toEqual([false, true]);
  // Nouvel agent abandonné : le focus est sur « Nouvel agent » de la barre.
  bouton("Nouvel agent").click();
  bouton("Retour aux agents").click();
  await attendre();
  expect(document.activeElement).toBe(bouton("Nouvel agent"));
  // Agent disparu : le focus va sur la première case.
  bouton("Modifier Testeur").click();
  api.etat.agents = api.etat.agents.filter((a) => a.dossier !== "testeur");
  bouton("Retour aux agents").click();
  await attendre();
  expect(document.activeElement).toBe(cases()[0]);
  expect(c.querySelector(".ya-agents-compte").textContent).toBe("1 agent");
});

test("REQ064_AC16_nouvel_agent_enregistre_puis_retour_sur_son_modifier", async () => {
  const { bouton, champ } = await ouvrir([RELECTEUR]);
  bouton("Nouvel agent").click();
  taper(champ("Nom"), "Testeur");
  bouton("Enregistrer").click();
  await attendre();
  bouton("Retour aux agents").click();
  await attendre();
  expect(document.activeElement).toBe(bouton("Modifier Testeur"));
});

test("REQ064_AC17_agent_json_illisible", async () => {
  const chemin = ".yaide/agents/revue/agent.json";
  const { c, cases } = await ouvrir([RELECTEUR, TESTEUR], { erreurs: [chemin, ".yaide/agents/autre/agent.json"] });
  const alertes = [...c.querySelectorAll("[role=alert]")];
  expect(alertes.map((a) => a.textContent)).toEqual([
    `${chemin} est illisible. Corrigez-le, puis rouvrez Agents.`,
    ".yaide/agents/autre/agent.json est illisible. Corrigez-le, puis rouvrez Agents.",
  ]);
  expect(cases()).toHaveLength(2);
  expect(cases().every((x) => !x.checked)).toBe(true);
  expect(document.activeElement).toBe(cases()[0]);
  expect(c.textContent).toContain("Cochez un ou plusieurs agents.");
  // Aucun agent lisible : le message est au-dessus de « Aucun agent. ».
  const vide = await ouvrir([], { erreurs: [chemin] });
  const kids = [...vide.c.children].map((e) => e.className.split(" ")[0]);
  expect(kids.indexOf("message")).toBeGreaterThan(-1);
  expect(kids.indexOf("message")).toBeLessThan(kids.indexOf("indication"));
});

test("REQ065_AC2_AC8_avatar_vide_emoji_qa_et_trois_refuse", async () => {
  const { c, bouton, champ } = await ouvrir([]);
  bouton("Nouvel agent").click();
  const apercu = () => c.querySelector(".agents-ligne-avatar .ya-avatar");
  expect(apercu().textContent).toBe("");
  taper(champ("Nom"), "Testeur");
  expect(apercu().textContent).toBe("T");
  taper(champ("Avatar"), "🦉");
  expect(apercu().textContent).toBe("🦉");
  taper(champ("Avatar"), "QA");
  expect(apercu().textContent).toBe("QA");
  taper(champ("Avatar"), "QA!");
  expect(apercu().textContent).toBe("T");
  expect(c.textContent).toContain("Un ou deux caractères. Vide : la première lettre du nom.");
  c.querySelector("input[aria-label=Orange]").click();
  expect(apercu().style.getPropertyValue("--c")).toBe("var(--agent-orange)");
  // Un avatar « QA » est accepté et envoyé.
  taper(champ("Avatar"), "QA");
  bouton("Enregistrer").click();
  await attendre();
  expect(c.querySelector(".message").textContent).toBe("Agent « Testeur » créé.");
});

test("REQ065_AC5_AC9_profil_par_defaut_et_ordre_des_profils", async () => {
  const sansProfil = { ...RELECTEUR, profil: "supprime" };
  const { c, bouton, champ, api } = await ouvrir([RELECTEUR, sansProfil && { ...TESTEUR, profil: "p2" }, { dossier: "x", nom: "Zed", avatar: "", couleur: "gris", profil: "supprime" }]);
  bouton("Modifier Relecteur").click();
  expect([...champ("Profil").options].map((o) => o.textContent)).toEqual(["Profil par défaut", "sonnet", "rapide"]);
  expect(champ("Profil").value).toBe("sonnet");
  bouton("Retour aux agents").click();
  await attendre();
  bouton("Modifier Testeur").click();
  expect(champ("Profil").value).toBe("rapide");
  bouton("Retour aux agents").click();
  await attendre();
  bouton("Modifier Zed").click();
  expect(champ("Profil").value).toBe("Profil par défaut");
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[0]).toEqual({ dossier: "x", nom: "Zed", avatar: "", couleur: "gris" });
  // Choisir un profil l'envoie.
  champ("Profil").value = "rapide";
  champ("Profil").dispatchEvent(new Event("change", { bubbles: true }));
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[1].profil).toBe("p2");
  expect(c.querySelector(".message").textContent).toBe("Agent « Zed » enregistré.");
});

test("REQ066_AC6_fichiers_ouvrent_et_la_fiche_reste", async () => {
  const { c, bouton, champ, surFichier } = await ouvrir([RELECTEUR]);
  bouton("Modifier Relecteur").click();
  expect(c.textContent).toContain("S'ouvrent dans l'éditeur.");
  taper(champ("Nom"), "Nom tapé");
  bouton("PERSONA.md").click();
  bouton("AGENTS.md").click();
  expect(surFichier.mock.calls).toEqual([[".yaide/agents/relecteur/PERSONA.md"], [".yaide/agents/relecteur/AGENTS.md"]]);
  expect(champ("Nom").value).toBe("Nom tapé");
  expect(c.querySelector(".ya-agents-barre .agents-nom").textContent).toBe("Relecteur");
});

test("REQ067_AC2_AC14_cases_aide_et_demarrer_desactive", async () => {
  const { c, cases } = await ouvrir([RELECTEUR, TESTEUR]);
  const aide = () => c.querySelector(".ya-agents-aide").textContent;
  const demarrer = () => c.querySelector(".ya-agents-pied button");
  expect(aide()).toBe("Cochez un ou plusieurs agents.");
  expect(demarrer().textContent).toBe("Démarrer une conversation");
  expect(demarrer().disabled).toBe(true);
  cases()[0].click();
  expect(aide()).toBe("1 agent coché.");
  expect(demarrer().disabled).toBe(false);
  cases()[1].click();
  expect(aide()).toBe("2 agents cochés.");
  cases()[0].click();
  cases()[1].click();
  expect(aide()).toBe("Cochez un ou plusieurs agents.");
  expect(demarrer().disabled).toBe(true);
});

test("REQ067_demarrer_rend_les_agents_dans_l_ordre", async () => {
  const { vue, c, cases, surDemarrer } = await ouvrir([RELECTEUR, TESTEUR]);
  cases()[1].click();
  cases()[0].click();
  c.querySelector(".ya-agents-pied button").click();
  expect(surDemarrer).toHaveBeenCalledTimes(1);
  expect(surDemarrer.mock.calls[0][0].map((a) => a.dossier)).toEqual(["relecteur", "testeur"]);
  // Un nouvel affichage décoche tout.
  await vue.afficher();
  await attendre();
  expect(cases().every((x) => !x.checked)).toBe(true);
});

// ---------- Déclencheurs (REQ-163) ----------

const AIDES = {
  Fichier: "Depuis la racine du projet.",
  Dossier: "Depuis la racine du projet, sous-dossiers compris. « . » : tout le projet.",
  Commit: "À chaque commit du dépôt.",
  "Commande shell": "Une commande d'un shell de Yaide qui contient ce texte. Les majuscules comptent.",
  "Configuration de Yaide": "À chaque changement des providers, des profils, des serveurs MCP ou des préférences.",
  Planification: "Expression cron : minute, heure, jour du mois, mois, jour de la semaine, à l'heure de la machine de Yaide.",
  Kanban: "Un fichier .jkbn, depuis la racine du projet.",
};
const REFUS_CRON = "Donnez une expression cron à cinq champs, par exemple 0 9 * * 1-5.";

async function ficheRelecteur(agent = RELECTEUR) {
  const o = await ouvrir([agent]);
  o.bouton("Modifier Relecteur").click();
  const ajouter = o.bouton("Ajouter un déclencheur");
  const choisir = (type) => {
    ajouter.focus();
    ajouter.click();
    [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((m) => m.textContent === type).click();
  };
  const retirer = (n) => o.bouton(`Retirer le déclencheur ${n}`);
  return { ...o, ajouter, choisir, retirer };
}

test("REQ163_AC6_section_menu_des_six_types_et_echap", async () => {
  const { c, ajouter } = await ficheRelecteur();
  const section = [...c.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent === "Déclencheurs");
  expect(section.previousElementSibling.textContent).toContain("Fichiers");
  expect(document.getElementById(section.getAttribute("aria-describedby")).textContent).toBe("À chaque évènement, l'agent le reçoit dans une nouvelle conversation.");
  expect(section.querySelector('[role="status"]').textContent).toBe("Aucun déclencheur.");
  expect(ajouter.getAttribute("aria-haspopup")).toBe("menu");
  expect(ajouter.getAttribute("aria-expanded")).toBe("false");
  ajouter.focus();
  ajouter.click();
  const m = document.querySelector('[role="menu"]');
  expect(m.getAttribute("aria-label")).toBe("Ajouter un déclencheur");
  expect([...m.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).toEqual(Object.keys(AIDES));
  expect(document.activeElement.textContent).toBe("Fichier");
  expect(ajouter.getAttribute("aria-expanded")).toBe("true");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(c.querySelector("ol")).toBeNull();
  expect(document.activeElement).toBe(ajouter);
  expect(ajouter.getAttribute("aria-expanded")).toBe("false");
});

test("REQ163_AC7_titre_champ_nomme_aide_par_type_et_rien_d_ecrit", async () => {
  const { api, c, choisir, retirer } = await ficheRelecteur();
  choisir("Dossier");
  expect(c.querySelector('[role="status"]')).toBeNull();
  const ol = c.querySelector('ol[aria-label="Déclencheurs"]');
  const champ1 = ol.querySelector("input");
  expect(ol.children[0].querySelector(".ya-element-titre").textContent).toContain("Dossier");
  expect(champ1.labels[0].textContent).toBe("Déclencheur 1 : Dossier");
  expect(champ1.value).toBe("");
  expect(document.activeElement).toBe(champ1);
  expect(document.getElementById(champ1.getAttribute("aria-describedby")).textContent).toBe(AIDES.Dossier);
  choisir("Commit");
  expect(ol.children).toHaveLength(2);
  expect(ol.children[1].querySelector("input")).toBeNull();
  expect(ol.children[1].textContent).toContain("À chaque commit du dépôt.");
  expect(document.activeElement).toBe(retirer(2));
  for (const type of ["Fichier", "Commande shell", "Configuration de Yaide"]) {
    choisir(type);
    const li = ol.lastElementChild;
    expect(li.querySelector(".ya-element-aide, .champ-aide").textContent).toBe(AIDES[type]);
  }
  expect(api.enregistrerAgent).not.toHaveBeenCalled();
});

test("REQ163_AC1_cinq_types_enregistres_dans_l_ordre_de_la_fiche", async () => {
  const { api, c, choisir, bouton } = await ficheRelecteur();
  const champs = () => [...c.querySelectorAll("ol input")];
  choisir("Fichier");
  taper(champs().at(-1), "docs/a.md");
  choisir("Dossier");
  taper(champs().at(-1), "src");
  choisir("Commit");
  choisir("Commande shell");
  taper(champs().at(-1), "cargo test");
  choisir("Configuration de Yaide");
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[0].declencheurs).toEqual([
    { type: "fichier", chemin: "docs/a.md" },
    { type: "dossier", chemin: "src" },
    { type: "commit" },
    { type: "commande", texte: "cargo test" },
    { type: "configuration" },
  ]);
  expect(c.querySelector(".message").textContent).toBe("Agent « Relecteur » enregistré.");
  expect(c.querySelectorAll("ol > li")).toHaveLength(5);
  // Rouverte, la fiche montre les cinq déclencheurs.
  bouton("Retour aux agents").click();
  await attendre();
  bouton("Modifier Relecteur").click();
  expect([...c.querySelectorAll("ol .ya-element-titre")].map((t) => t.textContent.replace(/^Déclencheur \d : /, ""))).toEqual(["Fichier", "Dossier", "Commit", "Commande shell", "Configuration de Yaide"]);
  expect(champs().map((i) => i.value)).toEqual(["docs/a.md", "src", "cargo test"]);
});

test("REQ163_AC2_retrait_enregistre_et_retour_n_ecrit_rien", async () => {
  const agent = { ...RELECTEUR, declencheurs: [{ type: "fichier", chemin: "a" }, { type: "commit" }, { type: "dossier", chemin: "b" }] };
  const { api, c, retirer, bouton } = await ficheRelecteur(agent);
  retirer(2).click();
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[0].declencheurs).toEqual([{ type: "fichier", chemin: "a" }, { type: "dossier", chemin: "b" }]);
  retirer(1).click();
  retirer(1).click();
  bouton("Enregistrer").click();
  await attendre();
  expect("declencheurs" in api.etat.envoyes[1]).toBe(false);
  // Retour sans enregistrer : aucune écriture de plus.
  expect(c.querySelector('[role="status"]').textContent).toBe("Aucun déclencheur.");
  const avant = api.etat.envoyes.length;
  bouton("Retour aux agents").click();
  await attendre();
  expect(api.etat.envoyes).toHaveLength(avant);
});

test("REQ163_AC8_retrait_renumerote_focus_et_ordre_de_tab", async () => {
  const agent = {
    ...RELECTEUR,
    declencheurs: [{ type: "fichier", chemin: "a" }, { type: "commit" }, { type: "dossier", chemin: "b" }],
  };
  const { c, retirer, ajouter, bouton } = await ficheRelecteur(agent);
  const section = c.querySelector("fieldset.agents-declencheurs");
  const tabs = [...section.querySelectorAll("button, input")].map((e) => e.getAttribute("aria-label") ?? (e.tagName === "INPUT" ? e.value : e.textContent));
  expect(tabs).toEqual(["Retirer le déclencheur 1", "a", "Retirer le déclencheur 2", "Retirer le déclencheur 3", "b", "Ajouter un déclencheur"]);
  const ordre = [...c.querySelectorAll("button, input")];
  expect(ordre.indexOf(ajouter)).toBeLessThan(ordre.indexOf(bouton("Enregistrer")));
  retirer(2).click();
  expect(c.querySelectorAll("ol > li")).toHaveLength(2);
  expect(document.activeElement).toBe(retirer(2));
  expect(c.querySelectorAll("ol input")[1].labels[0].textContent).toBe("Déclencheur 2 : Dossier");
  retirer(2).click();
  expect(document.activeElement).toBe(retirer(1));
  retirer(1).click();
  expect(c.querySelector('[role="status"]').textContent).toBe("Aucun déclencheur.");
  expect(document.activeElement).toBe(ajouter);
  expect(bouton("Enregistrer")).toBeTruthy();
});

test("REQ163_AC3_AC9_refus_sous_le_champ_alert_invalid_focus_et_rien_d_ecrit", async () => {
  const { api, c, choisir, bouton } = await ficheRelecteur();
  const champs = () => [...c.querySelectorAll("ol input")];
  choisir("Dossier");
  taper(champs()[0], "../x");
  choisir("Commande shell");
  bouton("Enregistrer").click();
  await attendre();
  expect(api.enregistrerAgent).not.toHaveBeenCalled();
  const [dossier, commande] = champs();
  const message = (el) => document.getElementById(el.getAttribute("aria-describedby"));
  expect(message(dossier).textContent).toBe("Donnez un chemin dans le projet.");
  expect(message(commande).textContent).toBe("Donnez le texte de la commande.");
  expect(message(dossier).getAttribute("role")).toBe("alert");
  expect(dossier.getAttribute("aria-invalid")).toBe("true");
  expect(commande.getAttribute("aria-invalid")).toBe("true");
  expect(c.textContent).not.toContain("sous-dossiers compris");
  expect(document.activeElement).toBe(dossier);
  // Chemin vide et absolu : mêmes refus ; `.` et `a/../b` passent.
  for (const mauvais of ["", "/etc/passwd", "a/../../x"]) {
    taper(champs()[0], mauvais);
    taper(champs()[1], "cargo");
    bouton("Enregistrer").click();
    await attendre();
    expect(message(champs()[0]).textContent).toBe("Donnez un chemin dans le projet.");
  }
  taper(champs()[0], ".");
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[0].declencheurs).toEqual([{ type: "dossier", chemin: "." }, { type: "commande", texte: "cargo" }]);
});

test("REQ174_AC1_AC163_6_planification_derniere_du_menu_champ_nomme_focus_aide_et_saisie", async () => {
  const { api, c, ajouter, choisir, bouton } = await ficheRelecteur();
  ajouter.focus();
  ajouter.click();
  const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((x) => x.textContent);
  expect(items).toHaveLength(7);
  expect(items.at(-2)).toBe("Planification");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  choisir("Planification");
  const ol = c.querySelector('ol[aria-label="Déclencheurs"]');
  const champ = ol.querySelector("input");
  expect(ol.children[0].querySelector(".ya-element-titre").textContent).toContain("Planification");
  expect(champ.labels[0].textContent).toBe("Déclencheur 1 : Planification");
  expect(champ.value).toBe("");
  expect(document.activeElement).toBe(champ);
  expect(document.getElementById(champ.getAttribute("aria-describedby").split(" ")[0]).textContent).toBe(AIDES.Planification);
  taper(champ, " 0 9 * * 1-5 ");
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[0].declencheurs).toEqual([{ type: "planification", cron: "0 9 * * 1-5" }]);
});

test("REQ174_AC2_AC6_refus_a_la_place_de_l_aide_invalid_describedby_focus_et_rien_d_ecrit", async () => {
  const { api, c, choisir, bouton } = await ficheRelecteur();
  choisir("Planification");
  const champ = () => c.querySelector("ol input");
  for (const mauvais of ["toutes les heures", "61 * * * *", "* * *", "", "0 9 * * 1-5 2026", "*/0 * * * *"]) {
    taper(champ(), mauvais);
    bouton("Enregistrer").click();
    await attendre();
    const message = document.getElementById(champ().getAttribute("aria-describedby").split(" ")[0]);
    expect(message.textContent, mauvais).toBe(REFUS_CRON);
    expect(message.getAttribute("role")).toBe("alert");
    expect(champ().getAttribute("aria-invalid")).toBe("true");
    expect(c.textContent).not.toContain("Expression cron :");
    expect(document.activeElement).toBe(champ());
  }
  expect(api.enregistrerAgent).not.toHaveBeenCalled();
  for (const bon of ["*/10 9 1,15 jan mon-fri", "0 0 * * 7", "5 4 * * SUN"]) {
    taper(champ(), bon);
    bouton("Enregistrer").click();
    await attendre();
    expect(api.etat.envoyes.at(-1).declencheurs).toEqual([{ type: "planification", cron: bon }]);
  }
});

test("REQ204_AC3_modele_dans_la_fiche_remplit_le_champ_focus_prochaines_fois_et_enregistrement", async () => {
  prochaines.mockClear();
  prochaines.mockResolvedValue({ dates: ["2026-11-30T09:00", "2026-12-01T09:00", "2026-12-02T09:00"] });
  const { api, c, choisir, bouton } = await ficheRelecteur();
  choisir("Planification");
  const champ = c.querySelector("ol input");
  const modeles = bouton("Modèles d'expression cron");
  expect(modeles.textContent).toBe("Modèles");
  expect(modeles.getAttribute("aria-haspopup")).toBe("menu");
  modeles.click();
  const item = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((x) => x.getAttribute("aria-label") === "Du lundi au vendredi à 9 h, 0 9 * * 1-5");
  item.click();
  await attendre();
  await attendre();
  expect(champ.value).toBe("0 9 * * 1-5");
  expect(document.activeElement).toBe(champ);
  const zone = document.getElementById(champ.getAttribute("aria-describedby").split(" ").at(-1));
  expect(zone.getAttribute("aria-live")).toBe("polite");
  expect(zone.textContent).toContain("Prochaines fois :");
  expect([...zone.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["lundi 30 novembre 2026, 09:00", "mardi 1er décembre 2026, 09:00", "mercredi 2 décembre 2026, 09:00"]);
  expect(api.enregistrerAgent).not.toHaveBeenCalled();
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[0].declencheurs).toEqual([{ type: "planification", cron: "0 9 * * 1-5" }]);
});

test("REQ205_AC7_trois_fichiers_dans_l_ordre_et_memoire_ouvre_son_chemin", async () => {
  const { c, bouton, surFichier } = await ouvrir([RELECTEUR]);
  bouton("Modifier Relecteur").click();
  const noms = [...c.querySelectorAll(".agents-fichiers button")].map((b) => b.textContent.trim());
  expect(noms).toEqual(["AGENTS.md", "PERSONA.md", "MEMOIRE.md"]);
  const aide = [...c.querySelectorAll(".champ-aide")].find((a) => a.textContent === "S'ouvrent dans l'éditeur.");
  expect(aide.previousElementSibling.className).toBe("agents-fichiers");
  expect(bouton("MEMOIRE.md").disabled).toBe(false);
  expect(bouton("MEMOIRE.md").querySelector("svg")).not.toBeNull();
  bouton("MEMOIRE.md").click();
  expect(surFichier.mock.calls).toEqual([[".yaide/agents/relecteur/MEMOIRE.md"]]);
});

test("REQ215_AC1_AC6_AC7_AC163_6_kanban_apres_planification_champ_nomme_focus_aide_enregistrement_et_refus", async () => {
  const { api, c, ajouter, choisir, bouton } = await ficheRelecteur();
  ajouter.focus();
  ajouter.click();
  const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((x) => x.textContent);
  expect(items.slice(-2)).toEqual(["Planification", "Kanban"]);
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
  expect(document.activeElement.textContent).toBe("Kanban");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  choisir("Kanban");
  const ol = c.querySelector('ol[aria-label="Déclencheurs"]');
  const champ = () => c.querySelector("ol input");
  expect(ol.children[0].querySelector(".ya-element-titre").textContent).toBe("Déclencheur 1 : Kanban");
  expect(champ().labels[0].textContent).toBe("Déclencheur 1 : Kanban");
  expect(document.activeElement).toBe(champ());
  expect(document.getElementById(champ().getAttribute("aria-describedby")).textContent).toBe(AIDES.Kanban);
  for (const mauvais of ["docs/a.md", "", "../x.jkbn", "/etc/a.jkbn", "."]) {
    taper(champ(), mauvais);
    bouton("Enregistrer").click();
    await attendre();
    const message = document.getElementById(champ().getAttribute("aria-describedby"));
    expect(message.textContent, mauvais).toBe("Donnez le chemin d'un fichier .jkbn du projet.");
    expect(message.getAttribute("role")).toBe("alert");
    expect(champ().getAttribute("aria-invalid")).toBe("true");
  }
  expect(api.enregistrerAgent).not.toHaveBeenCalled();
  taper(champ(), " suivi.JKBN ");
  bouton("Enregistrer").click();
  await attendre();
  expect(api.etat.envoyes[0].declencheurs).toEqual([{ type: "kanban", chemin: "suivi.JKBN" }]);
});

// ---------- REQ-253 : créer à partir d'un template ----------

const LOG = "Logiciel";
const IDEES = "Idées et contenus";
const ENT = "Entreprise";
// Les 24 templates, dans l'ordre du serveur : [id, nom, catégorie, avatar, couleur].
const TEMPLATES = [
  ["architecte-logiciel", "Architecte logiciel", LOG, "🏛️", "violet"],
  ["developpeur", "Développeur", LOG, "💻", "vert"],
  ["relecteur-de-code", "Relecteur de code", LOG, "🔍", "orange"],
  ["testeur", "Testeur", LOG, "🧪", "sarcelle"],
  ["devops", "DevOps", LOG, "🚀", "violet"],
  ["administrateur-systeme", "Administrateur système", LOG, "🖥️", "gris"],
  ["expert-securite", "Expert sécurité", LOG, "🛡️", "rose"],
  ["analyste-de-donnees", "Analyste de données", LOG, "📊", "sarcelle"],
  ["animateur-de-brainstorming", "Animateur de brainstorming", IDEES, "💡", "orange"],
  ["designer-ux-ui", "Designer UX/UI", IDEES, "🎨", "rose"],
  ["redacteur-de-documentation", "Rédacteur de documentation", IDEES, "📝", "vert"],
  ["documentaliste", "Documentaliste", IDEES, "📚", "gris"],
  ["traducteur", "Traducteur", IDEES, "🌍", "sarcelle"],
  ["charge-de-communication", "Chargé de communication", IDEES, "📣", "orange"],
  ["chef-de-projet", "Chef de projet", ENT, "📋", "rose"],
  ["product-owner", "Product owner", ENT, "🎯", "orange"],
  ["comptable", "Comptable", ENT, "🧮", "vert"],
  ["controleur-de-gestion", "Contrôleur de gestion", ENT, "📊", "violet"],
  ["secretaire", "Secrétaire", ENT, "🗂️", "gris"],
  ["juriste", "Juriste", ENT, "⚖️", "violet"],
  ["ressources-humaines", "Ressources humaines", ENT, "🤝", "sarcelle"],
  ["commercial", "Commercial", ENT, "💼", "orange"],
  ["support-client", "Support client", ENT, "🎧", "sarcelle"],
  ["acheteur", "Acheteur", ENT, "🛒", "vert"],
].map(([id, nom, categorie, avatar, couleur]) => ({ id, nom, categorie, avatar, couleur, description: `Description de ${nom}.` }));

const AIDE_DIALOGUE = "Le template remplit la fiche. Vous pourrez tout changer avant d'enregistrer.";

async function ouvrirTemplates(initiaux = [], { templates = async () => structuredClone(TEMPLATES), enregistrer } = {}) {
  const api = fausseApi(initiaux);
  api.templatesAgents = vi.fn(templates);
  if (enregistrer) {
    const base = api.enregistrerAgent;
    api.enregistrerAgent = vi.fn(async (saisie) => (await enregistrer(saisie, base)));
  }
  const o = await ouvrir(initiaux, { api });
  const nouveau = () => {
    o.bouton("Nouvel agent").click();
    return o.bouton("Créer à partir d'un template…");
  };
  const dialogue = () => document.querySelector("dialog");
  const option = (nom) => [...dialogue().querySelectorAll('[role="option"]')].find((x) => x.querySelector(".liste-libelle").textContent === nom);
  const courante = () => dialogue().querySelector('[role="option"][aria-selected="true"] .liste-libelle').textContent;
  const touche = (key) => dialogue().querySelector('[role="listbox"]').dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  const ouvrirDialogue = async (bouton) => {
    bouton.focus();
    bouton.click();
    await attendre();
  };
  const choisir = async (bouton, nom) => {
    await ouvrirDialogue(bouton);
    option(nom).click();
  };
  const aide = () => document.getElementById(o.bouton("Créer à partir d'un template…")?.getAttribute("aria-describedby"))?.textContent;
  return { ...o, api, nouveau, dialogue, option, courante, touche, ouvrirDialogue, choisir, aide };
}

test("REQ253_AC1_bouton_dans_la_fiche_d_un_nouvel_agent_pas_dans_celle_d_un_agent_enregistre", async () => {
  const t = await ouvrirTemplates([RELECTEUR]);
  const b = t.nouveau();
  expect(b).toBeTruthy();
  expect(b.getAttribute("aria-haspopup")).toBe("dialog");
  expect(b.classList.contains("long")).toBe(true);
  // Juste après la création : plus de bouton ni d'aide.
  await t.choisir(b, "Comptable");
  t.bouton("Enregistrer").click();
  await attendre();
  expect(t.c.textContent).toContain("Agent « Comptable » créé.");
  expect(t.bouton("Créer à partir d'un template…")).toBeUndefined();
  expect(t.c.textContent).not.toContain("Template : ");
  // Fiche d'un agent enregistré.
  t.bouton("Retour aux agents").click();
  await attendre();
  t.bouton("Modifier Relecteur").click();
  expect(t.bouton("Créer à partir d'un template…")).toBeUndefined();
  expect(t.api.templatesAgents).toHaveBeenCalledTimes(1);
});

test("REQ253_AC2_AC10_dialogue_trois_groupes_vingt_quatre_options_avatar_nom_description", async () => {
  const t = await ouvrirTemplates();
  await t.ouvrirDialogue(t.nouveau());
  const d = t.dialogue();
  expect(d.querySelector("h2").textContent).toBe("Templates d'agents");
  expect(document.getElementById(d.getAttribute("aria-describedby")).textContent).toBe(AIDE_DIALOGUE);
  const liste = d.querySelector('[role="listbox"]');
  expect(liste.getAttribute("aria-labelledby")).toBe(d.querySelector("h2").id);
  const groupes = [...d.querySelectorAll('[role="group"]')];
  expect(groupes.map((g) => document.getElementById(g.getAttribute("aria-labelledby")).textContent)).toEqual([LOG, IDEES, ENT]);
  const options = [...d.querySelectorAll('[role="option"]')];
  expect(options.length).toBe(24);
  expect(options.map((o) => o.querySelector(".liste-libelle").textContent)).toEqual(TEMPLATES.map((x) => x.nom));
  expect(options.map((o) => o.closest('[role="group"]'))).toEqual(TEMPLATES.map((x) => groupes[[LOG, IDEES, ENT].indexOf(x.categorie)]));
  options.forEach((o, i) => {
    expect(o.querySelector(".ya-avatar").textContent).toBe(TEMPLATES[i].avatar);
    expect(o.querySelector(".ya-avatar").style.getPropertyValue("--c")).toBe(`var(--agent-${TEMPLATES[i].couleur})`);
    expect(document.getElementById(o.getAttribute("aria-describedby")).textContent).toBe(TEMPLATES[i].description);
  });
  // AC-253-10 : focus sur la liste, courante « Architecte logiciel », « Annuler » seul.
  expect(document.activeElement).toBe(liste);
  expect(t.courante()).toBe("Architecte logiciel");
  expect(liste.getAttribute("aria-activedescendant")).toBe(options[0].id);
  expect([...d.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler"]);
});

test("REQ253_AC3_choisir_comptable_remplit_la_fiche_sans_rien_ecrire", async () => {
  const t = await ouvrirTemplates([RELECTEUR]);
  const b = t.nouveau();
  t.champ("Profil").value = "rapide";
  t.champ("Profil").dispatchEvent(new Event("change", { bubbles: true }));
  await t.choisir(b, "Comptable");
  expect(t.dialogue()).toBeNull();
  expect(t.champ("Nom").value).toBe("Comptable");
  expect(t.champ("Avatar").value).toBe("🧮");
  expect(t.c.querySelector('input[type=radio]:checked').value).toBe("vert");
  expect(t.c.querySelector(".agents-ligne-avatar .ya-avatar").textContent).toBe("🧮");
  expect(t.champ("Profil").value).toBe("rapide");
  expect(t.aide()).toBe("Template : Comptable. Ses textes iront dans AGENTS.md et PERSONA.md.");
  expect(t.c.querySelector(".agents-template-nom").textContent).toBe("Comptable");
  expect(t.api.enregistrerAgent).not.toHaveBeenCalled();
  // « Profil par défaut » quand rien n'était choisi.
  const u = await ouvrirTemplates();
  await u.choisir(u.nouveau(), "Comptable");
  expect(u.champ("Profil").value).toBe("Profil par défaut");
});

test("REQ253_AC6_AC4_nom_pris_refuse_template_garde_puis_nouvel_essai_envoie_le_template", async () => {
  let n = 0;
  const t = await ouvrirTemplates([], {
    enregistrer: async (saisie, base) => (n++ === 0 ? { cause: "invalide", message: "valeur refusée (nom)", champs: ["nom"] } : base(saisie)),
  });
  await t.choisir(t.nouveau(), "Comptable");
  t.bouton("Enregistrer").click();
  await attendre();
  expect(t.erreurDe(t.champ("Nom"))).toBe("Ce nom est déjà pris. Choisissez-en un autre.");
  expect(document.activeElement).toBe(t.champ("Nom"));
  expect(t.aide()).toContain("Template : Comptable.");
  expect(t.api.enregistrerAgent.mock.calls[0][0]).toMatchObject({ nom: "Comptable", template: "comptable" });
  taper(t.champ("Nom"), "Compta perso");
  t.bouton("Enregistrer").click();
  await attendre();
  expect(t.api.enregistrerAgent.mock.calls[1][0]).toMatchObject({ nom: "Compta perso", avatar: "🧮", couleur: "vert", template: "comptable" });
  expect(t.c.textContent).toContain("Agent « Compta perso » créé.");
});

test("REQ253_AC7_un_second_choix_remplace_le_premier", async () => {
  const t = await ouvrirTemplates();
  const b = t.nouveau();
  await t.choisir(b, "Comptable");
  await t.choisir(t.bouton("Créer à partir d'un template…"), "Juriste");
  expect(t.champ("Nom").value).toBe("Juriste");
  expect(t.champ("Avatar").value).toBe("⚖️");
  expect(t.c.querySelector('input[type=radio]:checked').value).toBe("violet");
  expect(t.aide()).toBe("Template : Juriste. Ses textes iront dans AGENTS.md et PERSONA.md.");
  t.bouton("Enregistrer").click();
  await attendre();
  expect(t.api.enregistrerAgent.mock.calls[0][0]).toMatchObject({ nom: "Juriste", template: "juriste" });
});

test("REQ253_AC8_echap_et_annuler_laissent_la_fiche_et_rendent_le_focus_au_bouton", async () => {
  const t = await ouvrirTemplates();
  const b = t.nouveau();
  taper(t.champ("Nom"), "Mon agent");
  for (const fermer of [
    () => t.dialogue().dispatchEvent(new Event("cancel", { cancelable: true })),
    () => [...t.dialogue().querySelectorAll("button")].find((x) => x.textContent === "Annuler").click(),
  ]) {
    await t.ouvrirDialogue(b);
    expect(t.dialogue()).not.toBeNull();
    fermer();
    expect(t.dialogue()).toBeNull();
    expect(t.champ("Nom").value).toBe("Mon agent");
    expect(t.aide()).toBeUndefined();
    expect(document.activeElement).toBe(b);
  }
  expect(t.api.enregistrerAgent).not.toHaveBeenCalled();
});

test("REQ253_AC11_clavier_fin_puis_sept_haut_comptable_entree_choisit_et_reouverture_sur_comptable", async () => {
  const t = await ouvrirTemplates();
  const b = t.nouveau();
  await t.ouvrirDialogue(b);
  t.touche("End");
  expect(t.courante()).toBe("Acheteur");
  for (let i = 0; i < 7; i++) t.touche("ArrowUp");
  expect(t.courante()).toBe("Comptable");
  const focalisables = [...t.dialogue().querySelectorAll("button, [tabindex='0']")];
  expect(focalisables.map((x) => x.getAttribute("role") ?? x.textContent)).toEqual(["listbox", "Annuler"]);
  t.touche("Enter");
  expect(t.champ("Nom").value).toBe("Comptable");
  await t.ouvrirDialogue(t.bouton("Créer à partir d'un template…"));
  expect(t.courante()).toBe("Comptable");
  expect(t.api.templatesAgents).toHaveBeenCalledTimes(1);
});

test("REQ253_AC12_focus_sur_le_bouton_aide_decrite_erreur_effacee_et_ordre_de_tab", async () => {
  const t = await ouvrirTemplates();
  const b = t.nouveau();
  expect([...t.c.querySelectorAll("button, input, select")].slice(0, 3).map((x) => x.getAttribute("aria-label") ?? x.textContent ?? x.id)).toEqual(["Retour aux agents", "Créer à partir d'un template…", ""]);
  expect(t.c.querySelectorAll("button, input")[2]).toBe(t.champ("Nom"));
  expect(b.getAttribute("aria-describedby")).toBeNull();
  // Une erreur sous « Nom » avant le choix.
  t.bouton("Enregistrer").click();
  await attendre();
  expect(t.erreurDe(t.champ("Nom"))).toBe("Donnez un nom à l'agent.");
  await t.choisir(b, "Comptable");
  const b2 = t.bouton("Créer à partir d'un template…");
  expect(document.activeElement).toBe(b2);
  expect(b2.getAttribute("aria-haspopup")).toBe("dialog");
  expect(document.getElementById(b2.getAttribute("aria-describedby")).textContent).toBe("Template : Comptable. Ses textes iront dans AGENTS.md et PERSONA.md.");
  expect(t.c.querySelector(".champ-erreur")).toBeNull();
  expect(t.champ("Nom").hasAttribute("aria-invalid")).toBe(false);
});

test("REQ253_AC14_echec_de_la_liste_message_annuler_reouverture_redemande_puis_succes_garde", async () => {
  let essai = 0;
  const t = await ouvrirTemplates([], {
    templates: async () => {
      if (essai++ === 0) return { cause: "erreur", message: "base en panne." };
      if (essai === 2) return { coupure: true };
      return structuredClone(TEMPLATES);
    },
  });
  const b = t.nouveau();
  taper(t.champ("Nom"), "Mon agent");
  await t.ouvrirDialogue(b);
  expect(t.dialogue().querySelector('[role="alert"]').textContent).toBe("Templates indisponibles : base en panne.");
  expect([...t.dialogue().querySelectorAll("button")].map((x) => x.textContent)).toEqual(["Annuler"]);
  t.dialogue().dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(t.champ("Nom").value).toBe("Mon agent");
  expect(t.aide()).toBeUndefined();
  // Pendant une coupure : le texte de la coupure seul.
  await t.ouvrirDialogue(b);
  expect(t.dialogue().querySelector('[role="alert"]').textContent).toBe("Connexion perdue. Réessayez au retour.");
  t.dialogue().dispatchEvent(new Event("cancel", { cancelable: true }));
  // Troisième ouverture : la liste arrive, et reste gardée.
  await t.ouvrirDialogue(b);
  expect(t.dialogue().querySelectorAll('[role="option"]').length).toBe(24);
  expect(t.api.templatesAgents).toHaveBeenCalledTimes(3);
  t.dialogue().dispatchEvent(new Event("cancel", { cancelable: true }));
  await t.ouvrirDialogue(b);
  expect(t.api.templatesAgents).toHaveBeenCalledTimes(3);
});

// ---- REQ-256 : suppression ----

const ARCHITECTE = { dossier: "architecte", nom: "Architecte", avatar: "", couleur: "violet" };
const supprimerListe = (c) => [...c.querySelectorAll(".ya-agents-pied button")].find((b) => b.textContent === "Supprimer");
const dlgSup = () => document.querySelector("dialog");
const btnDlg = (nom) => [...dlgSup().querySelectorAll(".dialogue-actions button")].find((b) => b.textContent === nom);

test("REQ256_AC1_AC9_supprimer_n_existe_que_si_une_case_est_cochee", async () => {
  const { c, cases } = await ouvrir([RELECTEUR, TESTEUR]);
  expect(supprimerListe(c)).toBeUndefined();
  cases()[0].click();
  const b = supprimerListe(c);
  expect(b.classList.contains("ya-btn-danger")).toBe(true);
  const boutons = [...c.querySelectorAll(".ya-agents-pied button")];
  expect(boutons.map((x) => x.textContent)).toEqual(["Démarrer une conversation", "Supprimer"]);
  cases()[0].click();
  expect(supprimerListe(c)).toBeUndefined();
  expect([...c.querySelectorAll("button")].filter((x) => x.textContent === "Supprimer")).toHaveLength(0);
});

test("REQ256_AC7_dialogue_un_agent_puis_deux", async () => {
  const { c, cases } = await ouvrir([RELECTEUR, TESTEUR]);
  cases()[0].click();
  supprimerListe(c).click();
  const d = dlgSup();
  expect(d.querySelector(".dialogue-titre").textContent).toBe("Supprimer Relecteur ?");
  expect(d.querySelector("ul")).toBeNull();
  const phrase = d.querySelector(".dialogue-contenu p");
  expect(phrase.textContent).toBe("Son dossier, avec ses fichiers, sa mémoire et ses skills, sera effacé. Cette action est définitive.");
  expect(d.getAttribute("aria-labelledby")).toBe(d.querySelector(".dialogue-titre").id);
  expect(d.getAttribute("aria-describedby")).toBe(phrase.id);
  expect([...d.querySelectorAll(".dialogue-actions button")].map((b) => b.textContent)).toEqual(["Annuler", "Supprimer"]);
  expect(btnDlg("Supprimer").classList.contains("ya-btn-danger")).toBe(true);
  expect(document.activeElement).toBe(btnDlg("Annuler"));
  btnDlg("Annuler").click();

  cases()[1].click();
  supprimerListe(c).click();
  const d2 = dlgSup();
  expect(d2.querySelector(".dialogue-titre").textContent).toBe("Supprimer 2 agents ?");
  const ul = d2.querySelector('ul[aria-label="Agents à supprimer"]');
  expect([...ul.children].map((x) => x.textContent)).toEqual(["Relecteur", "Testeur"]);
  const phrase2 = d2.querySelector(".dialogue-contenu p");
  expect(phrase2.textContent).toBe("Le dossier de chaque agent, avec ses fichiers, sa mémoire et ses skills, sera effacé. Cette action est définitive.");
  expect(d2.getAttribute("aria-describedby")).toBe(phrase2.id);
  expect(document.activeElement).toBe(btnDlg("Annuler"));
});

test("REQ256_AC3_AC8_annuler_et_echap_ne_changent_rien_focus_sur_supprimer", async () => {
  const { c, cases, api } = await ouvrir([RELECTEUR, TESTEUR]);
  cases()[0].click();
  cases()[1].click();
  supprimerListe(c).click();
  btnDlg("Annuler").click();
  expect(document.querySelector("dialog")).toBeNull();
  expect(api.supprimerAgent).not.toHaveBeenCalled();
  expect(cases().map((x) => x.checked)).toEqual([true, true]);
  expect(document.activeElement).toBe(supprimerListe(c));
  supprimerListe(c).click();
  dlgSup().dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(document.querySelector("dialog")).toBeNull();
  expect(api.supprimerAgent).not.toHaveBeenCalled();
  expect(cases().map((x) => x.checked)).toEqual([true, true]);
  expect(document.activeElement).toBe(supprimerListe(c));
  // Tab : « Démarrer une conversation » puis « Supprimer » dans le DOM.
  const pied = [...c.querySelectorAll(".ya-agents-pied button")];
  expect(pied.map((b) => b.textContent)).toEqual(["Démarrer une conversation", "Supprimer"]);
});

test("REQ256_AC8_AC10_succes_dialogue_ferme_sans_message_focus_sur_la_premiere_case", async () => {
  const { c, cases, api } = await ouvrir([ARCHITECTE, RELECTEUR, TESTEUR]);
  cases()[1].click();
  cases()[2].click();
  supprimerListe(c).click();
  let fin;
  const reelle = api.supprimerAgent.getMockImplementation();
  api.supprimerAgent.mockImplementationOnce((d) => new Promise((r) => (fin = () => r(reelle(d)))));
  btnDlg("Supprimer").click();
  expect(btnDlg("Annuler").disabled).toBe(true);
  expect(btnDlg("Suppression…").disabled).toBe(true);
  fin();
  await attendre();
  await attendre();
  expect(api.supprimerAgent.mock.calls.map((x) => x[0])).toEqual(["relecteur", "testeur"]);
  expect(document.querySelector("dialog")).toBeNull();
  expect(document.querySelector('[role="alert"], [role="status"]')).toBeNull();
  expect(cases().map((x) => x.labels[0].textContent)).toEqual(["AArchitecte"]);
  expect(cases()[0].checked).toBe(false);
  expect(supprimerListe(c)).toBeUndefined();
  expect(document.activeElement).toBe(cases()[0]);
  // Tous supprimés : le focus va sur « Nouvel agent » de « Aucun agent. ».
  cases()[0].click();
  supprimerListe(c).click();
  btnDlg("Supprimer").click();
  await attendre();
  await attendre();
  expect(c.textContent).toContain("Aucun agent.");
  expect(document.activeElement).toBe([...c.querySelectorAll("button")].find((b) => b.textContent === "Nouvel agent"));
});

test("REQ256_AC5_AC10_refus_arret_message_et_liste_relue", async () => {
  const { c, cases, api } = await ouvrir([ARCHITECTE, RELECTEUR, TESTEUR], { refus: { relecteur: { cause: "erreur", message: "droits insuffisants." } } });
  cases()[1].click();
  cases()[2].click();
  supprimerListe(c).click();
  btnDlg("Supprimer").click();
  await attendre();
  await attendre();
  expect(api.supprimerAgent.mock.calls.map((x) => x[0])).toEqual(["relecteur"]);
  const d = dlgSup();
  const alerte = d.querySelector('[role="alert"]');
  expect(alerte.textContent).toBe("Relecteur : droits insuffisants.");
  const enfants = [...d.children].map((e) => e.className);
  expect(enfants.indexOf("dialogue-resultat")).toBe(enfants.indexOf("dialogue-contenu") + 1);
  expect(enfants.indexOf("dialogue-actions")).toBe(enfants.indexOf("dialogue-resultat") + 1);
  expect(document.activeElement).toBe(btnDlg("Supprimer"));
  expect(btnDlg("Supprimer").disabled).toBe(false);
  expect(btnDlg("Supprimer").textContent).toBe("Supprimer");
  expect(cases().map((x) => x.checked)).toEqual([false, true, true]);
  btnDlg("Annuler").click();
  expect(document.querySelector("dialog")).toBeNull();
  expect(api.supprimerAgent).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(supprimerListe(c));
});

test("REQ256_AC5_AC10_suppression_partielle_puis_refus_la_liste_est_relue", async () => {
  const { c, cases, api } = await ouvrir([ARCHITECTE, RELECTEUR, TESTEUR], { refus: { testeur: { cause: "erreur", message: "droits insuffisants." } } });
  cases()[1].click();
  cases()[2].click();
  supprimerListe(c).click();
  btnDlg("Supprimer").click();
  await attendre();
  await attendre();
  expect(api.supprimerAgent.mock.calls.map((x) => x[0])).toEqual(["relecteur", "testeur"]);
  const d = dlgSup();
  expect(d.querySelector(".dialogue-titre").textContent).toBe("Supprimer Testeur ?");
  expect(d.querySelector("ul")).toBeNull();
  expect(d.querySelector('[role="alert"]').textContent).toBe("Testeur : droits insuffisants.");
  expect(cases().map((x) => x.labels[0].textContent)).toEqual(["AArchitecte", "TTesteur"]);
  expect(cases().map((x) => x.checked)).toEqual([false, true]);
});

test("REQ256_AC10_coupure_message_connexion_perdue", async () => {
  const { c, cases } = await ouvrir([RELECTEUR], { refus: { relecteur: { coupure: true } } });
  cases()[0].click();
  supprimerListe(c).click();
  btnDlg("Supprimer").click();
  await attendre();
  await attendre();
  expect(dlgSup().querySelector('[role="alert"]').textContent).toBe("Connexion perdue. Réessayez au retour.");
  expect(document.activeElement).toBe(btnDlg("Supprimer"));
  expect(cases()[0].checked).toBe(true);
});

test("REQ256_AC8_annuler_apres_suppression_partielle_et_relecture_en_coupure", async () => {
  const { c, cases, api } = await ouvrir([RELECTEUR, TESTEUR], { refus: { testeur: { cause: "erreur", message: "droits insuffisants." } } });
  cases()[0].click();
  cases()[1].click();
  supprimerListe(c).click();
  // La relecture après la suppression de Relecteur échoue : la liste est vide, sans « Supprimer ».
  api.listerAgents.mockImplementationOnce(async () => ({ coupure: true }));
  btnDlg("Supprimer").click();
  await attendre();
  await attendre();
  expect(dlgSup().querySelector('[role="alert"]').textContent).toBe("Testeur : droits insuffisants.");
  expect(supprimerListe(c)).toBeUndefined();
  btnDlg("Annuler").click();
  expect(document.querySelector("dialog")).toBeNull();
  expect(document.activeElement).toBe([...c.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Nouvel agent"));
});

// ---------- REQ-288 : déclencheurs en attente d'un accord ----------

const EN_ATTENTE = { ...RELECTEUR, attente: true, declencheurs: [{ type: "fichier", chemin: "docs/a.md" }] };
const TEXTE_ATTENTE = "Rien n'écoute : ces déclencheurs viennent du projet ou ont changé hors de Yaide. Vérifiez-les : « Enregistrer » les active.";

test("REQ288_AC14_liste_texte_sous_le_nom_et_description_de_la_case_seulement_pour_l_agent_en_attente", async () => {
  const { cases } = await ouvrir([EN_ATTENTE, TESTEUR]);
  const [relecteur, testeur] = cases();
  expect(relecteur.getAttribute("aria-labelledby")).toBeTruthy();
  expect(document.getElementById(relecteur.getAttribute("aria-labelledby")).textContent).toBe("Relecteur");
  const aide = document.getElementById(relecteur.getAttribute("aria-describedby"));
  expect(aide.textContent).toBe("Déclencheurs en attente");
  expect(aide.previousElementSibling.textContent).toBe("Relecteur");
  expect(testeur.getAttribute("aria-describedby")).toBeNull();
  expect(testeur.closest(".ya-check-row").textContent).not.toContain("Déclencheurs en attente");
});

test("REQ288_AC15_message_entre_l_aide_et_la_liste_il_reste_tant_que_l_enregistrement_n_a_pas_reussi", async () => {
  const o = await ouvrir([EN_ATTENTE]);
  const { c, bouton, api } = o;
  bouton("Modifier Relecteur").click();
  const section = [...c.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent === "Déclencheurs");
  const alerte = section.querySelector('[role="alert"]');
  expect(alerte.textContent).toBe(TEXTE_ATTENTE);
  expect(alerte.previousElementSibling.textContent).toBe("À chaque évènement, l'agent le reçoit dans une nouvelle conversation.");
  expect(alerte.nextElementSibling.querySelector("ol")).toBe(c.querySelector("ol"));
  expect(document.activeElement).toBe(o.champ("Nom"));
  // Ajouter ou retirer un déclencheur le laisse.
  bouton("Retirer le déclencheur 1").click();
  expect(section.querySelector('[role="alert"]').textContent).toBe(TEXTE_ATTENTE);
  // Un enregistrement refusé le laisse aussi, avec la cause.
  const defile = vi.fn();
  Element.prototype.scrollIntoView = defile;
  api.enregistrerAgent.mockResolvedValueOnce({ cause: "erreur", message: "droits insuffisants." });
  bouton("Enregistrer").click();
  await attendre();
  expect(c.querySelector(".message-erreur").textContent).toBe("Enregistrement impossible : droits insuffisants.");
  expect(section.querySelector('[role="alert"]').textContent).toBe(TEXTE_ATTENTE);
  // La première saisie efface l'erreur périmée, pas le message d'attente.
  taper(o.champ("Nom"), "Relecteur 2");
  expect(c.querySelector(".message-erreur")).toBeNull();
  expect(section.querySelector('[role="alert"]').textContent).toBe(TEXTE_ATTENTE);
  // Réussi : le message part, le succès est visible dans la fiche, le focus reste sur « Enregistrer ».
  bouton("Enregistrer").focus();
  defile.mockClear();
  bouton("Enregistrer").click();
  await attendre();
  expect(c.textContent).not.toContain("Rien n'écoute");
  expect(c.querySelector(".message-succes").textContent).toBe("Agent « Relecteur 2 » enregistré.");
  expect(defile).toHaveBeenCalledWith({ block: "nearest" });
  expect(document.activeElement).toBe(bouton("Enregistrer"));
  delete Element.prototype.scrollIntoView;
  // « Retour aux agents » : plus de « Déclencheurs en attente ».
  bouton("Retour aux agents").click();
  await attendre();
  expect(c.textContent).not.toContain("Déclencheurs en attente");
});

test("REQ288_AC15_pas_de_message_pour_un_nouvel_agent_ni_un_agent_accepte", async () => {
  const o = await ouvrir([{ ...RELECTEUR, declencheurs: [{ type: "fichier", chemin: "a" }] }]);
  o.bouton("Modifier Relecteur").click();
  expect(o.c.querySelector('[role="alert"]')).toBeNull();
  o.bouton("Retour aux agents").click();
  await attendre();
  o.bouton("Nouvel agent").click();
  expect(o.c.querySelector('[role="alert"]')).toBeNull();
});
