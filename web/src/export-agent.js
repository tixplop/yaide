// Exports demandés par les agents et le serveur MCP (REQ-277, DEC-171) : la page lit le fichier sur le disque, le fabrique comme les
// commandes de Ctrl+P (sans téléchargement, toast ni changement de focus) et le renvoie au serveur, ou lui renvoie l'erreur.
import { lireFichier, posterExport } from "./api.js";
import { fichierHtml } from "./export-html-page.js";
import { fichierPdf } from "./export-pdf-page.js";

const REOUVERTURE = 1500;

// Valeurs des options de l'outil → valeurs des dialogues.
const MISE_PDF = {
  page_size: ["format", { a4: "a4", letter: "lettre" }],
  orientation: ["orientation", { portrait: "portrait", landscape: "paysage" }],
  margins: ["marges", { narrow: "etroites", normal: "normales", wide: "larges" }],
};
const OPTIONS_HTML = {
  width: ["largeur", { narrow: "etroite", medium: "moyenne", full: "pleine" }],
  text_size: ["taille", { small: "petite", normal: "normale", large: "grande" }],
  theme: ["theme", { light: "clair", dark: "sombre" }],
};

/** Options de l'outil (`{ page_size, … }`) → options du dialogue du format (`{ format, … }`) ; une option absente garde le défaut du dialogue. */
export function traduireOptions(format, options = {}) {
  const table = format === "pdf" ? MISE_PDF : OPTIONS_HTML;
  return Object.fromEntries(Object.entries(options).filter(([c]) => table[c]).map(([c, v]) => [table[c][0], table[c][1][v]]));
}

async function exporter({ id, path, format, options }) {
  try {
    const f = await lireFichier(path);
    if (f.contenu === undefined) throw new Error(f.coupure ? "The connection to Yaide was lost." : (f.message ?? "The file could not be read."));
    const mise = traduireOptions(format, options);
    const blob = format === "pdf" ? await fichierPdf(path, f.contenu, mise) : await fichierHtml(path, f.contenu, mise);
    await posterExport(id, blob, format === "pdf" ? "application/pdf" : "text/html");
  } catch (e) {
    await posterExport(id, JSON.stringify({ erreur: `Export failed: ${String(e?.message ?? e)}` }), "application/json");
  }
}

/** Ouvre le flux des demandes et les traite une à une. Rend la fonction d'arrêt. */
export function ecouterExports() {
  let actif = true;
  let flux;
  let minuterie;
  let file = Promise.resolve();

  function ouvrir() {
    flux = new EventSource("/api/exports/flux");
    flux.addEventListener("export", (ev) => {
      let demande;
      try {
        demande = JSON.parse(ev.data);
      } catch {
        return;
      }
      file = file.then(() => exporter(demande));
    });
    flux.onerror = () => {
      flux.close();
      if (actif) minuterie = setTimeout(ouvrir, REOUVERTURE);
    };
  }

  ouvrir();
  return () => {
    actif = false;
    clearTimeout(minuterie);
    flux.close();
  };
}
