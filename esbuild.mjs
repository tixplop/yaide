import { build } from "esbuild";
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { grouper, lireEvolutions, verifierHistorique } from "./web/src/evolutions-source.js";
import { fichiers } from "./web/guide/chapitres.js";

// N'écrit un fichier que si son contenu change, pour ne pas relancer cargo.
function ecrire(chemin, contenu) {
  const buf = Buffer.from(contenu);
  if (existsSync(chemin) && readFileSync(chemin).equals(buf)) return;
  writeFileSync(chemin, buf);
}
function copier(src, dest) {
  ecrire(dest, readFileSync(src));
}

// Évolutions (REQ-241, DEC-144) : phrases de EVOLUTIONS.md groupées par version d'après l'historique git, dans un module virtuel.
function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function messageGit(e) {
  return String(e.stderr || e.message).trim().split("\n")[0];
}
let superficiel = "";
let erreurGit = "";
let journal = "";
try {
  superficiel = git("rev-parse", "--is-shallow-repository").trim();
  journal = git("log", "--reverse", "--format=%D%x09%s");
} catch (e) {
  erreurGit = messageGit(e);
}
const echecHistorique = verifierHistorique(superficiel, erreurGit);
if (echecHistorique) {
  console.error(`Construction impossible : ${echecHistorique}`);
  process.exit(1);
}
const versionConstruction = JSON.parse(readFileSync("package.json", "utf8")).version;
const evolutions = grouper(lireEvolutions(readFileSync("EVOLUTIONS.md", "utf8")), journal, versionConstruction);
const moduleEvolutions = {
  name: "evolutions",
  setup(b) {
    b.onResolve({ filter: /^evolutions:liste$/ }, () => ({ path: "evolutions", namespace: "evolutions" }));
    b.onLoad({ filter: /.*/, namespace: "evolutions" }, () => ({
      contents: `export const evolutions = ${JSON.stringify(evolutions)};\nexport const version = ${JSON.stringify(`v${versionConstruction}`)};`,
      loader: "js",
      watchFiles: [resolve("EVOLUTIONS.md")],
    }));
  },
};

mkdirSync("web/dist/polices", { recursive: true });
const r = await build({
  entryPoints: ["web/src/main.js"],
  bundle: true,
  minify: true,
  outfile: "web/dist/main.js",
  plugins: [moduleEvolutions],
  write: false,
});
for (const f of r.outputFiles) ecrire(f.path, f.contents);
const mm = await build({
  entryPoints: ["web/src/mermaid.js"],
  bundle: true,
  minify: true,
  format: "iife",
  outfile: "web/dist/mermaid.js",
  write: false,
});
for (const f of mm.outputFiles) ecrire(f.path, f.contents);
// Moteur de calcul des classeurs (REQ-262, DEC-162) : le bundle et son `.wasm`, chargés au premier classeur.
const classeur = await build({
  entryPoints: ["web/src/classeur.js"],
  bundle: true,
  minify: true,
  format: "iife",
  outfile: "web/dist/classeur.js",
  write: false,
});
for (const f of classeur.outputFiles) ecrire(f.path, f.contents);
copier("node_modules/@ironcalc/wasm-xlsx/wasm_bg.wasm", "web/dist/classeur.wasm");
const pdf = await build({
  entryPoints: ["web/src/pdf.js"],
  bundle: true,
  minify: true,
  format: "iife",
  outfile: "web/dist/pdf.js",
  write: false,
});
for (const f of pdf.outputFiles) ecrire(f.path, f.contents);
// Guide utilisateur (REQ-217, DEC-135) : les chapitres (texte) et les images (data URL) de `web/guide/`, dans un module virtuel.
const dossierGuide = resolve("web/guide");
const moduleGuide = {
  name: "guide",
  setup(b) {
    b.onResolve({ filter: /^guide:chapitres$/ }, () => ({ path: "guide", namespace: "guide" }));
    b.onLoad({ filter: /.*/, namespace: "guide" }, () => {
      const images = readdirSync(resolve(dossierGuide, "images")).filter((f) => f.endsWith(".png")).sort();
      const code = [
        ...fichiers.map((f, i) => `import t${i} from ${JSON.stringify(resolve(dossierGuide, f))};`),
        ...images.map((f, i) => `import i${i} from ${JSON.stringify(resolve(dossierGuide, "images", f))};`),
        `export const chapitres = [${fichiers.map((_, i) => `t${i}`).join(", ")}];`,
        `export const images = { ${images.map((f, i) => `${JSON.stringify(`images/${f}`)}: i${i}`).join(", ")} };`,
      ].join("\n");
      return { contents: code, loader: "js", resolveDir: dossierGuide, watchDirs: [dossierGuide] };
    });
  },
};
const guide = await build({
  entryPoints: ["web/src/guide.js"],
  bundle: true,
  minify: true,
  format: "iife",
  outfile: "web/dist/guide.js",
  loader: { ".md": "text", ".png": "dataurl" },
  charset: "utf8",
  plugins: [moduleGuide],
  write: false,
});
for (const f of guide.outputFiles) ecrire(f.path, f.contents);
for (const f of ["tokens.css", "composants.css"]) copier(`web/src/ui/${f}`, `web/dist/${f}`);
copier("web/index.html", "web/dist/index.html");
copier("web/src/theme-initial.js", "web/dist/theme.js");
for (const f of readdirSync("web/src/ui/polices")) copier(`web/src/ui/polices/${f}`, `web/dist/polices/${f}`);
