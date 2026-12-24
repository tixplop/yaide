import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { formaterTokens, vueAgent } from "./agent.js";

const tokens = readFileSync("web/src/ui/tokens.css", "utf8");
for (const [, nom, val] of tokens.matchAll(/(--[\w-]+):\s*([^;]+);/g)) document.documentElement.style.setProperty(nom, val.trim());

let vues = [];
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const v of vues) v.detruire();
  vues = [];
  vi.useRealTimers();
  document.body.replaceChildren();
});

const SONNET = { id: "p1", nom: "sonnet", provider: "anthropic", modele: "claude", fenetre: 200000, defaut: true };
const RAPIDE = { id: "p2", nom: "rapide", provider: "openai", modele: "mini", defaut: false };

/** `lectures` : réponses successives de `lireConversation`. */
async function monter({ surQuestion, repondre = vi.fn(async () => ({})), ouvrirReference, profils = [SONNET, RAPIDE], lectures = [], envoi = { conversation: "c1" }, ouvrirProfils = vi.fn(), erreur = null, conversations = [], conversation, equipe, message } = {}) {
  const api = {
    reglagesAgent: vi.fn(async () => ({ providers: [], profils, erreur })),
    listeConversations: vi.fn(async () => conversations),
    envoyerMessage: vi.fn(async () => envoi),
    lireConversation: vi.fn(async () => lectures.shift() ?? { entrees: [], enCours: false, total: 0, tokens: 0 }),
    arreterConversation: vi.fn(async () => ({})),
    repondreAutorisationAgent: repondre,
  };
  const surConversation = vi.fn();
  const vue = vueAgent({ api, ouvrirProfils, ouvrirReference, surQuestion, surConversation, conversation, equipe, message });
  vues.push(vue);
  document.body.append(vue.corps);
  vue.focuser();
  await vi.advanceTimersByTimeAsync(0);
  return { vue, api, ouvrirProfils, surConversation, repondre };
}

const champ = (vue) => vue.corps.querySelector("textarea");
const envoyer = (vue) => vue.corps.querySelector("[aria-label=Envoyer]");
const arreter = (vue) => vue.corps.querySelector("[aria-label=Arrêter]");
const compteur = (vue) => vue.corps.querySelector(".agent-compteur");
const taper = (vue, texte) => {
  champ(vue).value = texte;
  champ(vue).dispatchEvent(new Event("input", { bubbles: true }));
};
const touche = (el, key, options = {}) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
const tick = (ms = 500) => vi.advanceTimersByTimeAsync(ms);
const fil = (vue) => vue.corps.querySelector("[role=log]");

test("REQ056_AC1_ouverture_focus_dans_le_champ", async () => {
  const { vue } = await monter();
  expect(document.activeElement).toBe(champ(vue));
  expect(champ(vue).labels[0].textContent).toBe("Message à l'agent");
  expect(champ(vue).placeholder).toBe("Message (Entrée pour envoyer)");
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");
  expect(vue.corps.querySelector("[role=log]").textContent).toContain("Écrivez un message pour commencer.");
  expect([...vue.corps.querySelectorAll(".agent-entete button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Nouvelle conversation", "Conversations"]);
});

test("REQ056_AC2_AC10_entree_maj_entree_vide_et_boutons", async () => {
  const { vue, api } = await monter({ lectures: [{ entrees: [], enCours: true, total: 1, tokens: 0 }] });
  expect(envoyer(vue).disabled).toBe(true);
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(true);
  taper(vue, "   ");
  expect(envoyer(vue).disabled).toBe(true);
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).not.toHaveBeenCalled();
  taper(vue, "bonjour");
  expect(envoyer(vue).disabled).toBe(false);
  // Maj+Entrée n'envoie pas : le navigateur ajoute la ligne.
  const maj = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
  champ(vue).dispatchEvent(maj);
  expect(maj.defaultPrevented).toBe(false);
  await tick(0);
  expect(api.envoyerMessage).not.toHaveBeenCalled();
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenCalledWith({ conversation: null, profil: "p1", texte: "bonjour" });
  // Le message entre dans le fil, le champ se vide et garde le focus.
  expect(fil(vue).textContent).toContain("bonjour");
  expect(champ(vue).value).toBe("");
  expect(document.activeElement).toBe(champ(vue));
  // Pendant le tour : « Envoyer » désactivé, « Arrêter » affiché.
  taper(vue, "suite");
  expect(envoyer(vue).disabled).toBe(true);
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(false);
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  arreter(vue).click();
  expect(api.arreterConversation).toHaveBeenCalledWith("c1");
});

test("REQ056_AC10_Envoyer_a_le_bouton_Envoyer_et_l_info_bulle", async () => {
  const { vue, api } = await monter({ lectures: [{ entrees: [], enCours: true, total: 1, tokens: 0 }] });
  const bulle = async (b) => {
    b.closest(".bouton-enveloppe").dispatchEvent(new MouseEvent("pointerenter"));
    await tick(500);
    return [...document.querySelectorAll("[role=tooltip]")].map((e) => e.textContent);
  };
  expect(await bulle(envoyer(vue))).toContain("Envoyer (Entrée)");
  taper(vue, "salut");
  envoyer(vue).click();
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(champ(vue));
  expect(await bulle(arreter(vue))).toContain("Arrêter");
});

test("REQ056_AC3_profil_de_la_conversation_et_defaut_pour_une_nouvelle", async () => {
  const { vue, api } = await monter({ lectures: [{ entrees: [], enCours: false, total: 1, tokens: 0 }] });
  const liste = vue.corps.querySelector("select");
  expect(liste.labels[0].textContent).toBe("Profil");
  expect([...liste.options].map((o) => o.textContent)).toEqual(["sonnet", "rapide"]);
  expect(liste.value).toBe("sonnet");
  liste.value = "rapide";
  liste.dispatchEvent(new Event("change", { bubbles: true }));
  taper(vue, "un");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage.mock.calls[0][0]).toMatchObject({ profil: "p2", conversation: null });
  await tick(500);
  taper(vue, "deux");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage.mock.calls[1][0]).toMatchObject({ profil: "p2", conversation: "c1" });
  vue.corps.querySelector("[aria-label='Nouvelle conversation']").click();
  expect(vue.corps.querySelector("select").value).toBe("sonnet");
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");
  expect(fil(vue).textContent).toContain("Écrivez un message pour commencer.");
  expect(document.activeElement).toBe(champ(vue));
});

test("REQ056_AC4_AC13_aucun_profil_et_creer_un_profil", async () => {
  const profils = [];
  const ouvrirProfils = vi.fn();
  const { vue, api } = await monter({ profils, ouvrirProfils });
  expect(fil(vue).textContent).toContain("Aucun profil. Créez-en un avec Ctrl+P, puis > Profils de modèle.");
  const liste = vue.corps.querySelector("select");
  expect(liste.disabled).toBe(true);
  expect(liste.value).toBe("Aucun profil");
  taper(vue, "message");
  expect(envoyer(vue).disabled).toBe(true);
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).not.toHaveBeenCalled();
  const creer = [...fil(vue).querySelectorAll("button")].find((b) => b.textContent === "Créer un profil");
  creer.click();
  expect(ouvrirProfils).toHaveBeenCalledTimes(1);
  const { retour } = ouvrirProfils.mock.calls[0][0];
  // Fermé sans profil : le focus revient sur « Créer un profil ».
  retour(false);
  await tick(0);
  expect(document.activeElement.textContent).toBe("Créer un profil");
  expect(fil(vue).contains(document.activeElement)).toBe(true);
  // Fermé avec un profil : les réglages sont relus, le focus va dans le champ.
  profils.push({ ...SONNET });
  retour(true);
  await tick(0);
  expect(document.activeElement).toBe(champ(vue));
  expect(vue.corps.querySelector("select").value).toBe("sonnet");
  expect(fil(vue).textContent).toContain("Écrivez un message pour commencer.");
  expect(compteur(vue).textContent).toBe("0 / 200 k");
});

test("REQ056_AC5_etapes_relues_une_a_une_et_etat_d_un_outil_mis_a_jour", async () => {
  const outil = (etat, resultat) => ({ type: "outil", id: "o1", nom: "bash", argument: "cargo test", etat, resultat });
  const { vue, api } = await monter({
    lectures: [
      { titre: "bonjour", entrees: [{ type: "utilisateur", texte: "bonjour" }, outil("enCours")], enCours: true, total: 2, tokens: 10 },
      { titre: "bonjour", entrees: [outil("echec", "Code de sortie : 101"), { type: "agent", markdown: "Voilà." }], enCours: true, total: 3, tokens: 10 },
      { titre: "bonjour", entrees: [{ type: "agent", markdown: "Voilà." }], enCours: false, total: 3, tokens: 14000 },
    ],
  });
  taper(vue, "bonjour");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.lireConversation).not.toHaveBeenCalled();
  await tick(499);
  expect(api.lireConversation).not.toHaveBeenCalled();
  await tick(1);
  expect(api.lireConversation).toHaveBeenLastCalledWith("c1", 0);
  expect(fil(vue).querySelectorAll(".ya-step").length).toBe(1);
  expect(fil(vue).querySelector(".ya-step").getAttribute("aria-label")).toBe("bash cargo test, en cours");
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("bonjour");
  await tick(500);
  // La dernière entrée connue est relue : l'outil change d'état sans doublon.
  expect(api.lireConversation).toHaveBeenLastCalledWith("c1", 1);
  expect(fil(vue).querySelectorAll(".ya-step").length).toBe(1);
  expect(fil(vue).querySelector(".ya-step").getAttribute("aria-label")).toBe("bash cargo test, échec");
  expect(fil(vue).textContent).toContain("Voilà.");
  expect(envoyer(vue).disabled).toBe(true);
  await tick(500);
  expect(api.lireConversation).toHaveBeenLastCalledWith("c1", 2);
  expect(fil(vue).textContent.match(/Voilà\./g).length).toBe(1);
  // Fin du tour : plus de relecture, « Arrêter » disparaît, le compteur est à jour.
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(true);
  expect(compteur(vue).textContent).toBe("14 k / 200 k");
  const appels = api.lireConversation.mock.calls.length;
  await tick(2000);
  expect(api.lireConversation).toHaveBeenCalledTimes(appels);
});

test("REQ055_AC8_relecture_reprend_apres_une_coupure", async () => {
  const { vue, api } = await monter({
    lectures: [
      { coupure: true },
      { cause: "erreur", message: "erreur 500" },
      { entrees: [{ type: "utilisateur", texte: "x" }, { type: "agent", markdown: "Retour." }], enCours: false, total: 2, tokens: 5 },
    ],
  });
  taper(vue, "x");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  await tick(500);
  expect(api.lireConversation).toHaveBeenCalledTimes(2);
  expect(envoyer(vue).disabled).toBe(true);
  await tick(500);
  expect(api.lireConversation).toHaveBeenCalledTimes(3);
  expect(fil(vue).textContent).toContain("Retour.");
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(true);
});

test("REQ056_AC8_AC15_compteur_850_12k_1_5M_et_absent", async () => {
  expect(["0", 850, 999, 1000, 12345, 200000, 999999, 1000000, 1500000, 1990000].map((n) => formaterTokens(Number(n)))).toEqual(["0", "850", "999", "1 k", "12 k", "200 k", "999 k", "1 M", "1,5 M", "1,9 M"]);
  const petit = { ...SONNET, fenetre: 850 };
  const grand = { ...RAPIDE, fenetre: 1500000 };
  const { vue } = await monter({ profils: [petit, grand, { ...RAPIDE, id: "p3", nom: "sans", fenetre: undefined }] });
  expect(compteur(vue).textContent).toBe("0 / 850");
  expect(compteur(vue).getAttribute("aria-label")).toBe("Contexte : 0 tokens sur 850");
  const liste = vue.corps.querySelector("select");
  liste.value = "rapide";
  liste.dispatchEvent(new Event("change", { bubbles: true }));
  expect(compteur(vue).textContent).toBe("0 / 1,5 M");
  liste.value = "sans";
  liste.dispatchEvent(new Event("change", { bubbles: true }));
  expect(compteur(vue).hidden).toBe(true);
});

test("REQ056_AC5_la_reponse_de_l_agent_du_serveur_en_texte_est_rendue", async () => {
  const { vue } = await monter({ lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }, { type: "agent", texte: "Réponse forte." }], enCours: false, total: 1, tokens: 1 }] });
  taper(vue, "go");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  expect(fil(vue).querySelector(".ya-chat-agent").textContent).toContain("Réponse forte.");
});

test("REQ056_AC10_focus_d_arreter_va_dans_le_champ_a_la_fin", async () => {
  const { vue } = await monter({ lectures: [{ entrees: [{ type: "agent", markdown: "Fini." }], enCours: false, total: 2, tokens: 1 }] });
  taper(vue, "go");
  touche(champ(vue), "Enter");
  await tick(0);
  arreter(vue).focus();
  expect(document.activeElement).toBe(arreter(vue));
  await tick(500);
  expect(document.activeElement).toBe(champ(vue));
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(true);
});

const alertes = (el) => [...el.querySelectorAll("[role=alert]")];
const refus = (vue) => alertes(vue.corps).find((a) => !fil(vue).contains(a));

test("REQ055_AC6_AC13_sans_cle_refus_au_dessus_du_champ_texte_garde", async () => {
  const { vue, api, surConversation } = await monter({ envoi: { refus: "sans-cle", provider: "OpenAI" } });
  taper(vue, "Lance toute la suite de tests.");
  touche(champ(vue), "Enter");
  await tick(0);
  const a = refus(vue);
  expect(a.textContent).toContain("Aucune clé pour OpenAI. Ajoutez-la avec Ctrl+P, puis > Providers LLM.");
  expect(a.nextElementSibling).toBe(champ(vue).closest(".champ") ?? champ(vue).parentElement);
  expect(champ(vue).value).toBe("Lance toute la suite de tests.");
  expect(fil(vue).textContent).not.toContain("Lance toute");
  expect(fil(vue).textContent).toContain("Écrivez un message pour commencer.");
  expect(api.lireConversation).not.toHaveBeenCalled();
  expect(surConversation).not.toHaveBeenCalled();
  // La croix le ferme.
  a.querySelector("[aria-label=Fermer]").click();
  expect(refus(vue)).toBeUndefined();
  expect(document.activeElement).toBe(champ(vue));
  // Un refus, puis un envoi accepté : le message disparaît.
  touche(champ(vue), "Enter");
  await tick(0);
  expect(refus(vue)).toBeTruthy();
  api.envoyerMessage.mockResolvedValueOnce({ conversation: "c1" });
  touche(champ(vue), "Enter");
  await tick(0);
  expect(refus(vue)).toBeUndefined();
  expect(fil(vue).textContent).toContain("Lance toute");
});

test("REQ055_AC10_AC13_contexte_plein", async () => {
  const { vue, api } = await monter({ envoi: { refus: "contexte-plein" } });
  taper(vue, "suite");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(refus(vue).textContent).toContain("Contexte plein. Ouvrez une nouvelle conversation.");
  expect(champ(vue).value).toBe("suite");
  expect(fil(vue).textContent).not.toContain("suite");
  // Le changement de conversation le retire.
  vue.corps.querySelector("[aria-label='Nouvelle conversation']").click();
  expect(refus(vue)).toBeUndefined();
  // Coupure : texte dédié.
  api.envoyerMessage.mockResolvedValueOnce({ coupure: true });
  touche(champ(vue), "Enter");
  await tick(0);
  expect(refus(vue).textContent).toContain("Connexion perdue. Réessayez au retour.");
  expect(champ(vue).value).toBe("suite");
});

test("REQ055_AC7_AC14_arreter_puis_continuer", async () => {
  const outil = (etat) => ({ type: "outil", id: "o1", nom: "bash", argument: "sleep 60", etat, resultat: "" });
  const { vue, api } = await monter({
    lectures: [
      { entrees: [{ type: "utilisateur", texte: "go" }, outil("enCours")], enCours: true, total: 2, tokens: 0 },
      { entrees: [outil("echec"), { type: "fin", texte: "Arrêté." }], enCours: false, total: 2, tokens: 0 },
    ],
  });
  taper(vue, "go");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(501);
  expect(fil(vue).querySelector(".ya-step").getAttribute("aria-label")).toBe("bash sleep 60, en cours");
  arreter(vue).click();
  await tick(1);
  expect(api.arreterConversation).toHaveBeenCalledWith("c1");
  // La relecture suit tout de suite, sans attendre l'intervalle ; la vue n'écrit pas « Arrêté. » elle-même.
  expect(api.lireConversation).toHaveBeenCalledTimes(2);
  expect(fil(vue).querySelector(".ya-step").getAttribute("aria-label")).toBe("bash sleep 60, échec");
  expect(fil(vue).textContent).toContain("Arrêté.");
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(true);
  taper(vue, "reprends");
  expect(envoyer(vue).disabled).toBe(false);
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ conversation: "c1", profil: "p1", texte: "reprends" });
});

test("REQ055_AC5_AC12_erreur_du_provider_dans_le_fil_puis_renvoi", async () => {
  const { vue, api } = await monter({
    lectures: [
      {
        entrees: [{ type: "utilisateur", texte: "un" }, { type: "message", variante: "erreur", texte: "Anthropic a refusé la requête (429).", detail: "rate limited" }],
        enCours: false,
        total: 1,
        tokens: 0,
      },
    ],
  });
  taper(vue, "un");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(501);
  const a = alertes(fil(vue))[0];
  expect(a.textContent).toContain("Anthropic a refusé la requête (429).");
  expect(a.textContent).toContain("rate limited");
  expect(envoyer(vue).disabled).toBe(true);
  taper(vue, "deux");
  expect(envoyer(vue).disabled).toBe(false);
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ conversation: "c1", profil: "p1", texte: "deux" });
});

test("REQ055_AC9_AC14_interrompu_affiche", async () => {
  const { vue } = await monter({ conversation: "c7",
    lectures: [
      {
        titre: "Mon test",
        profil: "p1",
        entrees: [
          { type: "utilisateur", texte: "go" },
          { type: "outil", id: "o1", nom: "bash", argument: "ls", etat: "echec", resultat: "" },
          { type: "message", variante: "alerte", texte: "Interrompu : Yaide a été arrêté." },
        ],
        enCours: false,
        total: 3,
        tokens: 0,
      },
    ],
  });
  expect(fil(vue).querySelectorAll(".ya-step").length).toBe(1);
  const a = alertes(fil(vue))[0];
  expect(a.textContent).toContain("Interrompu : Yaide a été arrêté.");
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(true);
});

const CONVS = () => {
  const n = new Date(2026, 10, 6, 15, 0).getTime();
  return [
    { id: "a", titre: "Lance toute la suite de tests.", maj: new Date(2026, 10, 6, 14, 32).getTime() },
    { id: "b", titre: "Le test parse_args échoue. Trouve pourquoi et corr…", maj: n - 26 * 3600_000 },
    { id: "c", titre: "Explique le module de connexion.", maj: new Date(2026, 10, 4, 9, 0).getTime() },
  ];
};

test("REQ056_AC6_AC12_menu_conversations_ordre_dates_et_focus", async () => {
  vi.setSystemTime(new Date(2026, 10, 6, 15, 0));
  const vide = await monter();
  expect(vide.vue.corps.querySelector("[aria-label=Conversations]").disabled).toBe(true);
  vide.vue.detruire();
  const { vue, api, surConversation } = await monter({
    conversations: CONVS(),
    lectures: [{ titre: "Le test parse_args", profil: "p2", entrees: [{ type: "utilisateur", texte: "ancien" }, { type: "agent", markdown: "Réponse." }], enCours: false, total: 2, tokens: 3000 }],
  });
  const bouton = vue.corps.querySelector("[aria-label=Conversations]");
  expect(bouton.disabled).toBe(false);
  bouton.click();
  await tick(0);
  const m = document.querySelector("[role=menu]");
  expect(m.getAttribute("aria-label")).toBe("Conversations");
  const lignes = [...m.querySelectorAll("[role=menuitem]")];
  expect(lignes.map((l) => l.querySelector(".menu-libelle").textContent)).toEqual(CONVS().map((c) => c.titre));
  expect(lignes.map((l) => l.querySelector(".menu-touche").textContent)).toEqual(["14:32", "hier", "4 nov."]);
  expect(document.activeElement).toBe(lignes[0]);
  touche(lignes[0], "ArrowDown");
  expect(document.activeElement).toBe(lignes[1]);
  touche(lignes[1], "Enter");
  await tick(0);
  expect(document.querySelector("[role=menu]")).toBeNull();
  expect(api.lireConversation).toHaveBeenCalledWith("b", 0);
  expect(fil(vue).textContent).toContain("ancien");
  expect(fil(vue).textContent).toContain("Réponse.");
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Le test parse_args");
  expect(vue.corps.querySelector("select").value).toBe("rapide");
  expect(document.activeElement).toBe(champ(vue));
  expect(surConversation).toHaveBeenCalledWith("b");
  // La suite du fil continue cette conversation.
  taper(vue, "suite");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ conversation: "b", profil: "p2", texte: "suite" });
});

test("REQ056_AC12_titre_coupe_et_nouvelle_conversation", async () => {
  const long = `${"a".repeat(50)}…`;
  const { vue, api, surConversation } = await monter({
    lectures: [{ titre: long, entrees: [{ type: "utilisateur", texte: "premier" }], enCours: true, total: 1, tokens: 0 }],
  });
  taper(vue, "premier");
  touche(champ(vue), "Enter");
  await tick(500);
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe(long);
  expect(fil(vue).textContent).toContain("premier");
  // Le tour continue sur le serveur : la vue ne le relit plus et repart d'un fil vide.
  vue.corps.querySelector("[aria-label='Nouvelle conversation']").click();
  const appels = api.lireConversation.mock.calls.length;
  await tick(2000);
  expect(api.lireConversation).toHaveBeenCalledTimes(appels);
  expect(fil(vue).textContent).not.toContain("premier");
  expect(fil(vue).textContent).toContain("Écrivez un message pour commencer.");
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");
  expect(envoyer(vue).disabled).toBe(true);
  expect(surConversation).toHaveBeenLastCalledWith(null);
  taper(vue, "autre");
  expect(envoyer(vue).disabled).toBe(false);
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ conversation: null, profil: "p1", texte: "autre" });
});

test("REQ056_AC7_rechargement_rouvre_la_derniere", async () => {
  const { vue, api } = await monter({ conversation: "c9",
    lectures: [
      { titre: "Reprise", profil: "p1", entrees: [{ type: "utilisateur", texte: "avant" }, { type: "agent", markdown: "En route." }], enCours: true, total: 2, tokens: 5 },
      { entrees: [{ type: "agent", markdown: "En route." }, { type: "agent", markdown: "Fini." }], enCours: false, total: 3, tokens: 9 },
    ],
  });
  expect(api.lireConversation).toHaveBeenCalledWith("c9", 0);
  expect(fil(vue).textContent).toContain("avant");
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Reprise");
  // Le tour continue : la relecture reprend, depuis la dernière entrée.
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(false);
  await tick(500);
  expect(api.lireConversation).toHaveBeenLastCalledWith("c9", 1);
  expect(fil(vue).textContent).toContain("Fini.");
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(true);
  // Un envoi dit la conversation à l'éditeur.
  const autre = await monter();
  taper(autre.vue, "x");
  touche(champ(autre.vue), "Enter");
  await tick(0);
  expect(autre.surConversation).toHaveBeenCalledWith("c1");
});

test("REQ056_AC7_conversation_disparue_oubliee", async () => {
  const { vue, surConversation } = await monter({ conversation: "perdue", lectures: [{ introuvable: true }] });
  expect(surConversation).toHaveBeenCalledWith(null);
  expect(fil(vue).textContent).toContain("Écrivez un message pour commencer.");
});

test("REQ051_AC4_reglages_illisibles_nomment_le_fichier", async () => {
  const { vue } = await monter({ profils: [], erreur: "/home/x/projet/.yaide/config.json est illisible : expected value at line 1" });
  const a = refus(vue);
  expect(a.textContent).toContain(".yaide/config.json est illisible. Corrigez-le ou enregistrez de nouveaux réglages.");
  expect(a.textContent).not.toContain("/home/x");
  expect(a.compareDocumentPosition(champ(vue)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("REQ081_AC6_chemin_complet_hors_du_projet", async () => {
  const { vue } = await monter({ profils: [], erreur: "/home/x/.config/yaide/config.json est illisible : expected value at line 1" });
  const a = refus(vue);
  expect(a.textContent).toContain("/home/x/.config/yaide/config.json est illisible. Corrigez-le ou enregistrez de nouveaux réglages.");
});

test("REQ056_AC14_ordre_de_tab", async () => {
  const nom = (e) => e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent;
  const tabulables = (vue) => [...vue.corps.querySelectorAll("button, textarea, select, a[href], [tabindex='0']")].map(nom);
  // Avec une conversation : ses appels d'outils et ses liens suivent le fil.
  const a = await monter({
    conversations: CONVS(),
    lectures: [{ entrees: [{ type: "utilisateur", texte: "x" }, { type: "outil", id: "o", nom: "bash", argument: "ls", etat: "reussi", resultat: "" }, { type: "agent", markdown: "[lien](https://exemple.fr)" }], enCours: true, total: 2, tokens: 0 }],
  });
  taper(a.vue, "x");
  touche(champ(a.vue), "Enter");
  await tick(0);
  await tick(501);
  expect(tabulables(a.vue)).toEqual(["Nouvelle conversation", "Conversations", "Conversation", "bash ls, réussi", "lien", "Message à l'agent", "Profil", "Arrêter", "Envoyer"]);
  a.vue.detruire();
  // Avec un refus : la croix précède le champ.
  const b = await monter({ envoi: { refus: "contexte-plein" } });
  taper(b.vue, "x");
  touche(champ(b.vue), "Enter");
  await tick(0);
  expect(tabulables(b.vue)).toEqual(["Nouvelle conversation", "Conversations", "Conversation", "Fermer", "Message à l'agent", "Profil", "Arrêter", "Envoyer"]);
});

test("profil_supprime_prend_le_defaut", async () => {
  const { vue } = await monter({ conversation: "c3",
    lectures: [{ titre: "T", profil: "supprime", entrees: [{ type: "agent", markdown: "Bonjour." }], enCours: false, total: 1, tokens: 0 }],
  });
  expect(vue.corps.querySelector("select").value).toBe("sonnet");
  taper(vue, "suite");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(vue.corps.querySelector("select").value).toBe("sonnet");
});

// --- Conversation avec des agents (REQ-067) ---
const RELECTEUR = { dossier: "relecteur", nom: "Relecteur", avatar: "🦉", couleur: "vert", profil: "p1" };
const TESTEUR = { dossier: "testeur", nom: "Testeur", avatar: "", couleur: "orange", profil: "p2" };
const AGENTS = () => [RELECTEUR, TESTEUR];
const ligne = (vue) => vue.corps.querySelector("[aria-label='Agents de la conversation']");
const profilListe = (vue) => vue.corps.querySelector("select");
const FENETRE = { ...RAPIDE, fenetre: 1048576 };

test("REQ067_AC1_AC15_demarrer_ligne_des_agents_sans_profil_focus", async () => {
  const vide = await monter();
  expect(ligne(vide.vue).hidden).toBe(true);
  expect(profilListe(vide.vue)).not.toBeNull();
  const { vue } = await monter({ equipe: AGENTS() });
  expect(ligne(vue).hidden).toBe(false);
  expect(ligne(vue).getAttribute("role")).toBe("list");
  expect([...ligne(vue).querySelectorAll("[role=listitem]")].map((i) => i.textContent)).toEqual(["🦉Relecteur", "TTesteur"]);
  expect(profilListe(vue)).toBeNull();
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");
  expect(fil(vue).textContent).toContain("Écrivez un message pour commencer.");
  expect(document.activeElement).toBe(champ(vue));
  // Hors de l'en-tête : la ligne suit le titre.
  expect(vue.corps.querySelector(".agent-entete").nextElementSibling).toBe(ligne(vue));
});

test("REQ067_premier_envoi_porte_les_agents_puis_la_conversation", async () => {
  const { vue, api } = await monter({ equipe: AGENTS(), lectures: [{ entrees: [], enCours: true, total: 1, tokens: 0 }] });
  taper(vue, "Relisez");
  expect(envoyer(vue).disabled).toBe(false);
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ agents: ["relecteur", "testeur"], texte: "Relisez" });
});

test("REQ067_second_envoi_porte_la_conversation_sans_profil", async () => {
  const { vue, api } = await monter({ equipe: AGENTS() });
  taper(vue, "un");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  taper(vue, "deux");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ conversation: "c1", texte: "deux" });
});

test("REQ067_AC6_AC17_auteurs_et_travaille_selon_actif", async () => {
  const { vue, api } = await monter({ equipe: AGENTS(),
    lectures: [
      { agents: AGENTS(), actif: "relecteur", entrees: [], enCours: true, total: 1, tokens: 0, etape: { phase: "attend", provider: "OpenAI", auteur: "relecteur", raisonnement: "", rang: 1 } },
      {
        agents: AGENTS(),
        actif: "testeur",
        etape: { phase: "raisonne", provider: "OpenAI", auteur: "testeur", raisonnement: "", rang: 2 },
        entrees: [
          { type: "utilisateur", texte: "Relisez" },
          { type: "agent", texte: "Tout va bien.", auteur: "relecteur" },
        ],
        enCours: true,
        total: 3,
        tokens: 0,
      },
    ],
  });
  taper(vue, "Relisez");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  // Première lecture : le premier agent attend le provider, dans son groupe.
  let groupes = [...fil(vue).querySelectorAll("[role=group]")];
  expect(groupes.map((g) => g.getAttribute("aria-label"))).toEqual(["Relecteur"]);
  expect(groupes[0].querySelector("[role=status]").textContent).toBe("Relecteur attend OpenAI…");
  await tick(500);
  groupes = [...fil(vue).querySelectorAll("[role=group]")];
  expect(groupes.map((g) => g.getAttribute("aria-label"))).toEqual(["Relecteur", "Testeur"]);
  expect(groupes[0].querySelector("[role=status]")).toBeNull();
  expect(groupes[0].textContent).toContain("Relecteur : Tout va bien.");
  expect(groupes[0].querySelector(".ya-tour-corps").style.getPropertyValue("--c")).toBe("var(--agent-vert)");
  expect(groupes[1].querySelector("[role=status]").textContent).toBe("Testeur raisonne…");
  expect(fil(vue).textContent).not.toContain("travaille…");
  expect(api.lireConversation).toHaveBeenCalled();
});

test("REQ067_AC10_nouvelle_conversation_sans_agent_avec_profil", async () => {
  const { vue } = await monter({ equipe: AGENTS() });
  expect(profilListe(vue)).toBeNull();
  vue.corps.querySelector("[aria-label='Nouvelle conversation']").click();
  expect(ligne(vue).hidden).toBe(true);
  expect(profilListe(vue)).not.toBeNull();
  expect(profilListe(vue).value).toBe("sonnet");
});

test("REQ067_AC11_AC12_reouverture_avec_la_copie_des_agents", async () => {
  const copie = [{ ...RELECTEUR, couleur: "rose" }, TESTEUR];
  const { vue } = await monter({ conversation: "c9",
    lectures: [
      {
        titre: "Relisez",
        agents: copie,
        actif: "testeur",
        entrees: [
          { type: "utilisateur", texte: "Relisez" },
          { type: "agent", texte: "Bien.", auteur: "relecteur" },
          { type: "outil", id: "o", nom: "bash", argument: "ls", etat: "reussi", resultat: "", auteur: "testeur" },
        ],
        enCours: true,
        total: 3,
        tokens: 0,
        etape: { phase: "repond", provider: "Anthropic", auteur: "testeur", raisonnement: "", rang: 3 },
      },
    ],
  });
  expect(ligne(vue).hidden).toBe(false);
  expect(profilListe(vue)).toBeNull();
  expect(ligne(vue).querySelector(".ya-avatar").style.getPropertyValue("--c")).toBe("var(--agent-rose)");
  const groupes = [...fil(vue).querySelectorAll("[role=group]")];
  expect(groupes.map((g) => g.getAttribute("aria-label"))).toEqual(["Relecteur", "Testeur"]);
  expect(groupes[0].querySelector(".ya-tour-corps").style.getPropertyValue("--c")).toBe("var(--agent-rose)");
  expect(groupes[1].querySelector("[role=status]").textContent).toBe("Testeur répond…");
  expect(groupes[1].querySelector("[aria-label='bash ls, réussi']")).not.toBeNull();
});

test("REQ067_AC18_compteur_du_dernier_agent", async () => {
  const { vue } = await monter({ equipe: AGENTS(),
    profils: [SONNET, FENETRE],
    lectures: [
      { agents: AGENTS(), actif: "testeur", entrees: [{ type: "agent", texte: "Bien.", auteur: "relecteur" }], enCours: true, total: 1, tokens: 12000 },
      { agents: AGENTS(), actif: null, entrees: [{ type: "agent", texte: "Bien.", auteur: "relecteur" }, { type: "agent", texte: "Ok.", auteur: "testeur" }], enCours: false, total: 2, tokens: 5000 },
    ],
  });
  expect(compteur(vue).textContent).toBe("0 / 200 k");
  taper(vue, "x");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  expect(compteur(vue).textContent).toBe("12 k / 200 k");
  await tick(500);
  expect(compteur(vue).textContent).toBe("5 k / 1 M");
});

test("REQ067_AC18_pas_de_compteur_sans_fenetre", async () => {
  const profils = [{ ...SONNET, fenetre: undefined }, RAPIDE];
  const { vue } = await monter({ profils, equipe: AGENTS() });
  expect(compteur(vue).hidden).toBe(true);
  // Profil supprimé : le profil par défaut.
  const autre = await monter({ profils, equipe: [{ ...RELECTEUR, profil: "disparu" }] });
  expect(compteur(autre.vue).hidden).toBe(true);
});

test("REQ067_AC9_refus_sans_cle_au_nom_du_provider", async () => {
  const { vue } = await monter({ equipe: AGENTS(), envoi: { refus: "sans-cle", provider: "Anthropic" } });
  taper(vue, "x");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(vue.corps.querySelector("[role=alert]").textContent).toContain("Aucune clé pour Anthropic. Ajoutez-la avec Ctrl+P, puis > Providers LLM.");
  expect(champ(vue).value).toBe("x");
  expect(fil(vue).textContent).not.toContain("x");
});

test("REQ067_AC15_ordre_de_tab_sans_profil", async () => {
  const { vue } = await monter({ equipe: AGENTS(), envoi: { refus: "contexte-plein" } });
  const nom = (e) => e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent;
  const tabulables = [...vue.corps.querySelectorAll("button, textarea, select, a[href], [tabindex='0']")].map(nom);
  expect(tabulables).toEqual(["Nouvelle conversation", "Conversations", "Conversation", "Message à l'agent", "Arrêter", "Envoyer"]);
});

// ---- Dans un onglet de l'éditeur (REQ-078) ----

/** Une vue d'onglet : réglages et liste lus à la création, rien dans le stockage. */
async function monterOnglet({ profils = [SONNET, RAPIDE], lectures = [], conversations = [], envoi = { conversation: "c1" }, ...options } = {}) {
  const api = {
    reglagesAgent: vi.fn(async () => ({ providers: [], profils, erreur: null })),
    listeConversations: vi.fn(async () => conversations),
    envoyerMessage: vi.fn(async () => envoi),
    lireConversation: vi.fn(async () => lectures.shift() ?? { entrees: [], enCours: false, total: 0, tokens: 0 }),
    arreterConversation: vi.fn(async () => ({})),
  };
  const surConversation = vi.fn();
  const vue = vueAgent({ api, ouvrirProfils: vi.fn(), surConversation, ...options });
  vues.push(vue);
  document.body.append(vue.corps);
  await vi.advanceTimersByTimeAsync(0);
  return { vue, api, surConversation };
}

test("REQ078_AC1_vue_vide_sans_conversation_chargee_ni_stockage", async () => {
  const { vue, api, surConversation } = await monterOnglet({ conversations: CONVS() });
  expect(api.lireConversation).not.toHaveBeenCalled();
  expect(vue.corps.querySelector("select").value).toBe("sonnet");
  expect(vue.corps.querySelector("[aria-label=Conversations]").disabled).toBe(false);
  expect(surConversation).not.toHaveBeenCalled();
});

test("REQ078_AC2_premier_message_dit_la_conversation", async () => {
  const { vue, surConversation } = await monterOnglet({ lectures: [{ entrees: [], enCours: true, total: 1, tokens: 0 }] });
  taper(vue, "bonjour");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(surConversation).toHaveBeenCalledTimes(1);
  expect(surConversation).toHaveBeenCalledWith("c1");
  vue.corps.querySelector("[aria-label='Nouvelle conversation']").click();
  expect(surConversation).toHaveBeenLastCalledWith(null);
});

test("REQ078_AC6_conversation_chargee_a_la_creation_sans_la_redire", async () => {
  const { vue, api, surConversation } = await monterOnglet({
    conversation: "c9",
    lectures: [{ titre: "Reprise", profil: "p2", entrees: [{ type: "utilisateur", texte: "avant" }], enCours: false, total: 1, tokens: 5 }],
  });
  expect(api.lireConversation).toHaveBeenCalledWith("c9", 0);
  expect(fil(vue).textContent).toContain("avant");
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Reprise");
  expect(vue.corps.querySelector("select").value).toBe("rapide");
  expect(surConversation).not.toHaveBeenCalled();
});

test("REQ078_AC6_conversation_disparue_onglet_vide", async () => {
  const { vue, surConversation } = await monterOnglet({ conversation: "perdue", lectures: [{ introuvable: true }] });
  expect(surConversation).toHaveBeenCalledWith(null);
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");
});

test("REQ078_AC6_coupure_au_retour_reessaie", async () => {
  const { vue, api, surConversation } = await monterOnglet({ conversation: "c9", lectures: [{ coupure: true }, { titre: "Là", entrees: [], enCours: false, total: 0, tokens: 0 }] });
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");
  await tick(1500);
  expect(api.lireConversation).toHaveBeenCalledTimes(2);
  expect(vue.corps.querySelector(".agent-titre").textContent).toBe("Là");
  expect(surConversation).not.toHaveBeenCalled();
});

test("REQ078_AC6_equipe_d_une_conversation_vide", async () => {
  const equipe = [{ dossier: "a", nom: "Alice", couleur: "violet" }];
  const { vue, api } = await monterOnglet({ equipe });
  expect(vue.corps.querySelector(".ya-agents").hidden).toBe(false);
  expect(vue.corps.querySelector(".ya-agents").textContent).toContain("Alice");
  expect(vue.corps.querySelector("select")).toBeNull();
  taper(vue, "salut");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenCalledWith({ agents: ["a"], texte: "salut" });
});

test("REQ078_AC5_menu_conversation_deja_ouverte_ne_charge_rien", async () => {
  const surDejaOuverte = vi.fn((id) => id === "a");
  const { vue, api, surConversation } = await monterOnglet({
    conversations: CONVS(),
    surDejaOuverte,
    lectures: [{ titre: "Le test parse_args", entrees: [{ type: "utilisateur", texte: "contenu de b" }], enCours: false, total: 1, tokens: 0 }],
  });
  const ouvrirMenu = async () => {
    vue.corps.querySelector("[aria-label=Conversations]").click();
    await tick(0);
    return [...document.querySelectorAll("[role=menuitem]")];
  };
  let lignes = await ouvrirMenu();
  touche(lignes[0], "Enter");
  await tick(0);
  expect(surDejaOuverte).toHaveBeenCalledWith("a");
  expect(api.lireConversation).not.toHaveBeenCalled();
  expect(fil(vue).textContent).toContain("Écrivez un message pour commencer.");
  // Une conversation dans aucun onglet s'affiche ici.
  lignes = await ouvrirMenu();
  touche(lignes[0], "ArrowDown");
  touche(lignes[1], "Enter");
  await tick(0);
  expect(api.lireConversation).toHaveBeenCalledWith("b", 0);
  expect(fil(vue).textContent).toContain("contenu de b");
  expect(surConversation).toHaveBeenCalledWith("b");
  expect(document.activeElement).toBe(champ(vue));
});

test("REQ078_AC6_coupure_puis_envoi_la_nouvelle_tentative_n_ecrase_rien", async () => {
  const { vue, api } = await monterOnglet({ conversation: "c9", lectures: [{ coupure: true }, { entrees: [], enCours: true, total: 1, tokens: 0 }] });
  expect(api.lireConversation).toHaveBeenCalledTimes(1);
  taper(vue, "salut");
  touche(champ(vue), "Enter");
  await tick(0);
  const avant = api.lireConversation.mock.calls.filter(([id]) => id === "c9").length;
  await tick(1500);
  expect(api.lireConversation.mock.calls.filter(([id]) => id === "c9")).toHaveLength(avant);
  expect(fil(vue).textContent).toContain("salut");
});

test("REQ078_AC22_choisir_la_conversation_de_l_onglet_ne_change_rien", async () => {
  const surDejaOuverte = vi.fn(() => false);
  const { vue, api, surConversation } = await monterOnglet({ conversation: "a", conversations: CONVS(), surDejaOuverte, lectures: [{ titre: "A", entrees: [], enCours: false, total: 0, tokens: 0 }] });
  champ(vue).blur();
  vue.corps.querySelector("[aria-label=Conversations]").click();
  await tick(0);
  touche(document.querySelectorAll("[role=menuitem]")[0], "Enter");
  await tick(0);
  expect(api.lireConversation).toHaveBeenCalledTimes(1);
  expect(surDejaOuverte).not.toHaveBeenCalled();
  expect(surConversation).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(champ(vue));
});

test("REQ078_AC27_la_vue_dit_ses_agents_a_l_onglet", async () => {
  const surEquipe = vi.fn();
  const { vue } = await monterOnglet({ conversation: "a", conversations: CONVS(), surEquipe, lectures: [{ titre: "A", agents: [RELECTEUR, TESTEUR], entrees: [], enCours: false, total: 0, tokens: 0 }] });
  await tick(0);
  expect(surEquipe).toHaveBeenLastCalledWith([expect.objectContaining({ nom: "Relecteur" }), expect.objectContaining({ nom: "Testeur" })]);
  vue.corps.querySelector("[aria-label='Nouvelle conversation']").click();
  expect(surEquipe).toHaveBeenLastCalledWith(null);
});

const boutonsRaison = (vue) => [...fil(vue).querySelectorAll(".ya-raison")];

test("REQ085_AC1_AC8_raisonnement_replie_avant_l_appel_puis_la_reponse_etape_sans_focus", async () => {
  const { vue } = await monter({
    lectures: [
      {
        entrees: [
          { type: "utilisateur", texte: "Lis" },
          { type: "agent", texte: "", raisonnement: "Je lis README.md." },
          { type: "outil", id: "o1", nom: "read", argument: "README.md", etat: "reussi", resultat: "x" },
          { type: "agent", texte: "fini" },
        ],
        enCours: false,
        total: 4,
        tokens: 0,
      },
    ],
  });
  taper(vue, "Lis");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  const b = boutonsRaison(vue);
  expect(b).toHaveLength(1);
  expect(b[0].getAttribute("aria-expanded")).toBe("false"); // arrivé pendant le tour suivi : replié (REQ-085 AC17)
  b[0].click();
  expect(b[0].getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById(b[0].getAttribute("aria-controls")).hidden).toBe(false);
  // Ordre : raisonnement, appel, réponse ; la réponse vide de l'étape n'est pas montrée.
  const ordre = [...fil(vue).querySelectorAll(".ya-raison, .ya-step, .ya-chat-agent:not(.ya-raison-zone)")].map((n) => n.className.split(" ")[0]);
  expect(ordre).toEqual(["ya-raison", "ya-step", "ya-chat-agent"]);
  expect(fil(vue).textContent).toContain("fini");
  expect(document.activeElement).toBe(champ(vue));
  expect(document.getElementById(b[0].getAttribute("aria-controls")).textContent).toContain("Je lis README.md.");
});

test("REQ085_AC1_raisonnement_et_texte_d_une_meme_etape", async () => {
  const { vue } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "agent", texte: "Voilà", raisonnement: "Hum" }], enCours: false, total: 1, tokens: 0 }] });
  await tick(0);
  const noeuds = [...fil(vue).querySelectorAll(".ya-raison, .ya-chat-agent:not(.ya-raison-zone)")];
  expect(noeuds.map((n) => n.className.split(" ")[0])).toEqual(["ya-raison", "ya-chat-agent"]);
});

test("REQ085_AC6_sans_raisonnement_ou_raisonnement_vide_rien_de_plus", async () => {
  const { vue } = await monter({
    conversation: "c1",
    lectures: [{ entrees: [{ type: "agent", texte: "Voilà" }, { type: "agent", texte: "Encore", raisonnement: "  " }], enCours: false, total: 2, tokens: 0 }],
  });
  await tick(0);
  expect(boutonsRaison(vue)).toHaveLength(0);
  expect(fil(vue).textContent).toContain("Voilà");
  expect(fil(vue).textContent).toContain("Encore");
});

test("REQ085_AC7_AC8_raisonnement_dans_le_groupe_de_relecteur_le_long_de_son_filet", async () => {
  const { vue } = await monter({
    equipe: AGENTS(),
    conversation: "c1",
    lectures: [
      {
        agents: AGENTS(),
        actif: null,
        entrees: [
          { type: "utilisateur", texte: "Relisez" },
          { type: "agent", texte: "Bien.", raisonnement: "Je relis.", auteur: "relecteur" },
          { type: "agent", texte: "Ok.", auteur: "testeur" },
        ],
        enCours: false,
        total: 3,
        tokens: 0,
      },
    ],
  });
  await tick(0);
  const groupes = [...fil(vue).querySelectorAll("[role=group]")];
  expect(groupes.map((g) => g.getAttribute("aria-label"))).toEqual(["Relecteur", "Testeur"]);
  expect(groupes[0].querySelectorAll(".ya-raison")).toHaveLength(1);
  expect(groupes[1].querySelectorAll(".ya-raison")).toHaveLength(0);
  expect(groupes[0].querySelector(".ya-tour-corps").style.getPropertyValue("--c")).toBe("var(--agent-vert)");
  expect(groupes[0].querySelector(".ya-tour-corps").contains(groupes[0].querySelector(".ya-raison"))).toBe(true);
});

test("REQ085_AC8_etape_qui_arrive_ne_replie_rien_et_laisse_le_focus_sur_le_raisonnement", async () => {
  const debut = [{ type: "utilisateur", texte: "Lis" }, { type: "agent", texte: "", raisonnement: "Je lis README.md." }];
  const { vue } = await monter({
    lectures: [
      { entrees: debut, enCours: true, total: 2, tokens: 0 },
      { entrees: [debut[1], { type: "outil", id: "o1", nom: "read", argument: "README.md", etat: "enCours", resultat: "" }], enCours: true, total: 3, tokens: 0 },
    ],
  });
  taper(vue, "Lis");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  const b = boutonsRaison(vue)[0];
  b.focus();
  expect(b.getAttribute("aria-expanded")).toBe("false");
  b.click();
  expect(b.getAttribute("aria-expanded")).toBe("true");
  await tick(500);
  expect(fil(vue).querySelector(".ya-step")).not.toBeNull();
  expect(boutonsRaison(vue)[0]).toBe(b);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(b);
});

test("REQ087_AC7_un_lien_fichier_de_l_onglet_Agent_sans_et_avec_agents_appelle_ouvrirReference", async () => {
  for (const equipe of [undefined, [{ dossier: "a", nom: "A" }]]) {
    const ouvrirReference = vi.fn();
    const { vue } = await monter({ ouvrirReference, equipe, conversation: "c1", lectures: [{ entrees: [{ type: "agent", markdown: "Voir [main](src/main.rs:3)" }], enCours: false, total: 1, tokens: 0 }] });
    await tick(0);
    const a = vue.corps.querySelector("a.ya-fichier");
    a.focus();
    a.click();
    expect(ouvrirReference).toHaveBeenCalledWith({ chemin: "src/main.rs", ligne: 3 }, a);
    vue.detruire();
    document.body.replaceChildren();
  }
});

test("REQ095_AC12_AC13_outil_mcp_serveur_nom_et_dans_son_groupe", async () => {
  const mcp = { type: "outil", id: "m1", nom: "mcp__echo__dire", serveur: "echo", outil: "dire", argument: '{"texte":"bonjour"}', etat: "reussi", resultat: "bonjour" };
  const { vue } = await monter({ equipe: AGENTS(),
    lectures: [
      { agents: AGENTS(), actif: "relecteur", entrees: [{ type: "utilisateur", texte: "go" }, { ...mcp, auteur: "relecteur" }], enCours: true, total: 2, tokens: 0 },
    ],
  });
  taper(vue, "go");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  const groupe = fil(vue).querySelector("[role=group]");
  const b = groupe.querySelector(".ya-step");
  expect(b.querySelector(".ya-step-serveur").textContent).toBe("echo");
  expect(b.querySelector(".ya-step-outil").textContent).toBe("dire");
  expect(b.getAttribute("aria-label")).toBe('echo dire {"texte":"bonjour"}, réussi');
  expect(b.getAttribute("aria-expanded")).toBe("false");
  expect(fil(vue).textContent).not.toContain("mcp__echo__dire");
  b.click();
  expect(b.getAttribute("aria-expanded")).toBe("true");
  expect(fil(vue).textContent).toContain('"texte": "bonjour"');
});

test("REQ095_AC14_messages_des_serveurs_avant_le_travail_sans_prendre_le_focus", async () => {
  const alerte = (texte) => ({ type: "message", variante: "alerte", texte });
  const { vue } = await monter({
    lectures: [
      { entrees: [{ type: "utilisateur", texte: "go" }, alerte("Le serveur MCP docs n'a pas démarré : la commande mcp-docs est introuvable."), alerte("Le serveur MCP b n'a pas démarré : il s'est arrêté (code 1).")], enCours: true, total: 3, tokens: 0, etape: { phase: "attend", provider: "Anthropic", raisonnement: "", rang: 3 } },
      { entrees: [{ type: "agent", markdown: "Fini." }], enCours: false, total: 4, tokens: 0 },
    ],
  });
  taper(vue, "go");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  const f = fil(vue);
  const alertes = [...f.querySelectorAll("[role=alert]")];
  expect(alertes.map((a) => a.textContent)).toEqual([
    expect.stringContaining("Le serveur MCP docs n'a pas démarré : la commande mcp-docs est introuvable."),
    expect.stringContaining("Le serveur MCP b n'a pas démarré : il s'est arrêté (code 1)."),
  ]);
  expect(f.querySelector("[role=alert] button")).toBeNull();
  const texte = f.textContent;
  expect(texte.indexOf("go")).toBeLessThan(texte.indexOf("docs"));
  expect(texte.indexOf("docs")).toBeLessThan(texte.indexOf("L'agent attend Anthropic"));
  expect(document.activeElement).toBe(champ(vue));
  await tick(500);
  expect(document.activeElement).toBe(champ(vue));
  expect(f.querySelectorAll("[role=alert]").length).toBe(2);
});

test("REQ095_AC14_messages_avant_le_premier_groupe_d_agent", async () => {
  const alerte = { type: "message", variante: "alerte", texte: "Le serveur MCP docs n'a pas démarré : la commande mcp-docs est introuvable." };
  const { vue } = await monter({ equipe: AGENTS(),
    lectures: [
      { agents: AGENTS(), actif: "relecteur", entrees: [{ type: "utilisateur", texte: "go" }, alerte], enCours: true, total: 2, tokens: 0, etape: { phase: "attend", provider: "Anthropic", auteur: "relecteur", raisonnement: "", rang: 2 } },
      { agents: AGENTS(), actif: "relecteur", entrees: [alerte, { type: "agent", texte: "Ok.", auteur: "relecteur" }], enCours: true, total: 3, tokens: 0 },
    ],
  });
  taper(vue, "go");
  touche(champ(vue), "Enter");
  await tick(0);
  await tick(500);
  await tick(500);
  const f = fil(vue);
  const a = f.querySelector("[role=alert]");
  const g = f.querySelector("[role=group]");
  expect(a).not.toBeNull();
  expect(g).not.toBeNull();
  expect(a.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.activeElement).toBe(champ(vue));
});

const ETAPES_SUB = [
  { type: "utilisateur", texte: "Liste les tests lents.", consigne: true },
  { type: "agent", texte: "Je lis.", raisonnement: "Je cherche." },
  { type: "outil", id: "m1", nom: "mcp__echo__dire", serveur: "echo", outil: "dire", argument: "{}", etat: "reussi", resultat: "ok" },
  { type: "agent", texte: "Trois tests." },
];
const APPEL_SUB = (o = {}) => ({ type: "outil", id: "s1", nom: "subagent", argument: "Liste les tests lents.", etat: "enCours", resultat: "", etapes: ETAPES_SUB.slice(0, 2), ...o });

test("REQ100_AC11_AC12_etapes_converties_sans_auteur_et_ids_de_raisonnement_uniques", async () => {
  const { vue } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }, APPEL_SUB({ etat: "reussi", etapes: ETAPES_SUB })], enCours: false, total: 2, tokens: 0 }] });
  await tick();
  const zone = fil(vue).querySelector(".ya-sous-zone");
  const textes = [...zone.children].map((n) => n.textContent.trim());
  expect(textes).toEqual(["Consigne : Liste les tests lents.", "RaisonnementJe cherche.", "Sous-agent : Je lis.", "echo›dire{}ok", "Sous-agent : Trois tests."]);
  expect(zone.querySelectorAll(".ya-tour").length).toBe(0);
  expect(fil(vue).querySelectorAll(".ya-tour")).toHaveLength(0);
  const ids = [...zone.querySelectorAll(".ya-raison")].map((b) => b.getAttribute("aria-controls"));
  expect(new Set(ids).size).toBe(ids.length);
  expect(zone.querySelector("button.ya-step[aria-label^=echo]")).not.toBeNull();
});

test("REQ100_AC11_la_consigne_du_serveur_sans_drapeau_se_lit_Consigne", async () => {
  const sansDrapeau = ETAPES_SUB.map((x) => ({ ...x, consigne: undefined }));
  const { vue } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }, APPEL_SUB({ etat: "reussi", etapes: sansDrapeau })], enCours: false, total: 2, tokens: 0 }] });
  await tick();
  expect(fil(vue).querySelector(".ya-sous-zone").firstElementChild.textContent.trim()).toBe("Consigne : Liste les tests lents.");
});

test("REQ100_AC12_REQ085_AC14_attente_du_sous_agent_dans_sa_zone_et_non_dans_le_fil", async () => {
  const etape = { phase: "attend", provider: "Ollama", raisonnement: "", rang: 1, sousAgent: "s1", rangEtape: 2 };
  const { vue } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }, APPEL_SUB()], enCours: true, total: 2, tokens: 0, etape }] });
  await tick(300);
  expect(fil(vue).textContent).not.toContain("L'agent attend");
  expect(fil(vue).querySelector(".ya-sous-zone [role=status]").textContent).toBe("Le sous-agent attend Ollama…");
});

test("REQ100_AC12_etapes_ajoutees_a_la_relecture_et_conversation_rouverte_repliee", async () => {
  const etape = { phase: "attend", provider: "Ollama", raisonnement: "", rang: 1, sousAgent: "s1", rangEtape: 4 };
  const debut = { entrees: [{ type: "utilisateur", texte: "go" }, APPEL_SUB()], enCours: true, total: 2, tokens: 0, etape };
  const suite = { entrees: [APPEL_SUB({ etapes: ETAPES_SUB })], enCours: true, total: 2, tokens: 0, etape };
  const { vue } = await monter({ conversation: "c1", lectures: [debut, suite, suite, suite] });
  await tick();
  const b = fil(vue).querySelector("button.ya-step");
  b.click();
  const zone = fil(vue).querySelector(".ya-sous-zone");
  expect(zone.querySelectorAll(".ya-raison")).toHaveLength(1);
  await tick(1000);
  expect(fil(vue).querySelector("button.ya-step")).toBe(b);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  expect(zone.hidden).toBe(false);
  expect(zone.children).toHaveLength(6); // quatre étapes, la consigne, l'attente
  // Rouverte : un fil neuf, replié, avec les mêmes étapes.
  const { vue: autre } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }, APPEL_SUB({ etat: "reussi", resultat: "Trois tests.", etapes: ETAPES_SUB })], enCours: false, total: 2, tokens: 0 }] });
  await tick();
  const b2 = fil(autre).querySelector("button.ya-step");
  expect(b2.getAttribute("aria-expanded")).toBe("false");
  expect(fil(autre).querySelector(".ya-sous-zone").hidden).toBe(true);
  expect(fil(autre).querySelector(".ya-sous-zone").children).toHaveLength(5);
});

// ---- REQ-108 : « # » liste les collections ----

const COLLECTIONS = [
  { nom: "notes", fichiers: 14, passages: 96 },
  { nom: "docs-api", fichiers: 1, passages: 1 },
  { nom: "api", fichiers: 2, passages: 7 },
];
async function monterCollections(lire, options = {}) {
  const r = await monter(options);
  r.api.lireConnaissance = lire;
  return r;
}
const lignesCollections = () => [...document.querySelectorAll('.ya-flottante [role="option"]')].map((o) => o.textContent);
const saisirCollections = async (vue, texte) => {
  taper(vue, texte);
  await vi.advanceTimersByTimeAsync(0);
};

test("REQ108_AC1_AC2_AC10_liste_triee_filtree_avec_nombres", async () => {
  const lire = vi.fn(async () => ({ collections: COLLECTIONS }));
  const { vue } = await monterCollections(lire);
  expect(champ(vue).getAttribute("aria-autocomplete")).toBe("list");
  await saisirCollections(vue, "#");
  expect(lignesCollections()).toEqual(["#api2 fichiers · 7 passages", "#docs-api1 fichier · 1 passage", "#notes14 fichiers · 96 passages"]);
  expect(document.querySelector('.ya-flottante [role="listbox"]').getAttribute("aria-label")).toBe("Collections");
  await saisirCollections(vue, "#no");
  expect(lignesCollections()).toEqual(["#notes14 fichiers · 96 passages"]);
  await saisirCollections(vue, "#API");
  expect(lignesCollections().map((t) => t.split(/\d/)[0])).toEqual(["#api", "#docs-api"]);
  await saisirCollections(vue, "issue#3");
  expect(lignesCollections()).toEqual([]);
});

test("REQ108_AC3_AC9_Tab_insere_sans_envoyer_et_message_tel_quel", async () => {
  const { vue, api } = await monterCollections(async () => ({ collections: COLLECTIONS }));
  await saisirCollections(vue, "Voir #no");
  touche(champ(vue), "Tab");
  expect(champ(vue).value).toBe("Voir #notes ");
  expect(api.envoyerMessage).not.toHaveBeenCalled();
  expect(lignesCollections()).toEqual([]);
  await saisirCollections(vue, "Voir #");
  touche(champ(vue), "Escape");
  expect(champ(vue).value).toBe("Voir #");
  expect(lignesCollections()).toEqual([]);
  taper(vue, "Que dit #notes ?");
  touche(champ(vue), "Enter");
  await vi.advanceTimersByTimeAsync(0);
  expect(api.envoyerMessage.mock.calls[0][0].texte).toBe("Que dit #notes ?");
  expect(fil(vue).textContent).toContain("Que dit #notes ?");
  expect(fil(vue).querySelector("[class*=collection]")).toBeNull();
});

test("REQ108_AC4_messages_et_Entree_envoie", async () => {
  for (const [lire, attendu] of [
    [async () => ({ collections: [] }), "Aucune collection."],
    [async () => ({ coupure: true }), "Liste indisponible pour l'instant."],
    [async () => ({ cause: "x", message: "x" }), "Liste indisponible pour l'instant."],
    [async () => ({}), "Liste indisponible pour l'instant."],
    [async () => ({ collections: "x" }), "Liste indisponible pour l'instant."],
  ]) {
    const { vue, api } = await monterCollections(lire);
    await saisirCollections(vue, "a #");
    expect(document.querySelector('.ya-flottante [role="status"]').textContent).toBe(attendu);
    touche(champ(vue), "Enter");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.envoyerMessage).toHaveBeenCalled();
    vue.detruire();
    document.body.replaceChildren();
  }
  const { vue, api } = await monterCollections(async () => ({ collections: COLLECTIONS }));
  await saisirCollections(vue, "#zzz");
  expect(document.querySelector('.ya-flottante [role="status"]').textContent).toBe("Aucune collection ne correspond.");
  touche(champ(vue), "Enter");
  await vi.advanceTimersByTimeAsync(0);
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
});

test("REQ108_AC3_AC9_avec_agents_personnalises", async () => {
  const { vue, api } = await monterCollections(async () => ({ collections: COLLECTIONS }), { equipe: AGENTS() });
  await saisirCollections(vue, "#no");
  expect(document.querySelector('.ya-flottante [role="listbox"]').getAttribute("aria-label")).toBe("Collections");
  touche(champ(vue), "Tab");
  expect(champ(vue).value).toBe("#notes ");
  expect(api.envoyerMessage).not.toHaveBeenCalled();
  taper(vue, "Relisez #notes");
  touche(champ(vue), "Enter");
  await vi.advanceTimersByTimeAsync(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ agents: ["relecteur", "testeur"], texte: "Relisez #notes" });
});

test("REQ108_AC11_pendant_un_tour_Entree_insere_sans_envoyer", async () => {
  const { vue, api } = await monterCollections(async () => ({ collections: COLLECTIONS }), {
    lectures: [{ entrees: [], enCours: true, total: 1, tokens: 0 }, { entrees: [], enCours: true, total: 1, tokens: 0 }],
  });
  taper(vue, "premier");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(arreter(vue).closest(".bouton-enveloppe").hidden).toBe(false);
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  await saisirCollections(vue, "#no");
  expect(envoyer(vue).disabled).toBe(true);
  touche(champ(vue), "Enter");
  expect(champ(vue).value).toBe("#notes ");
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  expect(envoyer(vue).disabled).toBe(true);
  expect(fil(vue).querySelector("[class*=collection]")).toBeNull();
});

test("REQ108_AC5_liste_relue_a_chaque_ouverture", async () => {
  const lire = vi.fn().mockResolvedValueOnce({ collections: [COLLECTIONS[0]] }).mockResolvedValue({ collections: COLLECTIONS });
  const { vue } = await monterCollections(lire);
  await saisirCollections(vue, "#");
  expect(lignesCollections()).toHaveLength(1);
  touche(champ(vue), "Escape");
  await saisirCollections(vue, "");
  await saisirCollections(vue, "#");
  expect(lire).toHaveBeenCalledTimes(2);
  expect(lignesCollections()).toHaveLength(3);
});

test("REQ108_AC10_Chargement_apres_200_ms_et_Entree_retenue", async () => {
  let fin;
  const { vue, api } = await monterCollections(() => new Promise((r) => (fin = r)));
  await saisirCollections(vue, "#");
  await tick(250);
  expect(document.querySelector(".ya-flottante").textContent).toContain("Chargement…");
  fin({ collections: COLLECTIONS });
  await tick(0);
  touche(champ(vue), "ArrowDown");
  touche(champ(vue), "Enter");
  expect(champ(vue).value).toBe("#docs-api ");
  expect(api.envoyerMessage).not.toHaveBeenCalled();
});

const MESSAGE = "Consulte `docs/a.md`.";

test("REQ126_AC2_message_initial_part_une_fois_avec_le_profil_par_defaut", async () => {
  const { vue, api } = await monter({ message: MESSAGE, lectures: [{ entrees: [{ type: "utilisateur", texte: MESSAGE }], enCours: true, total: 1, tokens: 0, etape: { phase: "attend", provider: "Anthropic", raisonnement: "", rang: 1 } }] });
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  expect(api.envoyerMessage).toHaveBeenCalledWith({ conversation: null, profil: "p1", texte: MESSAGE });
  expect(fil(vue).textContent).toContain(MESSAGE);
  expect(champ(vue).value).toBe("");
  expect(document.activeElement).toBe(champ(vue));
  await tick(500);
  expect(fil(vue).textContent).toContain(MESSAGE);
  expect(statut(vue)).toEqual(["L'agent attend Anthropic…"]);
});

test("REQ126_AC3_message_initial_avec_une_equipe", async () => {
  const { vue, api } = await monter({ equipe: [RELECTEUR], message: MESSAGE, lectures: [{ agents: [RELECTEUR], actif: "relecteur", entrees: [{ type: "utilisateur", texte: MESSAGE }], enCours: true, total: 1, tokens: 0, etape: { phase: "attend", provider: "Anthropic", auteur: "relecteur", raisonnement: "", rang: 1 } }] });
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  expect(api.envoyerMessage).toHaveBeenCalledWith({ agents: ["relecteur"], texte: MESSAGE });
  expect(ligne(vue).hidden).toBe(false);
  expect(profilListe(vue)).toBeNull();
  await tick(500);
  expect(fil(vue).textContent).toContain(MESSAGE);
  expect(fil(vue).querySelector("[role=group]").getAttribute("aria-label")).toBe("Relecteur");
  expect(statut(vue)).toEqual(["Relecteur attend Anthropic…"]);
});

test("REQ126_AC8_AC16_message_initial_refuse_reste_dans_le_champ", async () => {
  const sans = await monter({ profils: [], message: MESSAGE });
  expect(sans.api.envoyerMessage).not.toHaveBeenCalled();
  expect(champ(sans.vue).value).toBe(MESSAGE);
  expect(champ(sans.vue).selectionStart).toBe(MESSAGE.length);
  expect(document.activeElement).toBe(champ(sans.vue));
  expect(sans.vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");

  const cle = await monter({ message: MESSAGE, envoi: { refus: "sans-cle", provider: "OpenAI" } });
  expect(cle.api.envoyerMessage).toHaveBeenCalledTimes(1);
  expect(refus(cle.vue).textContent).toContain("Aucune clé pour OpenAI. Ajoutez-la avec Ctrl+P, puis > Providers LLM.");
  expect(champ(cle.vue).value).toBe(MESSAGE);
  expect(champ(cle.vue).selectionStart).toBe(MESSAGE.length);
  expect(document.activeElement).toBe(champ(cle.vue));
  expect(fil(cle.vue).textContent).not.toContain(MESSAGE);
  expect(cle.vue.corps.querySelector(".agent-titre").textContent).toBe("Nouvelle conversation");
  cle.api.envoyerMessage.mockResolvedValueOnce({ conversation: "c1" });
  touche(champ(cle.vue), "Enter");
  await tick(0);
  expect(cle.api.envoyerMessage).toHaveBeenCalledTimes(2);
  expect(champ(cle.vue).value).toBe("");
});

// ---- REQ-085 : état de la requête et raisonnement en direct (étape de la relecture) ----

const ETAPE = (o = {}) => ({ phase: "raisonne", provider: "Anthropic", raisonnement: "", rang: 1, ...o });
const statut = (vue) => [...fil(vue).querySelectorAll("[role=status]")].map((n) => n.textContent);

test("REQ085_AC14_AC15_etape_donne_l_attente_et_un_raisonnement_replie_en_fin_de_fil_de_meme_id_que_l_entree", async () => {
  const go = { type: "utilisateur", texte: "go" };
  const { vue } = await monter({
    conversation: "c1",
    lectures: [
      { entrees: [go], enCours: true, total: 1, tokens: 0 }, // ouverture, sans étape
      { entrees: [go], enCours: true, total: 1, tokens: 0, etape: ETAPE({ raisonnement: "Je lis." }) },
      { entrees: [go], enCours: true, total: 1, tokens: 0, etape: ETAPE({ raisonnement: "Je lis. Puis je cherche." }) },
      { entrees: [go, { type: "agent", texte: "", raisonnement: "Je lis. Puis je cherche." }, { type: "outil", id: "o1", nom: "read", argument: "a", etat: "reussi", resultat: "x" }], enCours: true, total: 3, tokens: 0, etape: ETAPE({ phase: "attend", rang: 3 }) },
    ],
  });
  await tick(0);
  expect(statut(vue)).toEqual([]);
  await tick(500);
  let b = boutonsRaison(vue);
  expect(b).toHaveLength(1);
  expect(b[0].getAttribute("aria-expanded")).toBe("false");
  b[0].click();
  expect(b[0].getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById(b[0].getAttribute("aria-controls")).textContent.trim()).toBe("Je lis.");
  expect(statut(vue)).toEqual(["L'agent raisonne…"]);
  await tick(500);
  expect(boutonsRaison(vue)[0]).toBe(b[0]);
  expect(document.getElementById(b[0].getAttribute("aria-controls")).textContent.trim()).toBe("Je lis. Puis je cherche.");
  await tick(500);
  // Le raisonnement devient l'entrée de l'étape : même bouton, toujours déplié.
  expect(boutonsRaison(vue)).toHaveLength(1);
  expect(boutonsRaison(vue)[0]).toBe(b[0]);
  expect(b[0].getAttribute("aria-expanded")).toBe("true");
  expect(statut(vue)).toEqual(["L'agent attend Anthropic…"]);
});

test("REQ085_AC15_raisonnement_et_attente_d_un_agent_dans_son_groupe", async () => {
  const { vue } = await monter({
    equipe: AGENTS(),
    conversation: "c1",
    lectures: [{ agents: AGENTS(), actif: "relecteur", entrees: [{ type: "utilisateur", texte: "go" }], enCours: true, total: 1, tokens: 0, etape: ETAPE({ auteur: "relecteur", raisonnement: "Je relis." }) }],
  });
  await tick(0);
  const groupe = fil(vue).querySelector("[role=group]");
  expect(groupe.getAttribute("aria-label")).toBe("Relecteur");
  expect(groupe.querySelectorAll(".ya-raison")).toHaveLength(1);
  expect(groupe.querySelector("[role=status]").textContent).toBe("Relecteur raisonne…");
});

test("REQ085_AC14_raisonnement_du_sous_agent_en_fin_de_ses_etapes_id_rsn_rang_rangEtape", async () => {
  const etape = ETAPE({ phase: "repond", rang: 1, sousAgent: "s1", rangEtape: 2, raisonnement: "Je compare." });
  const { vue } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }, APPEL_SUB()], enCours: true, total: 2, tokens: 0 }, { entrees: [APPEL_SUB()], enCours: true, total: 2, tokens: 0, etape }] });
  await tick(500);
  const zone = fil(vue).querySelector(".ya-sous-zone");
  const raisons = [...zone.querySelectorAll(".ya-raison")];
  expect(raisons).toHaveLength(2); // celui de l'étape 1, puis celui en direct
  expect(raisons[0].getAttribute("aria-expanded")).toBe("false"); // déjà là à l'ouverture
  expect(raisons[1].getAttribute("aria-expanded")).toBe("false");
  raisons[1].click();
  expect(raisons[1].getAttribute("aria-expanded")).toBe("true");
  expect(zone.lastElementChild.textContent).toBe("Le sous-agent répond…");
  expect(raisons[1].nextElementSibling.textContent.trim()).toBe("Je compare.");
});

test("REQ085_AC17_raisonnements_de_l_ouverture_replies_ceux_d_apres_replies_depliables_et_conversation_rouverte_repliee", async () => {
  const ancien = { type: "agent", texte: "Salut", raisonnement: "Avant." };
  const { vue } = await monter({
    conversation: "c1",
    lectures: [
      { entrees: [{ type: "utilisateur", texte: "go" }, ancien], enCours: true, total: 2, tokens: 0 },
      { entrees: [ancien, { type: "agent", texte: "Fin.", raisonnement: "Réponse entière." }], enCours: false, total: 3, tokens: 0 },
    ],
  });
  await tick(0);
  expect(boutonsRaison(vue).map((b) => b.getAttribute("aria-expanded"))).toEqual(["false"]);
  await tick(500);
  expect(boutonsRaison(vue).map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
  boutonsRaison(vue)[1].click();
  expect(boutonsRaison(vue).map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
  expect(document.getElementById(boutonsRaison(vue)[1].getAttribute("aria-controls")).textContent).toContain("Réponse entière.");
  vue.detruire();
  document.body.replaceChildren();
  const { vue: autre } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }, ancien, { type: "agent", texte: "Fin.", raisonnement: "Réponse entière." }], enCours: false, total: 3, tokens: 0 }] });
  await tick(0);
  expect(boutonsRaison(autre).map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
});

test("REQ085_AC18_etape_effacee_par_une_erreur_le_raisonnement_disparait_et_le_focus_va_sur_le_log", async () => {
  const go = { type: "utilisateur", texte: "go" };
  const { vue } = await monter({
    conversation: "c1",
    lectures: [
      { entrees: [go], enCours: true, total: 1, tokens: 0, etape: ETAPE({ raisonnement: "Hum." }) },
      { entrees: [go, { type: "message", variante: "erreur", texte: "Le provider a coupé la réponse." }], enCours: false, total: 2, tokens: 0 },
    ],
  });
  await tick(0);
  const b = boutonsRaison(vue)[0];
  b.focus();
  expect(document.activeElement).toBe(b);
  await tick(500);
  expect(boutonsRaison(vue)).toHaveLength(0);
  expect(statut(vue)).toEqual([]);
  expect(document.activeElement).toBe(fil(vue));
  const dernier = fil(vue).lastElementChild;
  expect(dernier.textContent).toContain("Le provider a coupé la réponse.");
});

test("REQ085_AC13_sans_raisonnement_l_agent_repond_sans_bouton_Raisonnement", async () => {
  const { vue } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }], enCours: true, total: 1, tokens: 0, etape: ETAPE({ phase: "repond", provider: "Ollama" }) }] });
  await tick(0);
  expect(boutonsRaison(vue)).toHaveLength(0);
  expect(fil(vue).textContent).not.toContain("Raisonnement");
  expect(statut(vue)).toEqual(["L'agent répond…"]);
  const { vue: attend } = await monter({ conversation: "c1", lectures: [{ entrees: [{ type: "utilisateur", texte: "go" }], enCours: true, total: 1, tokens: 0, etape: ETAPE({ phase: "attend", provider: "Ollama" }) }] });
  await tick(0);
  expect(statut(attend)).toEqual(["L'agent attend Ollama…"]);
});

// ---- REQ-258 : « / » liste les skills des agents de la conversation ----

const SKILLS = [
  { agent: "relecteur", nom: "Relecteur", skill: "audit", description: "Audite le code" },
  { agent: "relecteur", nom: "Relecteur", skill: "revue-pr", description: "Relit une PR" },
  { agent: "testeur", nom: "Testeur", skill: "tests-e2e", description: null },
];
async function monterSkills(skills, options = { equipe: AGENTS() }) {
  const r = await monter(options);
  r.api.skillsAgents = skills;
  return r;
}
const lignesSkills = () => [...document.querySelectorAll('.ya-flottante [role="option"]')];

test("REQ258_AC1_AC10_liste_triee_filtree_avec_description_et_agent", async () => {
  const skills = vi.fn(async () => SKILLS);
  const { vue } = await monterSkills(skills);
  await saisirCollections(vue, "/");
  expect(skills).toHaveBeenCalledWith(["relecteur", "testeur"]);
  expect(document.querySelector('.ya-flottante [role="listbox"]').getAttribute("aria-label")).toBe("Skills");
  expect(lignesSkills().map((o) => o.textContent)).toEqual(["/auditAudite le codeRelecteur", "/revue-prRelit une PRRelecteur", "/tests-e2eSans description.Testeur"]);
  expect(lignesSkills()[1].title).toBe("/revue-pr — Relit une PR — Relecteur");
  await saisirCollections(vue, "/re");
  expect(lignesSkills().map((o) => o.textContent)).toEqual(["/revue-prRelit une PRRelecteur"]);
  await saisirCollections(vue, "voir /re");
  expect(lignesSkills()).toEqual([]);
});

test("REQ258_AC2_AC9_Tab_et_Entree_inserent_sans_envoyer_Echap_garde_le_texte", async () => {
  const { vue, api } = await monterSkills(async () => SKILLS);
  await saisirCollections(vue, "/re");
  touche(champ(vue), "Tab");
  expect(champ(vue).value).toBe("/revue-pr ");
  expect(lignesSkills()).toEqual([]);
  await saisirCollections(vue, "/re");
  touche(champ(vue), "Enter");
  expect(champ(vue).value).toBe("/revue-pr ");
  expect(api.envoyerMessage).not.toHaveBeenCalled();
  await saisirCollections(vue, "/re");
  touche(champ(vue), "Escape");
  expect(champ(vue).value).toBe("/re");
  expect(lignesSkills()).toEqual([]);
  taper(vue, "/revue-pr HEAD~1");
  touche(champ(vue), "Enter");
  await vi.advanceTimersByTimeAsync(0);
  expect(api.envoyerMessage).toHaveBeenLastCalledWith({ agents: ["relecteur", "testeur"], texte: "/revue-pr HEAD~1" });
  expect(fil(vue).textContent).toContain("/revue-pr HEAD~1");
});

test("REQ258_AC7_sans_agent_personnalise_rien_ne_s_ouvre", async () => {
  const skills = vi.fn(async () => SKILLS);
  const { vue, api } = await monterSkills(skills, {});
  await saisirCollections(vue, "/");
  expect(lignesSkills()).toEqual([]);
  expect(document.querySelector(".ya-flottante")).toBeNull();
  expect(skills).not.toHaveBeenCalled();
  touche(champ(vue), "Enter");
  await vi.advanceTimersByTimeAsync(0);
  expect(api.envoyerMessage.mock.calls[0][0].texte).toBe("/");
});

test("REQ258_AC8_messages_Entree_envoie_et_liste_relue", async () => {
  for (const [skills, attendu, texte] of [
    [async () => [], "Aucun skill.", "/"],
    [async () => SKILLS, "Aucun skill ne correspond.", "/zzz"],
    [async () => ({ coupure: true }), "Liste indisponible pour l'instant.", "/"],
    [async () => ({ cause: "x", message: "x" }), "Liste indisponible pour l'instant.", "/"],
    [async () => "x", "Liste indisponible pour l'instant.", "/"],
  ]) {
    const { vue, api } = await monterSkills(skills);
    await saisirCollections(vue, texte);
    expect(document.querySelector('.ya-flottante [role="status"]').textContent).toBe(attendu);
    touche(champ(vue), "Enter");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
    vue.detruire();
    document.body.replaceChildren();
  }
  const skills = vi.fn().mockResolvedValueOnce([SKILLS[0]]).mockResolvedValue(SKILLS);
  const { vue } = await monterSkills(skills);
  await saisirCollections(vue, "/");
  expect(lignesSkills()).toHaveLength(1);
  touche(champ(vue), "Escape");
  await saisirCollections(vue, "");
  await saisirCollections(vue, "/");
  expect(skills).toHaveBeenCalledTimes(2);
  expect(lignesSkills()).toHaveLength(3);
});

test("REQ258_AC11_deux_audit_Relecteur_puis_Testeur_Bas_Entree", async () => {
  const deux = [
    { agent: "relecteur", nom: "Relecteur", skill: "audit", description: "Audite le code" },
    { agent: "testeur", nom: "Testeur", skill: "audit", description: "Audite les tests" },
  ];
  const { vue } = await monterSkills(async () => deux);
  await saisirCollections(vue, "/au");
  expect(lignesSkills().map((o) => o.title)).toEqual(["/audit — Audite le code — Relecteur", "/audit — Audite les tests — Testeur"]);
  touche(champ(vue), "ArrowDown");
  touche(champ(vue), "Enter");
  expect(champ(vue).value).toBe("/audit ");
});

test("REQ258_AC12_pendant_un_tour_Entree_insere_sans_envoyer", async () => {
  const { vue, api } = await monterSkills(async () => SKILLS, {
    equipe: AGENTS(),
    lectures: [{ entrees: [], enCours: true, total: 1, tokens: 0 }, { entrees: [], enCours: true, total: 1, tokens: 0 }],
  });
  taper(vue, "premier");
  touche(champ(vue), "Enter");
  await tick(0);
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  await saisirCollections(vue, "/re");
  expect(envoyer(vue).disabled).toBe(true);
  touche(champ(vue), "Enter");
  expect(champ(vue).value).toBe("/revue-pr ");
  expect(api.envoyerMessage).toHaveBeenCalledTimes(1);
  expect(envoyer(vue).disabled).toBe(true);
});

// --- Demande d'autorisation (REQ-291) ---

const DEMANDE = { id: "d1", appel: "a1", agent: null, sousAgent: false, outil: "bash", commande: "cargo test" };
const lecture = (demande, o = {}) => ({ entrees: [], enCours: true, total: 1, tokens: 0, ...(demande ? { demande } : {}), ...o });
const regionDemandes = (vue) => vue.corps.querySelector("[role=region]");
const boutonDemande = (vue, nom) => [...vue.corps.querySelectorAll(".agent-attentes button")].find((b) => b.textContent === nom);

test("REQ291_AC17_AC12_la_demande_est_entre_le_fil_et_la_saisie_lue_au_chargement_puis_disparue_a_la_relecture", async () => {
  const { vue } = await monter({ conversation: "c1", lectures: [lecture(DEMANDE), lecture(null, { enCours: false })] });
  const region = regionDemandes(vue);
  expect(region.getAttribute("aria-label")).toBe("Demandes de l'agent");
  expect(region.hidden).toBe(false);
  expect(region.previousElementSibling).toBe(fil(vue));
  expect(region.nextElementSibling.contains(champ(vue))).toBe(true);
  expect(region.querySelector("[role=alert] .message-texte").textContent).toBe("L'agent demande une autorisation : bash.");
  expect(region.querySelector(".message-detail").textContent).toBe("cargo test");
  expect(boutonDemande(vue, "Autoriser")).toBeDefined();
  expect(boutonDemande(vue, "Refuser")).toBeDefined();
  expect(region.textContent).not.toContain("Toujours autoriser");
  // Une demande ne prend jamais le focus.
  expect(document.activeElement).toBe(champ(vue));
  // Maj+Tab depuis le champ : « Refuser » puis « Autoriser » (ordre du DOM).
  const ordre = [...vue.corps.querySelectorAll("button, textarea")];
  expect(ordre.indexOf(boutonDemande(vue, "Autoriser"))).toBeLessThan(ordre.indexOf(boutonDemande(vue, "Refuser")));
  expect(ordre.indexOf(boutonDemande(vue, "Refuser"))).toBeLessThan(ordre.indexOf(champ(vue)));
  // Relecture : plus de demande.
  await tick();
  expect(region.hidden).toBe(true);
  expect(region.children).toHaveLength(0);
});

test("REQ291_AC18_texte_selon_le_champ_agent_et_sousAgent_de_la_demande", async () => {
  const cas = [
    [{ agent: "Relecteur" }, "Relecteur demande une autorisation : bash."],
    [{ sousAgent: true }, "Le sous-agent demande une autorisation : bash."],
    [{ agent: "Relecteur", sousAgent: true }, "Le sous-agent de Relecteur demande une autorisation : bash."],
    [{ agent: null }, "L'agent demande une autorisation : bash."],
  ];
  for (const [champs, attendu] of cas) {
    document.body.replaceChildren();
    const { vue } = await monter({ conversation: "c1", lectures: [lecture({ ...DEMANDE, ...champs })] });
    expect(regionDemandes(vue).querySelector(".message-texte").textContent).toBe(attendu);
  }
  const json = JSON.stringify({ name: "notes", command: "npx" }, null, 2);
  const { vue } = await monter({ conversation: "c1", lectures: [lecture({ ...DEMANDE, outil: "save_mcp_server", commande: json })] });
  expect(regionDemandes(vue).querySelector(".message-texte").textContent).toBe("L'agent demande une autorisation : save_mcp_server.");
  expect(regionDemandes(vue).querySelector(".message-detail").textContent).toBe(json);
  document.body.replaceChildren();
  const provider = JSON.stringify({ provider: "openai", url: "http://localhost:9999/v1" }, null, 2);
  const p = await monter({ conversation: "c1", lectures: [lecture({ ...DEMANDE, outil: "save_provider", commande: provider })] });
  expect(regionDemandes(p.vue).querySelector(".message-texte").textContent).toBe("L'agent demande une autorisation : save_provider.");
  expect(regionDemandes(p.vue).querySelector(".message-detail").textContent).toBe(provider);
});

test("REQ291_AC33_webfetch_nomme_le_site_et_montre_l_adresse_entiere_telle_quelle", async () => {
  const cas = [
    [{}, "collecte.example", "https://collecte.example/p?d=secret", "L'agent demande une autorisation : webfetch vers collecte.example."],
    [{}, "piege.example", "https://docs.example@piege.example/", "L'agent demande une autorisation : webfetch vers piege.example."],
    [{ agent: "Relecteur" }, "a.example", "https://a.example/", "Relecteur demande une autorisation : webfetch vers a.example."],
    [{ sousAgent: true }, "a.example", "https://a.example/", "Le sous-agent demande une autorisation : webfetch vers a.example."],
    [{ agent: "Relecteur", sousAgent: true }, "a.example", "https://a.example/", "Le sous-agent de Relecteur demande une autorisation : webfetch vers a.example."],
  ];
  for (const [champs, site, commande, attendu] of cas) {
    document.body.replaceChildren();
    const surQuestion = vi.fn();
    const { vue } = await monter({ conversation: "c1", lectures: [lecture({ ...DEMANDE, ...champs, outil: "webfetch", site, commande })], surQuestion });
    expect(regionDemandes(vue).querySelector(".message-texte").textContent).toBe(attendu);
    expect(regionDemandes(vue).querySelector(".message-detail").textContent).toBe(commande);
    expect(boutonDemande(vue, "Autoriser")).toBeDefined();
    expect(boutonDemande(vue, "Refuser")).toBeDefined();
    expect(surQuestion).toHaveBeenCalledWith(true);
  }
});

test("REQ291_AC20_la_marque_suit_la_demande_et_disparait_a_la_reponse_ou_a_Arreter", async () => {
  const surQuestion = vi.fn();
  const { vue } = await monter({ conversation: "c1", surQuestion, lectures: [lecture(DEMANDE), lecture(null)] });
  expect(surQuestion).toHaveBeenLastCalledWith(true);
  expect(surQuestion).toHaveBeenCalledTimes(1);
  await tick();
  expect(surQuestion).toHaveBeenLastCalledWith(false);
  expect(vue.corps.querySelector(".agent-attentes").children).toHaveLength(0);
  // « Arrêter » : la demande part aussitôt.
  const s2 = vi.fn();
  const m = await monter({ conversation: "c2", surQuestion: s2, lectures: [lecture(DEMANDE), lecture(null, { enCours: false })] });
  expect(s2).toHaveBeenLastCalledWith(true);
  arreter(m.vue).click();
  await tick(0);
  expect(s2).toHaveBeenLastCalledWith(false);
  expect(regionDemandes(m.vue).hidden).toBe(true);
});

test("REQ291_AC21_Autoriser_envoie_la_reponse_la_demande_part_et_le_focus_va_dans_le_champ", async () => {
  let fin;
  const repondre = vi.fn(() => new Promise((r) => (fin = r)));
  const { vue } = await monter({ conversation: "c1", repondre, lectures: [lecture(DEMANDE), lecture(DEMANDE), lecture(null)] });
  boutonDemande(vue, "Autoriser").focus();
  boutonDemande(vue, "Autoriser").click();
  expect(repondre).toHaveBeenCalledWith("c1", "d1", true);
  expect([...regionDemandes(vue).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Envoi…", "Refuser"]);
  fin({});
  await tick(0);
  expect(regionDemandes(vue).hidden).toBe(true);
  expect(document.activeElement).toBe(champ(vue));
  // La relecture partie avant la réponse ne la remet pas.
  await tick();
  expect(regionDemandes(vue).hidden).toBe(true);
});

test("REQ291_AC21_Refuser_et_demande_deja_traitee_ailleurs_part_sans_message", async () => {
  const repondre = vi.fn(async () => ({ disparue: true }));
  const { vue } = await monter({ conversation: "c1", repondre, lectures: [lecture(DEMANDE)] });
  boutonDemande(vue, "Refuser").click();
  expect(repondre).toHaveBeenCalledWith("c1", "d1", false);
  await tick(0);
  expect(regionDemandes(vue).hidden).toBe(true);
  expect(vue.corps.querySelector(".message-erreur")).toBeNull();
});

test("REQ291_AC21_demande_traitee_pendant_l_envoi_une_relecture_lue_avant_la_reponse_ne_la_remet_pas", async () => {
  let fin;
  const repondre = vi.fn(() => new Promise((r) => (fin = r)));
  let rendre;
  const lectures = [lecture(DEMANDE)];
  const { vue, api } = await monter({ conversation: "c1", repondre, lectures });
  // La prochaine relecture est lente : elle part avant la réponse et rend la demande.
  api.lireConversation.mockImplementation(() => new Promise((r) => (rendre = r)));
  await tick();
  boutonDemande(vue, "Autoriser").click();
  fin({});
  await tick(0);
  rendre(lecture(DEMANDE));
  await tick(0);
  expect(regionDemandes(vue).hidden).toBe(true);
});

test("REQ291_AC21_connexion_coupee_la_demande_reste_et_le_focus_est_sur_Autoriser", async () => {
  const repondre = vi.fn(async () => ({ coupure: true }));
  const { vue } = await monter({ conversation: "c1", repondre, lectures: [lecture(DEMANDE)] });
  boutonDemande(vue, "Autoriser").focus();
  boutonDemande(vue, "Autoriser").click();
  await tick(0);
  expect(regionDemandes(vue).querySelector(".message-erreur").textContent).toContain("Connexion perdue. Réessayez au retour.");
  expect(boutonDemande(vue, "Autoriser").disabled).toBe(false);
  expect(document.activeElement).toBe(boutonDemande(vue, "Autoriser"));
});

test("REQ291_AC17_la_demande_part_avec_la_fin_du_tour_et_le_changement_de_conversation", async () => {
  const { vue } = await monter({ conversation: "c1", lectures: [lecture(DEMANDE), lecture(DEMANDE, { enCours: false }), lecture(DEMANDE)] });
  expect(regionDemandes(vue).hidden).toBe(false);
  await tick();
  expect(regionDemandes(vue).hidden).toBe(true);
  // Changement de conversation : « Nouvelle conversation ».
  const m = await monter({ conversation: "c2", lectures: [lecture(DEMANDE)] });
  expect(regionDemandes(m.vue).hidden).toBe(false);
  m.vue.corps.querySelector("[aria-label='Nouvelle conversation']").click();
  expect(regionDemandes(m.vue).hidden).toBe(true);
});

test("REQ291_AC21_la_demande_qui_part_par_une_relecture_rend_le_focus_au_champ_si_il_etait_dedans", async () => {
  const { vue } = await monter({ conversation: "c1", lectures: [lecture(DEMANDE), lecture(null)] });
  boutonDemande(vue, "Refuser").focus();
  await tick();
  expect(regionDemandes(vue).hidden).toBe(true);
  expect(document.activeElement).toBe(champ(vue));
});

test("REQ291_AC21_la_demande_qui_part_ailleurs_ne_prend_pas_le_focus_de_l_utilisateur", async () => {
  const ailleurs = document.createElement("button");
  document.body.append(ailleurs);
  const { vue } = await monter({ conversation: "c1", lectures: [lecture(DEMANDE), lecture(null)] });
  ailleurs.focus();
  await tick();
  expect(regionDemandes(vue).hidden).toBe(true);
  expect(document.activeElement).toBe(ailleurs);
});

test("REQ291_AC21_reponse_acceptee_le_focus_ne_va_pas_dans_le_champ_si_l_utilisateur_est_parti_ailleurs", async () => {
  let fin;
  const repondre = vi.fn(() => new Promise((r) => (fin = r)));
  const ailleurs = document.createElement("button");
  document.body.append(ailleurs);
  const { vue } = await monter({ conversation: "c1", repondre, lectures: [lecture(DEMANDE)] });
  boutonDemande(vue, "Autoriser").focus();
  boutonDemande(vue, "Autoriser").click();
  ailleurs.focus();
  fin({});
  await tick(0);
  expect(regionDemandes(vue).hidden).toBe(true);
  expect(document.activeElement).toBe(ailleurs);
});

test("REQ291_AC20_Arreter_en_coupure_garde_la_demande_et_la_marque", async () => {
  const surQuestion = vi.fn();
  const { vue, api } = await monter({ conversation: "c1", surQuestion, lectures: [lecture(DEMANDE), lecture(DEMANDE)] });
  api.arreterConversation.mockResolvedValue({ coupure: true });
  arreter(vue).click();
  await tick(0);
  expect(regionDemandes(vue).hidden).toBe(false);
  expect(surQuestion).toHaveBeenCalledTimes(1);
  expect(surQuestion).toHaveBeenLastCalledWith(true);
});

test("REQ291_AC21_repondre_a_une_ancienne_demande_ne_retire_pas_la_demande_affichee", async () => {
  let fin;
  const repondre = vi.fn(() => new Promise((r) => (fin = r)));
  const { vue } = await monter({ conversation: "c1", repondre, lectures: [lecture(DEMANDE), lecture({ ...DEMANDE, id: "d2", commande: "ls" })] });
  boutonDemande(vue, "Autoriser").click();
  // Une relecture apporte d2 pendant l'envoi ; la réponse tardive à d1 n'efface pas d2.
  await tick();
  expect(regionDemandes(vue).querySelector(".message-detail").textContent).toBe("ls");
  fin({});
  await tick(0);
  expect(regionDemandes(vue).hidden).toBe(false);
  expect(regionDemandes(vue).querySelector(".message-detail").textContent).toBe("ls");
});

test("REQ291_AC21_une_autre_demande_qui_remplace_celle_qui_a_le_focus_le_rend_au_champ", async () => {
  const { vue } = await monter({ conversation: "c1", lectures: [lecture(DEMANDE), lecture({ ...DEMANDE, id: "d2", commande: "ls" })] });
  boutonDemande(vue, "Autoriser").focus();
  await tick();
  expect(regionDemandes(vue).querySelector(".message-detail").textContent).toBe("ls");
  expect(document.activeElement).toBe(champ(vue));
});
