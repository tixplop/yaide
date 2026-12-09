import { afterEach, expect, test, vi } from "vitest";
import { comparaison } from "./comparaison.js";

// jsdom n'a pas de mise en page : CodeMirror mesure avec ces deux méthodes.
Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });

const DISQUE = "un\nDEUX\ntrois\nquatre\nCINQ\nsix";
const COMMIT = "un\ndeux\ntrois\nquatre\ncinq\nsix";
let courante = null;

function creer(options = {}) {
  const surModification = vi.fn();
  const c = comparaison({ gauche: DISQUE, droite: COMMIT, langage: "rust", titreGauche: "Sur le disque", titreDroite: "Dans main · a41c2e7", nomGauche: "main.rs sur le disque", nomDroite: "main.rs dans main", surModification, ...options });
  document.body.append(c);
  courante = c;
  c.vue.measure();
  return { c, surModification };
}
const boutons = (c) => [...c.querySelectorAll(".cm-merge-revert button")];
const ctrlZ = (cible) => cible.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));

afterEach(() => {
  courante?.detruire();
  courante = null;
  document.body.replaceChildren();
});

test("REQ276_AC3 un seul bloc repris : l'autre garde le texte local", () => {
  const { c } = creer();
  expect(boutons(c)).toHaveLength(2);
  boutons(c)[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(c.texte()).toBe("un\ndeux\ntrois\nquatre\nCINQ\nsix");
  expect(c.vue.b.state.doc.toString()).toBe(COMMIT);
});

test("REQ276_AC3 reprendre tous les blocs rend le disque identique au commit", () => {
  const { c } = creer();
  for (let i = 0; i < 2; i++) {
    boutons(c)[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    c.vue.measure();
  }
  expect(c.texte()).toBe(COMMIT);
  expect(boutons(c)).toHaveLength(0);
});

test("REQ276_AC5 Ctrl+Z défait le report, la partie gauche revient au texte du disque", () => {
  const { c, surModification } = creer();
  boutons(c)[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(c.texte()).not.toBe(DISQUE);
  expect(surModification).toHaveBeenLastCalledWith(true);
  ctrlZ(c.vue.a.contentDOM);
  expect(c.texte()).toBe(DISQUE);
  expect(surModification).toHaveBeenLastCalledWith(false);
});

test("REQ276_AC9 boutons « Reprendre ce bloc du commit », un par bloc, flèche vers la gauche", () => {
  const { c } = creer();
  const liste = boutons(c);
  expect(liste).toHaveLength(2);
  for (const b of liste) {
    expect(b.getAttribute("aria-label")).toBe("Reprendre ce bloc du commit");
    expect(b.type).toBe("button");
    expect(b.querySelector("svg").dataset.icone).toBe("arrow-left");
    expect(b.classList.contains("ya-icon-btn-ligne")).toBe(true);
    expect(b.textContent).not.toMatch(/[⇝→]/);
  }
  expect(c.querySelector(".cm-merge-revert")).not.toBeNull();
});

test("REQ276_AC12 ordre de Tab : la partie gauche puis les boutons ; la partie droite n'est pas un arrêt", () => {
  const { c } = creer();
  const ordre = [...c.querySelectorAll(".cm-content, .cm-merge-revert button")];
  expect(ordre[0]).toBe(c.vue.a.contentDOM);
  expect(ordre[1]).toBe(boutons(c)[0]);
  expect(ordre[2]).toBe(boutons(c)[1]);
  expect(ordre[3]).toBe(c.vue.b.contentDOM);
  expect(c.vue.a.contentDOM.getAttribute("contenteditable")).toBe("true");
  expect(c.vue.b.contentDOM.getAttribute("contenteditable")).toBe("false");
  expect(c.vue.b.state.readOnly).toBe(true);
});

test("REQ276_AC13 Entrée sur un bouton : le bloc est repris et le focus passe au bouton du bloc suivant", () => {
  const { c } = creer();
  boutons(c)[0].focus();
  boutons(c)[0].click();
  expect(c.texte()).toBe("un\ndeux\ntrois\nquatre\nCINQ\nsix");
  const restants = boutons(c);
  expect(restants).toHaveLength(1);
  expect(document.activeElement).toBe(restants[0]);
});

test("REQ276_AC13 sans bloc suivant, le focus va au bouton précédent ; sans bouton, dans la partie gauche", () => {
  const { c } = creer();
  boutons(c)[1].focus();
  boutons(c)[1].click();
  expect(boutons(c)).toHaveLength(1);
  expect(document.activeElement).toBe(boutons(c)[0]);
  boutons(c)[0].click();
  expect(boutons(c)).toHaveLength(0);
  expect(document.activeElement).toBe(c.vue.a.contentDOM);
  // Le curseur est au début du texte repris (dernier bloc repris : « DEUX » devenu « deux »).
  expect(c.vue.a.state.selection.main.head).toBe(COMMIT.indexOf("deux"));
});

test("REQ276_AC13 le bloc suivant est hors de la zone affichée : son bouton reçoit quand même le focus", () => {
  const lignes = Array.from({ length: 500 }, (_, i) => `ligne ${i}`);
  const local = [...lignes];
  local[9] = "X";
  local[399] = "Y";
  const { c } = creer({ gauche: local.join("\n"), droite: lignes.join("\n") });
  expect(boutons(c)).toHaveLength(1);
  boutons(c)[0].focus();
  boutons(c)[0].click();
  expect(boutons(c)).toHaveLength(1);
  expect(document.activeElement).toBe(boutons(c)[0]);
});

test("REQ276_AC13 Ctrl+Z, le focus sur le bouton, défait le report", () => {
  const { c } = creer();
  boutons(c)[0].focus();
  boutons(c)[0].click();
  ctrlZ(document.activeElement);
  expect(c.texte()).toBe(DISQUE);
});

test("REQ276_AC15 gouttières de changement des deux côtés, espaces hachurés, noms des parties", () => {
  const { c } = creer({ gauche: "un\nDEUX\nextra\ntrois", droite: "un\ndeux\ntrois" });
  expect(c.vue.a.dom.querySelector(".cm-changeGutter .cm-changedLineGutter")).not.toBeNull();
  expect(c.vue.b.dom.querySelector(".cm-changeGutter .cm-changedLineGutter")).not.toBeNull();
  expect(c.vue.b.dom.querySelector(".cm-mergeSpacer")).not.toBeNull();
  expect(c.vue.a.contentDOM.getAttribute("aria-label")).toBe("main.rs sur le disque");
  expect(c.vue.b.contentDOM.getAttribute("aria-label")).toBe("main.rs dans main");
});

test("REQ276_AC11 têtes : « Sur le disque » et « Dans main · a41c2e7 », « · absent » côté absent", () => {
  const { c } = creer();
  expect([...c.querySelectorAll(".ya-cmp-tete > :not([aria-hidden])")].map((t) => t.textContent)).toEqual(["Sur le disque", "Dans main · a41c2e7"]);
  courante.detruire();
  document.body.replaceChildren();
  const absent = creer({ gauche: null });
  expect(absent.c.querySelector(".ya-cmp-tete > :not([aria-hidden])").textContent).toBe("Sur le disque · absent");
  expect(absent.c.texte()).toBe("");
});

test("REQ276_AC10 marquerEnregistre : le texte courant devient la référence, plus de modification", () => {
  const { c, surModification } = creer();
  boutons(c)[0].click();
  expect(surModification).toHaveBeenLastCalledWith(true);
  c.marquerEnregistre();
  expect(surModification).toHaveBeenLastCalledWith(false);
  ctrlZ(c.vue.a.contentDOM);
  expect(surModification).toHaveBeenLastCalledWith(true);
});

test("sans collapseUnchanged : toutes les lignes sont affichées", () => {
  const long = Array.from({ length: 80 }, (_, i) => `ligne ${i}`).join("\n");
  const { c } = creer({ gauche: long + "\nA", droite: long + "\nB" });
  expect(c.querySelector(".cm-collapsedLines")).toBeNull();
  expect(c.vue.a.state.doc.lines).toBe(81);
});
