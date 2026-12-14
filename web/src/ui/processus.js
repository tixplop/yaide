import { bouton } from "./bouton.js";
import { indication } from "./indication.js";

// Onglet « Processus » (C-010, REQ-287) : barre d'actions et tableau des processus, sans appel au serveur.
const MO = 1048576;
const COLONNES = ["PID", "Commande", "Mémoire", "CPU"];
const CLES = ["pid", "commande", "memoire", "cpu"];

// « 182,4 Mo » : une décimale, virgule, espace insécable.
const nombre = (n, unite, decimales = 1) => `${n.toFixed(decimales).replace(".", ",")}\u00a0${unite}`;

// Consommation de Yaide (info-bulle du bouton « Processus ») : « Yaide : CPU 2,3 % · mémoire 0,4 % (0,05 Go) ».
export function texteConsommation({ cpu, part_memoire: part, memoire_octets: octets }) {
  return `Yaide : CPU ${nombre(cpu * 100, "%")} · mémoire ${nombre(part * 100, "%")} (${nombre(octets / MO / 1024, "Go", 2)})`;
}

// `surArreter(pid)` : appelée au clic sur « Arrêter le processus » ; si elle rend une promesse, un second clic attend sa fin.
// `definirListe(processus)` : `{ pid, commande, memoire_octets, cpu (part d'un cœur) }`, triés par PID.
export function processus({ surArreter } = {}) {
  if (typeof surArreter !== "function") throw new Error("processus : surArreter requis");
  const racine = document.createElement("div");
  racine.className = "ya-processus";

  const arreter = bouton({ libelle: "Arrêter le processus", desactive: true });
  const barre = document.createElement("div");
  barre.className = "ya-processus-barre";
  barre.append(arreter);

  const zone = document.createElement("div");
  zone.className = "ya-processus-zone";
  zone.setAttribute("aria-busy", "true");
  const table = document.createElement("table");
  table.className = "ya-processus-table";
  table.setAttribute("role", "grid");
  table.setAttribute("aria-label", "Processus");
  table.setAttribute("aria-readonly", "true");
  const cols = document.createElement("colgroup");
  cols.append(...CLES.map((c) => Object.assign(document.createElement("col"), { className: `ya-processus-col-${c}` })));
  const tete = document.createElement("thead");
  const trTete = tete.insertRow();
  trTete.append(...COLONNES.map((t) => Object.assign(document.createElement("th"), { scope: "col", textContent: t })));
  const corps = document.createElement("tbody");
  table.append(cols, tete, corps);
  zone.append(table);
  racine.append(barre, zone);

  let ordre = []; // PID dans l'ordre affiché
  const rangs = new Map(); // PID -> <tr>
  let choisi = null;
  let courant = null; // PID de la rangée qui porte `tabindex="0"`
  let enCours = false;

  const messageRangee = (texte, variante) => {
    const tr = document.createElement("tr");
    tr.className = "ya-processus-etat";
    const td = document.createElement("td");
    td.colSpan = COLONNES.length;
    td.append(indication({ texte, variante, centre: true }));
    tr.append(td);
    return tr;
  };
  corps.append(messageRangee("Chargement…", "chargement"));

  const majBouton = () => {
    arreter.disabled = choisi === null;
  };
  // Un seul arrêt de Tab : le courant s'il existe encore, sinon la rangée choisie, sinon la première.
  const majTabindex = () => {
    if (!rangs.has(courant)) courant = choisi ?? ordre[0] ?? null;
    for (const [pid, tr] of rangs) tr.tabIndex = pid === courant ? 0 : -1;
  };
  const poserFocus = (pid) => {
    const tr = rangs.get(pid);
    if (!tr) return;
    courant = pid;
    majTabindex();
    tr.focus();
    tr.scrollIntoView?.({ block: "nearest" });
  };
  const choisir = (pid) => {
    if (choisi === pid) return;
    if (choisi !== null) rangs.get(choisi)?.setAttribute("aria-selected", "false");
    choisi = pid;
    rangs.get(pid).setAttribute("aria-selected", "true");
    majBouton();
  };

  const creer = (p) => {
    const tr = document.createElement("tr");
    tr.id = `processus-${p.pid}`;
    tr.tabIndex = -1;
    tr.setAttribute("aria-selected", "false");
    tr.dataset.pid = String(p.pid);
    for (const c of CLES) {
      const td = document.createElement("td");
      td.className = `ya-processus-${c}`;
      tr.append(td);
    }
    tr.cells[0].textContent = String(p.pid);
    tr.addEventListener("click", () => {
      choisir(p.pid);
      poserFocus(p.pid);
    });
    return tr;
  };
  const remplir = (tr, p) => {
    const textes = [null, p.commande, nombre(p.memoire_octets / MO, "Mo"), nombre(p.cpu * 100, "%")];
    for (let i = 1; i < 4; i++) if (tr.cells[i].textContent !== textes[i]) tr.cells[i].textContent = textes[i];
    if (tr.cells[1].title !== p.commande) tr.cells[1].title = p.commande;
  };

  // Le voisin d'une rangée partie : celle qui prend sa place, sinon la précédente.
  const voisin = (ancien, pid, restants) => {
    const i = ancien.indexOf(pid);
    return ancien.slice(i + 1).find((x) => restants.has(x)) ?? ancien.slice(0, i).reverse().find((x) => restants.has(x)) ?? null;
  };

  racine.definirListe = (liste) => {
    const nouveaux = new Map(liste.map((p) => [p.pid, p]));
    const ancien = ordre;
    const actif = document.activeElement;
    const surBouton = actif === arreter;
    const pidFocus = [...rangs].find(([, tr]) => tr === actif)?.[0] ?? null;
    // Le focus à déplacer : une rangée focalisée qui part, ou le bouton quand la choisie part.
    const pidPerdu = pidFocus !== null && !nouveaux.has(pidFocus) ? pidFocus : surBouton && choisi !== null && !nouveaux.has(choisi) ? choisi : null;
    const cible = pidPerdu === null ? null : voisin(ancien, pidPerdu, nouveaux);

    corps.querySelector(".ya-processus-etat")?.remove();
    zone.removeAttribute("aria-busy");
    for (const [pid, tr] of rangs) {
      if (nouveaux.has(pid)) continue;
      tr.remove();
      rangs.delete(pid);
    }
    let ref = corps.firstElementChild;
    for (const p of liste) {
      let tr = rangs.get(p.pid);
      if (!tr) {
        tr = creer(p);
        rangs.set(p.pid, tr);
      }
      remplir(tr, p);
      if (tr === ref) ref = ref.nextElementSibling;
      else corps.insertBefore(tr, ref);
    }
    ordre = liste.map((p) => p.pid);
    if (choisi !== null && !nouveaux.has(choisi)) choisi = null;
    majBouton();
    if (!liste.length) corps.append(messageRangee("Aucun processus lancé par Yaide."));
    if (cible !== null) courant = cible;
    majTabindex();
    if (cible !== null) poserFocus(cible);
  };

  arreter.addEventListener("click", async () => {
    if (choisi === null || enCours) return;
    enCours = true;
    arreter.setAttribute("aria-busy", "true");
    try {
      await surArreter(choisi);
    } finally {
      enCours = false;
      arreter.removeAttribute("aria-busy");
    }
  });

  const DEPLACEMENTS = {
    ArrowDown: (i) => i + 1,
    ArrowUp: (i) => i - 1,
    Home: () => 0,
    End: () => Infinity,
    PageDown: (i, page) => i + page,
    PageUp: (i, page) => i - page,
  };
  corps.addEventListener("keydown", (ev) => {
    const tr = ev.target.closest("tr[id]");
    if (!tr || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const pid = Number(tr.dataset.pid);
    if (ev.key === " " || ev.key === "Enter") {
      ev.preventDefault();
      choisir(pid);
    } else if (DEPLACEMENTS[ev.key]) {
      ev.preventDefault();
      const page = Math.max(1, Math.floor(zone.clientHeight / tr.offsetHeight) || 1);
      const i = Math.min(ordre.length - 1, Math.max(0, DEPLACEMENTS[ev.key](ordre.indexOf(pid), page)));
      poserFocus(ordre[i]);
    }
  });

  return racine;
}
