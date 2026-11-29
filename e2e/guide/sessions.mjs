// Captures des chapitres 14 « Claude Code et opencode », 15 « La base de connaissance » et 17 « Les workflows » (REQ-217, DEC-135).
// Chaque scénario lance sa propre instance de Yaide (`lancer`) : un faux `claude` et le faux opencode de `tests/faux-opencode.mjs`
// (14), le faux provider d'embeddings de `e2e/faux-provider.js` (15), des workflows écrits dans `.yaide/workflows/` (17).
// Aucun appel réel à Claude Code, à opencode ni à un provider.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fauxClaude, fauxOpencode } from "../faux-binaires.js";
import { api, ecrireFichier } from "./commun.mjs";
import { lancerFauxProvider } from "../faux-provider.js";

/** Un faux `claude` : quelques lignes, puis un shell. */
const claude = () => fauxClaude("echo 'Claude Code : session dans le dossier du projet.'\necho 'Écrivez votre demande ci-dessous.'\nexec /bin/sh");

const champ = (page) => page.getByRole("textbox", { name: "Message à opencode" });

export const claudeOpencode = {
  noms: ["claude-onglet", "opencode-conversation", "opencode-commandes", "opencode-sessions"],
  async jouer({ page, ecrire, lancer, ouvrirSur }) {
    const opencode = fauxOpencode("texte");
    const yaide = await lancer({ claude: claude(), opencode });
    // Deux anciennes sessions du projet, pour le dialogue « Sessions opencode ».
    const projet = fs.realpathSync(yaide.dossier);
    const maintenant = Date.now();
    const ancienne = (id, titre, il_y_a) => ({ id, title: titre, directory: projet, messages: [], permissions: [], forms: [], updated: maintenant - il_y_a, busy: maintenant - il_y_a });
    const anciennes = { ses_a: ancienne("ses_a", "Ajouter une option --sortie", 3 * 86400000), ses_b: ancienne("ses_b", "Corriger le message d'erreur", 3600000) };
    fs.writeFileSync(path.join(opencode, "etat.json"), JSON.stringify({ sessions: anciennes, tours: 0 }));
    await ouvrirSur(yaide);
    await page.getByRole("button", { name: "Claude", exact: true }).click();
    await page.getByRole("tab", { name: "Claude 1" }).waitFor();
    await page.locator(".claude .xterm-rows").getByText("Écrivez votre demande").waitFor();
    await ecrire("claude-onglet", page.locator(".cadre-groupes"));

    await page.getByRole("button", { name: "opencode", exact: true }).click();
    await page.getByRole("tab", { name: "opencode 1" }).waitFor();
    await champ(page).fill("Bonjour, que contient ce projet ?");
    await page.keyboard.press("Enter");
    const fil = page.getByRole("log", { name: "Conversation" });
    await fil.getByText("Bonjour, que contient ce projet ?").waitFor();
    await page.getByRole("button", { name: "Arrêter", exact: true }).waitFor({ state: "hidden", timeout: 20000 });
    await ecrire("opencode-conversation", page.locator(".cadre-groupes"));

    await champ(page).click();
    await champ(page).pressSequentially("/re");
    const commandes = page.getByRole("listbox", { name: "Commandes" });
    await commandes.getByRole("option").first().waitFor();
    const l = await commandes.getByRole("option").first().boundingBox();
    const c = await champ(page).boundingBox();
    if (!l || !c) throw new Error(`mesures introuvables (liste ${JSON.stringify(l)}, champ ${JSON.stringify(c)})`);
    const x = Math.min(l.x, c.x) - 16;
    const y = l.y - 16;
    await ecrire("opencode-commandes", { clip: { x, y, width: Math.max(l.x + l.width, c.x + c.width) + 16 - x, height: c.y + c.height + 8 - y } });
    await page.keyboard.press("Escape");
    await champ(page).fill("");

    await page.getByRole("button", { name: "Sessions opencode", exact: true }).click();
    const sessions = page.getByRole("dialog", { name: "Sessions opencode" });
    await sessions.getByRole("option").first().waitFor({ timeout: 20000 });
    await ecrire("opencode-sessions", sessions);
    await page.keyboard.press("Escape");
  },
};

const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });

export const connaissance = {
  noms: ["connaissance-configuration", "connaissance-ajout", "connaissance-arbre", "connaissance-recherche"],
  async jouer({ page, ecrire, lancer, ouvrirSur }) {
    const faux = await lancerFauxProvider([]);
    const yaide = await lancer({});
    try {
      ecrireFichier(yaide, "docs/guide.md", "# Guide\n\nPour lancer les tests, tapez `cargo test`.\nTout doit passer avant de publier.\n");
      ecrireFichier(yaide, "docs/contribuer.md", "# Contribuer\n\nOuvrez une demande de fusion.\nRelisez le code des autres.\n");
      ecrireFichier(yaide, "docs/faq.md", "# Questions fréquentes\n\nOù trouver la licence ? Dans le fichier LICENSE.\n");
      const git = (...args) => spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=t@example.org", ...args], { cwd: yaide.dossier });
      git("add", "-A");
      git("commit", "-q", "-m", "docs");
      await ouvrirSur(yaide);
      const statuts = [await api(page, "PUT", "/api/agent/providers/ollama", { adresse: faux.adresse })];
      if (statuts.some((s) => s !== 200)) throw new Error(`réglage du faux provider refusé (${statuts})`);
      await page.reload();
      await arbre(page).waitFor();

      // La configuration : le provider et le modèle d'embedding, sans rien enregistrer.
      await page.getByRole("button", { name: "Base de connaissance", exact: true }).click();
      const base = page.getByRole("dialog", { name: "Base de connaissance" });
      await base.getByRole("tab", { name: "Configuration" }).click();
      await base.getByLabel("Provider", { exact: true }).selectOption({ label: "Ollama" });
      await base.getByLabel("Modèle", { exact: true }).fill("nomic-embed-text");
      await ecrire("connaissance-configuration", base);
      await base.getByRole("button", { name: "Enregistrer" }).click();
      await page.getByText("Configuration enregistrée.").first().waitFor();
      await page.keyboard.press("Escape");
      await base.waitFor({ state: "hidden" });

      // L'ajout d'un dossier à une nouvelle collection.
      await arbre(page).getByRole("treeitem", { name: /^docs/ }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Ajouter à la base de connaissance…" }).click();
      const ajout = page.getByRole("dialog", { name: "Ajouter à la base de connaissance" });
      await ajout.getByLabel("Nom de la nouvelle collection").fill("notes");
      await ecrire("connaissance-ajout", ajout);
      await page.keyboard.press("Enter");
      await page.getByText(/^Ajout à notes terminé/).waitFor({ timeout: 20000 });
      await arbre(page).getByRole("treeitem", { name: /^docs/ }).click();
      const ligne = arbre(page).getByRole("treeitem", { name: /^guide\.md/ });
      await ligne.waitFor();
      await page.locator(".liste-base").first().waitFor({ timeout: 20000 });
      await ecrire("connaissance-arbre", page.locator(".cadre-panneau"));

      // La recherche.
      await page.getByRole("button", { name: "Base de connaissance", exact: true }).click();
      await base.getByLabel("Question").fill("Comment lancer les tests ?");
      await page.keyboard.press("Enter");
      await base.getByRole("list", { name: "Passages" }).getByRole("link").first().waitFor();
      await ecrire("connaissance-recherche", base);
      await page.keyboard.press("Escape");
    } finally {
      await faux.arreter();
    }
  },
};

const NOEUDS = [
  { id: "n1", type: "dossier", titre: "Fichiers d'un dossier 1", x: 30, y: 50, reglages: { dossier: "notes", evenements: ["cree", "modifie"] } },
  { id: "n2", type: "shell", titre: "Commande shell 1", x: 200, y: 150, reglages: { commande: "ls notes" } },
  { id: "n3", type: "trace", titre: "Trace 1", x: 370, y: 250, reglages: { message: "Notes relues : {{entree}}" } },
];

export const workflows = {
  noms: ["workflows-liste", "workflows-editeur", "workflows-suivi"],
  async jouer({ page, ecrire, lancer, ouvrirSur }) {
    const yaide = await lancer({ claude: claude(), opencode: fauxOpencode("texte") });
    ecrireFichier(yaide, "notes/a.md", "# Une note\n");
    ecrireFichier(yaide, ".yaide/workflows/revue-des-notes.json", JSON.stringify({ nom: "Revue des notes", publie: false, noeuds: NOEUDS, liens: [{ de: "n1", vers: "n2" }, { de: "n2", vers: "n3" }] }));
    ecrireFichier(yaide, ".yaide/workflows/planifie.json", JSON.stringify({ nom: "Planifié", publie: false, noeuds: [{ id: "n4", type: "planification", titre: "Planification 1", x: 40, y: 40, reglages: { cron: "0 9 * * 1-5" } }], liens: [] }));
    await ouvrirSur(yaide);
    await page.getByRole("button", { name: "Workflows", exact: true }).click();
    const liste = page.getByRole("dialog", { name: "Workflows" });
    await liste.getByRole("button", { name: "Modifier Revue des notes" }).waitFor();
    await ecrire("workflows-liste", liste);
    await liste.getByRole("button", { name: "Modifier Revue des notes" }).click();
    await page.getByRole("tab", { name: "Revue des notes" }).waitFor();
    await page.locator('.ya-noeud[data-id="n2"]').click();
    await ecrire("workflows-editeur", page.locator(".cadre-groupes"));

    await page.locator(".onglets-droite").getByRole("button", { name: "Publier", exact: true }).click();
    await page.locator(".ya-wf-etat").getByText("En attente d'un évènement.").waitFor();
    await ecrire("workflows-suivi", page.locator(".cadre-groupes"));
  },
};
