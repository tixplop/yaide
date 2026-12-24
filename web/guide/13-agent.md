# L'agent de Yaide

L'agent est un assistant qui lit, écrit et modifie les fichiers de votre projet, et lance des commandes, à votre demande. Il passe par le modèle de langage du provider que vous choisissez. Yaide ne lui envoie rien sans que vous l'ayez demandé : par un message, des fichiers soumis, un déclencheur, un workflow ou la base de connaissance.

## Choisir un provider

Tapez Ctrl+P, puis `>Providers LLM`. Six providers sont proposés : OpenAI, Anthropic, Google, OpenRouter, LiteLLM et Ollama.

![Le dialogue « Providers LLM » : la liste des six providers, l'adresse d'Anthropic et le champ « Clé d'API ».](images/agent-providers.png)

Choisissez un provider dans la liste. Son adresse est déjà remplie : changez-la seulement pour passer par un autre service. Saisissez votre clé dans « Clé d'API », puis cliquez sur « Enregistrer ». La clé est obligatoire pour OpenAI, Anthropic, Google et OpenRouter, facultative pour LiteLLM et Ollama.

Une clé enregistrée ne revient jamais dans la page : le dialogue dit seulement qu'elle existe. Pour la remplacer, saisissez-en une autre. Pour l'effacer, cliquez sur « Supprimer la clé ».

## Créer un profil

Un profil dit quel modèle utiliser : son provider, le nom du modèle et ses réglages. Tapez Ctrl+P, puis `>Profils de modèle`.

![Le dialogue « Profils de modèle » : les champs « Nom », « Provider », « Modèle », « Effort », « Température », « Sortie max. » et « Fenêtre de contexte ».](images/agent-profils.png)

Seuls « Nom », « Provider » et « Modèle » sont obligatoires. Écrivez le nom du modèle tel que le provider le donne, par exemple `claude-sonnet-4-5`. Un champ laissé vide n'est pas envoyé au provider. « Fenêtre de contexte » règle le compteur de la conversation.

Le premier profil créé devient le profil par défaut. Cochez « Profil par défaut » sur un autre pour changer.

## Ouvrir une conversation

Cliquez sur « Agent » dans le rail de droite, ou tapez A quand le focus est sur un rail. Une conversation s'ouvre dans un onglet de l'éditeur, avec le focus dans le champ de message. Chaque clic sur « Agent » ouvre une nouvelle conversation. Elle s'ouvre toujours sur la moitié droite de l'éditeur, à côté de vos fichiers : si une conversation est déjà là, la nouvelle vient s'ajouter à ses onglets.

![Une conversation : le message, un raisonnement replié, un appel d'outil « read », la réponse, le champ de message et le choix du profil.](images/agent-conversation.png)

Écrivez votre demande, puis tapez Entrée pour l'envoyer. Pour aller à la ligne, tapez Maj+Entrée. Le menu sous le champ choisit le profil de la conversation. À droite, le compteur dit la place prise dans la fenêtre de contexte.

Les réponses sont rendues en markdown. Tant que l'agent travaille, une ligne dit où il en est : « L'agent attend Anthropic… », « L'agent raisonne… » ou « L'agent répond… ». Cliquez sur « Arrêter » pour interrompre le tour.

Les boutons du haut de l'onglet sont « Nouvelle conversation » et « Conversations ». Ce dernier rouvre une ancienne conversation avec tout son historique. Le titre d'une conversation est le début de son premier message.

## Ce que l'agent sait faire

L'agent agit avec des outils. Il les lance sans vous demander, sauf `bash`, `save_mcp_server`, `save_provider` et, pour un site inconnu, `webfetch` : voir « Autoriser une commande ». Chaque appel apparaît dans la conversation, avec son résultat.

- Fichiers et commandes : `read`, `write`, `edit`, `glob`, `grep` et `bash`.
- Le web : `websearch` et `webfetch`.
- Le code : les outils `lsp_*` du serveur de langage du fichier (définitions, références, diagnostics, renommage, actions de code, formatage). Voir le chapitre « L'intelligence de code ».
- Les documents : `markdown_export` exporte un document markdown en PDF ou en HTML, tant qu'une page de Yaide est ouverte. Voir le chapitre « Écrire en markdown ».
- Les classeurs et les graphiques : `spreadsheet_read` et `spreadsheet_write` ; `chart_write`, `chart_read` et `chart_refresh`. Voir le chapitre « Tableurs et graphiques ».
- Les whiteboards : `whiteboard_read`, `whiteboard_write` et `whiteboard_layout`. Voir le chapitre « Les whiteboards ».
- Les kanbans : `kanban_read` et `kanban_write`. Voir le chapitre « Les kanbans ».
- Les agents : `list_agents`, `list_agent_templates` et `save_agent` créent un agent personnalisé, avec ou sans template ; `subagent` lance un sous-agent. Voir le chapitre « Les agents personnalisés ».
- La base de connaissance : `knowledge_list` liste les collections et `knowledge_search` cherche dans leurs passages. Voir le chapitre « La base de connaissance ».
- La configuration : `get_config` lit les réglages, `save_provider`, `save_profile`, `save_mcp_server` et `save_interface` les changent. Voir le chapitre « Configuration et environnements ».
- Les workflows : `run_workflow` lance un workflow publié et `delete_workflow` supprime un brouillon. Voir le chapitre « Les workflows ».

Cliquez sur un appel d'outil pour le déplier et voir sa sortie. Si l'outil échoue, l'erreur part au modèle, qui peut essayer autre chose.

Les chemins de l'agent partent du dossier du projet. `read`, `write`, `edit` et `glob` refusent d'en sortir. `bash` fait tout ce que ferait un shell de Yaide : donnez-lui des demandes précises.

L'agent lit le fichier de racine `AGENTS.md` au premier message : mettez-y les consignes de votre projet. Il voit les fichiers du disque, pas le texte non sauvegardé de l'éditeur. Pensez à sauvegarder avec Ctrl+S avant de lui demander de les relire.

Pour un travail en plusieurs parties, l'agent peut lancer un sous-agent avec l'outil `subagent`. Cliquez sur l'appel pour suivre ce que fait le sous-agent.

## Autoriser une commande

Une page web ou un fichier peut contenir des consignes cachées, que l'agent risque de suivre. Avant de lancer une commande (`bash`), de changer un serveur MCP (`save_mcp_server`) ou l'adresse d'un provider (`save_provider`), ou de lire une page d'un site inconnu (`webfetch`), il attend donc votre accord. La demande s'affiche au-dessus du champ, avec la commande ou l'adresse entière, et l'onglet porte un « ! ».

Un site est connu si vous avez écrit une de ses adresses dans la conversation, avec `http://` ou `https://`, ou si une recherche de l'agent l'a trouvé. `docs.exemple.org` et `api.exemple.org` sont deux sites différents.

Lisez la demande, puis cliquez sur « Autoriser » ou sur « Refuser ». Pour un provider, vérifiez l'adresse : votre clé d'API y sera envoyée. Pour une page web, vérifiez le nom du site et toute l'adresse : un secret du projet peut y être caché. Même avec votre accord, `webfetch` ne lit pas une adresse de votre machine ou d'un réseau privé. Votre réponse vaut pour cette demande seulement. Après un refus, l'agent continue sans elle.

Un agent lancé par un déclencheur ou par un workflow attend aussi votre réponse, sans limite de temps. Un message en bas à droite vous prévient : ouvrez sa conversation par « Conversations ».

Pour changer cette règle, voir le chapitre « Configuration et environnements ». Les autres outils, dont `write` et `edit`, ne demandent rien.

## Lire le raisonnement

Quand le provider rend le raisonnement du modèle, il apparaît sous « Raisonnement », avant le texte de son étape. Il est replié.

![Le même échange avec le raisonnement déplié : « Je dois d'abord lire le fichier pour répondre. ».](images/agent-raisonnement.png)

Cliquez sur « Raisonnement » pour le déplier, pendant qu'il arrive ou après. Avec Anthropic, un modèle qui refuse ce réglage demande une température dans son profil. OpenAI et Google ne rendent pas le raisonnement : rien ne s'affiche.

## Ouvrir les fichiers cités

Quand l'agent nomme un fichier, comme `src/main.rs`, ou donne un lien vers un fichier, cliquez dessus : le fichier s'ouvre dans l'éditeur. Avec un numéro de ligne (`src/main.rs:42`), le curseur va à cette ligne. Un fichier hors du projet ne s'ouvre pas, et un message le dit.

Pour travailler à plusieurs agents, voir le chapitre « Les agents personnalisés ». Pour brancher des outils de plus, voir le chapitre « Les serveurs MCP ».
