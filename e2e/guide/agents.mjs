// Captures des chapitres 12 « L'agent de Yaide », 13 « Les agents personnalisés » et 16 « Les serveurs MCP » (REQ-217, DEC-135).
// Le provider est le faux provider des tests (`e2e/faux-provider.js`) ; le serveur MCP de la conversation est `tests/faux-mcp.mjs`.
// Aucun appel réel à un provider. Les réglages vont dans le `XDG_CONFIG_HOME` et le projet d'exemple de `captures.mjs`.
import fs from "node:fs";
import path from "node:path";
import { api, clipHaut, ecrireFichier } from "./commun.mjs";
import { lancerFauxProvider, reponse } from "../faux-provider.js";

async function ouvrirPalette(page, commande) {
  await page.keyboard.press("Control+p");
  await page.keyboard.type(commande);
  await page.keyboard.press("Enter");
}

const profilsCrees = new Set();
/** Provider vers le faux provider (son adresse change à chaque scénario) et profil « sonnet » (créé une fois), puis rechargement de la page. */
async function regler(page, faux) {
  const statuts = [await api(page, "PUT", "/api/agent/providers/anthropic", { adresse: faux.adresse, cle: "sk-test" })];
  if (!profilsCrees.has(page.url().split("/", 3).join("/"))) statuts.push(await api(page, "PUT", "/api/agent/profils", { nom: "sonnet", provider: "anthropic", modele: "claude-sonnet-4-5", fenetre: 200000, defaut: true }));
  if (statuts.some((s) => s !== 200)) throw new Error(`réglage du faux provider refusé (${statuts})`);
  profilsCrees.add(page.url().split("/", 3).join("/"));
  await page.reload();
  await page.getByRole("button", { name: "Nouveau shell" }).waitFor();
}

const champMessage = (page) => page.getByRole("textbox", { name: "Message à l'agent" });
const fil = (page) => page.getByRole("log", { name: "Conversation" });

async function envoyer(page, texte, attente) {
  await champMessage(page).fill(texte);
  await page.keyboard.press("Enter");
  await attente.waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Arrêter", exact: true }).waitFor({ state: "hidden" });
}

export const agent = {
  noms: ["agent-providers", "agent-profils", "agent-conversation", "agent-raisonnement"],
  async jouer({ page, ecrire, ouvrir }) {
    const faux = await lancerFauxProvider([
      reponse({ raisonnement: "Je dois d'abord lire le fichier pour répondre.", texte: "Je lis `src/main.rs`.", outils: [{ id: "t1", nom: "read", entree: { path: "src/main.rs" } }], tokens: 3000 }),
      reponse({ texte: "Le programme est dans [src/main.rs](src/main.rs:1) : la fonction `main` affiche « salut ».", tokens: 4200 }),
    ]);
    try {
      await ouvrir();
      // Les dialogues sont montrés avec leurs valeurs par défaut, sans rien enregistrer.
      await ouvrirPalette(page, ">provid");
      const providers = page.getByRole("dialog", { name: "Providers LLM" });
      await providers.waitFor();
      await providers.getByRole("listbox", { name: "Providers" }).getByRole("option", { name: /^Anthropic/ }).click();
      await providers.getByLabel("Clé d'API").fill("sk-ant-exemple");
      await ecrire("agent-providers", providers);
      await page.keyboard.press("Escape");
      await providers.waitFor({ state: "hidden" });
      await ouvrirPalette(page, ">profils");
      const profils = page.getByRole("dialog", { name: "Profils de modèle" });
      await profils.waitFor();
      if (!(await profils.getByLabel("Nom", { exact: true }).isVisible())) await profils.getByRole("button", { name: "Nouveau profil" }).click();
      await profils.getByLabel("Nom", { exact: true }).fill("sonnet");
      await profils.getByLabel("Provider", { exact: true }).selectOption({ label: "Anthropic" });
      await profils.getByLabel("Modèle", { exact: true }).fill("claude-sonnet-4-5");
      await profils.getByLabel("Fenêtre de contexte (tokens)").fill("200000");
      await ecrire("agent-profils", profils);
      await page.keyboard.press("Escape");
      await profils.waitFor({ state: "hidden" });

      await regler(page, faux);
      await page.getByRole("button", { name: "Agent", exact: true }).click();
      await envoyer(page, "Que fait le programme de ce projet ?", fil(page).getByText("la fonction", { exact: false }));
      await page.getByRole("button", { name: /^read src\/main\.rs, réussi$/ }).click();
      await ecrire("agent-conversation", page.locator(".cadre-groupes"));
      await page.getByRole("button", { name: "Raisonnement" }).click();
      await ecrire("agent-raisonnement", { clip: await clipHaut(fil(page), 300) });
    } finally {
      await faux.arreter();
    }
  },
};

const AGENTS = [
  ["relecteur", { nom: "Relecteur", avatar: "🦉", couleur: "vert" }],
  ["testeur", { nom: "Testeur", avatar: "", couleur: "orange" }],
];

export const agentsPerso = {
  noms: ["agents-liste", "agents-fiche", "agents-conversation", "agents-templates", "agents-soumettre", "agents-notification"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    let ouvrirTourDeclenche;
    const faux = await lancerFauxProvider([
      reponse({ texte: "Relu : `src/main.rs` est clair, rien à signaler.", tokens: 2000 }),
      reponse({ texte: "Les tests passent.", tokens: 3000 }),
      { ...reponse({ texte: "Notes relues : rien à signaler." }), retenir: new Promise((ok) => (ouvrirTourDeclenche = ok)) },
      reponse({ texte: "Notes relues : rien à signaler." }),
    ]);
    ecrireFichier(yaide, "docs/a.md", "# Notes\n\nUne première note.\n");
    for (const [dossier, fiche] of AGENTS) {
      ecrireFichier(yaide, `.yaide/agents/${dossier}/agent.json`, JSON.stringify(fiche, null, 2));
      ecrireFichier(yaide, `.yaide/agents/${dossier}/PERSONA.md`, `Tu es ${fiche.nom}.\n`);
    }
    try {
      await ouvrir({ shell: false });
      await regler(page, faux);
      const colonne = page.locator("aside.cadre-agent");
      await page.getByRole("button", { name: "Agents", exact: true }).click();
      await colonne.getByRole("button", { name: "Modifier Relecteur" }).waitFor();
      await colonne.getByRole("checkbox", { name: "Relecteur" }).check();
      await colonne.getByRole("checkbox", { name: "Testeur" }).check();
      await ecrire("agents-liste", { clip: await clipHaut(colonne, 330) });

      await colonne.getByRole("button", { name: "Nouvel agent" }).click();
      await colonne.getByRole("button", { name: "Créer à partir d'un template…" }).click();
      const templates = page.getByRole("dialog", { name: "Templates d'agents" });
      await templates.getByText("Comptable").first().waitFor();
      await ecrire("agents-templates", templates);
      await page.keyboard.press("Escape");
      await templates.waitFor({ state: "hidden" });
      await colonne.getByRole("button", { name: "Retour aux agents" }).click();

      await colonne.getByRole("button", { name: "Modifier Relecteur" }).click();
      const ajouter = colonne.getByRole("button", { name: "Ajouter un déclencheur" });
      await ajouter.click();
      await page.getByRole("menuitem", { name: "Fichier", exact: true }).click();
      await page.keyboard.type("docs/a.md");
      await ajouter.click();
      await page.getByRole("menuitem", { name: "Planification", exact: true }).click();
      await page.keyboard.type("0 9 * * 1-5");
      await colonne.getByText("Prochaines fois :").waitFor();
      await ecrire("agents-fiche", colonne);
      await colonne.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await colonne.getByText("Agent « Relecteur » enregistré.").waitFor();
      await colonne.getByRole("button", { name: "Retour aux agents" }).click();
      await colonne.getByRole("checkbox", { name: "Relecteur" }).check();
      await colonne.getByRole("checkbox", { name: "Testeur" }).check();
      await colonne.getByRole("button", { name: "Démarrer une conversation" }).click();
      await envoyer(page, "Relis src/main.rs, puis lance les tests.", fil(page).getByRole("group", { name: "Testeur" }).getByText("Les tests passent."));
      await ecrire("agents-conversation", page.locator(".cadre-groupes"));

      const arbre = page.getByRole("tree", { name: "Fichiers" });
      await arbre.getByRole("treeitem", { name: /docs/ }).click();
      await arbre.getByRole("treeitem", { name: /a\.md/ }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Soumettre à un agent…" }).click();
      const soumettre = page.getByRole("dialog", { name: "Soumettre à un agent" });
      await soumettre.getByLabel("Agent", { exact: true }).selectOption({ label: "Relecteur" });
      await ecrire("agents-soumettre", soumettre);
      await page.keyboard.press("Escape");
      await soumettre.waitFor({ state: "hidden" });

      // Le déclencheur « Fichier » : le toast de début reste affiché tant que le faux provider retient sa réponse.
      ecrireFichier(yaide, "docs/a.md", "# Notes\n\nUne note modifiée.\n");
      const toast = page.locator(".ya-toasts").getByRole("status").filter({ hasText: "Relecteur démarre" });
      await toast.waitFor({ timeout: 20000 });
      await ecrire("agents-notification", toast);
      ouvrirTourDeclenche();
      // Le tour déclenché va jusqu'au bout avant l'arrêt du faux provider : aucune erreur de connexion dans les logs.
      await page.locator(".ya-toasts").getByRole("status").filter({ hasText: "Relecteur a terminé" }).waitFor({ timeout: 20000 });
    } finally {
      await faux.arreter();
    }
  },
};

/** Le chemin d'un fichier de test devient celui d'une vraie machine (`reel`) : la capture ne montre pas le dossier de test. */
const masquerChemin = (page, chemin, reel = "~/.config/yaide/mcp.json") =>
  page.evaluate(
    ([c, r]) => {
      const marcheur = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = marcheur.nextNode(); n; n = marcheur.nextNode()) n.textContent = n.textContent.replaceAll(c, r);
    },
    [chemin, reel],
  );

const FAUX_MCP = path.resolve("tests/faux-mcp.mjs");

export const mcp = {
  noms: ["mcp-conversation", "mcp-serveurs", "mcp-fiche", "mcp-yaide"],
  async jouer({ page, yaide, ecrire, ouvrir }) {
    const faux = await lancerFauxProvider([
      reponse({ texte: "J'interroge le serveur « docs ».", outils: [{ id: "m1", nom: "mcp__docs__dire", entree: { texte: "bonjour" } }], tokens: 2000 }),
      reponse({ texte: "Le serveur « docs » a répondu : « dit: bonjour ».", tokens: 2500 }),
    ]);
    const fichierMcp = path.join(path.dirname(yaide.dossier), "cfg", "yaide", "mcp.json");
    const ecrireMcp = (serveurs) => fs.writeFileSync(fichierMcp, JSON.stringify({ mcpServers: serveurs }, null, 2), { mode: 0o600 });
    try {
      // Pour la conversation, le serveur « docs » est le faux serveur MCP des tests ; pour les dialogues, un serveur d'exemple.
      ecrireMcp({ docs: { command: "node", args: [FAUX_MCP] } });
      await ouvrir({ shell: false });
      await regler(page, faux);
      await page.getByRole("button", { name: "Agent", exact: true }).click();
      await envoyer(page, "Dis bonjour avec le serveur docs.", fil(page).getByText("a répondu", { exact: false }));
      await ecrire("mcp-conversation", { clip: await clipHaut(fil(page), 200) });

      ecrireMcp({ docs: { command: "npx", args: ["-y", "@exemple/mcp-docs"] }, meteo: { command: "mcp-meteo", args: ["--ville", "Lyon"], env: { CLE_API: "abc123" } } });
      await page.getByRole("button", { name: "Serveurs MCP", exact: true }).click();
      const serveurs = page.getByRole("dialog", { name: "Serveurs MCP" });
      await serveurs.getByRole("button", { name: "Modifier meteo" }).waitFor();
      await masquerChemin(page, fichierMcp);
      await ecrire("mcp-serveurs", serveurs);
      await serveurs.getByRole("button", { name: "Modifier meteo" }).click();
      await serveurs.getByLabel("Commande").waitFor();
      await masquerChemin(page, fichierMcp);
      await ecrire("mcp-fiche", serveurs);
      await page.keyboard.press("Escape");
      await serveurs.waitFor({ state: "hidden" });

      await ouvrirPalette(page, ">mcp");
      const serveur = page.getByRole("dialog", { name: "Serveur MCP de Yaide" });
      await serveur.getByRole("group", { name: "Commande pour Claude Code" }).waitFor();
      await masquerChemin(page, path.join(path.dirname(fichierMcp), "mcp-jeton"), "/home/marie/.config/yaide/mcp-jeton");
      await ecrire("mcp-yaide", serveur);
      await page.keyboard.press("Escape");
    } finally {
      await faux.arreter();
    }
  },
};
