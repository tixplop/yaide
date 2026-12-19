import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { lancerYaide, ouvrirYaide, depotExemple, nomLigne, ouvrirPourEcrire } from "./aides.js";

// REQ-277 : `markdown_export` par le serveur MCP de Yaide, la page ouverte fait l'export (DEC-171).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const texteDuPdf = (pdf) => [...pdf.matchAll(/<([0-9a-f]+)>/g)].map((m) => Buffer.from(m[1], "hex").toString("latin1")).join("");

/** Client minimal du serveur MCP : `initialize`, puis `tools/call`. Rend `{ isError, texte }`. */
async function clientMcp(adresse, jeton) {
  const envoyer = async (corps, session) => {
    const r = await fetch(adresse, {
      method: "POST",
      headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(session ? { "Mcp-Session-Id": session } : {}) },
      body: JSON.stringify(corps),
    });
    const texte = await r.text();
    const lignes = texte.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
    return { session: r.headers.get("mcp-session-id"), reponse: lignes.length ? JSON.parse(lignes.at(-1)) : texte ? JSON.parse(texte) : null };
  };
  const { session } = await envoyer({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  await envoyer({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  return async (arguments_) => {
    const { reponse } = await envoyer({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "markdown_export", arguments: arguments_ } }, session);
    return { isError: reponse.result.isError === true, texte: reponse.result.content.map((c) => c.text).join("") };
  };
}

test("REQ277_AC2_AC3_AC4_export_par_le_serveur_mcp_sans_téléchargement_ni_texte_non_enregistré", async ({ page, context }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "docs"), { recursive: true });
  fs.writeFileSync(path.join(dossier, "docs", "notes.md"), "# Titre\n\nDu **gras**.\n\n```mermaid\ngraph TD; A[Début] --> B[Fin]\n```\n\n![[logo.png]]\n");
  fs.writeFileSync(path.join(dossier, "docs", "logo.png"), PNG);
  const yaide = await lancerYaide({ dossier });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await page.getByRole("tree", { name: "Fichiers" }).getByRole("treeitem", { name: nomLigne("docs") }).click();
    await ouvrirPourEcrire(page, "notes.md");
    const editeur = page.getByRole("textbox", { name: "Éditeur notes.md" });
    await expect(editeur).toBeFocused();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Ligne non enregistrée");
    const onglet = page.getByRole("tab", { name: /^notes\.md/ });
    await expect(onglet).toHaveAttribute("data-modifie", "true");
    let telechargements = 0;
    page.on("download", () => telechargements++);

    await expect.poll(() => yaide.sortie()).toMatch(/Serveur MCP : (http:\/\/127\.0\.0\.1:\d+\/mcp)/);
    const jeton = fs.readFileSync(path.join(path.dirname(dossier), "cfg", "yaide", "mcp-jeton"), "utf8").trim();
    const appeler = await clientMcp(/Serveur MCP : (http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(yaide.sortie())[1], jeton);
    const lire = (nom) => fs.readFileSync(path.join(dossier, nom));

    // AC-277-2 : PDF par défaut.
    const pdf = await appeler({ path: "docs/notes.md", format: "pdf" });
    expect(pdf.isError).toBe(false);
    expect(pdf.texte).toContain("docs/notes.pdf");
    const a4 = lire("docs/notes.pdf").toString("latin1");
    expect(a4.startsWith("%PDF")).toBe(true);
    expect(a4).toMatch(/\/MediaBox \[0 0 595\.\d+ 841\.\d+\]/);
    expect(a4).toContain("Helvetica-Bold");
    expect(a4.match(/\/SMask \d+ 0 R/g)).toHaveLength(2); // le logo et le diagramme
    expect(a4).toMatch(/ 56\.692913\d* /); // marges de 20 mm
    expect(texteDuPdf(a4)).toContain("Titre");
    // AC-277-4 : le texte non enregistré n'est pas exporté, l'onglet garde son point.
    expect(texteDuPdf(a4)).not.toContain("Ligne non enregistrée");

    // AC-277-3 : HTML avec sortie dans un dossier créé, puis PDF Lettre paysage marges larges.
    const html = await appeler({ path: "docs/notes.md", format: "html", output: "sortie/n.html", width: "full", theme: "dark" });
    expect(html.isError).toBe(false);
    expect(html.texte).toContain("sortie/n.html");
    const fichier = path.join(dossier, "sortie", "n.html");
    expect(fs.readFileSync(fichier, "utf8")).not.toContain("Ligne non enregistrée");
    expect(fs.readFileSync(fichier, "utf8")).not.toMatch(/<script/i);
    const seule = await context.newPage();
    await seule.goto(pathToFileURL(fichier).href);
    await expect(seule.locator("h1")).toHaveText("Titre");
    expect(await seule.locator("img").evaluateAll((l) => l.map((i) => i.src.slice(0, 5)))).toEqual(["data:", "data:"]);
    expect(await seule.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector("main")).maxWidth])).toEqual(["rgb(31, 31, 31)", "none"]);
    await seule.close();

    const large = await appeler({ path: "docs/notes.md", format: "pdf", output: "docs/large.pdf", page_size: "letter", orientation: "landscape", margins: "wide" });
    expect(large.isError).toBe(false);
    const lettre = lire("docs/large.pdf").toString("latin1");
    expect(lettre).toContain("/MediaBox [0 0 792 612]");
    expect(lettre).toMatch(/ 85\.03937\d* /); // 30 mm

    // Ni toast, ni changement d'onglet ou de focus, ni téléchargement.
    expect(telechargements).toBe(0);
    await expect(page.locator(".ya-toasts [role=alert], .ya-toasts [role=status]")).toHaveCount(0);
    await expect(onglet).toHaveAttribute("data-modifie", "true");
    await expect(onglet).toHaveAttribute("aria-selected", "true");
    await expect(editeur).toBeFocused();
    expect(fs.readFileSync(path.join(dossier, "docs", "notes.md"), "utf8")).not.toContain("Ligne non enregistrée");
  } finally {
    await yaide.arreter();
  }
});
