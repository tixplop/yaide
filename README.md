# Yaide

Yaide est l'IDE de l'ère des agents : specs, agents, workflows et code réunis dans un même espace de travail. Un seul binaire Rust, lancé sur votre projet sous Linux ou WSL, et tout s'ouvre dans votre navigateur.

## Pourquoi Yaide ?

Yaide, pour « Y Another IDE ». Le code compte moins que ce qui le produit : les specs, les agents et les flows. Yaide les met au même niveau que le code.

- **Écrire** : un éditeur avec intelligence de code, du markdown, des tableurs CSV, des whiteboards et des kanbans.
- **Exécuter** : des shells persistants, git et worktrees.
- **Déléguer** : des agents multi-provider et personnalisés (Claude Code et opencode), une base de connaissance, MCP et des workflows.

Léger et robuste : un binaire statique, sans extensions à installer. Les shells survivent aux coupures. Rien n'est envoyé ailleurs, sauf au provider LLM choisi et pour la vérification de version.

## Installer ou mettre à jour

Sous Linux x86_64, WSL2 compris, sans sudo :

```
curl -fsSL https://raw.githubusercontent.com/tixplop/yaide/master/install.sh | sh
```

La même commande installe la dernière release, ou met à jour une installation existante ; elle ne fait rien si la version est déjà la bonne. Le binaire est placé dans `~/.local/bin/yaide`, après vérification de son empreinte SHA-256. Pour une version précise, ajoutez-la : `… | sh -s -- v0.3.0`. Pour un autre dossier, définissez `YAIDE_BIN_DIR`. Une instance déjà lancée garde l'ancienne version jusqu'à son redémarrage.

Pour une installation existante, `yaide update` fait la même chose : il installe la dernière release et remplace le binaire lancé, dans son propre dossier. Il faut `curl` ou `wget`, `tar` et `sha256sum`. Il ne prend aucun argument.

La barre d'état affiche, tout à droite, la version lancée (« v0.9.1 »). Le serveur cherche la dernière release de Yaide au lancement, puis toutes les 10 minutes ; c'est la seule demande que Yaide fait à GitHub, et elle part du serveur, jamais du navigateur. Si une version plus récente existe, la barre d'état l'annonce, avec un bouton « Mettre à jour » : il fait ce que fait `yaide update`, sans redémarrer Yaide, donc sans couper les shells ni les sessions en cours. Relancez Yaide ensuite pour utiliser la nouvelle version.

À gauche de la version, la barre d'état dit « Connecté » ou « Déconnecté » selon que le serveur répond : elle suit la même détection que le bandeau « Connexion perdue », sans requête de plus.

## Guide utilisateur

Le bouton « Guide utilisateur » (un « ? » dans un cercle), en tête des boutons de droite de la barre de titre, ouvre le guide : un chapitre par fonction, en français. Il est dans le binaire (`web/dist/guide.js`, lu au premier clic). Les chapitres sont des fichiers markdown dans `web/guide/` ; leurs images sont des captures de la vraie interface, refaites par `npm run captures-guide` (ou `npm run captures-guide demarrer ecran` pour des chapitres précis), qui lance Yaide sur un projet d'exemple sous `.test-data/`.

## Compiler

Il faut Rust, Node.js, npm et gcc.

```
rustup target add x86_64-unknown-linux-musl
npm install
npm run build
cargo build --release --target x86_64-unknown-linux-musl
```

`npm run build` produit l'interface dans `web/dist/` ; le binaire l'embarque. Le binaire obtenu, `target/x86_64-unknown-linux-musl/release/yaide`, est statique et se suffit à lui-même : aucun fichier à côté.

## Installer un binaire compilé

Copiez le binaire dans un dossier de votre `PATH` :

```
install -m 755 target/x86_64-unknown-linux-musl/release/yaide ~/.local/bin/yaide
```

## Définir le mot de passe

```
yaide passwd
```

Le mot de passe est demandé deux fois, sans s'afficher. Un mot de passe vide, ou deux saisies différentes, sont refusés et l'ancien mot de passe reste en place. Sans terminal, il est lu une fois sur l'entrée standard :

```
printf '%s\n' "mon mot de passe" | yaide passwd
```

Seul un haché est écrit, dans `$XDG_CONFIG_HOME/yaide/` (sinon `~/.config/yaide/`), lisible par vous seul. Un nouveau `yaide passwd` s'applique tout de suite aux instances déjà lancées.

## Lancer

```
yaide <dossier> [--port <n>]
```

Le dossier est obligatoire. Le port par défaut est 8443 ; Yaide reprend pour chaque dossier le dernier port utilisé, sauf si vous donnez `--port`. Ouvrez ensuite `https://localhost:8443` sur cette machine, ou `https://<adresse de la machine>:8443` depuis une autre. N'ouvrez pas `https://0.0.0.0:8443` : les navigateurs peuvent refuser cette adresse. Pour servir un dossier nommé `update`, écrivez `yaide ./update`. Plusieurs instances peuvent tourner en même temps, chacune sur son port et son dossier.

`yaide --help` affiche l'aide, `yaide <action> --help` celle de `passwd` ou `update` ; `yaide ./--help` pour servir un dossier de ce nom.

Aucun shell n'est lancé au démarrage : « Nouveau shell » en ouvre un, et porte le nombre de shells ouverts.

Pour diviser l'éditeur, glissez un onglet sur le côté d'un groupe (gauche, droite, haut ou bas) : il s'ouvre dans un nouveau groupe. Déposé au centre ou sur la barre d'onglets d'un autre groupe, il s'y ajoute. Échap annule le glissé. La poignée entre deux groupes change leur taille : glissez-la, ou utilisez les flèches une fois le focus dessus. Le partage est gardé au rechargement.

Messages d'erreur courants : sans mot de passe défini, lancez `yaide passwd` ; si le port est occupé, Yaide prend le suivant libre parmi les 10 suivants et l'affiche ; si tous le sont, choisissez-en un autre avec `--port` ; le dossier doit exister.

## Avertissement du certificat

Yaide sert en HTTPS avec un certificat auto-signé, créé au premier lancement dans le dossier de configuration (`certificat.pem` et `cle.pem`) puis réutilisé, valable 10 ans. Aucune autorité ne le garantit, donc le navigateur affiche un avertissement la première fois : choisissez de continuer vers le site (« Avancé », puis « Continuer »). Le navigateur peut le redemander si vous supprimez le certificat.

## Réseau public : risque accepté

Yaide écoute sur toutes les adresses de la machine. Le mot de passe est la seule protection, et le certificat auto-signé ne prouve pas l'identité du serveur. Quiconque atteint le port peut tenter de deviner le mot de passe, et quiconque se connecte donne accès à un shell et aux fichiers du dossier avec vos droits. Sur un réseau public, ce risque est accepté : choisissez un mot de passe long et unique, limitez l'accès avec un pare-feu ou un VPN si vous le pouvez, et ne lancez pas Yaide en administrateur.

En plus du port de Yaide, un serveur MCP écoute sur `127.0.0.1`, à l'adresse de la ligne « Serveur MCP : … » affichée au lancement. Il demande un jeton, celui du fichier `mcp-jeton` du dossier de configuration, que vous seul pouvez lire : tout programme lancé sous votre compte peut lire ce fichier, et donc lancer des commandes en votre nom. Pour changer le jeton, supprimez le fichier `mcp-jeton`, relancez Yaide, puis refaites le réglage de Claude Code et d'opencode.

## Workflows et déclencheurs venus du projet

Un workflow publié ou les déclencheurs d'un agent qui viennent du projet (un `git pull`, un dossier copié) ne se lancent qu'après « Publier » (workflow) ou « Enregistrer » (fiche de l'agent) sur cette machine. Tant que vous ne l'avez pas fait, un workflow est « À publier de nouveau » et les déclencheurs de l'agent sont « en attente » : rien ne se lance. Un changement de leur contenu hors de Yaide redemande l'accord. L'accord est gardé dans `accords.json`, dans le dossier de configuration (pas dans `.yaide/`), pour ce dossier de projet. Au premier lancement de cette version, les workflows publiés et les agents à déclencheurs des projets déjà ouverts sur cette machine sont acceptés une seule fois.

Limite connue : un script du projet lancé par un workflow accepté, ou les consignes d'un agent (`AGENTS.md`, `PERSONA.md`), peuvent changer sans nouvelle demande.

## Serveurs de langage et confiance

Un serveur de langage (rust-analyzer, typescript-language-server, clangd, jdtls, pyright, gopls) peut exécuter du code du projet : scripts de construction, macros, extensions. Yaide vous demande donc votre accord, une fois par projet, à l'ouverture du premier fichier de code. Sans cet accord, rien n'est lancé, cherché ni installé : vous pouvez lire, modifier et enregistrer vos fichiers, mais sans erreurs soulignées, ni complétion, ni « Aller à la définition », et les outils `lsp_*` des agents rendent une erreur.

L'accord vaut pour le dossier donné au lancement, tous ses langages et ses worktrees, et reste valable après un redémarrage. Il est gardé dans `accords.json`, dans le dossier de configuration, jamais dans le projet. Il est indépendant de celui des workflows et des déclencheurs. Après « Pas maintenant », la question ne revient qu'au prochain chargement de la page : rechargez-la pour la revoir.

Limite connue : après l'accord, un `git pull` ou la branche d'un worktree peut apporter un script piégé, exécuté sans nouvelle question. Un programme qui tourne déjà sous votre compte, l'outil `bash` d'un agent compris, peut écrire `accords.json`.

## Agent

Chaque conversation avec l'agent s'ouvre dans un onglet de l'éditeur, à côté de vos fichiers (« Agent 1 », « Agent 2 »…). Le bouton « Agent » du rail droit (ou la touche A quand le focus est sur l'un des rails) ouvre une nouvelle conversation dans un nouvel onglet, à chaque clic. Plusieurs conversations tournent en même temps, une par onglet. Fermer un onglet n'arrête pas son tour : la conversation reste dans « Conversations », en haut de l'onglet, d'où vous pouvez la rouvrir. La colonne à droite de l'éditeur ne montre que la vue « Agents » ; « Replier l'agent », en haut de la colonne, la referme.

- **Réglages.** Ctrl+P puis `>` ouvre les commandes : « Providers LLM » (adresse et clé d'API de OpenAI, Anthropic, Google, OpenRouter, LiteLLM, Ollama) et « Profils de modèle » (provider, modèle, effort, température, sortie max., fenêtre de contexte). Une conversation utilise un profil ; le profil par défaut sert aux nouvelles conversations. Quand l'onglet actif est un fichier JSON (`.json`) ou XML (`.xml`, `.svg`), « Formater le document » s'ajoute en dernier : elle remet le texte en forme (indentation de 2 espaces), un Ctrl+Z la défait d'un coup. Si le texte n'est pas valide, un message le dit et rien ne change. Rien n'est enregistré sans Ctrl+S.
- **Dossier `.yaide/`.** Il est créé dans le projet. Il garde `conversations/` et le reste du projet. Pensez à l'ajouter à `.gitignore` si vous ne voulez pas le versionner.
- **Adresses, clés et profils.** Ils sont dans `~/.config/yaide/` (`config.json` pour les adresses et les profils, `secrets` pour les clés d'API chiffrées ; le dossier suit `XDG_CONFIG_HOME`), communs à tous les projets. Yaide ne lit jamais `config.json` ni `secrets` dans le `.yaide/` d'un projet : saisissez de nouveau vos réglages, ou copiez vous-même les deux fichiers.
- **Clé de chiffrement.** Les clés d'API sont chiffrées (AES-256-GCM) avec la clé `~/.config/yaide/cle-secrets`, créée au premier besoin (le dossier suit `XDG_CONFIG_HOME` s'il est défini). Si vous la perdez, les clés enregistrées deviennent illisibles : saisissez-les de nouveau.
- **`AGENTS.md`.** S'il existe à la racine du projet, son contenu est ajouté aux instructions de l'agent à chaque requête.
- **Trente outils.** `read`, `write`, `edit`, `whiteboard_read` et `whiteboard_write` (lisent et écrivent un whiteboard `.jdiag` : la description de l'outil donne le format au modèle, et seul un whiteboard lisible s'écrit ; `whiteboard_write` écrit aussi un modèle court du diagramme, que `whiteboard_read` sait rendre seul (`model_only`) ; `whiteboard_write` ajoute à son résultat des avertissements estimés sur la mise en page : boîtes ou liens qui se chevauchent, textes qui dépassent), `bash`, `glob` (fichiers du projet, sans ceux que git ignore), `grep` (recherche de texte), `kanban_read` et `kanban_write`, `websearch` et `webfetch` (web), `lsp_definition`, `lsp_implementation`, `lsp_references`, `lsp_hover`, `lsp_symbols`, `lsp_diagnostics`, `lsp_rename`, `lsp_code_actions` (liste les actions et correctifs d'une place, `apply` en applique une par son numéro) et `lsp_format` (par le serveur de langage du fichier ; les consignes de l'agent lui disent de préférer `grep` et `lsp_*` à `bash` pour le code), plus `list_agents` et `save_agent`, qui créent et modifient les agents du projet (nom, avatar, couleur, profil, `PERSONA.md`, `AGENTS.md`), et `get_config`, `save_provider`, `save_profile`, `save_mcp_server` et `save_interface`, qui lisent et modifient les adresses des providers, les profils, les serveurs MCP et les préférences d'interface (les clés d'API se saisissent dans « Providers LLM »). `subagent` lance un sous-agent temporaire : il part d'un contexte vide, travaille seul sur la consigne avec les mêmes outils et le même profil, et rend sa réponse finale ; ses étapes sont gardées avec l'appel, jamais envoyées au modèle ; déplier l'appel dans la conversation montre son déroulement, en direct pendant son travail.
- **Confirmation des commandes.** Une page web ou un fichier du projet peut contenir des consignes cachées que l'agent risque de suivre : avant de lancer une commande (`bash`), de changer un serveur MCP (`save_mcp_server`) ou l'adresse d'un provider (`save_provider`), ou de lire une page d'un site inconnu (`webfetch`), il attend donc votre accord (« Autoriser » ou « Refuser », pour cet appel seulement). La clé d'API enregistrée part à l'adresse du provider : vérifiez l'adresse avant d'autoriser. Un site est connu si vous avez écrit une de ses adresses dans la conversation, avec `http://` ou `https://`, ou si une recherche de l'agent l'a trouvé. `webfetch` ne lit pas une adresse de votre machine ou d'un réseau privé, même après votre accord. Avec « Jamais », un texte piégé peut lui faire lancer une commande, ou envoyer votre clé d'API ou un secret du projet à une autre adresse. Le réglage « Demander avant une commande », dans la section « Agent » de « Configuration », a trois choix : « Toujours » (par défaut), « Après une lecture du web » et « Jamais ». Il vaut pour tous les projets et se garde dans le `config.json` de l'utilisateur, jamais dans le projet. Un agent lancé par un déclencheur ou par un workflow attend aussi, sans limite de temps, et un message vous prévient. Les autres outils ne demandent rien : l'agent écrit des fichiers avec vos droits, dans le dossier du projet. Limite connue : avec « Après une lecture du web », une consigne cachée dans un fichier du projet, dans la sortie d'une commande ou rendue par un serveur MCP ne déclenche pas la question. Le bouton « Arrêter » interrompt le tour en cours. Ne lui confiez que des projets dont vous acceptez qu'ils soient modifiés ; un fichier qu'il écrit et que vous n'avez pas modifié se recharge dans l'éditeur.
- **Ce qui part vers l'extérieur.** Rien tant que vous n'envoyez pas de message. Ensuite : vos messages, les instructions, le contenu des fichiers lus et les sorties des commandes vont au provider du profil choisi (à l'adresse réglée dans « Providers LLM », donc sur votre machine pour Ollama) ; `websearch` interroge la page HTML de DuckDuckGo ; `webfetch` télécharge les pages que l'agent demande : il ne lit que des adresses publiques et ne suit pas une redirection vers un autre site.
- **Agents personnalisés.** Le bouton « Agents », sous « Agent » sur le rail droit, ouvre la colonne avec la liste des agents du projet : « Nouvel agent » en crée un (nom, avatar, couleur, profil), « Modifier » règle un agent existant. Chaque agent est un dossier `.yaide/agents/<nom>/` avec trois fichiers : `agent.json` (nom, avatar, couleur, profil), `AGENTS.md` et `PERSONA.md`. Depuis la fiche d'un agent, `PERSONA.md` (son rôle) et `AGENTS.md` (ses consignes) s'ouvrent dans l'éditeur ; leur contenu est lu au premier message d'une conversation, et une modification ne change pas les conversations déjà commencées.
- **Conversation à plusieurs agents.** Cochez un ou plusieurs agents, puis « Démarrer une conversation » : à chaque message, les agents répondent chacun à son tour, dans l'ordre de la liste, chacun avec son profil et dans un groupe à sa couleur. « Arrêter » interrompt l'agent en cours, et les suivants ne répondent pas.
- **Supprimer un agent.** Supprimez son dossier `.yaide/agents/<nom>/` (depuis l'arborescence, par exemple). Un `agent.json` illisible est signalé au-dessus de la liste, sans empêcher les autres agents.
- **Raisonnement.** Quand le provider le rend, il s'affiche replié sous « Raisonnement ». Un message dit où en est la requête au provider (« L'agent attend Anthropic… », « raisonne… », « répond… »), et le raisonnement arrive replié : un clic ou Entrée le déplie à tout moment, même pendant son arrivée. Avec Anthropic, Yaide le demande sauf si le profil a une température. Claude 4.5 et les versions avant refusent ce réglage : donnez-leur une température.
- **Serveurs MCP.** Le fichier `$XDG_CONFIG_HOME/yaide/mcp.json` (sinon `~/.config/yaide/mcp.json`), commun à tous vos projets, déclare des serveurs MCP dont les outils s'ajoutent à ceux de l'agent. Yaide ne lit jamais un `.yaide/mcp.json` dans un projet : ajoutez vos serveurs par le dialogue « Serveurs MCP », ou copiez vous-même le fichier. Seul le transport stdio est pris en charge : Yaide lance la commande dans le dossier du projet. Pour un serveur HTTP, passez par `npx mcp-remote <url>`. Exemple :

  ```json
  {
    "mcpServers": {
      "docs": {
        "command": "npx",
        "args": ["-y", "mon-serveur-docs"],
        "env": { "DOCS_TOKEN": "mon-jeton" }
      }
    }
  }
  ```

  Un outil s'appelle `mcp__<serveur>__<outil>` pour le modèle ; la conversation affiche « serveur › outil ». Un serveur qui ne démarre pas est signalé au début du tour, sans empêcher les autres. Les jetons de `env` sont en clair dans ce fichier, créé aux droits 600 (lecture et écriture pour vous seul). Le bouton « Serveurs MCP », au pied du rail droit, ouvre un dialogue qui liste, ajoute, modifie et supprime ces serveurs en écrivant ce fichier ; les variables y sont affichées en clair. Claude Code et opencode gardent leur propre configuration.

## Session Claude

Si la commande `claude` (Claude Code) est dans le `PATH` du serveur au moment où vous chargez la page, un bouton « Claude » apparaît dans le rail droit, sous « Agents ».

- Chaque clic sur « Claude » ouvre une nouvelle session dans un onglet de l'éditeur (« Claude 1 », « Claude 2 »…), dans le dossier du projet.
- Yaide lance `claude` sans argument : Claude Code suit le mode de permissions de vos réglages (par exemple l'auto-mode). Une session marche aussi quand Yaide est lancé depuis Claude Code.
- La session s'arrête quand vous fermez son onglet, et toutes les sessions s'arrêtent avec Yaide, avec ce que Claude Code a lancé, y compris quand vous fermez votre terminal (SIGHUP). Un `kill -9` ne peut pas être intercepté : il n'arrête rien. Lancé avec `nohup yaide`, Yaide continue après la fermeture du terminal.
- Dans un onglet Claude, les raccourcis de Yaide (Ctrl+P, Ctrl+S) vont à Claude Code. Ctrl+Maj+F ramène le focus sur le rail.

## Session opencode

Si la commande `opencode` (version 2) est dans le `PATH` du serveur au moment où vous chargez la page, un bouton « opencode » apparaît dans le rail droit, sous « Claude ». Avec une autre version, ou sans `opencode`, le bouton n'existe pas.

- Au premier clic, Yaide lance `opencode serve` dans le dossier du projet, sur 127.0.0.1, avec un mot de passe tiré au hasard. Il l'arrête avec lui, avec ce qu'il a lancé, y compris quand vous fermez votre terminal ; pas avec `kill -9`. `nohup yaide` continue après la fermeture du terminal.
- Chaque clic ouvre une nouvelle conversation dans un onglet de l'éditeur (« opencode 1 », « opencode 2 »…) : une conversation par onglet. Les réponses s'écrivent au fil de leur arrivée.
- « Sessions opencode », sous « opencode », liste les anciennes sessions du projet, la plus récente d'abord, avec la date de leur dernière activité. Choisir une ligne la rouvre dans un onglet, avec son historique, et la suite du message continue cette session ; si elle est déjà ouverte, son onglet devient actif. Yaide lance le serveur opencode au besoin.
- Dans « Message à opencode », trois déclencheurs ouvrent une liste au-dessus du champ : `/` en tout premier caractère pour les commandes d'opencode, `@` pour joindre un fichier ou un dossier du projet, `$` pour activer un skill. Haut et Bas changent la ligne courante, Entrée ou Tab la choisissent, Échap ferme la liste. Un message qui commence par une commande choisie lance cette commande ; les fichiers et les skills choisis sont joints au message.
- Quand opencode lance un sous-agent, sa ligne apparaît dans la conversation ; « Ouvrir » affiche sa conversation dans son propre onglet.
- Les réponses s'affichent mises en forme : tableaux, citations, listes, code coloré. `> [!NOTE]` donne un encadré, `- [ ]` et `- [x]` une case en lecture seule, une adresse `http://` ou `https://` un lien. Un lien s'ouvre dans un nouvel onglet du navigateur. La vue Agent affiche ses réponses de la même façon.
- Un fichier cité dans une réponse (lien, chemin avec `/` et une extension, numéro de ligne comme `src/main.rs:42`) s'ouvre dans l'éditeur, à cette ligne, s'il est dans le projet ou dans un de ses worktrees. Sinon, un message dit pourquoi et rien ne s'ouvre.
- Les autorisations et les questions d'opencode s'affichent au-dessus du champ de saisie, et l'onglet porte la marque `!` tant qu'une demande attend. Une demande d'un sous-agent nomme le sous-agent et est visible dans son onglet et dans celui de la conversation qui l'a lancé.
- Le modèle et l'effort se choisissent dans l'onglet, avec les listes « Modèle » et « Effort » sous le champ du message. Le choix vaut pour cette session et opencode le garde : il revient après un rechargement. Une nouvelle session reprend le dernier modèle et le dernier effort choisis dans le projet, gardés dans `.yaide/opencode.json` ; sans choix, elle part du modèle par défaut d'opencode.
- Le compteur à droite des listes donne les tokens occupés par la dernière réponse du modèle, la fenêtre de contexte du modèle choisi et le pourcentage (par exemple « 15 k / 200 k · 8 % ») ; il n'existe pas quand la fenêtre du modèle est inconnue.
- opencode garde la session : fermer l'onglet ne l'arrête pas, et un tour en cours continue. `opencode -s <id>` la reprend dans le terminal.
- Après une mise à jour d'opencode, `node e2e/capturer-opencode.js` relève de nouveau le contrat de son API (dans `web/src/opencode-captures/`).
- **Raisonnement.** Quand le modèle rend son raisonnement, il s'affiche replié sous « Raisonnement » ; un clic ou Entrée le déplie.

## Environnements

Un environnement est un nom et des variables (`NOM=valeur`), pour tous vos projets, gardés dans `environnements.json` du dossier de configuration. Ouvrez Ctrl+P, tapez `>`, choisissez « Environnements », puis créez-les.

- Clic droit sur « Nouveau shell », « Claude » ou « opencode » (ou la touche Menu, ou Maj+F10, quand le bouton a le focus) : le menu liste vos environnements par ordre alphabétique. En choisir un lance le shell ou la session comme un clic simple, avec ses variables en plus de celles de Yaide.
- Un clic simple lance toujours sans environnement. Modifier un environnement ne change pas les shells déjà ouverts.

## Base de connaissance

Yaide peut indexer les fichiers de votre projet pour les interroger par le sens, sans chercher un mot exact.

- **Configurer** : « Base de connaissance » au pied du rail droit, section « Configuration ». Choisissez un provider (OpenAI, Google, OpenRouter, LiteLLM ou Ollama) et un modèle d'embedding, par exemple `nomic-embed-text`. L'adresse et la clé sont celles de Providers LLM.
- **Ajouter** : clic droit sur un fichier ou un dossier de l'arborescence, puis « Ajouter à la base de connaissance… ». Plusieurs lignes sélectionnées s'ajoutent d'un coup. Les fichiers binaires ou trop gros sont ignorés. Pour une nouvelle collection, choisissez son découpage : « Taille fixe » (lignes entières, avec un recouvrement de 0 à 10 lignes), « Paragraphes » ou « Sections Markdown » (une section par titre dans les fichiers `.md`), et la taille maximale d'un passage, de 200 à 8 000 caractères. Le découpage est définitif : pour en changer, supprimez la collection et ajoutez de nouveau ses fichiers.
- **Mettre à jour** : clic droit, puis « Mettre à jour dans la base de connaissance » (désactivée si aucun fichier visé n'est dans la base). Les passages des fichiers visés repartent au provider.
- **Marque** : un fichier de la base porte l'icône `book-open` dans l'arborescence ; une marque rouge (`book-alert`) dit que sa dernière mise à jour automatique a échoué.
- **Mise à jour automatique** : toutes les 3 s, un fichier modifié est relu et mis à jour ; un fichier supprimé ou renommé sort de la base ; un fichier nouveau d'un dossier ajouté entre de lui-même dans la collection.
- **Pointeurs** : la base garde pour chaque passage le chemin et les lignes, et relit le texte dans le fichier. Une collection écrite par une version précédente est illisible : supprimez-la, puis ajoutez de nouveau ses fichiers.
- **Collections** : chaque ajout va dans une collection, créée par son premier ajout. La section « Collections » les liste, montre leurs fichiers et les supprime. Tant qu'une collection existe, le provider et le modèle ne changent plus.
- **Rechercher** : section « Recherche », une question, une collection ou toutes. Les passages les plus proches s'affichent (10 par collection, sauf réglage) ; un clic sur le chemin ouvre le fichier à la première ligne du passage.
- **Régler la recherche** : « Fichiers de … » d'une collection, groupe « Réglages de recherche » : « Nombre de passages » (de 1 à 50, 10 par défaut) et « Score minimal » (de 0 à 1, vide : aucun seuil). Ils valent pour la section « Recherche » et pour l'agent, se changent à tout moment et ne renvoient rien au provider.
- **Agent** : quand la base a au moins une collection, l'Agent de Yaide reçoit les outils `knowledge_list` et `knowledge_search` (`query`, et `collections` facultatif : une ou plusieurs collections). Écrire `#notes` dans un message, avec complétion, demande à l'agent d'interroger cette collection dans la conversation.

Le texte des fichiers ajoutés et vos questions partent au provider choisi. Avec Ollama, tout reste sur votre machine. La base est écrite dans `.yaide/connaissance/` du projet : ne la poussez pas dans git si vous ne voulez pas la partager.

## Worktrees

Quand le dépôt du projet a au moins deux worktrees (`git worktree list`), les vues Fichiers et Git ont une ligne « Worktree », sous leur titre. Chaque option donne le nom du dossier du worktree puis sa branche : « essai (essai) ».

- Choisir un worktree fait travailler les deux vues sur son dossier : arborescence, ouvrir, créer, renommer, supprimer, changements, diff, commit, branche, pull et push. Le choix est commun : changer l'une des listes change l'autre. La barre d'état affiche la branche du worktree choisi.
- Un fichier d'un autre worktree s'ouvre dans un onglet comme les autres ; son info-bulle donne son chemin depuis le projet, par exemple `../essai/src/main.rs`. Les onglets restent ouverts quand le choix change.
- Le choix n'est pas gardé : à chaque chargement de la page, c'est le projet. Si le worktree choisi disparaît, Yaide revient au projet et le dit.
- Restent sur le projet : la recherche, l'ouverture rapide, les shells, l'agent, Claude et opencode.
- Depuis la vue Git, la corbeille de la ligne « Worktree » supprime le worktree choisi, après confirmation, s'il n'a aucune modification ; sa branche reste. La corbeille de la ligne de branche (« Supprimer une branche ») supprime une branche locale déjà fusionnée, pas la branche courante. Si git refuse (branche non fusionnée, prise par un worktree, worktree modifié), Yaide affiche son message ; forcer se fait dans le shell (`git branch -D`, `git worktree remove --force`).
- Créer un worktree se fait dans un shell (`git worktree add ../essai -b essai`) : la liste est relue toutes les 3 s et suit d'elle-même.

## Réglages de l'interface

Le fichier `.yaide/interface.json` du projet règle l'interface. Écrivez-le vous-même, dans l'éditeur de Yaide ou ailleurs, ou réglez-le par le dialogue « Configuration » (voir plus bas). Yaide ne l'écrit que par « Enregistrer » de sa section « Interface ». Il a deux parties, toutes deux facultatives, comme chacune de leurs clés.

- `replis` : l'état à l'ouverture. `true` veut dire replié, `false` déplié. Clés : `panneau` (le panneau de gauche), `shells` (la zone des shells), `agent` (la colonne de droite). Une clé présente l'emporte sur l'état gardé dans le navigateur ; une clé absente ne change rien.
- `fonctions` : les fonctions de l'interface. `false` désactive, `true` ou une clé absente laisse active. Clés : `recherche`, `git`, `shells`, `agents`, `claude`. L'arborescence, l'éditeur, l'ouverture rapide et le thème sont toujours là.

```json
{
  "replis": { "panneau": true, "shells": false, "agent": false },
  "fonctions": { "git": false, "agents": false }
}
```

- **Dialogue « Configuration ».** Ctrl+P, `>`, puis la commande « Configuration » : le dialogue a deux sections, « Interface » et « Couleurs markdown » (voir plus bas). « Interface » offre trois choix de repli et cinq cases de fonctions, sans JSON à écrire. Son « Enregistrer » écrit le même fichier `.yaide/interface.json` (et crée `.yaide/` au besoin) ; les réglages sont pris en compte au rechargement de la page, pas avant.
- **Rechargement.** Le fichier est lu à chaque ouverture ou rechargement de la page, sans relancer Yaide.
- **Fichier illisible.** Un fichier qui n'est pas du JSON de cette forme (clé inconnue, valeur qui n'est pas `true` ou `false`) est ignoré en entier, et un message vous le dit au-dessus des onglets.
- **Fonction désactivée.** Elle n'est qu'absente de l'interface : boutons, panneaux, touches et menus disparaissent, mais rien ne s'arrête et le serveur ne change pas. Les shells ouverts continuent de tourner et reviennent quand la fonction est réactivée ; les conversations, les agents et les réglages de `.yaide/` restent.

## Couleurs du rendu markdown

Le fichier `.yaide/markdown.json` du projet règle les couleurs de l'aperçu markdown et du mode hybride. Écrivez-le vous-même, dans l'éditeur de Yaide ou ailleurs, ou réglez-le par la section « Couleurs markdown » du dialogue « Configuration » (Ctrl+P, `>`, « Configuration »). Yaide ne le crée et ne l'écrit que par « Enregistrer » de cette section. Il a deux parties, `sombre` et `clair`, une par thème, toutes deux facultatives, comme chaque élément et chaque propriété. Ce qui n'est pas réglé garde le style d'origine.

| Élément | Propriétés permises |
| --- | --- |
| `titre1` à `titre6` | `couleur` |
| `texte`, `gras`, `italique`, `barre`, `lien`, `puce`, `separateur` | `couleur` |
| `code` (code en ligne), `bloc_code`, `entete_tableau` | `couleur`, `fond` |
| `citation`, `tableau` | `couleur`, `fond`, `bordure` |

Une valeur s'écrit `#rgb` ou `#rrggbb`.

```json
{
  "sombre": {
    "titre1": { "couleur": "#ff8800" },
    "titre2": { "couleur": "#00aa55" },
    "citation": { "fond": "#202830", "bordure": "#4488ff" },
    "bloc_code": { "fond": "#101820" }
  },
  "clair": { "titre1": { "couleur": "#a04000" } }
}
```

- **Dialogue « Configuration ».** La section « Couleurs markdown » a un champ par élément et par propriété, pour les deux thèmes (liste « Couleurs du thème »). Un champ vide garde le style d'origine. Quatre palettes suggérées, « Ardoise », « Sépia », « Forêt » et « Contrasté », remplissent les champs des deux thèmes, et « Par défaut » les vide ; rien n'est écrit avant « Enregistrer », qui applique les couleurs aussitôt à l'aperçu et au mode hybride, sans recharger la page. Le fichier garde les couleurs, pas le nom de la palette.
- **Rechargement.** Un fichier modifié hors du dialogue est lu au chargement de la page : rien ne change avant de recharger. Le bouton « Thème clair » passe d'une partie à l'autre sans recharger.
- **Fichier illisible.** Un JSON cassé, une valeur qui n'est pas `#rgb` ou `#rrggbb`, un thème, un élément ou une propriété inconnus : le fichier est ignoré en entier, et un message au-dessus des onglets vous le dit.

## Raccourcis

| Raccourci | Où | Effet |
| --- | --- | --- |
| Ctrl+S | partout sauf dans un shell | Sauvegarde l'onglet actif |
| Ctrl+P | partout sauf dans un shell | Ouvre un fichier par son nom |
| Ctrl+Maj+F | partout, y compris dans un shell | Met le focus sur le bouton actif du rail |
| F, R, G | focus sur le rail | Affiche le panneau (Fichiers, Recherche, Git) et y met le focus |
| Échap puis Tab | éditeur | Quitte l'éditeur (Tab seul indente) |
| Suppr | onglet de fichier qui a le focus | Ferme l'onglet |
| Entrée | onglet qui a le focus | Met le focus dans l'éditeur ou le terminal |
| F2 | ligne de l'arborescence | Renomme ou déplace |
| Suppr | onglet de shell qui a le focus | Ferme le shell, après confirmation |
| Suppr | ligne de l'arborescence | Supprime, après confirmation |
| Ctrl+clic, Maj+clic | ligne de l'arborescence | Sélectionne plusieurs lignes ; les glisser sur un dossier les déplace |
| Ctrl+C, Ctrl+V (Cmd sur macOS) | ligne de l'arborescence | Copie les lignes sélectionnées, puis les colle à côté ou dans le dossier |
| Menu ou Maj+F10 | ligne de l'arborescence | Ouvre le menu de la ligne (comme le clic droit) |
| Ctrl+Entrée | champ « Message » (Git) | Lance le commit |
| Flèches gauche et droite | poignée « Largeur du panneau » | Élargit ou rétrécit le panneau |
| Flèches haut et bas | poignée « Hauteur des shells » | Agrandit ou réduit la zone des shells |
| Échap | dialogue | Ferme le dialogue et rend le focus |

Un clic droit sur un onglet de fichier (ou la touche Menu, ou Maj+F10) propose « Fermer les autres onglets » et « Fermer tous les onglets » ; chaque onglet modifié demande d'abord s'il faut le sauvegarder, et « Annuler » arrête la série.

Quatre boutons en bas du rail, à gauche, agissent sur les shells : « Nouveau shell », « Réduire le shell », « Shells réduits » et « Fermer le shell ». Chaque onglet de shell a aussi sa croix, qui ferme son shell après la même confirmation. « Réduire le shell » retire le shell actif de la barre d'onglets sans l'arrêter : ses programmes continuent. « Shells réduits » liste les shells réduits (avec leur nombre) ; en choisir un le fait revenir à sa place. Sans shell visible, la zone des shells disparaît et l'éditeur prend toute la hauteur ; « Nouveau shell » ou un shell réduit qu'on affiche la fait revenir. Les shells réduits le restent après un rechargement de la page. On ne ferme pas un shell réduit : affichez-le d'abord.

Deux boutons de la barre de titre, à gauche de « Thème clair », replient le panneau (« Replier le panneau ») et la zone des shells (« Replier les shells »). Ils ne ferment aucun shell : les programmes continuent et leur affichage est gardé. Le bouton prend alors le nom « Déplier le panneau » ou « Déplier les shells ». Un bouton en face du titre du panneau le replie aussi, et un clic sur « Fichiers », « Recherche » ou « Git » dans le rail le ramène. Un clic sur un onglet du rail, ou F, R ou G quand le focus est sur le rail, déplie le panneau ; « Nouveau shell » ou un shell choisi dans « Shells réduits » déplie la zone. Le repli est gardé dans le navigateur. « Replier les shells » est grisé sans shell visible.

Quand le focus est dans un shell, toutes les touches que le navigateur laisse passer vont au shell, dont Ctrl+S et Ctrl+P. Seul Ctrl+Maj+F reste à Yaide.

Copier-coller : dans un shell, Ctrl+C copie la sélection (sans sélection, il interrompt le programme) et Ctrl+V colle ; sur macOS, Cmd+C et Cmd+V. Glisser à la souris sélectionne aussi dans `vi` ou `htop`, et un clic simple va au programme. Partout dans Yaide, la copie donne du texte simple, sans mise en forme ni marques markdown ; l'éditeur copie le texte du fichier tel qu'il est écrit.

## Aperçu markdown

À l'ouverture, un fichier markdown (`.md`, `.markdown`) s'affiche en mode hybride, et un fichier HTML avec son aperçu à côté de l'éditeur. Un clic sur « Mode hybride » ou sur « Aperçu » éteint ce mode pour cet onglet seulement : un onglet fermé puis rouvert reprend le mode par défaut, et un onglet restauré au retour garde son état.

Sur un fichier markdown, le bouton « Mode hybride » met le texte en forme dans l'éditeur même : les marques reviennent sur la ligne du curseur, et le fichier n'est pas modifié. Les tableaux s'affichent mis en forme, les blocs `mermaid` s'y dessinent aussi en diagramme, et les lignes ``` d'un bloc de code s'effacent ; ils reviennent en texte quand le curseur y entre. Une cellule d'un tableau se modifie d'un clic ; des boutons, au survol des bordures et des en-têtes, ajoutent ou retirent des lignes et des colonnes. Au clavier, Haut et Bas montrent le tableau en texte.

Dans un fichier markdown, Ctrl+F (Cmd+F sur macOS) ouvre en haut à droite de l'éditeur un champ qui cherche dans le fichier, sans tenir compte des majuscules : les occurrences sont surlignées et leur nombre s'affiche. F3 et Maj+F3 passent d'une occurrence à l'autre, Échap ferme la recherche. Chaque onglet garde la sienne tant que la page n'est pas rechargée.

Dans l'aperçu d'un fichier markdown, un bloc de code est coloré comme dans l'éditeur, avec les mêmes couleurs, si le mot après les trois accents graves est un nom de langage ou une extension : `rust` ou `rs`, `javascript` ou `js`, `typescript` ou `ts`, `python` ou `py`, `go`, `c`, `c++` ou `cpp`, `html`, `css`, `json`, `yaml` ou `yml`, `toml`, `markdown` ou `md`, `shell`, `bash` ou `sh`. Sans mot, ou avec un mot inconnu, le bloc reste en texte simple. Le code en ligne n'est pas coloré.

Les liens d'un fichier markdown se suivent dans l'aperçu (clic ou Entrée) et, en mode hybride, par Ctrl+clic (Cmd+clic sur macOS). Les chemins sont relatifs au document, les ancres `#titre` se lisent comme sur GitHub, et les adresses web s'ouvrent dans un nouvel onglet.

Le bouton « Aperçu » existe aussi pour les fichiers HTML (`.html` et `.htm`) : la page charge ses fichiers liés par un chemin relatif (feuilles de style, scripts, images, polices, données) et ce qu'elle lie sur Internet. Ses scripts s'exécutent dans un cadre isolé : ils n'ont accès ni à l'interface, ni à la session, mais ils peuvent lire tous les fichiers du projet, sauf les fichiers cachés (dont le nom, ou celui d'un dossier, commence par un point, comme `.env` et `.git`), et les envoyer sur Internet. Une image ou une page HTML cachée ne s'affiche donc pas dans l'aperçu. L'aperçu s'affiche dès l'ouverture : n'ouvrez pas dans Yaide un fichier HTML venu d'une source dont vous n'êtes pas sûr. Un chemin qui commence par `/` n'est pas chargé. L'aperçu montre le fichier enregistré : il se recharge à chaque sauvegarde (Ctrl+S), pas pendant la frappe, en gardant la position de défilement.

Un bloc de code `mermaid` s'affiche dans l'aperçu markdown comme le diagramme qu'il décrit (réduit pour tenir dans la largeur, sans rien exécuter ni charger), et un fichier `.mmd` s'ouvre avec son diagramme en aperçu à côté de l'éditeur. Un texte qui ne se lit pas garde le dernier dessin, ou le bloc en code s'il n'a jamais été lu.

Un whiteboard se crée par « Nouveau whiteboard » dans le menu de l'arborescence ; il est enregistré dans un fichier `.jdiag` (JSON : boîtes et flèches, une par ligne pour des diffs git lisibles) et s'ouvre dans un onglet de dessin, avec une boîte à outils (formes, couleurs, liens, flèches libres). Chaque changement s'y enregistre tout seul, sans Ctrl+S ; un kanban fait de même. Le bouton « Symboles » ouvre vingt-cinq symboles (base de données, personne, cadenas, nuage, serveur, disque, internet, trois visages…) à poser comme des boîtes : on les colore, on les redimensionne et on y écrit un texte. Il propose aussi « Point » et « Barre », deux formes pleines sans texte, plus petites que les autres (16 × 16 px et 120 × 8 px) : avec les symboles, les flèches libres et les liens, elles servent à dessiner à la main des diagrammes de séquence, d'états, d'architecture, de parcours utilisateur ou de planning ; elles ont quatre connecteurs, posés juste en dehors de leurs côtés. On y choisit plusieurs objets d'un glisser (outil « Sélection ») pour les déplacer (le groupe se glisse depuis n'importe quel point, même entre deux boîtes), les effacer ou les copier-coller, y compris d'un whiteboard à l'autre ; on règle aussi les contours (trait, épaisseur), l'opacité, la taille du texte, la couleur et l'épaisseur des traits, et le premier plan ou l'arrière-plan. Les connecteurs d'une boîte, au milieu de chaque côté et en son centre (sauf sur une petite boîte), apparaissent quand le pointeur s'en approche : on en glisse un jusqu'à une autre boîte pour les relier ; un lien attaché au centre s'arrête au bord de la boîte. On déplace aussi les bouts d'un lien, d'une boîte à l'autre, en glissant leurs poignées ; les whiteboards ont leur propre thème, clair ou sombre, réglé par le bouton « Thème clair du whiteboard ». Le texte d'une boîte ou d'un lien se met en forme, même sur un seul mot : gras, italique, souligné, barré et sept couleurs, par les boutons de la boîte à outils ou par Ctrl+B, Ctrl+I et Ctrl+U pendant la saisie. Deux groupes de la boîte à outils placent le texte d'une boîte : « Alignement du texte » (à gauche, au centre, à droite) et « Position verticale du texte » (en haut, au milieu, en bas), pour toute la boîte et même pendant la saisie ; par défaut le texte est centré, sauf dans un symbole où il se place en haut de la zone sous le dessin. Un lien porte aussi un texte, affiché au milieu de son tracé : on le saisit par un double-clic sur le lien (ou Entrée quand il est choisi). Ctrl+Z et Ctrl+Y défont et refont les changements du dessin. Ctrl+F (Cmd+F sur macOS) ouvre en haut à droite du whiteboard un champ qui cherche dans le texte des boîtes et des liens, sans tenir compte des majuscules : les parties trouvées sont surlignées et le nombre d'objets trouvés s'affiche. F3 et Maj+F3 choisissent l'objet suivant ou précédent et recentrent la vue s'il n'est pas entier à l'écran ; Échap ferme la recherche, l'objet reste choisi. Coller un diagramme mermaid de tout type recrée le whiteboard : Ctrl+V remplace le dessin et fait du texte collé le modèle du fichier, Ctrl+Maj+V ne remplace que le dessin et garde le modèle ; Ctrl+Z défait le collage. Un organigramme (`graph`, `flowchart`) devient des boîtes reliées par de vrais liens ; les autres types (séquence, états, camembert…) sont dessinés par mermaid puis repris en boîtes, textes et flèches libres, qui ne suivent pas les boîtes quand on les déplace. Sauf pour l'organigramme, la bibliothèque `mermaid.js` doit pouvoir se charger (pas de coupure). Un clic droit sur la sélection (ou la touche Menu, ou Maj+F10) ouvre le menu « Actions sur la sélection » : « Copier au format Klaxoon » copie les boîtes et leurs liens, que Ctrl+V colle dans un board Klaxoon, en idées jaunes reliées par des connecteurs ; couleurs, formes, tailles et flèches libres ne passent pas. Ctrl+V, ou « Coller » dans ce menu, colle aussi une image (PNG, JPEG, GIF ou WebP) au centre : on la redimensionne par son coin et on la relie comme une boîte ; elle est enregistrée dans le fichier `.jdiag`, qui ne peut pas dépasser 20 Mo. Une image se glisse aussi depuis la vue « Fichiers » sur la surface : elle se place là où on la lâche.

Une image (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.bmp`, `.ico`) s'ouvre dans son propre onglet, entière et en lecture seule, et se met à jour quand le fichier change sur le disque. Un fichier SVG s'ouvre dans l'éditeur avec son aperçu à côté, qui suit la frappe : le SVG n'y exécute aucun script et ne charge rien.

## Tableur d'un fichier CSV

Un fichier `.csv` s'ouvre en tableur : une grille, une rangée par enregistrement, une colonne par champ (la première rangée sert d'en-tête). Le séparateur est `;` si la première ligne en a plus que de `,`, sinon `,`. Les flèches changent de cellule ; Entrée ou F2, ou un clic, met la cellule en saisie. Entrée ou un clic ailleurs valide, Échap abandonne, Tab et Maj+Tab valident et passent à la cellule suivante ou précédente. Valider ne change dans le fichier que le champ de la cellule, le reste à l'octet près ; Ctrl+Z et Ctrl+Y annulent et rétablissent, Ctrl+S enregistre comme pour un fichier texte.

Au survol des bordures et de la première rangée, des boutons insèrent une colonne ou une ligne, ou les suppriment. Un clic sur « Mode hybride » revient au texte du fichier, et un nouveau clic à la grille. « Thème clair du tableur » passe tous les tableurs ouverts en clair ou en sombre, quel que soit le thème de Yaide ; ce choix est gardé dans le navigateur.

Si le fichier ne peut pas s'afficher en grille, l'éditeur montre son texte, « Mode hybride » reste pressé, et un message en haut de l'éditeur dit pourquoi : « Tableur indisponible : guillemet non fermé à la ligne 3. » ou « Tableur indisponible : plus de 2 000 lignes. ». La grille revient dès que le texte redevient lisible.

## Thème clair

Le bouton « Thème clair », à droite de la barre de titre, fait passer toute l'interface (éditeur et shells compris) en clair, sans recharger la page ni perdre le texte ou l'affichage des shells. Un nouveau clic revient au sombre. Le choix est gardé dans le navigateur, pour cette adresse, et s'applique dès l'affichage, y compris sur l'écran de connexion. Le sombre est le thème par défaut.

## Ce qui a changé de place

- Le rail, à gauche, porte les panneaux Fichiers, Recherche et Git (Git y affiche le nombre de changements), puis les quatre boutons des shells en bas. La déconnexion est à droite de la barre de titre.
- L'ouverture d'un fichier par son nom est le bouton central de la barre de titre (ou Ctrl+P) ; sa liste s'ouvre juste en dessous.
- La branche, la position du curseur et le langage du fichier sont dans la barre d'état, en bas.
- Copier des fichiers et des dossiers : sélectionnez des lignes de l'arborescence, puis « Copier » (menu, bouton de l'en-tête ou Ctrl+C) et « Coller » dans un dossier (menu, bouton ou Ctrl+V). Rien n'est écrasé : une copie prend le nom `a copie.txt`, `a copie 2.txt`… Un dossier se copie avec tout son contenu. Ctrl+V colle aussi des fichiers et des dossiers copiés dans l'explorateur du bureau (Cmd+V sur macOS) : les dossiers passent avec Chrome ou Edge.
- Copier vers l'explorateur de Windows (seulement quand Yaide tourne dans WSL, sur le même PC que le navigateur) : « Copier » met aussi les lignes dans le presse-papiers de Windows ; Ctrl+V ou « Coller » dans l'explorateur crée les fichiers et les dossiers avec tout leur contenu. Si Windows ne répond pas, un message le dit et la liste reste copiée dans Yaide. Ailleurs, « Copier » ne change rien au presse-papiers du système. Essai manuel (AC-181-8) : sous Windows, Yaide dans WSL, copiez `a.txt` et `photos` (avec `2024/b.jpg` et un dossier vide `vide`) dans Yaide, puis Ctrl+V dans un dossier de l'explorateur : `a.txt`, `photos/2024/b.jpg` et `photos/vide` y sont créés, identiques à l'octet près.
- Soumettre des fichiers à un agent : sélectionnez des lignes de l'arborescence, puis « Soumettre à un agent… » dans le menu. Choisissez « Agent (profil par défaut) » ou un agent du projet : un nouvel onglet Agent s'ouvre avec le message « Consulte `docs/a.md`. ».
- Le fil d'Ariane du fichier ouvert est au-dessus du code ; les statuts git (M, A, D, U, C) sont dans l'arborescence et sur les onglets.
- Les largeurs du panneau et la hauteur des shells se règlent en tirant les poignées, ou avec les flèches quand elles ont le focus.
- Les commandes sont des boutons à icône ; leur nom apparaît dans une info-bulle.

## Police et licences

Le code (éditeur et shells) utilise JetBrains Mono, servie par le binaire lui-même : aucune requête ne part vers une autre adresse. L'interface garde la police du système. La police est sous licence SIL Open Font License 1.1 ; le texte complet est servi par Yaide à l'adresse `/polices/OFL.txt` (source : `web/src/ui/polices/OFL.txt`).
