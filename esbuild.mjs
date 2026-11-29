import { build } from "esbuild";
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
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

mkdirSync("web/dist/polices", { recursive: true });
const r = await build({
  entryPoints: ["web/src/main.js"],
  bundle: true,
  minify: true,
  outfile: "web/dist/main.js",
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
