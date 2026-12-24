import { expect } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { initSync, Model } from "@ironcalc/wasm-xlsx";

function portLibre() {
  return new Promise((res) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

let modeleDepot;
/** Crée un petit dépôt git d'exemple dans le dossier de test : le modèle est créé une fois par processus, chaque appel en copie le dossier. */
export function depotExemple(nom = "projet") {
  const tmp = process.env.TMPDIR || os.tmpdir();
  if (!modeleDepot) {
    modeleDepot = fs.mkdtempSync(path.join(tmp, "modele-depot-"));
    fs.mkdirSync(path.join(modeleDepot, "src"), { recursive: true });
    fs.writeFileSync(path.join(modeleDepot, "src", "main.rs"), 'fn main() {\n    println!("salut");\n}\n');
    fs.writeFileSync(path.join(modeleDepot, "README.md"), "# Titre\n\nDu texte.\n");
    const git = (...args) => spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=t@example.org", ...args], { cwd: modeleDepot });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "départ");
  }
  const dossier = path.join(fs.mkdtempSync(path.join(tmp, "depot-")), nom);
  fs.cpSync(modeleDepot, dossier, { recursive: true });
  return dossier;
}

// Programmes des serveurs de langage (REQ-223) : ceux de la machine ne servent jamais aux tests.
const SERVEURS_LSP = ["rust-analyzer", "typescript-language-server", "clangd", "jdtls", "pyright-langserver", "gopls"];
const fermes = new Map();
/** `dossier` sans les programmes `noms` : lui-même s'il n'en a aucun, sinon un dossier de liens vers tout le reste. */
function sansProgrammes(dossier, noms) {
  if (!noms.some((n) => fs.existsSync(path.join(dossier, n)))) return dossier;
  if (!fermes.has(dossier)) {
    const ferme = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "path-"));
    for (const f of fs.readdirSync(dossier)) if (!noms.includes(f)) fs.symlinkSync(path.join(dossier, f), path.join(ferme, f));
    fermes.set(dossier, ferme);
  }
  return fermes.get(dossier);
}

let fauxLspDossier;
/** Dossier de faux serveurs de langage silencieux (`e2e/faux-lsp.mjs`), un par programme de `SERVEURS_LSP`, à mettre en tête du `PATH`. */
function dossierFauxLsp() {
  if (!fauxLspDossier) {
    fauxLspDossier = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "faux-lsp-"));
    const faux = path.join(path.dirname(fileURLToPath(import.meta.url)), "faux-lsp.mjs");
    for (const nom of SERVEURS_LSP) fs.writeFileSync(path.join(fauxLspDossier, nom), `#!/bin/sh\nexec '${process.execPath}' '${faux}' "$@"\n`, { mode: 0o755 });
  }
  return fauxLspDossier;
}

/**
 * Faux serveur de téléchargement des serveurs de langage (REQ-224) : sert un faux `rust-analyzer` (`e2e/faux-lsp.mjs` en mode riche) en `.gz`, en dix morceaux séparés de `pause` ms.
 * `retenir` : après les 5 premiers morceaux, le serveur attend que le test appelle `liberer()` avant d'envoyer les 5 autres (`fermer()` libère aussi).
 * Rend `{ env, requetes, liberer, fermer }` : `env` va dans l'option `env` de `lancerYaide` (table des versions et adresse de téléchargement).
 */
export async function fauxTelechargement({ pause = 150, retenir = false } = {}) {
  const faux = path.join(path.dirname(fileURLToPath(import.meta.url)), "faux-lsp.mjs");
  const script = `#!${process.execPath}\nprocess.env.FAUX_LSP_RICHE = "1";\nimport(${JSON.stringify(faux)});\n`;
  const octets = zlib.gzipSync(Buffer.from(script));
  const fichier = "rust-analyzer-x86_64-unknown-linux-musl.gz";
  const requetes = [];
  let liberer;
  const libere = new Promise((ok) => (liberer = ok));
  const serveur = http.createServer(async (req, res) => {
    requetes.push(req.url);
    if (req.url !== `/${fichier}`) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Length": octets.length });
    const taille = Math.ceil(octets.length / 10);
    for (let i = 0; i < octets.length; i += taille) {
      if (retenir && i === 5 * taille) await libere;
      res.write(octets.subarray(i, i + taille));
      await new Promise((ok) => setTimeout(ok, pause));
    }
    res.end();
  });
  await new Promise((ok) => serveur.listen(0, "127.0.0.1", ok));
  const dossier = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "table-"));
  const table = path.join(dossier, "table.json");
  const somme = createHash("sha256").update(octets).digest("hex");
  fs.writeFileSync(table, JSON.stringify([{ nom: "rust-analyzer", url: `https://exemple.invalid/${fichier}`, somme, executable: "rust-analyzer" }]));
  return {
    env: { YAIDE_LSP_TABLE: table, YAIDE_URL_LSP: `http://127.0.0.1:${serveur.address().port}` },
    requetes,
    liberer,
    fermer: () => new Promise((ok) => (liberer(), serveur.closeAllConnections(), serveur.close(ok))),
  };
}

let dossiersSansAides;
/** `PATH` donné à Yaide : celui de la machine sans dossier qui contient un `claude` ou un `opencode` ni aucun serveur de langage, et les dossiers de faux `claude`, `opencode` et serveurs de langage en tête s'ils sont donnés. */
function pathSansAides(claude, opencode, lsp) {
  dossiersSansAides ??= (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((d) => d && !fs.existsSync(path.join(d, "claude")) && !fs.existsSync(path.join(d, "opencode")))
    .map((d) => sansProgrammes(d, SERVEURS_LSP));
  return [...(lsp ? [dossierFauxLsp()] : []), ...(opencode ? [opencode] : []), ...(claude ? [claude] : []), ...dossiersSansAides].join(path.delimiter);
}

/** Hachage argon2id léger (m=8, t=1) de « mdp » : évite de lancer `yaide passwd` et d'un calcul lent à chaque connexion. */
const HACHAGE_MDP = "$argon2id$v=19$m=8,t=1,p=1$eWFpZGUtdGVzdHMtc2VsIQ$osLsv5dwUuz5AVChEU3Op4dHpYW0DQYAMzs0iCeowyc";
const modeles = new Map();
/** Le mot de passe est haché une fois par processus de test et par mot de passe, dans un dossier modèle ; chaque lancement en copie le fichier. */
function copierMotDePasse(motDePasse, exe, env, cible) {
  if (!modeles.has(motDePasse)) {
    const modele = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "mdp-"));
    if (motDePasse === "mdp") {
      fs.mkdirSync(path.join(modele, "yaide"), { mode: 0o700 });
      fs.writeFileSync(path.join(modele, "yaide", "mot-de-passe"), HACHAGE_MDP, { mode: 0o600 });
    } else {
      const r = spawnSync(exe, ["passwd"], { input: `${motDePasse}\n`, env: { ...env, XDG_CONFIG_HOME: modele } });
      if (r.status !== 0) throw new Error(`yaide passwd a échoué (${r.status})`);
    }
    modeles.set(motDePasse, path.join(modele, "yaide", "mot-de-passe"));
  }
  const source = modeles.get(motDePasse);
  fs.mkdirSync(cible, { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, path.join(cible, "mot-de-passe"));
  fs.chmodSync(path.join(cible, "mot-de-passe"), fs.statSync(source).mode);
}

/** Lance Yaide sur un port libre (ou `port`). `lsp` : faux, aucun faux serveur de langage en tête du `PATH` (un serveur absent s'installe : voir `fauxTelechargement`) ; `env` : variables ajoutées à celles de Yaide. `releases` : adresse des dernières releases (par défaut une adresse locale fermée) ; `outils` : dossier mis en tête du `PATH` (faux `curl`). `claude`, `opencode` : dossier d'un faux `claude` ou `opencode`, sinon aucun dans le `PATH`. `confiance` : vrai par défaut, donne au projet l'accord de confiance aux serveurs de langage (REQ-290). `intervalle` : millisecondes entre deux passes du serveur (`YAIDE_INTERVALLE_BASE_MS`), 3 s sinon. Rend `{ origine, port, dossier, arreter, relancer }`. */
export async function lancerYaide({ motDePasse = "mdp", dossier = depotExemple(), port, shell = "/bin/sh", reprise = false, binaire, claude, opencode, releases = "http://127.0.0.1:9/", outils, intervalle, lsp = true, confiance = true, env: extra } = {}) {
  const imposé = port !== undefined;
  const racine = path.dirname(dossier);
  const home = path.join(racine, "home");
  fs.mkdirSync(home, { recursive: true });
  const cwd = binaire ? path.dirname(binaire) : undefined;
  const exe = binaire ?? "target/debug/yaide";
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(racine, "cfg"), HOME: home, PATH: pathSansAides(claude, opencode, lsp), YAIDE_URL_RELEASES: releases, YAIDE_URL_LSP: "http://127.0.0.1:9/", ...extra };
  delete env.CLAUDE_CONFIG_DIR; // le dossier de Claude Code est celui de HOME, pas celui de la machine
  if (intervalle) env.YAIDE_INTERVALLE_BASE_MS = String(intervalle);
  if (outils) env.PATH = `${outils}${path.delimiter}${env.PATH}`;
  if (shell) env.SHELL = shell;
  if (!reprise) {
    if (binaire) spawnSync(exe, ["passwd"], { input: `${motDePasse}\n`, env, cwd });
    else copierMotDePasse(motDePasse, exe, env, path.join(racine, "cfg", "yaide"));
  }
  let proc, sorti, origine;
  let sortieStandard = "";
  for (let essai = 0; ; essai++) {
    if (!imposé) port = await portLibre();
    proc = spawn(exe, [dossier, "--port", String(port)], { stdio: ["ignore", "pipe", "ignore"], env, cwd });
    origine = `https://127.0.0.1:${port}`;
    // Prêt = la ligne « Yaide écoute sur le port » de notre propre processus (affichée après le bind) ;
    // sorti avant : le port était pris, on en reprend un autre.
    const issue = await new Promise((ok) => {
      let texte = "";
      const delai = setTimeout(() => ok("delai"), 10000);
      const fin = (r) => (clearTimeout(delai), ok(r));
      proc.stdout.on("data", (d) => {
        texte += d;
        sortieStandard = texte;
        if (texte.includes("Yaide écoute sur le port")) fin("pret");
      });
      proc.once("exit", () => fin("sorti"));
    });
    if (issue === "pret") {
      proc.stdout.resume();
      sorti = new Promise((ok) => (proc.exitCode !== null ? ok() : proc.once("exit", ok)));
      break;
    }
    proc.kill();
    if (issue === "delai") throw new Error(`Yaide n'écoute pas sur le port ${port}`);
    if (imposé || essai >= 5) throw new Error(`Yaide s'est arrêté au démarrage (port ${port})`);
  }
  // L'accord de confiance (REQ-290) est ajouté une fois Yaide prêt : l'écrire avant le lancement empêcherait la reprise de REQ-288.
  if (confiance) {
    const fichier = path.join(racine, "cfg", "yaide", "accords.json");
    const accords = fs.existsSync(fichier) ? JSON.parse(fs.readFileSync(fichier, "utf8")) : {};
    const cle = fs.realpathSync(dossier);
    accords[cle] = { ...accords[cle], confiance: { "serveurs-de-langage": "oui" } };
    fs.writeFileSync(fichier, JSON.stringify(accords), { mode: 0o600 });
  }
  return {
    origine,
    port,
    dossier,
    pid: proc.pid,
    /** Sortie standard de Yaide depuis son démarrage. */
    sortie: () => sortieStandard,
    /** SIGTERM, puis attend la fin du processus. */
    arreter: async () => {
      proc.kill();
      await sorti;
    },
    /** SIGKILL, puis attend la fin du processus : un arrêt sans aucune sortie propre. */
    tuer: async () => {
      proc.kill("SIGKILL");
      await sorti;
    },
    /** Arrête Yaide et le relance sur le même port, avec la même configuration. */
    relancer: async function () {
      await this.arreter();
      return lancerYaide({ motDePasse, dossier, port, shell, reprise: true, binaire, claude, opencode, releases, outils, intervalle, lsp, confiance, env: extra });
    },
  };
}

/**
 * Attend que le terminal visible ait la taille de sa zone, police chargée, et rend « lignes colonnes ».
 * L'ajustement suit la connexion ou un glissé de 100 ms au plus : avant, le terminal et le shell sont sur une mesure de passage.
 */
export async function tailleStable(page) {
  const lire = () =>
    page.evaluate(() => {
      const racine = document.querySelector(".terminal:not(.xterm):not([hidden])");
      const zone = racine?.querySelector(".terminal-zone");
      const ecran = zone?.querySelector(".xterm-screen");
      const defilement = zone?.querySelector(".xterm-viewport");
      if (!defilement || !ecran || !racine.querySelector(".terminal-attente").hidden) return null;
      if (!document.fonts.check('12.5px "JetBrains Mono"')) return null;
      const t = racine.term;
      const barre = defilement.offsetWidth - defilement.clientWidth;
      const lignes = Math.floor(zone.clientHeight / (ecran.offsetHeight / t.rows));
      const colonnes = Math.floor((zone.clientWidth - barre) / (ecran.offsetWidth / t.cols));
      return lignes === t.rows && colonnes === t.cols ? `${lignes} ${colonnes}` : null;
    });
  await expect.poll(lire).not.toBeNull();
  return lire();
}

/** Ouvre Yaide, se connecte et attend le premier shell. */
export async function ouvrirYaide(page, origine, motDePasse = "mdp", { shell = true } = {}) {
  await page.goto(origine + "/");
  await page.getByLabel("Mot de passe").fill(motDePasse);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Nouveau shell" }).waitFor();
  if (!shell) return;
  // Plus de shell d'office : on en ouvre un seulement si l'instance n'en a aucun.
  const { shells } = await page.evaluate(() => fetch("/api/shells").then((r) => r.json()));
  if (shells.length === 0) await page.getByRole("button", { name: "Nouveau shell" }).click();
  await page.getByRole("tab", { name: /^shell \d+$/ }).first().waitFor();
}

/** Nom accessible d'une ligne de l'arborescence : le nom, suivi éventuellement de son statut git (« main.rs, modifié »). */
export function nomLigne(nom) {
  return new RegExp(`^${nom.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(, [^,]+)*$`);
}

/** Ouvre un fichier pour y écrire (REQ-008) : un clic sur sa ligne garde le focus sur la ligne, Entrée le met dans l'éditeur. */
export async function ouvrirPourEcrire(page, nom) {
  const ligne = page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne(nom) }).last();
  await ligne.click();
  await ligne.press("Enter");
}

/** Attend deux images affichées : un événement envoyé en plus par le navigateur serait déjà arrivé. */
export const deuxImages = (page) =>
  page.evaluate(() => new Promise((fin) => requestAnimationFrame(() => requestAnimationFrame(fin))));

// Enregistrement gardé dans IndexedDB (écrit après un délai) : `gardeContient` attend que `cle` ("onglets" : la liste des onglets ; "serveur" : l'état des shells) contienne `texte`.
const lireGarde = (page, cle) =>
  page.evaluate(
    (cle) =>
      new Promise((ok) => {
        const d = indexedDB.open("yaide", 1);
        d.onsuccess = () => {
          const r = d.result.transaction("cles").objectStore("cles").get(cle);
          r.onsuccess = () => ok(JSON.stringify(cle === "onglets" ? (r.result?.liste ?? []) : (r.result ?? {})));
        };
      }),
    cle,
  );
export const gardeContient = (page, texte, cle = "onglets") => expect.poll(() => lireGarde(page, cle)).toContain(texte);

/** Glisser-déposer à la souris : presser sur `source`, puis `survoler` une cible ; `lacher` relâche. Le point `bas` d'un élément est son bord inférieur moins quelques pixels. */
export async function saisir(page, source) {
  // La barre est refaite plusieurs fois juste après l'ouverture d'un fichier : un onglet vu affiché peut être détaché avant la mesure (boîte nulle). On mesure jusqu'à obtenir une boîte.
  let b;
  await expect.poll(async () => (b = await source.boundingBox())).not.toBeNull();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 6, b.y + b.height / 2 + 6, { steps: 3 });
}
export async function survoler(page, cible, { bas = false } = {}) {
  const b = await cible.boundingBox();
  await page.mouse.move(b.x + b.width / 2, bas ? b.y + b.height - 4 : b.y + b.height / 2, { steps: 8 });
}
export const lacher = (page) => page.mouse.up();

/** Fait avancer l'horloge de la page (installée avant l'ouverture) jusqu'à ce que `attente` réussisse. `limite` (ms de temps de la page) : l'attente doit avoir réussi quand ce temps est écoulé. */
export async function avancer(page, attente, { pas = 1500, timeout = 10000, limite } = {}) {
  const debut = limite === undefined ? 0 : await page.evaluate(() => Date.now());
  let echec;
  await expect(async () => {
    await page.clock.fastForward(pas);
    try {
      await attente();
    } catch (e) {
      if (limite === undefined || (await page.evaluate(() => Date.now())) - debut < limite) throw e;
      echec = e;
    }
  }).toPass({ timeout });
  if (echec) throw echec;
}

/** Témoin : un chemin sous TMPDIR, hors du projet. `attendre(t, suite)` donne une commande qui attend qu'il existe ; le test le crée au moment voulu. */
export const temoin = () => path.join(process.env.TMPDIR || os.tmpdir(), `temoin-${randomUUID()}`);
export const attendre = (t, suite) => `while [ ! -e "${t}" ]; do sleep 0.05; done; ${suite}`;

/** Faux GitHub : répond tout de suite que la dernière release est v99.0.0. Rend `{ url, fermer }` ; `url` va dans `releases` de `lancerYaide`. */
export async function fauxGithub() {
  const serveur = http.createServer((req, res) => {
    res.writeHead(302, { Location: "https://github.com/tixplop/yaide/releases/tag/v99.0.0", "Content-Length": 0 });
    res.end();
  });
  await new Promise((ok) => serveur.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${serveur.address().port}/`, fermer: () => serveur.close() };
}

/** À appeler avant un rechargement : résolue quand `n` flux de shell ont reçu leur première trame. */
export function fluxRecus(page, n) {
  return new Promise((fin) => {
    let recus = 0;
    page.on("websocket", (ws) => {
      if (!ws.url().includes("/api/shells/")) return;
      ws.once("framereceived", () => {
        if (++recus === n) fin();
      });
    });
  });
}

/** Retarde la lecture du fichier `chemin` jusqu'à l'appel de la fonction rendue. */
export async function retarder(page, chemin) {
  let liberer;
  const porte = new Promise((r) => (liberer = r));
  await page.route("**/api/fichier?*", async (route) => {
    if (new URL(route.request().url()).searchParams.get("chemin") === chemin) await porte;
    await route.continue();
  });
  return liberer;
}

export { fauxClaude, fauxOpencode } from "./faux-binaires.js";

/** Écrit `chemin` : un classeur dont la colonne A fait 900 px, plus large que la colonne du PDF et de la page (REQ-266). */
export function ecrireClasseurLarge(chemin) {
  initSync({ module: fs.readFileSync(createRequire(import.meta.url).resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm")) });
  const m = new Model("large", "en", "UTC", "en");
  m.setUserInput(0, 1, 1, "Large");
  m.setColumnsWidth(0, 1, 1, 900);
  m.evaluate();
  fs.writeFileSync(chemin, m.toXlsx());
}

const morceau = (type, donnees) => {
  const t = Buffer.concat([Buffer.from(type), donnees]);
  const tete = Buffer.alloc(4);
  tete.writeUInt32BE(donnees.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(t));
  return Buffer.concat([tete, t, crc]);
};
/** PNG opaque de `n` × `hauteur` (carré par défaut) : gris, ou de la couleur `rvb`. */
export function logo(n, rvb = null, hauteur = n) {
  const ligne = Buffer.from([0, ...Array.from({ length: n }, () => rvb ?? [0x60]).flat()]);
  const brut = Buffer.concat(Array.from({ length: hauteur }, () => ligne));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0);
  ihdr.writeUInt32BE(hauteur, 4);
  ihdr[8] = 8;
  if (rvb) ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), morceau("IHDR", ihdr), morceau("IDAT", zlib.deflateSync(brut)), morceau("IEND", Buffer.alloc(0))]);
}
