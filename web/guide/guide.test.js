import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { expect, test } from "vitest";
import { NOMS } from "../../e2e/guide/captures.mjs";
import { fichiers } from "./chapitres.js";

const lire = (f) => readFileSync(`web/guide/${f}`, "utf8");
/** Le fichier du chapitre qui a ce titre. */
const chapitre = (titre) => fichiers.find((f) => lire(f).startsWith(`# ${titre}\n`));
const images = (texte) => [...texte.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1], chemin: m[2] }));

test("REQ217_AC3_chaque_chapitre_a_un_titre_du_texte_et_une_image_avec_alt_et_fichier_et_aucune_image_orpheline", () => {
  expect(fichiers.length).toBeGreaterThan(0);
  const citees = new Set();
  for (const f of fichiers) {
    const texte = lire(f);
    expect(texte, `${f} : titre`).toMatch(/^# \S.*\n/);
    const sansImages = texte.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/^#.*$/gm, "").trim();
    expect(sansImages.length, `${f} : texte`).toBeGreaterThan(200);
    const liste = images(texte);
    expect(liste.length, `${f} : image`).toBeGreaterThan(0);
    for (const { alt, chemin } of liste) {
      expect(alt.trim(), `${f} : alt de ${chemin}`).not.toBe("");
      expect(chemin, `${f} : chemin`).toMatch(/^images\/[a-z0-9-]+\.png$/);
      expect(existsSync(`web/guide/${chemin}`), `${f} : fichier ${chemin}`).toBe(true);
      citees.add(chemin.replace("images/", ""));
    }
    expect(texte, `${f} : pas de lien`).not.toMatch(/(?<!!)\[[^\]]+\]\([^)]+\)/);
  }
  expect(fichiers.every((f) => existsSync(`web/guide/${f}`))).toBe(true);
  const presentes = readdirSync("web/guide/images");
  expect(presentes.filter((f) => !citees.has(f)), "images orphelines").toEqual([]);
});

test("REQ217_AC4_la_liste_des_captures_du_script_est_celle_des_fichiers_d_image_du_guide", () => {
  const fichiersImage = readdirSync("web/guide/images").filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, ""));
  expect(new Set(NOMS).size).toBe(NOMS.length);
  expect([...NOMS].sort()).toEqual(fichiersImage.sort());
});

test("REQ217_AC5_le_bundle_du_guide_pese_moins_de_8_Mo_et_contient_textes_et_images", () => {
  const bundle = statSync("web/dist/guide.js");
  const taille = bundle.size;
  expect(taille).toBeLessThan(8 * 1024 * 1024);
  const js = readFileSync("web/dist/guide.js", "utf8");
  expect(js).toContain("Démarrer et se connecter");
  expect(js).toContain("data:image/png;base64");
});

const TITRES = [
  "Démarrer et se connecter",
  "L'écran de Yaide",
  "Les fichiers du projet",
  "L'éditeur et ses onglets",
  "Écrire en markdown",
  "Rechercher et remplacer",
  "L'intelligence de code",
  "Tableurs et graphiques",
  "Les whiteboards",
  "Les kanbans",
  "Les shells",
  "Git et les worktrees",
  "L'agent de Yaide",
  "Les agents personnalisés",
  "Claude Code et opencode",
  "La base de connaissance",
  "Les serveurs MCP",
  "Les workflows",
  "Configuration et environnements",
  "Les logs",
];

test("REQ217_AC2_les_20_chapitres_ont_pour_titre_h1_ceux_de_REQ_217_dans_l_ordre", () => {
  expect(fichiers).toHaveLength(20);
  expect(fichiers.map((f) => lire(f).match(/^# (.+)$/m)[1])).toEqual(TITRES);
  expect(fichiers.map((f) => f.slice(0, 2))).toEqual(Array.from({ length: 20 }, (_, k) => String(k + 1).padStart(2, "0")));
});

test("REQ212_AC9_le_chapitre_des_kanbans_parle_du_Mode_Edition_de_la_Complexite_et_de_l_Echeance", () => {
  const texte = lire(chapitre("Les kanbans"));
  expect(texte).toContain("« Mode Édition »");
  expect(texte).toContain("« Complexité »");
  expect(texte).toContain("« Échéance »");
  expect(texte).toContain("« Vider l'échéance »");
  expect(texte).not.toMatch(/«\s*Édition\s*»\s*et\s*«\s*Utilisation\s*»/);
  expect(texte).not.toMatch(/Deux boutons/);
});

test("REQ217_AC12_le_chapitre_des_kanbans_cite_la_numerotation_les_titres_de_colonnes_les_swimlanes_et_ses_trois_images", () => {
  const texte = lire(chapitre("Les kanbans"));
  expect(texte).toContain("Numérotation des cartes");
  expect(texte).toContain("{n}");
  expect(texte).toContain("T-{n}");
  expect(texte).toContain("Le numéro d'une carte ne change plus, même si vous la déplacez.");
  expect(texte).toMatch(/titre d'une colonne s'affiche avec une majuscule/);
  expect(texte).toMatch(/fichier garde le nom tel qu'il est écrit/);
  expect(texte).toMatch(/swimlanes sont posées sur un fond teinté/);
  expect(images(texte).map((i) => i.chemin).sort()).toEqual(["kanban-edition", "kanban-nouvelle-carte", "kanban-tableau"].map((n) => `images/${n}.png`));
});

test("REQ217_AC11_le_chapitre_de_l_intelligence_de_code_cite_les_serveurs_les_commandes_les_raccourcis_et_ses_six_images", () => {
  const f = chapitre("L'intelligence de code");
  expect(f).toBe("07-code.md");
  const texte = lire(f);
  for (const mot of ["rust-analyzer", "typescript-language-server", "clangd", "jdtls", "pyright", "gopls"]) expect(texte, mot).toContain(mot);
  for (const mot of ["Problèmes", "Renommer le symbole", "Actions de code", "Organiser les imports", "Formater la sélection", "Raccourcis clavier", "Installation de rust-analyzer…"]) expect(texte, mot).toContain(mot);
  for (const touche of ["F12", "Ctrl+F12", "Maj+F12", "Ctrl+Maj+O", "Ctrl+T", "F2", "Ctrl+.", "Maj+Alt+O", "Maj+Alt+F"]) expect(texte, touche).toContain(touche);
  expect(texte).not.toMatch(/Shift|Cmd/);
  expect(images(texte).map((i) => i.chemin)).toEqual(["code-survol", "code-problemes", "code-completion", "code-renommer", "code-menu", "raccourcis-clavier"].map((n) => `images/${n}.png`));
  expect(texte.trimEnd().split("\n").at(-1)).toBe("Les agents se servent aussi des serveurs de langage : voir le chapitre « L'agent de Yaide ».");
});

test("REQ217_AC13_l_accroche_du_premier_chapitre_presente_l_ide_de_l_ere_des_agents", () => {
  const paragraphe = lire("01-demarrer.md").split("\n").slice(1).join("\n").trim().split(/\n\s*\n/)[0];
  for (const mot of ["l'IDE de l'ère des agents", "specs, agents, workflows et code", "un seul binaire Rust", "Linux ou WSL", "navigateur"]) expect(paragraphe.toLowerCase(), mot).toContain(mot.toLowerCase());
  for (const f of readdirSync("web/guide").filter((n) => n.endsWith(".md"))) expect(lire(f), f).not.toContain("un éditeur, un shell et un suivi git");
});

test("REQ257_AC5_la_section_dit_que_les_sessions_ouvertes_dans_yaide_n_ont_ses_outils_que_si_la_case_est_cochee", () => {
  const texte = lire("17-mcp.md");
  const section = texte.split("## Utiliser Yaide depuis Claude Code ou opencode\n")[1];
  const premier = section.trim().split(/\n\s*\n/)[0];
  expect(premier).toBe(
    "Les sessions Claude et opencode ouvertes dans Yaide n'ont les outils de Yaide que si la case « Brancher Claude et opencode lancés par Yaide » est cochée, dans Configuration, section « Interface ». Le dialogue ci-dessous sert à un Claude Code ou un opencode lancé hors de Yaide.",
  );
});

test("REQ189_AC20_le_guide_dit_le_jeton_et_comment_rebrancher_un_harnais_deja_regle", () => {
  const section = lire("17-mcp.md").split("## Utiliser Yaide depuis Claude Code ou opencode\n")[1];
  expect(section).toContain("Le serveur demande un jeton");
  expect(section).toContain("un fichier que vous seul pouvez lire");
  expect(section).toContain("réglé avant cette version doit l'être de nouveau");
  expect(section).toContain("claude mcp remove yaide");
  expect(section).toContain("remplacez l'ancien bloc `yaide`");
  expect(section).toContain(`claude mcp add --transport http yaide <adresse> --header "Authorization: Bearer $(cat '<fichier du jeton>')"`);
  expect(section).not.toMatch(/n'a pas de mot de passe|tout programme de la machine/);
});

const tousLesChapitres = () => fichiers.map((f) => ({ f, texte: lire(f) }));

test("REQ217_AC14_le_chapitre_8_s_appelle_Tableurs_et_graphiques_et_decrit_classeurs_et_graphiques", () => {
  expect(chapitre("Tableurs et graphiques")).toBe("08-tableur.md");
  for (const { f, texte } of tousLesChapitres()) expect(texte, f).not.toContain("Les fichiers CSV en tableur");
  const texte = lire("08-tableur.md");
  for (const mot of [
    "Nouveau classeur",
    "Ctrl+C",
    "Ctrl+V",
    "Créer un graphique…",
    "SVG",
    "PNG",
    "Rafraîchir le graphique",
    "Modifier le graphique…",
    "`chart_write`",
    "`chart_read`",
    "`chart_refresh`",
  ])
    expect(texte, mot).toContain(mot);
  expect(texte).toMatch(/largeur d'une colonne/);
  expect(texte).toMatch(/hauteur d'une ligne/);
  expect(texte).toMatch(/double-clic/);
  expect(texte).toMatch(/valeurs[^.]*CSV[^.]*classeur[^.]*fonction/);
  expect(texte).toMatch(/refait seul|redessiné seul|se redessine seul/);
  expect(texte).toMatch(/image simple/);
  expect(images(texte).map((i) => i.chemin)).toContain("images/graphique-dialogue.png");
  expect(images(texte).find((i) => i.chemin.endsWith("graphique-dialogue.png")).alt).toContain("Créer un graphique");
});

test("REQ217_AC15_les_chapitres_1_2_et_19_citent_port_garde_evolutions_a_propos_couleurs_et_couleur_de_l_onglet", () => {
  const demarrer = lire("01-demarrer.md");
  expect(demarrer).toMatch(/port[^.]*gardé pour le projet[^.]*sans `--port`/);
  expect(demarrer).toContain("« Évolutions de Yaide »");
  expect(demarrer).toMatch(/version installée/);
  const ecran = lire("02-ecran.md");
  expect(ecran).toMatch(/logo[^.]*barre de titre[^.]*« À propos de Yaide »/);
  expect(ecran).toMatch(/icônes des rails et de la barre d'état sont en couleur/);
  expect(ecran).toContain("« Couleur de l'onglet »");
  expect(ecran).toMatch(/icône de l'onglet du navigateur/);
  const configuration = lire("19-configuration.md");
  expect(configuration.split("La section « Couleurs markdown »")[0]).toContain("« Couleur de l'onglet »");
});

test("REQ217_AC16_les_chapitres_3_4_et_5_citent_suppression_multiple_nouveau_classeur_jauge_svg_et_balises", () => {
  const fichiersChapitre = lire("03-fichiers.md");
  expect(fichiersChapitre).not.toMatch(/Seuls « Copier »/);
  expect(fichiersChapitre).toMatch(/« Supprimer »[^.]*plusieurs lignes[^.]*une seule confirmation/);
  expect(fichiersChapitre).toContain("« Nouveau classeur »");
  expect(fichiersChapitre).toMatch(/jauge[^.]*barre d'état[^.]*explorateur/);
  const editeur = lire("04-editeur.md");
  expect(editeur).toMatch(/fichier SVG[^.]*« Mode hybride »[^.]*« Aperçu »/);
  const markdown = lire("05-markdown.md");
  expect(markdown).toContain("`![[suivi.jkbn]]`");
  expect(markdown).toMatch(/images, les whiteboards et les classeurs/);
  expect(markdown).toMatch(/se redessine[^.]*changent sur le disque/);
  expect(markdown).toMatch(/retrait et leur puce/);
  expect(markdown).toMatch(/copie[^.]*aperçu d'un HTML[^.]*style/);
  expect(markdown).toContain("« Tableurs et graphiques »");
});

test("REQ217_AC17_les_chapitres_whiteboards_et_kanbans_citent_le_routage_la_reorganisation_et_les_outils_des_agents", () => {
  const wb = lire(chapitre("Les whiteboards"));
  for (const mot of ["Router les liens", "Router les liens de la sélection", "Réorganiser les boîtes", "Réorganiser les boîtes choisies", "`whiteboard_read`", "`whiteboard_write`", "`whiteboard_layout`"]) expect(wb, mot).toContain(mot);
  expect(wb).toContain("## Ranger les liens et les boîtes\n");
  expect(wb.split("## Ranger les liens et les boîtes\n")[1].split("\n## ")[0]).toMatch(/Ctrl\+Z défait un routage ou une réorganisation/);
  expect(wb).toMatch(/poignées[^.]*milieu[^.]*segments[^.]*lien/);
  const kb = lire(chapitre("Les kanbans"));
  for (const mot of ["`kanban_read`", "`kanban_write`"]) expect(kb, mot).toContain(mot);
});

test("REQ242_AC28_le_chapitre_whiteboards_dit_les_images_les_fleches_libres_et_la_selection_sans_promettre_aucun_croisement", () => {
  const section = lire(chapitre("Les whiteboards")).split("## Ranger les liens et les boîtes\n")[1].split("\n## ")[0];
  expect(section).toContain("« Router les liens » refait le tracé de tous les liens : ils évitent les boîtes, les images et, si possible, les flèches libres. Ils se répartissent le long des côtés des boîtes et se croisent le moins possible.");
  expect(section).toContain("Choisissez d'abord des boîtes ou une image : les boutons deviennent « Router les liens de la sélection » et « Réorganiser les boîtes choisies ». Ils n'agissent que sur elles, sur leurs liens et sur les liens qui passent dessus.");
  expect(section).not.toContain("ne se croisent plus");
});

test("REQ217_AC18_les_chapitres_shells_et_claude_opencode_citent_theme_clair_touches_image_et_commandes_hors_du_PATH", () => {
  const sh = lire(chapitre("Les shells"));
  expect(sh).toContain("« Thème clair des shells »");
  expect(sh).toMatch(/copier dans le presse-papiers[^.]*sans pouvoir le lire/);
  const cl = lire(chapitre("Claude Code et opencode"));
  for (const mot of ["« Thème clair de Claude »", "Maj+Entrée", "Ctrl+Retour arrière", "Ctrl+V", "« Les serveurs MCP »"]) expect(cl, mot).toContain(mot);
  expect(cl).toMatch(/`claude`[^.]*`opencode`[^.]*hors du `PATH`/);
  expect(cl).not.toContain("trouvée dans le `PATH`");
  expect(cl).toMatch(/Ctrl\+V[^.]*image/);
});

test("REQ217_AC19_le_chapitre_git_decrit_l_historique_la_comparaison_le_report_de_bloc_et_l_image_git_historique", () => {
  const texte = lire(chapitre("Git et les worktrees"));
  const section = texte.split("## Lire l'historique\n")[1];
  expect(section, "section").toBeDefined();
  expect(texte.indexOf("## Branches, pull et push")).toBeLessThan(texte.indexOf("## Lire l'historique"));
  for (const mot of ["« Historique »", "« Comparer avec »", "« Reprendre ce bloc du commit »", "Ctrl+S"]) expect(section, mot).toContain(mot);
  expect(section).toMatch(/branches[^.]*tags/);
  expect(section).toMatch(/info-bulle/);
  const image = images(texte).find((i) => i.chemin === "images/git-historique.png");
  expect(image.alt).toContain("Historique");
  expect(NOMS).toContain("git-historique");
});

test("REQ217_AC20_les_chapitres_agent_agents_et_workflows_citent_les_fonctions_recentes_et_l_image_agents_templates", () => {
  const agent = lire(chapitre("L'agent de Yaide"));
  expect(agent).toMatch(/moitié droite de l'éditeur/);
  const outils = agent.split("## Ce que l'agent sait faire\n")[1].split("\n## ")[0];
  for (const o of ["markdown_export", "whiteboard_read", "whiteboard_write", "whiteboard_layout", "kanban_read", "kanban_write", "spreadsheet_read", "spreadsheet_write", "chart_write", "chart_read", "chart_refresh", "list_agents", "list_agent_templates", "save_agent", "run_workflow", "delete_workflow", "knowledge_list", "knowledge_search", "get_config", "save_provider", "save_profile", "save_mcp_server", "save_interface"]) expect(outils, o).toContain(`\`${o}\``);

  const agents = lire(chapitre("Les agents personnalisés"));
  for (const mot of ["« Créer à partir d'un template… »", "« Templates d'agents »", "« Supprimer »", "`.yaide/agents/<dossier>/skills/`", "## Partir d'un template", "## Les skills d'un agent", "## Supprimer des agents"]) expect(agents, mot).toContain(mot);
  expect(agents.split("## Les skills d'un agent\n")[1]).toMatch(/lui seul|à lui/);
  expect(agents.split("## Les skills d'un agent\n")[1]).toMatch(/écrit lui-même/);
  const image = images(agents).find((i) => i.chemin === "images/agents-templates.png");
  expect(image.alt).toContain("Templates d'agents");
  expect(NOMS).toContain("agents-templates");

  const wf = lire(chapitre("Les workflows"));
  for (const mot of ["« Fichier surveillé »", "## Supprimer un brouillon", "« Supprimer »", "`delete_workflow`"]) expect(wf, mot).toContain(mot);
});

test("REQ217_AC21_le_guide_a_67_images_toutes_dans_la_liste_des_captures_et_l_alt_de_la_barre_d_etat_cite_Logs_et_Processus", () => {
  const fichiersImage = readdirSync("web/guide/images").filter((f) => f.endsWith(".png"));
  expect(fichiersImage).toHaveLength(67);
  expect(NOMS).toHaveLength(67);
  const barre = images(lire("01-demarrer.md")).find((i) => i.chemin === "images/barre-etat.png");
  expect(barre.alt).toContain("« Logs »");
  expect(barre.alt).toContain("« Processus »");
});

test("REQ290_AC10_le_guide_et_le_readme_disent_l_accord_une_fois_par_projet_pourquoi_ce_qui_manque_et_comment_revoir_la_question", () => {
  const guide = lire("07-code.md");
  const section = guide.split("## Les serveurs de langage\n")[1].split("\n## ")[0];
  const paragraphes = section.trim().split(/\n\s*\n/);
  const accord = paragraphes.findIndex((p) => p.startsWith("Un serveur de langage peut exécuter du code du projet."));
  expect(paragraphes[accord]).toBe(
    "Un serveur de langage peut exécuter du code du projet. Yaide vous demande donc votre accord, une fois par projet, à l'ouverture du premier fichier de code. Cliquez sur « Faire confiance » si vous connaissez l'origine du projet. Sinon, cliquez sur « Pas maintenant » : vous pouvez lire, modifier et enregistrer vos fichiers, mais sans erreurs soulignées, ni complétion, ni « Aller à la définition ». Les outils `lsp_*` des agents ne marchent pas non plus. Pour revoir la question, rechargez la page.",
  );
  expect(paragraphes[accord + 1]).toMatch(/^Si le serveur n'est pas installé/);
  const readme = readFileSync("README.md", "utf8");
  const partie = readme.split("## Serveurs de langage et confiance\n")[1].split("\n## ")[0];
  for (const mot of ["une fois par projet", "peut exécuter du code du projet", "sans erreurs soulignées, ni complétion", "rechargez-la", "`accords.json`", "`git pull`"]) expect(partie, mot).toContain(mot);
  expect(readme.indexOf("## Workflows et déclencheurs venus du projet")).toBeLessThan(readme.indexOf("## Serveurs de langage et confiance"));
});

test("REQ291_AC16_AC27_le_guide_et_le_readme_disent_quels_outils_demandent_pourquoi_ou_regler_et_l_attente_d_un_agent_declenche", () => {
  const agent = lire("13-agent.md");
  expect(agent).not.toContain("sans vous demander de confirmation");
  expect(agent).toContain("Il les lance sans vous demander, sauf `bash`, `save_mcp_server`, `save_provider` et, pour un site inconnu, `webfetch` : voir « Autoriser une commande ».");
  const titres = agent.split("\n").filter((l) => l.startsWith("## "));
  expect(titres.indexOf("## Autoriser une commande")).toBe(titres.indexOf("## Ce que l'agent sait faire") + 1);
  const section = agent.split("## Autoriser une commande\n")[1].split("\n## ")[0];
  expect(section.trim().split(/\n\s*\n/)).toEqual([
    "Une page web ou un fichier peut contenir des consignes cachées, que l'agent risque de suivre. Avant de lancer une commande (`bash`), de changer un serveur MCP (`save_mcp_server`) ou l'adresse d'un provider (`save_provider`), ou de lire une page d'un site inconnu (`webfetch`), il attend donc votre accord. La demande s'affiche au-dessus du champ, avec la commande ou l'adresse entière, et l'onglet porte un « ! ».",
    "Un site est connu si vous avez écrit une de ses adresses dans la conversation, avec `http://` ou `https://`, ou si une recherche de l'agent l'a trouvé. `docs.exemple.org` et `api.exemple.org` sont deux sites différents.",
    "Lisez la demande, puis cliquez sur « Autoriser » ou sur « Refuser ». Pour un provider, vérifiez l'adresse : votre clé d'API y sera envoyée. Pour une page web, vérifiez le nom du site et toute l'adresse : un secret du projet peut y être caché. Même avec votre accord, `webfetch` ne lit pas une adresse de votre machine ou d'un réseau privé. Votre réponse vaut pour cette demande seulement. Après un refus, l'agent continue sans elle.",
    "Un agent lancé par un déclencheur ou par un workflow attend aussi votre réponse, sans limite de temps. Un message en bas à droite vous prévient : ouvrez sa conversation par « Conversations ».",
    "Pour changer cette règle, voir le chapitre « Configuration et environnements ». Les autres outils, dont `write` et `edit`, ne demandent rien.",
  ]);
  const configuration = lire("19-configuration.md");
  const couleurs = configuration.indexOf("La section « Couleurs markdown »");
  const reglage = "La section « Agent » vaut pour tous vos projets. « Demander avant une commande » a trois choix : « Toujours », « Après une lecture du web » (seulement si la conversation a déjà cherché ou lu une page web) et « Jamais ». Avec « Jamais », vos agents travaillent sans surveillance, mais un texte piégé peut leur faire lancer une commande, ou envoyer votre clé d'API ou un secret du projet à une autre adresse.";
  expect(configuration.indexOf(reglage)).toBeGreaterThan(couleurs);
  expect(configuration.indexOf(reglage)).toBeLessThan(configuration.indexOf("## Les environnements"));
  const readme = readFileSync("README.md", "utf8");
  expect(readme).not.toContain("Aucune confirmation.");
  const puce = readme.split("\n").find((l) => l.startsWith("- **Confirmation des commandes.**"));
  const sortant = readme.split("\n").find((l) => l.startsWith("- **Ce qui part vers l'extérieur.**"));
  for (const mot of ["`webfetch`", "que des adresses publiques", "ne suit pas une redirection vers un autre site"]) expect(sortant, mot).toContain(mot);
  for (const mot of ["`webfetch`", "Un site est connu si", "`http://` ou `https://`", "recherche de l'agent", "de votre machine ou d'un réseau privé, même après votre accord", "`bash`", "`save_mcp_server`", "`save_provider`", "consignes cachées", "La clé d'API enregistrée part à l'adresse du provider", "Avec « Jamais », un texte piégé peut lui faire lancer une commande, ou envoyer votre clé d'API ou un secret du projet à une autre adresse.", "« Demander avant une commande »", "« Configuration »", "agent lancé par un déclencheur ou par un workflow attend", "« Arrêter »", "Ne lui confiez que des projets", "`config.json`", "ne déclenche pas la question"])
    expect(puce, mot).toContain(mot);
});

test("REQ293_AC17_le_guide_dit_comment_coller_une_image_apres_le_diagramme_mermaid", () => {
  const wb = lire(chapitre("Les whiteboards"));
  expect(wb).toContain(`## Coller une image

Copiez une image, une capture d'écran ou un fichier image de l'explorateur de Windows, cliquez sur la surface, puis appuyez sur Ctrl+V, ou faites un clic droit et choisissez « Coller ». L'image se place au centre.

Vous pouvez aussi glisser une image (PNG, JPEG, GIF ou WebP) depuis la vue « Fichiers » jusque sur la surface : elle se place là où vous la lâchez. Son fichier ne bouge pas.

Tirez le carré de son coin pour changer sa taille : ses proportions sont gardées. Reliez-la comme une boîte.

Les images sont enregistrées dans le whiteboard, qui ne peut pas dépasser 20 Mo.

`);
  expect(wb).not.toContain("5 Mo");
  expect(wb.indexOf("## Coller un diagramme mermaid")).toBeLessThan(wb.indexOf("## Coller une image"));
  expect(wb.indexOf("## Coller une image")).toBeLessThan(wb.indexOf("## Copier vers Klaxoon"));
});

test("REQ294_AC11_le_guide_dit_comment_glisser_une_image_sur_un_whiteboard", () => {
  const section = (fichier, titre) => lire(fichier).split(`## ${titre}\n`)[1].split("\n## ")[0];
  const coller = section("09-whiteboards.md", "Coller une image");
  expect(coller).toContain("Vous pouvez aussi glisser une image (PNG, JPEG, GIF ou WebP) depuis la vue « Fichiers » jusque sur la surface : elle se place là où vous la lâchez. Son fichier ne bouge pas.");
  expect(coller).toContain("un fichier image de l'explorateur de Windows");
  expect(section("03-fichiers.md", "Déplacer par glisser-déposer").trim().endsWith("Glissée sur un whiteboard ouvert, une image y est ajoutée sans être déplacée : voir le chapitre « Les whiteboards ».")).toBe(true);
});

test("REQ137_AC16_le_chapitre_des_whiteboards_dit_comment_deplacer_un_groupe", () => {
  const texte = lire("09-whiteboards.md");
  const section = (titre) => texte.split(`## ${titre}\n`)[1].split("\n## ")[0];
  expect(section("Poser et déplacer des boîtes")).toContain("Glissez ensuite le groupe depuis n'importe quel point, même entre deux boîtes.");
  expect(section("Poser et déplacer des boîtes")).toContain("- Glissez une boîte pour la déplacer, ou utilisez les flèches du clavier (10 px à la fois).\n- Pour déplacer plusieurs boîtes ensemble, cliquez sur « Sélection » et tracez un rectangle autour d'elles, ou appuyez sur Ctrl+A pour tout choisir.");
  expect(section("Se déplacer, zoomer, annuler")).toContain("Glissez une partie vide, hors d'un groupe choisi, ou utilisez la molette, pour déplacer la vue.");
});

test("REQ295_AC15_le_guide_dit_que_les_whiteboards_et_les_kanbans_s_enregistrent_tout_seuls", () => {
  const phrase = "Chaque changement s'enregistre tout seul dans le fichier : pas besoin de Ctrl+S.";
  const whiteboards = lire(chapitre("Les whiteboards"));
  const kanbans = lire(chapitre("Les kanbans"));
  expect(whiteboards).toContain(phrase);
  expect(kanbans).toContain(phrase);
  expect(lire(chapitre("L'éditeur et ses onglets"))).toContain("Un whiteboard ou un kanban s'enregistre tout seul à chaque changement.");
  expect(whiteboards).not.toContain("Ctrl+S enregistre le fichier.");
  expect(kanbans).not.toContain("jusqu'à Ctrl+S");
});

/** Le texte de la section `## titre` d'un chapitre, jusqu'à la section suivante. */
const sectionDe = (fichier, titre) => lire(fichier).split(`\n## ${titre}\n`)[1].split("\n## ")[0];

test("REQ217_AC22_le_chapitre_des_shells_a_une_section_Voir_les_processus", () => {
  const titres = lire("11-shells.md").split("\n").filter((l) => l.startsWith("## "));
  expect(titres.indexOf("## Voir les processus")).toBe(titres.indexOf("## Les shells restent là") + 1);
  const section = sectionDe("11-shells.md", "Voir les processus");
  expect(section).toMatch(/bouton « Processus » de la barre d'état ouvre un onglet/);
  expect(section).toMatch(/liste les programmes lancés par Yaide/);
  for (const colonne of ["« PID »", "« Commande »", "« Mémoire »", "« CPU »"]) expect(section, colonne).toContain(colonne);
  expect(section).toMatch(/« Arrêter le processus » arrête la ligne choisie, sans confirmation/);
  expect(section).toMatch(/info-bulle du bouton[^.]*CPU et la mémoire de Yaide lui-même/);
  const image = images(section).find((i) => i.chemin === "images/processus.png");
  expect(image.alt).toContain("« Processus »");
  expect(image.alt).toContain("`sleep 300`");
  expect(NOMS).toContain("processus");
});

test("REQ217_AC23_le_chapitre_de_l_ecran_cite_Problemes_la_touche_P_les_Logs_et_les_Processus", () => {
  const rail = sectionDe("02-ecran.md", "Le rail et le panneau");
  expect(rail).toMatch(/Le rail à gauche choisit[^.]*« Problèmes »/);
  expect(rail).toMatch(/les touches F, R, G et P choisissent[^.]*« Problèmes »/);
  const barre = sectionDe("02-ecran.md", "Lire la barre d'état");
  for (const mot of ["« Logs »", "« Processus »"]) expect(barre, mot).toContain(mot);
});

test("REQ217_AC24_un_clic_ouvre_un_fichier_et_le_chapitre_de_l_editeur_dit_ses_commandes_20_Mo_et_mmd", () => {
  for (const { f, texte } of tousLesChapitres()) expect(texte, f).not.toMatch(/double-cli(quez|quant) (sur (un|son) fichier|dessus)/i);
  const fichiersChapitre = sectionDe("03-fichiers.md", "Ouvrir le panneau");
  expect(fichiersChapitre).toContain("Cliquez sur un fichier pour l'ouvrir dans l'éditeur");
  expect(fichiersChapitre).toMatch(/Entrée[^.]*curseur dans l'éditeur/);
  const ouvrir = sectionDe("04-editeur.md", "Ouvrir un fichier");
  expect(ouvrir).toMatch(/Cliquez sur un fichier de l'arborescence/);
  expect(ouvrir).toMatch(/Entrée[^.]*curseur dans l'éditeur/);
  expect(ouvrir).toMatch(/plus de 5 Mo[^.]*whiteboard[^.]*jusqu'à 20 Mo/);
  expect(ouvrir).toMatch(/`\.mmd`[^.]*diagramme[^.]*« Aperçu »/);
  const exporter = sectionDe("04-editeur.md", "Formater et exporter");
  expect(exporter).toContain("Trois concernent le fichier actif");
  expect(exporter.split("\n").filter((l) => l.startsWith("- « "))).toHaveLength(3);
});

test("REQ217_AC25_les_chapitres_disent_les_options_d_image_la_copie_repetee_Point_Barre_et_la_copie_d_objets", () => {
  const images5 = sectionDe("05-markdown.md", "Les images et les whiteboards");
  expect(images5).toContain("`![[logo.png:w=320px;align=center]]`");
  expect(images5).toMatch(/taille et la place d'une image, d'un whiteboard ou d'un kanban/);
  for (const mot of ["`w`", "`h`", "`align`", "`left`", "`center`", "`right`"]) expect(images5, mot).toContain(mot);
  expect(images5).toMatch(/largeur[^.]*en %/);
  expect(images5).toMatch(/classeur[^.]*`:`[^.]*feuille/);
  const cellules = lire("08-tableur.md").split("\n### Copier et coller des cellules\n")[1].split("\n### ")[0];
  expect(cellules).toMatch(/plage plus grande[^.]*s'y répète[^.]*formules s'ajustent/);
  expect(sectionDe("09-whiteboards.md", "Les symboles")).toMatch(/« Point »[^.]*« Barre »/);
  expect(sectionDe("09-whiteboards.md", "Poser et déplacer des boîtes")).toMatch(/Ctrl\+C[^.]*copier les objets choisis[^.]*Ctrl\+V[^.]*coller/);
});

test("REQ217_AC26_les_chapitres_configuration_et_connaissance_disent_six_commandes_la_case_MCP_et_la_base", () => {
  const dialogue = sectionDe("19-configuration.md", "Le dialogue « Configuration »");
  expect(dialogue).toMatch(/Six commandes de Yaide sont proposées :[^.]*« Raccourcis clavier »/);
  const interfaceSection = dialogue.split("La section « Couleurs markdown »")[0];
  expect(interfaceSection).toContain("Elle règle quatre choses");
  expect(interfaceSection).toMatch(/« Brancher Claude et opencode lancés par Yaide »[^.]*outils de Yaide/);
  const base = sectionDe("16-connaissance.md", "Utiliser la base avec l'agent");
  expect(base).not.toContain("n'utilisent pas la base");
  expect(base).toMatch(/Claude Code et opencode[^.]*consultent la base[^.]*branchés sur le serveur MCP de Yaide/);
  expect(base).toContain("« Les serveurs MCP »");
});

test("REQ296_AC9_le_chapitre_des_kanbans_dit_que_Ctrl_Z_annule_et_que_Ctrl_Y_retablit", () => {
  const texte = lire(chapitre("Les kanbans"));
  const titres = texte.split("\n").filter((l) => l.startsWith("## "));
  expect(titres.indexOf("## Annuler un changement")).toBe(titres.indexOf("## Gérer les cartes") + 1);
  expect(sectionDe(chapitre("Les kanbans"), "Annuler un changement").trim()).toBe(
    "Cliquez sur le tableau, puis appuyez sur Ctrl+Z : le dernier changement est annulé, même la suppression d'une carte ou d'une colonne. Ctrl+Y le rétablit.\n\n" +
      "Yaide garde les 100 derniers changements, dans les deux modes. Il les oublie quand vous fermez l'onglet, quand vous rechargez la page ou quand le tableau est repris du disque.",
  );
  expect(texte).not.toContain("Elle ne revient pas");
  expect(texte).not.toContain("Ctrl+Z n'agit pas");
});

test("REQ297_AC6_demarrer_et_se_connecter_dit_qu_une_page_restee_ouverte_se_recharge_seule", () => {
  expect(lire("01-demarrer.md")).toContain("Une page restée ouverte se recharge alors toute seule, une fois votre saisie finie.");
});
