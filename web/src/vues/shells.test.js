import { expect, test, vi } from "vitest";
import { journaliser, lignes as lignesDuJournal } from "../journal.js";
import { ecrire, lire } from "../stockage.js";
import { monter, attendre, avecHorloge, actifDe, FauxWebSocket, bout, onglets, boutonClaudeDe, ongletsClaude, clavier, simulerShells, terminer } from "./principale.aides.js";

vi.mock("../stockage.js", () => ({ lire: vi.fn(async () => undefined), ecrire: vi.fn(async () => undefined) }));

/**
 * Serveur simulé : `etat.envs` (liste de noms), `etat.lecture` (`"illisible"`, `"coupure"` ou rien), `etat.ouverture` (statut et texte du POST).
 * Rend `{ appels, etat }` ; `appels` note chaque requête, avec son corps pour les POST.
 */
function simuler({ envs = [], lecture, claude = true, ouverture = { status: 201 } } = {}) {
  FauxWebSocket.tous = [];
  vi.stubGlobal("WebSocket", FauxWebSocket);
  const etat = { envs, lecture, ouverture, defaut: undefined, processus: [], lectureProcessus: { status: 200 }, arret: { status: 204 } };
  const appels = [];
  const rep = (corps, status = 200, texte = "") => ({ ok: status < 400, status, json: async () => corps, text: async () => texte });
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const chemin = String(url).split("?")[0];
    appels.push(opts.body ? `${opts.method} ${chemin} ${opts.body}` : `${opts.method ?? "GET"} ${chemin}`);
    if (chemin === "/api/environnements") {
      if (etat.lecture === "coupure") return null;
      if (etat.lecture === "illisible") return rep({ fichier: "environnements.json", cause: "illisible", message: "illisible" }, 500);
      return rep({ fichier: "environnements.json", environnements: etat.envs.map((nom) => ({ nom, variables: {}, ...(nom === etat.defaut ? { defaut: true } : {}) })) });
    }
    if (opts.method === "POST" && (chemin === "/api/shells" || chemin === "/api/claude")) {
      if (etat.ouverture.status === null) return null;
      return rep({ id: chemin === "/api/shells" ? 1 : 7 }, etat.ouverture.status, etat.ouverture.texte);
    }
    if (chemin === "/api/processus") {
      if (etat.lectureProcessus.status === null) return null;
      return rep({ processus: etat.processus }, etat.lectureProcessus.status, etat.lectureProcessus.texte);
    }
    if (chemin.startsWith("/api/processus/")) {
      if (etat.arret.status === null) return null;
      etat.processus = etat.processus.filter((p) => !etat.arret.retire?.includes(p.pid));
      return rep({ erreur: etat.arret.erreur }, etat.arret.status, JSON.stringify({ erreur: etat.arret.erreur }));
    }
    if (chemin === "/api/claude") return rep({ disponible: claude });
    if (chemin === "/api/shells") return rep({ instance: "i1", shells: [] });
    if (chemin === "/api/session") return rep({}, 204);
    if (chemin === "/api/fichiers") return rep({ entrees: [] });
    if (chemin === "/api/git/etat") return rep({ cause: "pas-depot", message: "pas un dépôt" }, 409);
    if (chemin === "/api/agent/agents") return rep({ agents: [], erreurs: [] });
    if (chemin === "/api/agent/reglages") return rep({ providers: [], profils: [] });
    return rep({}, 409);
  }));
  vi.mocked(lire).mockImplementation(async () => undefined);
  return { appels, etat };
}

const menu = () => document.querySelector("[role=menu]");
const commandes = () => [...document.querySelectorAll("[role=menuitem]")];
const noms = () => commandes().map((c) => c.textContent);
const clicDroit = (b) => b.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const echap = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
const ouvrirCar = async (b) => {
  clicDroit(b);
  await vi.waitFor(() => expect(menu()).not.toBeNull());
};

test("REQ183_AC1_AC7_AC10_AC11_menu_de_nouveau_shell_ordre_relu_ancrage_et_focus", async () => {
  const { appels, etat } = simuler({ envs: ["beta", "Alpha", "gamma"] });
  const { vue } = monter();
  const b = bout(vue, "Nouveau shell");
  expect(b.getAttribute("aria-haspopup")).toBe("menu");
  expect(b.getAttribute("aria-expanded")).toBe("false");
  expect(b.getAttribute("aria-label")).toBe("Nouveau shell");
  const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  b.dispatchEvent(evt);
  expect(evt.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(menu()).not.toBeNull());
  expect(menu().getAttribute("aria-label")).toBe("Nouveau shell avec un environnement");
  expect(noms()).toEqual(["Alpha", "beta", "gamma"]);
  expect(document.activeElement).toBe(commandes()[0]);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  expect(menu().classList.contains("ya-menu-rail")).toBe(true);
  // Rien n'est lancé tant qu'aucun environnement n'est choisi.
  expect(appels.some((a) => a.startsWith("POST"))).toBe(false);
  echap();
  expect(b.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(b);
  // Relu à chaque ouverture.
  etat.envs.push("delta");
  await ouvrirCar(b);
  expect(noms()).toEqual(["Alpha", "beta", "delta", "gamma"]);
});

test("REQ183_AC1_AC12_choix_d_un_environnement_ouvre_le_shell_comme_le_clic_et_le_clic_simple_n_en_passe_pas", async () => {
  const { appels } = simuler({ envs: ["dev", "prod"] });
  const { vue } = monter();
  const b = bout(vue, "Nouveau shell");
  b.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(menu()).not.toBeNull());
  expect(noms()).toEqual(["dev", "prod"]);
  commandes()[1].click();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1"]));
  expect(appels).toContain('POST /api/shells {"environnement":"prod"}');
  expect(menu()).toBeNull();
  expect(vue.querySelector(".shells [role=tab][aria-selected=true]")).not.toBeNull();
  expect(b.querySelector(".ya-badge").textContent).toBe("1");
  await vi.waitFor(() => expect(document.activeElement).toBe(vue.querySelector(".shells .terminal:not([hidden]) textarea")));
  b.click();
  await vi.waitFor(() => expect(appels.filter((a) => a.startsWith("POST /api/shells")).length).toBe(2));
  expect(appels).toContain("POST /api/shells");
});

test("REQ183_AC2_AC7_AC12_menu_de_claude_ancre_a_gauche_et_session_ouverte_avec_l_environnement", async () => {
  const { appels } = simuler({ envs: ["prod", "dev"] });
  const { vue } = monter();
  await vi.waitFor(() => expect(boutonClaudeDe(vue)).not.toBeNull());
  const b = boutonClaudeDe(vue);
  expect(b.getAttribute("aria-haspopup")).toBe("menu");
  expect(b.getAttribute("aria-expanded")).toBe("false");
  clavier(b, "ContextMenu");
  await vi.waitFor(() => expect(menu()).not.toBeNull());
  expect(menu().getAttribute("aria-label")).toBe("Nouvelle session Claude avec un environnement");
  expect(noms()).toEqual(["dev", "prod"]);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  commandes()[1].click();
  await vi.waitFor(() => expect(ongletsClaude(vue).length).toBe(1));
  expect(appels).toContain('POST /api/claude {"environnement":"prod"}');
  expect(ongletsClaude(vue)[0].getAttribute("aria-label")).toBe("Claude 1");
  expect(ongletsClaude(vue)[0].getAttribute("aria-selected")).toBe("true");
  await vi.waitFor(() => expect(document.activeElement).toBe(vue.querySelector(".claude textarea")));
  b.click();
  await vi.waitFor(() => expect(ongletsClaude(vue).length).toBe(2));
  expect(appels).toContain("POST /api/claude");
});

test("REQ183_AC5_AC12_environnement_supprime_bandeau_aucun_onglet_et_focus_sur_le_bouton", async () => {
  const { appels } = simuler({ envs: ["prod"], ouverture: { status: 404, texte: "l'environnement prod n'existe plus\n" } });
  const { vue } = monter();
  await vi.waitFor(() => expect(boutonClaudeDe(vue)).not.toBeNull());
  const sh = bout(vue, "Nouveau shell");
  await ouvrirCar(sh);
  commandes()[0].click();
  await vi.waitFor(() => expect(vue.textContent).toContain("Impossible d'ouvrir un shell : l'environnement prod n'existe plus."));
  expect(onglets(vue)).toEqual([]);
  expect(document.activeElement).toBe(sh);
  const cl = boutonClaudeDe(vue);
  await ouvrirCar(cl);
  commandes()[0].click();
  await vi.waitFor(() => expect(vue.textContent).toContain("Impossible d'ouvrir une session Claude : l'environnement prod n'existe plus."));
  expect(ongletsClaude(vue).length).toBe(0);
  expect(document.activeElement).toBe(cl);
  expect(appels).toContain('POST /api/claude {"environnement":"prod"}');
});

test("REQ183_AC6_sans_bouton_pas_de_menu", async () => {
  simuler({ claude: false });
  const { vue } = monter({ reglages: { fonctions: { shells: false } } });
  await attendre();
  await attendre();
  expect(bout(vue, "Nouveau shell")).toBeNull();
  expect(boutonClaudeDe(vue)).toBeNull();
  expect(vue.querySelector("[aria-haspopup=menu][aria-label=Claude]")).toBeNull();
  expect(menu()).toBeNull();
});

test("REQ183_AC8_aucun_environnement_et_fichier_illisible_une_seule_commande_desactivee", async () => {
  const { etat, appels } = simuler({ envs: [] });
  const { vue } = monter();
  await vi.waitFor(() => expect(boutonClaudeDe(vue)).not.toBeNull());
  const b = bout(vue, "Nouveau shell");
  await ouvrirCar(b);
  expect(noms()).toEqual(["Aucun environnement. Créez-en un avec Ctrl+P, puis > Environnements."]);
  expect(commandes()[0].getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(commandes()[0]);
  commandes()[0].click();
  await attendre();
  expect(menu()).not.toBeNull();
  expect(onglets(vue)).toEqual([]);
  expect(appels.some((a) => a.startsWith("POST"))).toBe(false);
  echap();
  etat.lecture = "illisible";
  await ouvrirCar(boutonClaudeDe(vue));
  expect(noms()).toEqual(["Environnements illisibles. Ouvrez Ctrl+P, puis > Environnements."]);
  expect(commandes()[0].getAttribute("aria-disabled")).toBe("true");
});

test("REQ183_AC9_AC11_coupure_a_l_ouverture_du_menu_et_au_choix", async () => {
  const { etat, appels } = simuler({ envs: ["prod"], lecture: "coupure" });
  const { vue } = monter();
  await vi.waitFor(() => expect(boutonClaudeDe(vue)).not.toBeNull());
  const b = bout(vue, "Nouveau shell");
  await ouvrirCar(b);
  expect(noms()).toEqual(["Connexion perdue. Réessayez au retour."]);
  expect(commandes()[0].getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(commandes()[0]);
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await attendre();
  expect(onglets(vue)).toEqual([]);
  expect(appels.some((a) => a.startsWith("POST"))).toBe(false);
  echap();
  // Coupure au choix, menu ouvert avant.
  etat.lecture = undefined;
  etat.ouverture = { status: null };
  const cl = boutonClaudeDe(vue);
  await ouvrirCar(cl);
  commandes()[0].click();
  await vi.waitFor(() => expect(vue.textContent).toContain("Connexion perdue. Réessayez au retour."));
  expect(ongletsClaude(vue).length).toBe(0);
  expect(document.activeElement).toBe(cl);
});

// ---- T-447 : onglet « Logs » dans la zone des shells (REQ-187, REQ-188) ----

const boutonLogs = (vue) => vue.querySelector("footer button.ya-logs");
const zoneVisible = (vue) => vue.querySelector(".cadre-shells") !== null && !vue.querySelector(".cadre-shells").hidden;
const filtrer = () => document.activeElement?.getAttribute("placeholder") === "Filtrer";
const fermer = (vue) => vue.querySelector("[aria-label='Fermer Logs']");
const ouvrirShell = async (vue) => {
  bout(vue, "Nouveau shell").click();
  await vi.waitFor(() => expect(onglets(vue).some((n) => n.startsWith("shell"))).toBe(true));
};

test("REQ188_AC1_REQ187_AC2_clic_sur_Logs_ouvre_la_zone_deplie_et_ne_double_jamais_l_onglet", async () => {
  simuler();
  const { vue } = monter();
  await attendre();
  await attendre();
  expect(zoneVisible(vue)).toBe(false);
  boutonLogs(vue).click();
  expect(zoneVisible(vue)).toBe(true);
  expect(onglets(vue)).toEqual(["Logs"]);
  expect(actifDe(vue)).toBe("Logs");
  expect(filtrer()).toBe(true);
  // Un shell s'insère avant « Logs » et devient actif.
  await ouvrirShell(vue);
  expect(onglets(vue)).toEqual(["shell 1", "Logs"]);
  expect(actifDe(vue)).toBe("shell 1");
  // « Logs » redevient actif, jamais deux onglets.
  boutonLogs(vue).click();
  boutonLogs(vue).click();
  expect(onglets(vue)).toEqual(["shell 1", "Logs"]);
  expect(actifDe(vue)).toBe("Logs");
  expect(filtrer()).toBe(true);
  // Zone repliée : elle se déplie.
  vue.querySelector("header [aria-label='Replier les shells']").click();
  expect(zoneVisible(vue)).toBe(false);
  boutonLogs(vue).click();
  expect(zoneVisible(vue)).toBe(true);
  expect(actifDe(vue)).toBe("Logs");
});

test("REQ188_AC3_Logs_actif_grise_Reduire_et_Fermer_et_un_clic_sur_le_shell_les_rend", async () => {
  simuler();
  const { vue } = monter();
  await attendre();
  await ouvrirShell(vue);
  expect(bout(vue, "Réduire le shell").disabled).toBe(false);
  boutonLogs(vue).click();
  expect(bout(vue, "Réduire le shell").disabled).toBe(true);
  expect(bout(vue, "Fermer le shell").disabled).toBe(true);
  expect(bout(vue, "Nouveau shell").disabled).toBe(false);
  vue.querySelector(".shells [role=tab]").click();
  expect(actifDe(vue)).toBe("shell 1");
  expect(bout(vue, "Réduire le shell").disabled).toBe(false);
  expect(bout(vue, "Fermer le shell").disabled).toBe(false);
});

test("REQ188_AC2_AC12_fermer_Logs_seul_fait_disparaitre_la_zone_et_le_focus_va_sur_le_bouton_Logs", async () => {
  simuler();
  const { vue } = monter();
  await attendre();
  // Une ligne au journal avant : la fermeture n'y touche pas.
  journaliser({ severite: "erreur", message: "ligne gardée" });
  const lignesAvant = lignesDuJournal().length;
  boutonLogs(vue).click();
  expect(vue.querySelectorAll(".ya-journal tbody tr").length).toBe(lignesAvant);
  fermer(vue).click();
  expect(document.querySelector("dialog[open], [role=dialog]")).toBeNull();
  expect(zoneVisible(vue)).toBe(false);
  expect(document.activeElement).toBe(boutonLogs(vue));
  expect(boutonLogs(vue).classList.contains("ya-focus-garde")).toBe(true);
  expect(lignesDuJournal().length).toBe(lignesAvant);
  // Rouvert : un seul onglet, la ligne est là, et Suppr le ferme de même sans rien changer.
  boutonLogs(vue).click();
  expect(onglets(vue)).toEqual(["Logs"]);
  expect(vue.querySelector(".ya-journal tbody").textContent).toContain("ligne gardée");
  clavier(vue.querySelector(".shells [role=tab][aria-selected=true]"), "Delete");
  expect(zoneVisible(vue)).toBe(false);
  expect(document.activeElement).toBe(boutonLogs(vue));
  expect(lignesDuJournal().length).toBe(lignesAvant);
  boutonLogs(vue).click();
  expect(vue.querySelector(".ya-journal tbody").textContent).toContain("ligne gardée");
});

test("REQ188_AC2_fermer_Logs_avec_un_shell_visible_rend_la_main_au_shell_et_a_son_terminal", async () => {
  simuler();
  const { vue } = monter();
  await attendre();
  await ouvrirShell(vue);
  boutonLogs(vue).click();
  fermer(vue).click();
  expect(document.querySelector("dialog[open], [role=dialog]")).toBeNull();
  expect(onglets(vue)).toEqual(["shell 1"]);
  expect(actifDe(vue)).toBe("shell 1");
  expect(zoneVisible(vue)).toBe(true);
  await vi.waitFor(() => expect(document.activeElement).toBe(vue.querySelector(".shells .terminal:not([hidden]) textarea")));
});

test("REQ188_AC8_sans_la_fonction_shells_le_bouton_ouvre_la_zone_avec_le_seul_onglet_Logs_puis_elle_part", async () => {
  simuler();
  const { vue } = monter({ reglages: { fonctions: { shells: false } } });
  await attendre();
  expect(vue.querySelector(".cadre-shells")).toBeNull();
  boutonLogs(vue).click();
  expect(zoneVisible(vue)).toBe(true);
  expect(onglets(vue)).toEqual(["Logs"]);
  expect(vue.querySelector("header [aria-label='Replier les shells']")).toBeNull();
  expect(vue.querySelector(".cadre-rail-commandes")).toBeNull();
  fermer(vue).click();
  expect(vue.querySelector(".cadre-shells")).toBeNull();
  expect(document.activeElement).toBe(boutonLogs(vue));
});

test("REQ188_AC8_apres_un_rechargement_l_onglet_Logs_est_ferme", async () => {
  simuler();
  const un = monter();
  await attendre();
  boutonLogs(un.vue).click();
  expect(onglets(un.vue)).toEqual(["Logs"]);
  un.vue.detruire();
  un.vue.remove();
  const deux = monter();
  await attendre();
  expect(onglets(deux.vue)).toEqual([]);
  expect(zoneVisible(deux.vue)).toBe(false);
});

// ---- T-713 : onglet « Processus » dans la zone des shells (REQ-287, REQ-286) ----

const boutonProcessus = (vue) => vue.querySelector("footer button.ya-processus-btn");
const fermerProcessus = (vue) => vue.querySelector("[aria-label='Fermer Processus']");
const proc = (pid, commande = `cmd ${pid}`) => ({ pid, commande, memoire_octets: 1048576, cpu: 0 });
const rangs = (vue) => [...vue.querySelectorAll(".ya-processus tbody tr[id]")].map((tr) => tr.cells[0].textContent);
const bArreter = (vue) => [...vue.querySelectorAll(".ya-processus button")].find((b) => b.textContent === "Arrêter le processus");
const toasts = () => [...document.querySelectorAll(".ya-toasts [role=alert], .ya-toasts [role=status]")].map((t) => t.textContent);

test("REQ287_AC1_AC7_clic_ouvre_l_onglet_Processus_actif_focus_sur_l_onglet_sans_doublon_croix_ou_Suppr_le_ferment", async () => {
  const { appels } = simuler();
  const { vue } = monter();
  await attendre();
  await attendre();
  const logs = boutonLogs(vue);
  expect(logs.compareDocumentPosition(boutonProcessus(vue)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(zoneVisible(vue)).toBe(false);
  boutonProcessus(vue).click();
  expect(zoneVisible(vue)).toBe(true);
  expect(onglets(vue)).toEqual(["Processus"]);
  expect(actifDe(vue)).toBe("Processus");
  expect(document.activeElement).toBe(vue.querySelector(".shells [role=tab][aria-selected=true]"));
  expect(appels.filter((a) => a === "GET /api/processus").length).toBe(1);
  expect(vue.querySelector("[aria-label='Thème clair des shells']")).toBeNull();
  // Un second clic ne crée pas un second onglet.
  boutonProcessus(vue).click();
  expect(onglets(vue)).toEqual(["Processus"]);
  fermerProcessus(vue).click();
  expect(zoneVisible(vue)).toBe(false);
  expect(document.activeElement).toBe(boutonProcessus(vue));
  expect(boutonProcessus(vue).classList.contains("ya-focus-garde")).toBe(true);
  // Suppr ferme de même.
  boutonProcessus(vue).click();
  clavier(vue.querySelector(".shells [role=tab][aria-selected=true]"), "Delete");
  expect(zoneVisible(vue)).toBe(false);
  expect(document.activeElement).toBe(boutonProcessus(vue));
  // Avec un shell et « Logs » : ordre d'ouverture, « Nouveau shell » avant les deux, fermeture rend la main à « Logs ».
  boutonLogs(vue).click();
  boutonProcessus(vue).click();
  await ouvrirShell(vue);
  expect(onglets(vue)).toEqual(["shell 1", "Logs", "Processus"]);
  boutonProcessus(vue).click();
  fermerProcessus(vue).click();
  expect(onglets(vue)).toEqual(["shell 1", "Logs"]);
  expect(actifDe(vue)).toBe("Logs");
  expect(zoneVisible(vue)).toBe(true);
});

test("REQ287_AC5_Processus_actif_grise_Reduire_et_Fermer_n_est_pas_garde_et_ouvre_la_zone_sans_la_fonction_shells", async () => {
  simuler();
  const un = monter();
  await attendre();
  await ouvrirShell(un.vue);
  boutonProcessus(un.vue).click();
  expect(bout(un.vue, "Réduire le shell").disabled).toBe(true);
  expect(bout(un.vue, "Fermer le shell").disabled).toBe(true);
  expect(bout(un.vue, "Nouveau shell").disabled).toBe(false);
  un.vue.querySelector(".shells [role=tab]").click();
  expect(bout(un.vue, "Réduire le shell").disabled).toBe(false);
  boutonProcessus(un.vue).click();
  un.vue.detruire();
  un.vue.remove();
  const deux = monter();
  await attendre();
  expect(onglets(deux.vue)).not.toContain("Processus");
  deux.vue.detruire();
  deux.vue.remove();
  const trois = monter({ reglages: { fonctions: { shells: false } } });
  await attendre();
  expect(trois.vue.querySelector(".cadre-shells")).toBeNull();
  boutonProcessus(trois.vue).click();
  expect(zoneVisible(trois.vue)).toBe(true);
  expect(onglets(trois.vue)).toEqual(["Processus"]);
  fermerProcessus(trois.vue).click();
  expect(trois.vue.querySelector(".cadre-shells")).toBeNull();
  expect(document.activeElement).toBe(boutonProcessus(trois.vue));
});

test("REQ287_AC4_relecture_toutes_les_2_s_la_selection_suit_le_PID_et_disparait_avec_lui", async () => {
  const { etat, appels } = simuler();
  etat.processus = [proc(10), proc(20)];
  await avecHorloge(async () => {
    const { vue } = monter();
    await vi.advanceTimersByTimeAsync(10);
    boutonProcessus(vue).click();
    await vi.advanceTimersByTimeAsync(10);
    expect(rangs(vue)).toEqual(["10", "20"]);
    vue.querySelector(".ya-processus tbody tr[id]:last-child").click();
    expect(bArreter(vue).disabled).toBe(false);
    // Un processus nouveau apparaît sans action, la sélection reste sur son PID.
    etat.processus = [proc(5), proc(10), proc(20)];
    await vi.advanceTimersByTimeAsync(2000);
    expect(rangs(vue)).toEqual(["5", "10", "20"]);
    expect(vue.querySelector(".ya-processus [aria-selected=true]").cells[0].textContent).toBe("20");
    // Le processus choisi se termine de lui-même : plus rien n'est choisi, le bouton est grisé, pas de toast.
    etat.processus = [proc(5), proc(10)];
    await vi.advanceTimersByTimeAsync(2000);
    expect(rangs(vue)).toEqual(["5", "10"]);
    expect(vue.querySelector(".ya-processus [aria-selected=true]")).toBeNull();
    expect(bArreter(vue).disabled).toBe(true);
    expect(toasts()).toEqual([]);
    // Fermé : la relecture cesse.
    fermerProcessus(vue).click();
    const avant = appels.filter((a) => a === "GET /api/processus").length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(appels.filter((a) => a === "GET /api/processus").length).toBe(avant);
  });
});

test("REQ287_AC4_AC10_arret_relit_aussitot_et_404_403_autre_refus_sont_des_toasts_d_erreur_au_journal", async () => {
  const { etat, appels } = simuler();
  etat.processus = [proc(41620), proc(41700)];
  const { vue } = monter();
  await attendre();
  boutonProcessus(vue).click();
  await vi.waitFor(() => expect(rangs(vue)).toEqual(["41620", "41700"]));
  const choisir = (pid) => vue.querySelector(`.ya-processus tbody tr[id][data-pid='${pid}']`).click();
  // Arrêt réussi : POST puis relecture aussitôt, la rangée part.
  choisir(41700);
  etat.arret = { status: 204, retire: [41700] };
  bArreter(vue).click();
  await vi.waitFor(() => expect(rangs(vue)).toEqual(["41620"]));
  expect(appels).toContain("POST /api/processus/41700/arreter");
  expect(bArreter(vue).disabled).toBe(true);
  expect(toasts()).toEqual([]);
  const cas = [
    [{ status: 404, erreur: "Ce processus n'existe plus." }, "Le processus 41620 est déjà terminé."],
    [{ status: 403, erreur: "Ce processus n'a pas été lancé par Yaide." }, "Le processus 41620 n'est plus rattaché à Yaide : il n'a pas été arrêté."],
    [{ status: 500, erreur: "Opération non permise." }, "Le processus 41620 n'a pas été arrêté : Opération non permise."],
    [{ status: null }, "Connexion perdue. Réessayez au retour."],
  ];
  for (const [arret, texte] of cas) {
    etat.arret = arret;
    choisir(41620);
    const avant = appels.filter((a) => a === "GET /api/processus").length;
    bArreter(vue).click();
    await vi.waitFor(() => expect(toasts().some((t) => t.includes(texte))).toBe(true));
    if (arret.status !== null) await vi.waitFor(() => expect(appels.filter((a) => a === "GET /api/processus").length).toBe(avant + 1));
  }
  const erreurs = lignesDuJournal().filter((l) => l.severite === "erreur").map((l) => l.message);
  expect(erreurs).toContain("Le processus 41620 est déjà terminé.");
  expect(erreurs).toContain("Le processus 41620 n'est plus rattaché à Yaide : il n'a pas été arrêté.");
});

test("REQ287_AC4_echec_de_lecture_un_seul_toast_jusqu_a_la_lecture_reussie_suivante", async () => {
  const { etat } = simuler();
  etat.lectureProcessus = { status: 500, texte: "disque plein." };
  await avecHorloge(async () => {
    const { vue } = monter();
    await vi.advanceTimersByTimeAsync(10);
    boutonProcessus(vue).click();
    await vi.advanceTimersByTimeAsync(4100);
    const texte = "La liste des processus n'a pas pu être lue : disque plein.";
    expect(toasts().filter((t) => t.includes(texte)).length).toBe(1);
    expect(lignesDuJournal().filter((l) => l.message === texte).length).toBe(1);
    etat.lectureProcessus = { status: 200 };
    await vi.advanceTimersByTimeAsync(2000);
    etat.lectureProcessus = { status: 500, texte: "disque plein." };
    await vi.advanceTimersByTimeAsync(2000);
    expect(lignesDuJournal().filter((l) => l.message === texte).length).toBe(2);
  });
});

// ---- REQ-202 : environnement par défaut ----

test("REQ202_AC3_AC5_AC6_AC8_clic_simple_lit_l_environnement_par_defaut_au_lancement_le_menu_l_emporte", async () => {
  const { appels, etat } = simuler({ envs: ["dev", "prod"] });
  const { vue } = monter();
  await vi.waitFor(() => expect(boutonClaudeDe(vue)).not.toBeNull());
  const b = bout(vue, "Nouveau shell");
  // Défini après le montage (autre instance) : lu au clic.
  etat.defaut = "prod";
  b.click();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1"]));
  expect(appels).toContain('POST /api/shells {"environnement":"prod"}');
  expect(vue.querySelector(".shells [role=tab][aria-selected=true]")).not.toBeNull();
  expect(b.querySelector(".ya-badge").textContent).toBe("1");
  await vi.waitFor(() => expect(document.activeElement).toBe(vue.querySelector(".shells .terminal:not([hidden]) textarea")));
  // Claude : même chemin.
  boutonClaudeDe(vue).click();
  await vi.waitFor(() => expect(ongletsClaude(vue).length).toBe(1));
  expect(appels).toContain('POST /api/claude {"environnement":"prod"}');
  expect(ongletsClaude(vue)[0].getAttribute("aria-label")).toBe("Claude 1");
  // « dev » choisi dans le menu l'emporte.
  await ouvrirCar(b);
  commandes()[0].click();
  await vi.waitFor(() => expect(appels).toContain('POST /api/shells {"environnement":"dev"}'));
  // Case décochée : le clic simple suivant lance sans environnement ; le shell déjà ouvert n'est pas touché.
  etat.defaut = undefined;
  b.click();
  await vi.waitFor(() => expect(appels.filter((a) => a === "POST /api/shells")).toHaveLength(1));
});

test("REQ202_AC5_fichier_illisible_ou_coupure_le_clic_simple_lance_sans_environnement_et_sans_message", async () => {
  const { appels, etat } = simuler({ envs: ["prod"] });
  etat.defaut = "prod";
  etat.lecture = "illisible";
  const { vue } = monter();
  await vi.waitFor(() => expect(boutonClaudeDe(vue)).not.toBeNull());
  bout(vue, "Nouveau shell").click();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1"]));
  expect(appels).toContain("POST /api/shells");
  expect(vue.textContent).not.toContain("illisible");
  expect(vue.textContent).not.toContain("Impossible");
  expect([...document.querySelectorAll("[role=alert]")].map((a) => a.textContent.trim()).filter(Boolean)).toEqual([]);
  etat.lecture = "coupure";
  boutonClaudeDe(vue).click();
  await vi.waitFor(() => expect(ongletsClaude(vue).length).toBe(1));
  expect(appels).toContain("POST /api/claude");
});

test("REQ202_AC10_avec_un_environnement_par_defaut_noms_info_bulles_et_menus_du_rail_sont_inchangés_et_sans_marque", async () => {
  const { etat } = simuler({ envs: ["dev", "prod"] });
  etat.defaut = "prod";
  const { vue } = monter();
  await vi.waitFor(() => expect(boutonClaudeDe(vue)).not.toBeNull());
  const sh = bout(vue, "Nouveau shell");
  const cl = boutonClaudeDe(vue);
  expect(sh.getAttribute("aria-label")).toBe("Nouveau shell");
  expect(cl.getAttribute("aria-label")).toBe("Claude");
  sh.parentElement.dispatchEvent(new Event("pointerenter"));
  await vi.waitFor(() => expect(document.querySelector("[role=tooltip]")?.textContent).toBe("Nouveau shell"));
  cl.parentElement.dispatchEvent(new Event("pointerenter"));
  await vi.waitFor(() => expect(document.querySelector("[role=tooltip]")?.textContent).toBe("Nouvelle session Claude"));
  for (const b of [sh, cl]) {
    await ouvrirCar(b);
    expect(noms()).toEqual(["dev", "prod"]);
    expect(commandes().some((c) => c.querySelector("svg") || c.hasAttribute("aria-checked") || c.textContent.includes("défaut"))).toBe(false);
    echap();
  }
});

// ---- REQ-208 : renommer un onglet de la zone des shells ----

const ongletDe = (vue, nom) => [...vue.querySelectorAll(".shells [role=tab]")].find((t) => t.textContent === nom);
const dialogueRenommer = () => document.querySelector("dialog[open]");
const renommerVia = async (vue, nom, nouveau) => {
  const t = ongletDe(vue, nom);
  clicDroit(t.closest(".onglet-cellule"));
  await vi.waitFor(() => expect(menu()).not.toBeNull());
  document.querySelector("[role=menuitem]").click();
  const champ = dialogueRenommer().querySelector("input");
  champ.value = nouveau;
  champ.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
};

test("REQ208_AC3_clic_droit_sur_shell_2_inactif_menu_seul_renommage_partout_et_Logs", async () => {
  simulerShells({ ids: [1, 2] });
  const { vue } = monter();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1", "shell 2"]));
  const cellule = ongletDe(vue, "shell 2").closest(".onglet-cellule");
  const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  cellule.dispatchEvent(evt);
  expect(evt.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(menu()).not.toBeNull());
  expect(menu().getAttribute("aria-label")).toBe("Actions sur shell 2");
  expect(noms()).toEqual(["Renommer l'onglet…"]);
  expect(actifDe(vue)).toBe("shell 2");
  expect(document.activeElement).toBe(commandes()[0]);
  commandes()[0].click();
  const champ = dialogueRenommer().querySelector("input");
  expect(champ.value).toBe("shell 2");
  champ.value = " serveur ";
  champ.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(onglets(vue)).toEqual(["shell 1", "serveur"]);
  expect(vue.querySelector("[aria-label='Fermer serveur']")).not.toBeNull();
  expect(vue.querySelector("[aria-label='Fermer shell 2']")).toBeNull();
  expect(document.activeElement).toBe(ongletDe(vue, "serveur"));
  expect(ecrire).toHaveBeenLastCalledWith("serveur", expect.objectContaining({ noms: { 2: "serveur" } }));
  // Sa croix : « Fermer serveur ? ».
  vue.querySelector("[aria-label='Fermer serveur']").click();
  expect(dialogueRenommer().querySelector("h2").textContent).toBe("Fermer serveur ?");
  [...dialogueRenommer().querySelectorAll("button")].find((b) => b.textContent === "Annuler").click();
  // Réduit : « serveur » dans « Shells réduits ».
  bout(vue, "Réduire le shell").click();
  bout(vue, "Shells réduits").click();
  expect(noms()).toEqual(["serveur"]);
  echap();
  // « Logs » se renomme de même.
  vue.querySelector("footer button.ya-logs").click();
  await renommerVia(vue, "Logs", "Journal");
  expect(onglets(vue)).toEqual(["shell 1", "Journal"]);
  expect(vue.querySelector("[aria-label='Fermer Journal']")).not.toBeNull();
});

test("REQ208_AC5_les_noms_sont_gardes_avec_l_ordre_puis_oublies_a_la_fermeture_du_shell", async () => {
  simulerShells({ ids: [1, 2], precedent: { instance: "i1", nombre: 2, reduits: [], ordre: [1, 2], replie: false, noms: { 2: "serveur", 7: "fantôme", 1: "  " } } });
  const { vue } = monter();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1", "serveur"]));
  terminer(2);
  expect(onglets(vue)).toEqual(["shell 1"]);
  expect(ecrire).toHaveBeenLastCalledWith("serveur", expect.objectContaining({ noms: {} }));
});

test("REQ208_AC9_aria_haspopup_Maj_F10_ouvre_sous_la_cellule_Echap_rend_le_focus_et_le_terminal_garde_son_clic_droit", async () => {
  simulerShells({ ids: [1, 2] });
  const { vue } = monter();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1", "shell 2"]));
  vue.querySelector("footer button.ya-logs").click();
  for (const t of vue.querySelectorAll(".shells [role=tab]")) expect(t.getAttribute("aria-haspopup")).toBe("menu");
  const t = ongletDe(vue, "shell 1");
  t.click();
  t.focus();
  t.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(menu()).not.toBeNull());
  expect(menu().getAttribute("aria-label")).toBe("Actions sur shell 1");
  expect(document.activeElement).toBe(commandes()[0]);
  const c = t.closest(".onglet-cellule").getBoundingClientRect();
  expect(menu().style.left).toBe(`${c.left}px`);
  expect(menu().style.top).toBe(`${c.bottom + 4}px`);
  echap();
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(t);
  // Le clic droit dans un terminal n'est pas intercepté.
  const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  vue.querySelector(".shells-corps .terminal").dispatchEvent(evt);
  expect(evt.defaultPrevented).toBe(false);
  expect(menu()).toBeNull();
});

test("REQ246_AC4_shells_affichage_recent_ouverture_et_reconnexion_ne_copient_rien", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  const osc = (t) => `\x1b]52;c;${btoa(t)}\x07`;
  simulerShells({ ids: [1] });
  const { vue } = monter();
  const ws = async (n) => {
    await vi.waitFor(() => expect(FauxWebSocket.tous.filter((w) => w.url.endsWith("/shells/1/ws"))).toHaveLength(n));
    const w = FauxWebSocket.tous.filter((x) => x.url.endsWith("/shells/1/ws")).at(-1);
    await vi.waitFor(() => expect(w.envoyes.length).toBeGreaterThan(0));
    return w;
  };
  const ecrit = () => new Promise((r) => vue.querySelector(".shells .terminal").term.write("", r));
  let w = await ws(1);
  w.onmessage({ data: new TextEncoder().encode(`vieux${osc("ancien")}`).buffer });
  await ecrit();
  expect(writeText).not.toHaveBeenCalled();
  w.onmessage({ data: new TextEncoder().encode(osc("neuf")).buffer });
  await ecrit();
  expect(writeText.mock.calls).toEqual([["neuf"]]);
  // Coupure puis reconnexion : le nouvel affichage récent ne copie rien non plus.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  w.onclose({ code: 1006 });
  await vi.advanceTimersByTimeAsync(1000);
  w = await ws(2);
  vi.useRealTimers();
  w.onmessage({ data: new TextEncoder().encode(osc("rejoue")).buffer });
  await ecrit();
  expect(writeText.mock.calls).toEqual([["neuf"]]);
  w.onmessage({ data: new TextEncoder().encode(osc("suivant")).buffer });
  await ecrit();
  expect(writeText.mock.calls).toEqual([["neuf"], ["suivant"]]);
});

// ---- T-606 : « Thème clair des shells » (REQ-249) ----

const boutonThemeShells = (vue) => vue.querySelector("button[aria-label='Thème clair des shells']");
const themesShells = (vue) => [...vue.querySelectorAll(".shells-corps > .terminal")].map((t) => t.dataset.theme ?? "aucun");
const sansChoix = () => {
  localStorage.removeItem("yaide-theme-shells");
  document.documentElement.setAttribute("data-theme", "dark");
};

test("REQ249_AC1_AC2_AC4_AC5_clic_change_tous_les_shells_reduits_compris_choix_gardé_et_propre", async () => {
  sansChoix();
  simulerShells({ ids: [1, 2] });
  const { vue } = monter();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1", "shell 2"]));
  const b = boutonThemeShells(vue);
  expect(b.getAttribute("aria-pressed")).toBe("false");
  expect(b.querySelector("svg[data-icone=sun]")).not.toBeNull();
  expect(b.closest(".onglets-droite")).not.toBeNull();
  expect(themesShells(vue)).toEqual(["aucun", "aucun"]);
  // Shell 2 réduit avant le clic : il suit aussi.
  ongletDe(vue, "shell 2").click();
  bout(vue, "Réduire le shell").click();
  expect(onglets(vue)).toEqual(["shell 1"]);
  b.focus();
  b.click();
  expect(localStorage.getItem("yaide-theme-shells")).toBe("light");
  expect(b.getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(b);
  expect(boutonThemeShells(vue)).toBe(b);
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  expect(vue.querySelector(".shells").closest("[data-theme]")).toBe(document.documentElement);
  // Affiché par « Shells réduits » : en clair.
  bout(vue, "Shells réduits").click();
  commandes()[0].click();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1", "shell 2"]));
  expect(themesShells(vue)).toEqual(["light", "light"]);
  // Nouveau shell : en clair.
  bout(vue, "Nouveau shell").click();
  await vi.waitFor(() => expect(onglets(vue).length).toBe(3));
  expect(themesShells(vue)).toEqual(["light", "light", "light"]);
  // « Thème clair » de la barre de titre ne change pas le choix.
  document.documentElement.setAttribute("data-theme", "light");
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: "light" }));
  expect(themesShells(vue)).toEqual(["light", "light", "light"]);
  b.click();
  expect(themesShells(vue)).toEqual(["dark", "dark", "dark"]);
  expect(b.getAttribute("aria-pressed")).toBe("false");
  sansChoix();
});

test("REQ249_AC2_choix_gardé_un_shell_ouvert_après_rechargement_naît_en_clair", async () => {
  sansChoix();
  localStorage.setItem("yaide-theme-shells", "light");
  simulerShells({ ids: [1] });
  const { vue } = monter();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1"]));
  expect(themesShells(vue)).toEqual(["light"]);
  expect(boutonThemeShells(vue).getAttribute("aria-pressed")).toBe("true");
  sansChoix();
});

test("REQ249_AC3_sans_choix_les_shells_suivent_yaide_et_la_console_des_logs_garde_le_thème_de_yaide", async () => {
  sansChoix();
  document.documentElement.setAttribute("data-theme", "light");
  simulerShells({ ids: [1] });
  const { vue } = monter();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1"]));
  expect(boutonThemeShells(vue).getAttribute("aria-pressed")).toBe("true");
  document.documentElement.setAttribute("data-theme", "dark");
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: "dark" }));
  expect(boutonThemeShells(vue).getAttribute("aria-pressed")).toBe("false");
  // Shells en clair, « Logs » actif : la console n'a pas de thème propre.
  boutonThemeShells(vue).click();
  boutonLogs(vue).click();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1", "Logs"]));
  expect(vue.querySelector(".shells-corps > .ya-journal").closest("[data-theme]")).toBe(document.documentElement);
  expect(vue.querySelector(".shells").closest("[data-theme]")).toBe(document.documentElement);
  sansChoix();
});

test("REQ249_AC4_AC6_AC7_pas_de_bouton_sans_zone_ni_avec_Logs_seul_ni_Logs_actif_Tab_va_de_Logs_à_Sévérité_et_le_bouton_revient_avec_un_shell", async () => {
  sansChoix();
  simulerShells({ ids: [] });
  const { vue } = monter();
  await vi.waitFor(() => expect(bout(vue, "Nouveau shell")).not.toBeNull());
  expect(boutonThemeShells(vue)).toBeNull();
  boutonLogs(vue).click();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["Logs"]));
  expect(boutonThemeShells(vue)).toBeNull();
  const severite = vue.querySelector(".ya-journal-severite select");
  expect(ongletDe(vue, "Logs").compareDocumentPosition(severite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  sansChoix();
});

test("REQ249_AC7_AC4_shells_en_clair_Logs_actif_retire_le_bouton_du_DOM_et_un_shell_le_ramène_le_même_en_aria_pressed_true", async () => {
  sansChoix();
  simulerShells({ ids: [1] });
  const { vue } = monter();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1"]));
  const b = boutonThemeShells(vue);
  const positionBouton = () => {
    const tablist = vue.querySelector(".ya-term-barre [role=tablist]");
    expect(boutonThemeShells(vue)).toBe(b);
    expect(tablist.nextElementSibling).toBe(b.closest(".onglets-droite"));
    expect(ongletDe(vue, "shell 1").compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(b.compareDocumentPosition(vue.querySelector(".ya-journal-severite select")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(vue.querySelector(".shells-corps").contains(b)).toBe(false);
  };
  // La console existe (cachée) dès que « Logs » a été ouvert : « Sévérité » suit alors le bouton avec un shell actif.
  boutonLogs(vue).click();
  await vi.waitFor(() => expect(onglets(vue)).toEqual(["shell 1", "Logs"]));
  ongletDe(vue, "shell 1").click();
  positionBouton();
  b.click();
  expect(b.getAttribute("aria-pressed")).toBe("true");
  ongletDe(vue, "Logs").click();
  expect(boutonThemeShells(vue)).toBeNull();
  expect(vue.contains(b)).toBe(false);
  const severite = vue.querySelector(".ya-journal-severite select");
  expect(ongletDe(vue, "Logs").compareDocumentPosition(severite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  ongletDe(vue, "shell 1").click();
  expect(boutonThemeShells(vue)).toBe(b);
  expect(b.getAttribute("aria-pressed")).toBe("true");
  positionBouton();
  expect(themesShells(vue)).toEqual(["light"]);
  sansChoix();
});
