// Captures des chapitres 18 « Configuration et environnements » et 19 « Les logs » (REQ-217, DEC-135).
// Les environnements vont dans le `XDG_CONFIG_HOME` de test de `lancerYaide`, jamais dans la vraie configuration.
import fs from "node:fs";
import path from "node:path";
import { clipHaut, ecrireFichier, masquerChemin } from "./commun.mjs";

const ENVIRONNEMENTS = [
  ["dev", { ANTHROPIC_BASE_URL: "https://dev.exemple.test/v1" }],
  ["prod", { ANTHROPIC_BASE_URL: "https://prod.exemple.test/v1", JETON: "à-remplacer" }],
];

async function ouvrirPalette(page, commande) {
  await page.keyboard.press("Control+p");
  await page.keyboard.type(commande);
  await page.keyboard.press("Enter");
}

export const configuration = {
  noms: ["config-interface", "environnements-liste", "environnements-fiche", "environnements-menu"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    await ouvrir();
    for (const [nom, variables] of ENVIRONNEMENTS) {
      const statut = await page.evaluate(([n, v]) => fetch("/api/environnements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nom: n, variables: v }) }).then((r) => r.status), [nom, variables]);
      if (statut !== 200) throw new Error(`environnement ${nom} refusé (${statut})`);
    }
    await ouvrirPalette(page, ">conf");
    const config = page.getByRole("dialog", { name: "Configuration" });
    await config.waitFor();
    // La section défile : la capture s'arrête après la dernière case, avant son aide, qui serait coupée.
    const d = await config.boundingBox();
    const derniere = await config.getByRole("checkbox", { name: "Brancher Claude et opencode lancés par Yaide" }).boundingBox();
    await ecrire("config-interface", { clip: { x: d.x, y: d.y, width: d.width, height: derniere.y + derniere.height + 4 - d.y } });
    await page.keyboard.press("Escape");
    await ouvrirPalette(page, ">env");
    const panneau = page.getByRole("dialog", { name: "Environnements" });
    await panneau.getByRole("button", { name: "Modifier prod" }).waitFor();
    const reglages = path.join(path.dirname(yaide.dossier), "cfg", "yaide", "environnements.json");
    const masquer = () => masquerChemin(page, reglages, "~/.config/yaide/environnements.json");
    // Sans focus, pas d'info-bulle « Modifier » sur la première ligne.
    await page.evaluate(() => document.activeElement.blur());
    await page.getByRole("tooltip").waitFor({ state: "hidden" });
    await masquer();
    await ecrire("environnements-liste", panneau);
    await panneau.getByRole("button", { name: "Modifier prod" }).click();
    await panneau.getByRole("checkbox", { name: "Environnement par défaut" }).waitFor();
    await masquer();
    await ecrire("environnements-fiche", panneau);
    await page.keyboard.press("Escape");
    await panneau.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Nouveau shell", exact: true }).click({ button: "right" });
    const menu = page.getByRole("menu");
    await menu.waitFor();
    const b = await page.getByRole("button", { name: "Nouveau shell", exact: true }).boundingBox();
    const m = await menu.boundingBox();
    await ecrire("environnements-menu", { clip: { x: b.x - 4, y: Math.min(b.y, m.y) - 4, width: m.x + m.width - b.x + 8, height: Math.max(b.height, m.height) + 8 } });
    await page.keyboard.press("Escape");
  },
};

export const logs = {
  noms: ["logs-icone", "logs-console"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    // Un refus de git (indexer un fichier ignoré) écrit une ligne « Erreur » avec la sortie de git.
    ecrireFichier(yaide, ".gitignore", "*.log\n");
    ecrireFichier(yaide, "trace.log", "x\n");
    try {
      await ouvrir();
      await page.locator(".ya-status-branche").waitFor();
      await page.getByRole("treeitem", { name: "trace.log, ignoré par git" }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Indexer" }).click();
      const toast = page.getByRole("alert").filter({ hasText: "Git a refusé." });
      await toast.waitFor();
      await toast.getByRole("button").click();
      await toast.waitFor({ state: "hidden" });
      const bouton = page.locator("footer button.ya-logs");
      await page.waitForFunction(() => document.querySelector("footer button.ya-logs")?.getAttribute("aria-label") === "Logs : erreurs");
      await bouton.click();
      const console_ = page.getByRole("region", { name: "Logs" });
      await console_.getByRole("row").filter({ hasText: "Git a refusé." }).waitFor();
      await ecrire("logs-icone", { clip: await clipHaut(page.locator("footer"), 40) });
      await ecrire("logs-console", console_);
    } finally {
      for (const f of [".gitignore", "trace.log"]) fs.rmSync(path.join(yaide.dossier, f), { force: true });
    }
  },
};
