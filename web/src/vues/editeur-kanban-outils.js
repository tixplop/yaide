// Outils des tests d'un onglet de kanban dans l'éditeur : faux serveur de fichiers et gestes.
import { vi } from "vitest";

export const KB = (colonnes, cartes = [], lanes) => JSON.stringify({ version: 1, columns: colonnes.map(([id, name]) => ({ id, name })), ...(lanes ? { lanes: lanes.map(([id, name]) => ({ id, name })) } : {}), cards: cartes.map(([id, column, name, color, lane]) => ({ id, column, name, ...(color ? { color } : {}), ...(lane ? { lane } : {}) })) });
export const SUIVI = KB([["col1", "À faire"], ["col2", "Fait"]], [["card1", "col1", "Écrire la doc", "blue"], ["card2", "col2", "Relire"]]);

// Faux serveur de fichiers : lit, écrit (version + 1) et donne les versions. `ecrits` garde chaque écriture.
export function serveurKb(fichiers) {
  const ecrits = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const u = String(url);
    if (u === "/api/fichiers/versions") {
      const demandes = String(init.body).split("\n");
      return { ok: true, status: 200, json: async () => Object.fromEntries(demandes.map((c) => [c, fichiers[c] ? fichiers[c].version : null])) };
    }
    const chemin = decodeURIComponent(u.match(/chemin=([^&]*)/)?.[1] ?? "");
    if (init?.method === "PUT") {
      const base = new URL(u, "http://x").searchParams.get("version");
      if (base && fichiers[chemin] && base !== fichiers[chemin].version) return { ok: false, status: 409, json: async () => ({ cause: "conflit", message: "Conflit." }) };
      ecrits.push({ chemin, contenu: init.body });
      const v = String(Number(fichiers[chemin]?.version ?? 0) + 1);
      fichiers[chemin] = { contenu: init.body, version: v };
      return { ok: true, status: 200, json: async () => ({ version: v }) };
    }
    const f = fichiers[chemin];
    if (!f) return { ok: false, status: 404, json: async () => ({ cause: "introuvable" }), text: async () => "" };
    return { ok: true, status: 200, headers: new Headers({ "x-version": f.version }), text: async () => f.contenu };
  }));
  return ecrits;
}

export const sectionKb = () => document.querySelector(".ya-kanban-zone:not([hidden]) > section");
export const boutonKb = (nom) => document.querySelector(`button[aria-label="${nom}"]`) ?? [...document.querySelectorAll("button")].find((b) => b.textContent === nom);
export const toucheKb = (cible, init) => cible.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
/** Attend que la dernière écriture du faux serveur passe `verifier` (moins de 1 s), et la rend. */
export const dernierEcrit = (ecrits, verifier) =>
  vi.waitFor(() => {
    const doc = JSON.parse(ecrits.at(-1).contenu);
    verifier(doc);
    return doc;
  });
