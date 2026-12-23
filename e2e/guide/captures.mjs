// `npm run captures-guide [chapitre…]` : refait les images du guide utilisateur (REQ-217, DEC-135).
// Construit le binaire de debug si besoin, lance Yaide sur un projet d'exemple sous `.test-data/` (port libre, `XDG_CONFIG_HOME` de test,
// thème sombre, 1280 × 800), joue les scénarios `e2e/guide/<chapitre>.mjs` et écrit les PNG dans `web/guide/images/`.
// Ne fait pas partie de la suite. Exporte `NOMS`, la liste des captures de tous les chapitres.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as demarrer from "./demarrer.mjs";
import * as ecran from "./ecran.mjs";
import * as editeur from "./editeur.mjs";
import * as fichiers from "./fichiers.mjs";
import * as markdown from "./markdown.mjs";
import * as recherche from "./recherche.mjs";
import * as code from "./code.mjs";
import * as shells from "./shells.mjs";
import * as git from "./git.mjs";
import { configuration, logs } from "./outils.mjs";
import { agent, agentsPerso, mcp } from "./agents.mjs";
import { kanbans, tableur, whiteboards } from "./documents.mjs";
import { claudeOpencode, connaissance, workflows } from "./sessions.mjs";

export const CHAPITRES = { demarrer, ecran, fichiers, editeur, markdown, recherche, code, tableur, whiteboards, kanbans, shells, git, agent, agentsPerso, claudeOpencode, connaissance, mcp, workflows, configuration, logs };
export const NOMS = Object.values(CHAPITRES).flatMap((c) => c.noms);

const IMAGES = path.resolve("web/guide/images");

async function main(choisis) {
  for (const c of choisis) if (!CHAPITRES[c]) throw new Error(`chapitre inconnu « ${c} » (${Object.keys(CHAPITRES).join(", ")})`);
  const r = spawnSync("sh", ["-c", "npm run build && cargo build -q"], { stdio: "inherit" });
  if (r.status !== 0) throw new Error("la construction a échoué");
  fs.mkdirSync(path.resolve(".test-data"), { recursive: true });
  process.env.TMPDIR = path.resolve(".test-data");
  const { chromium } = await import("@playwright/test");
  const { lancerYaide, depotExemple, ouvrirYaide } = await import("../aides.js");
  const lances = [];
  // Une instance de plus, sur un projet d'exemple à elle (faux `claude` ou `opencode`, selon `options`), arrêtée à la fin.
  const lancer = async (options) => {
    const y = await lancerYaide({ dossier: depotExemple("exemple"), ...options });
    lances.push(y);
    return y;
  };
  const navigateur = await chromium.launch();
  try {
    for (const c of choisis) {
      // Un projet d'exemple neuf par chapitre : les fichiers et les logs d'un chapitre ne passent pas dans le suivant.
      const yaide = await lancerYaide({ dossier: depotExemple("exemple") });
      lances.push(yaide);
      const contexte = await navigateur.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, colorScheme: "dark", reducedMotion: "reduce" });
      const page = await contexte.newPage();
      await page.addInitScript(() => localStorage.setItem("yaide-theme", "dark"));
      const ouvrirSur = (y, options) => ouvrirYaide(page, y.origine, "mdp", { shell: false, ...options });
      const ecrire = async (nom, cible) => {
        if (!CHAPITRES[c].noms.includes(nom)) throw new Error(`capture inconnue « ${nom} »`);
        // `cible` : un locator, ou `{ clip }` (une partie de la page), ou rien (la page entière).
        const fichier = path.join(IMAGES, `${nom}.png`);
        if (cible?.clip) await page.screenshot({ path: fichier, clip: cible.clip });
        else await (cible ?? page).screenshot({ path: fichier });
      };
      await CHAPITRES[c].jouer({ page, yaide, ecrire, lancer, ouvrirSur, ouvrir: (options) => ouvrirSur(yaide, options) });
      await contexte.close();
    }
  } finally {
    await navigateur.close();
    await Promise.all(lances.map((y) => y.arreter().catch(() => {})));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const demandes = process.argv.slice(2);
  await main(demandes.length ? demandes : Object.keys(CHAPITRES));
}
