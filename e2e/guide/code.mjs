// Captures du chapitre 7 « L'intelligence de code » (REQ-217, DEC-135) : un vrai onglet de code relié au faux serveur de langage (`e2e/faux-lsp.mjs`, mode riche).
import path from "node:path";
import { pathToFileURL } from "node:url";
import { clipHaut, ecrireFichier, reunir } from "./commun.mjs";

export const noms = ["code-survol", "code-completion", "code-menu", "code-renommer", "code-problemes", "raccourcis-clavier"];

const MAIN = 'fn main() {\n    let texte = aide("Ana", foo);\n    println!("{texte}");\n}\n\nfn aide(nom: &str, n: i32) -> String {\n    format!("{nom} {n}")\n}\n';
const CAPACITES = { renameProvider: true, codeActionProvider: true, documentFormattingProvider: true, documentRangeFormattingProvider: true };

/** Le plus petit rectangle qui contient les éléments, élargi de `marge` px, borné à la page. */
async function autour(page, locators, marge = 12) {
  let r;
  for (const l of locators) {
    const b = await l.boundingBox();
    r = r ? reunir(r, b) : b;
  }
  const x = Math.max(0, r.x - marge);
  const y = Math.max(0, r.y - marge);
  return { x, y, width: Math.min(1280 - x, r.width + 2 * marge), height: Math.min(800 - y, r.height + 2 * marge) };
}

/** Rejoue `action` jusqu'à ce qu'elle réussisse (30 s au plus). */
async function retenter(action) {
  const fin = Date.now() + 30000;
  for (;;) {
    try {
      return await action();
    } catch (e) {
      if (Date.now() > fin) throw e;
    }
  }
}

export async function jouer({ page, ecrire, lancer, ouvrirSur }) {
  const { depotExemple } = await import("../aides.js");
  const dossier = depotExemple("exemple");
  const uri = (f) => pathToFileURL(path.join(dossier, f)).href;
  const plage = (l, de, a) => ({ start: { line: l, character: de }, end: { line: l, character: a } });
  // Le renommage de `aide` : deux modifications dans `src/main.rs`, une dans `src/outils.rs`.
  const reponses = { "textDocument/rename": { changes: { [uri("src/main.rs")]: [{ range: plage(1, 16, 20), newText: "saluer" }, { range: plage(5, 3, 7), newText: "saluer" }], [uri("src/outils.rs")]: [{ range: plage(4, 4, 8), newText: "saluer" }] } } };
  const projet = await lancer({ dossier, env: { FAUX_LSP_RICHE: "1", FAUX_LSP_CAPACITES: JSON.stringify(CAPACITES), FAUX_LSP_REPONSES: JSON.stringify(reponses) } });
  ecrireFichier(projet, "src/main.rs", MAIN);
  ecrireFichier(projet, "src/outils.rs", "// outils\n\npub fn outils() {\n    let vide = 1;\n    aide();\n}\n");
  await ouvrirSur(projet);
  await page.getByRole("treeitem", { name: "src" }).click();
  await page.getByRole("treeitem", { name: "main.rs" }).click();
  const code = page.getByRole("textbox", { name: "Éditeur main.rs" });
  await code.waitFor();
  const erreur = page.locator(".cm-lintRange-error");
  await erreur.waitFor();
  const bulle = page.getByRole("tooltip");

  // Lire les erreurs : la bulle sous `foo`.
  await erreur.hover();
  await bulle.waitFor();
  // Le groupe de l'éditeur, des onglets à la ligne `fn aide` : ni barre de titre, ni ligne coupée.
  const groupe = await page.locator(".cadre-groupes").boundingBox();
  const fin = await page.locator(".cm-line", { hasText: "fn aide" }).boundingBox();
  await ecrire("code-survol", { clip: { x: groupe.x, y: groupe.y, width: groupe.width, height: fin.y + fin.height - groupe.y } });
  await page.mouse.move(640, 700);

  // Le panneau « Problèmes ».
  await page.getByRole("tab", { name: "Problèmes" }).click();
  await page.getByRole("listbox", { name: "Problèmes" }).getByRole("option").first().waitFor();
  await ecrire("code-problemes", { clip: await clipHaut(page.locator(".cadre-panneau"), 200) });
  await page.getByRole("tab", { name: "Fichiers" }).click();

  // Renommer : F2 sur `aide` (le serveur se relie après l'ouverture).
  const aide = page.locator(".cm-line", { hasText: "fn aide" }).getByText("aide", { exact: true });
  await aide.click();
  const renommer = page.getByRole("dialog", { name: "Renommer" });
  // Le serveur se relie après l'ouverture : F2 jusqu'à ce que le dialogue s'ouvre.
  await retenter(async () => {
    await page.keyboard.press("F2");
    await renommer.waitFor({ timeout: 1000 });
  });
  await page.keyboard.type("saluer");
  await page.keyboard.press("Enter");
  const apercu = page.getByRole("dialog", { name: "Renommer aide en saluer" });
  await apercu.waitFor();
  await ecrire("code-renommer", apercu);
  await page.keyboard.press("Escape");
  await apercu.waitFor({ state: "hidden" });

  // Le menu du clic droit.
  await aide.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions sur le code" });
  await menu.waitFor();
  await ecrire("code-menu", menu);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });

  // La complétion : `x.` en fin de fichier.
  await code.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("x.");
  const liste = page.getByRole("listbox", { name: "Complétions" });
  await liste.waitFor();
  await ecrire("code-completion", { clip: await autour(page, [page.locator(".cm-line", { hasText: "fn aide" }), liste]) });
  await page.keyboard.press("Escape");

  // « Raccourcis clavier ».
  await page.keyboard.press("Control+p");
  await page.keyboard.type(">racc");
  await page.keyboard.press("Enter");
  const dialogue = page.getByRole("dialog", { name: "Raccourcis clavier" });
  await dialogue.waitFor();
  await ecrire("raccourcis-clavier", dialogue);
}
