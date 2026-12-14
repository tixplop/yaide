import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";
import { processus } from "./processus.js";

const css = readFileSync("web/src/ui/composants.css", "utf8").replace(/\/\*[^]*?\*\//g, "");
const regle = (sel) => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) if (m[1].split(",").map((x) => x.trim()).includes(sel)) return m[2].replace(/\s+/g, " ");
  throw new Error(`règle absente : ${sel}`);
};
const Mo = 1048576;
const P = (pid, commande = `cmd ${pid}`, memoire_octets = Mo, cpu = 0) => ({ pid, commande, memoire_octets, cpu });
const TROIS = [P(41207, "/bin/bash -i", 5.2 * Mo), P(41290, "claude", 231.6 * Mo, 0.018), P(41452, "sleep 300", Mo)];

function monter(liste, surArreter = vi.fn()) {
  const p = processus({ surArreter });
  document.body.replaceChildren(p);
  if (liste) p.definirListe(liste);
  const rangs = () => [...p.querySelectorAll("tbody tr[id]")];
  const bouton = p.querySelector(".ya-processus-barre button");
  return { p, surArreter, bouton, rangs, zone: p.querySelector(".ya-processus-zone") };
}
const touche = (el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

beforeEach(() => document.body.replaceChildren());

test("REQ287_AC6_tableau_grid_nomme_en_tetes_selection_et_formats", () => {
  const { p, rangs, bouton } = monter(TROIS);
  const table = p.querySelector("table");
  expect(table.getAttribute("role")).toBe("grid");
  expect(table.getAttribute("aria-label")).toBe("Processus");
  expect(table.getAttribute("aria-readonly")).toBe("true");
  const ths = [...table.querySelectorAll("th")];
  expect(ths.map((t) => t.textContent)).toEqual(["PID", "Commande", "Mémoire", "CPU"]);
  expect(ths.every((t) => t.getAttribute("scope") === "col")).toBe(true);
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "false", "false"]);
  expect([...rangs()[0].cells].map((c) => c.textContent)).toEqual(["41207", "/bin/bash -i", "5,2 Mo", "0,0 %"]);
  expect([...rangs()[1].cells].map((c) => c.textContent)).toEqual(["41290", "claude", "231,6 Mo", "1,8 %"]);
  expect(rangs()[2].cells[2].textContent).toBe("1,0 Mo");
  expect(bouton.textContent).toBe("Arrêter le processus");
  expect(bouton.disabled).toBe(true);
  rangs()[1].click();
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
  expect(bouton.disabled).toBe(false);
  // Filet de 2 px sur le bord gauche de la rangée choisie seulement.
  expect(regle('.ya-processus-table tr[aria-selected="true"] td:first-child')).toContain("box-shadow: inset var(--trait-fort) 0 0 var(--ink)");
  expect(regle(".ya-processus-table td")).not.toContain("box-shadow");
  expect(regle(".ya-processus-table tr[id]")).not.toContain("box-shadow");
});

test("REQ287_AC6_chargement_puis_vide_sous_les_en_tetes", () => {
  vi.useFakeTimers();
  const { p, bouton, zone } = monter();
  expect(p.querySelector("th")).not.toBeNull();
  expect(p.querySelector("tbody").textContent).toBe("Chargement…");
  expect(zone.getAttribute("aria-busy")).toBe("true");
  expect(bouton.disabled).toBe(true);
  expect(p.querySelector("tbody .indication").hidden).toBe(true);
  vi.advanceTimersByTime(250);
  expect(p.querySelector("tbody .indication").hidden).toBe(false);
  p.definirListe([]);
  expect(p.querySelector("tbody").textContent).toBe("Aucun processus lancé par Yaide.");
  expect(p.querySelector("tbody .indication-centre")).not.toBeNull();
  expect(zone.hasAttribute("aria-busy")).toBe(false);
  expect(bouton.disabled).toBe(true);
  vi.useRealTimers();
});

test("REQ287_AC8_un_seul_arret_de_tab_bas_haut_debut_fin_pages_sans_choisir", () => {
  const { rangs, bouton } = monter([P(1), P(2), P(3), P(4)]);
  const tab = () => rangs().map((r) => r.tabIndex);
  expect(bouton.disabled).toBe(true);
  expect(tab()).toEqual([0, -1, -1, -1]);
  rangs()[0].focus();
  touche(document.activeElement, "ArrowDown");
  expect(document.activeElement).toBe(rangs()[1]);
  expect(tab()).toEqual([-1, 0, -1, -1]);
  touche(document.activeElement, "ArrowDown");
  touche(document.activeElement, "ArrowUp");
  expect(document.activeElement).toBe(rangs()[1]);
  touche(document.activeElement, "End");
  expect(document.activeElement).toBe(rangs()[3]);
  touche(document.activeElement, "ArrowDown");
  expect(document.activeElement).toBe(rangs()[3]);
  touche(document.activeElement, "Home");
  expect(document.activeElement).toBe(rangs()[0]);
  touche(document.activeElement, "PageDown");
  expect(document.activeElement).toBe(rangs()[1]);
  touche(document.activeElement, "PageUp");
  expect(document.activeElement).toBe(rangs()[0]);
  // Le focus seul ne choisit rien.
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "false", "false", "false"]);
  expect(bouton.disabled).toBe(true);
});

test("REQ287_AC8_espace_et_entree_choisissent_la_rangee_focalisee_et_activent_le_bouton", () => {
  const { rangs, bouton } = monter([P(1), P(2), P(3)]);
  rangs()[2].focus();
  touche(rangs()[2], " ");
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
  expect(bouton.disabled).toBe(false);
  rangs()[0].focus();
  touche(rangs()[0], "Enter");
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
  // Tab revient sur la rangée choisie : tabindex 0 sur elle seule.
  expect(rangs().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  // Cliquer la rangée choisie ne change rien.
  rangs()[0].click();
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
});

test("REQ287_AC8_une_relecture_ne_deplace_ni_focus_ni_selection_ni_defilement", () => {
  const { p, rangs, zone } = monter([P(1), P(2), P(3)]);
  const avant = rangs();
  avant[1].click();
  avant[2].focus();
  zone.scrollTop = 37;
  p.definirListe([P(1, "cmd 1", 2 * Mo, 0.5), P(2), P(3), P(4)]);
  expect(rangs().slice(0, 3)).toEqual(avant);
  expect(rangs()[0].cells[2].textContent).toBe("2,0 Mo");
  expect(rangs()[0].cells[3].textContent).toBe("50,0 %");
  expect(document.activeElement).toBe(avant[2]);
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false"]);
  expect(zone.scrollTop).toBe(37);
});

test("REQ287_AC9_rangee_choisie_partie_le_focus_va_sur_celle_qui_prend_sa_place_sinon_la_precedente", () => {
  const { p, rangs, bouton } = monter([P(1), P(2), P(3)]);
  rangs()[1].click();
  p.definirListe([P(1), P(3)]);
  expect(document.activeElement).toBe(rangs()[1]);
  expect(rangs()[1].id).toBe("processus-3");
  expect(rangs()[1].getAttribute("aria-selected")).toBe("false");
  expect(bouton.disabled).toBe(true);
  expect(rangs().map((r) => r.tabIndex)).toEqual([-1, 0]);
  // Dernière rangée choisie : la précédente reçoit le focus ; focus sur le bouton.
  rangs()[1].click();
  bouton.focus();
  p.definirListe([P(1)]);
  expect(document.activeElement).toBe(rangs()[0]);
  expect(rangs()[0].getAttribute("aria-selected")).toBe("false");
  // Le focus ailleurs reste où il est.
  const autre = document.createElement("button");
  document.body.append(autre);
  p.definirListe([P(1), P(2)]);
  rangs()[1].click();
  autre.focus();
  p.definirListe([P(1)]);
  expect(document.activeElement).toBe(autre);
  // Plus aucun processus.
  p.definirListe([]);
  expect(p.querySelector("tbody").textContent).toBe("Aucun processus lancé par Yaide.");
  expect(p.querySelector(".ya-processus-barre button").disabled).toBe(true);
  expect(rangs()).toEqual([]);
});

test("REQ287_AC9_la_selection_suit_le_pid", () => {
  const { p, rangs, bouton } = monter([P(1), P(5)]);
  rangs()[1].click();
  p.definirListe([P(1), P(3), P(5)]);
  expect(rangs().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
  expect(bouton.disabled).toBe(false);
});

test("REQ287_AC6_arreter_appelle_surArreter_avec_le_pid_et_un_second_clic_attend", async () => {
  let fin;
  const surArreter = vi.fn(() => new Promise((r) => (fin = r)));
  const { rangs, bouton } = monter(TROIS, surArreter);
  bouton.click();
  expect(surArreter).not.toHaveBeenCalled();
  rangs()[2].click();
  bouton.click();
  bouton.click();
  expect(surArreter).toHaveBeenCalledTimes(1);
  expect(surArreter).toHaveBeenCalledWith(41452);
  fin();
  await Promise.resolve();
  await Promise.resolve();
  bouton.click();
  expect(surArreter).toHaveBeenCalledTimes(2);
});

test("REQ287_AC10_commande_coupee_par_des_points_et_ligne_entiere_en_title", () => {
  const longue = "node /home/marie/.npm/_npx/abc/node_modules/.bin/serveur --port 3000 --très-long";
  const { rangs } = monter([P(41315, longue)]);
  const cellule = rangs()[0].cells[1];
  expect(cellule.title).toBe(longue);
  expect(cellule.textContent).toBe(longue);
  const r = regle(".ya-processus-table td.ya-processus-commande");
  expect(r).toContain("text-overflow: ellipsis");
  expect(r).toContain("white-space: nowrap");
  expect(r).toContain("font: var(--texte-petit) var(--font-mono)");
  expect(regle(".ya-processus-zone")).toContain("overflow-x: hidden");
});

test("REQ287_AC8_relecture_sans_annonce_vivante", () => {
  const { p } = monter(TROIS);
  expect(p.querySelector("[aria-live], tbody [role=status]")).toBeNull();
});
