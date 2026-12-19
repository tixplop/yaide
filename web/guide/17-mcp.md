# Les serveurs MCP

MCP est un protocole qui donne des outils de plus à un agent : une base de documentation, une API météo, un navigateur. Yaide l'utilise dans les deux sens : vos agents peuvent appeler des serveurs MCP, et d'autres outils peuvent appeler Yaide.

## Donner des outils à vos agents

Les serveurs MCP des agents sont des programmes que Yaide lance, dans le dossier du projet, en transport stdio. Ils servent aux agents de Yaide, avec ou sans agents personnalisés, dans tous vos projets. Claude Code et opencode ont leur propre configuration.

Cliquez sur « Serveurs MCP », au pied du rail de droite.

![Le dialogue « Serveurs MCP » : deux serveurs, « docs » et « meteo », chacun avec sa commande et ses arguments.](images/mcp-serveurs.png)

Chaque ligne donne le nom du serveur, sa commande et ses arguments. Le dialogue relit le fichier `mcp.json` du dossier de configuration de Yaide à chaque ouverture : les serveurs sont les mêmes dans tous les projets.

## Ajouter ou modifier un serveur

Cliquez sur « Ajouter un serveur », ou sur « Modifier » à droite d'une ligne.

![La fiche du serveur « meteo » : « Nom », « Commande », « Arguments » et « Variables ».](images/mcp-fiche.png)

- « Nom » : le nom du serveur. Les outils de l'agent le portent.
- « Commande » : le programme à lancer, par exemple `npx`.
- « Arguments » : un argument par ligne.
- « Variables » : une par ligne, sous la forme `NOM=valeur`. Elles s'ajoutent à l'environnement du serveur.

Cliquez sur « Enregistrer » : le fichier est écrit aussitôt. Il est lisible par vous seul, car il contient souvent des jetons, écrits en clair. Pour retirer un serveur, cliquez sur « Supprimer » et confirmez.

Un serveur ajouté ou modifié sert dès le tour suivant d'un agent. Un tour en cours n'est pas interrompu. Yaide ne lance un serveur qu'à ce moment : le dialogue n'essaie pas les serveurs. Un serveur qui ne démarre pas se voit dans la conversation et dans « Logs ».

Un serveur donné par une adresse web n'est pas pris en charge. Utilisez la commande `npx` avec les arguments `mcp-remote` et l'adresse du serveur.

## Voir les outils dans une conversation

Tous les agents ont tous les serveurs. Un outil MCP apparaît dans la conversation comme les outils de l'agent, avec le nom du serveur devant son nom.

![Une conversation où l'agent appelle l'outil « dire » du serveur « docs » et lit sa réponse.](images/mcp-conversation.png)

Cliquez sur l'appel pour voir ses arguments et son résultat.

## Utiliser Yaide depuis Claude Code ou opencode

Les sessions Claude et opencode ouvertes dans Yaide n'ont les outils de Yaide que si la case « Brancher Claude et opencode lancés par Yaide » est cochée, dans Configuration, section « Interface ». Le dialogue ci-dessous sert à un Claude Code ou un opencode lancé hors de Yaide.

Chaque instance de Yaide sert aussi un serveur MCP pour son projet, toujours actif. Il offre les mêmes outils que ceux des agents. Tapez Ctrl+P, puis `>MCP` et choisissez « Serveur MCP de Yaide ».

![Le dialogue « Serveur MCP de Yaide » : l'adresse, la commande pour Claude Code et la configuration pour opencode.](images/mcp-yaide.png)

Cliquez sur « Copier » à côté de la commande pour Claude Code, puis collez-la dans un terminal, dans le dossier du projet :

```
claude mcp add --transport http yaide <adresse> --header "Authorization: Bearer $(cat '<fichier du jeton>')"
```

`<adresse>` est l'adresse affichée dans le dialogue : elle change d'une instance à l'autre. `<fichier du jeton>` est le chemin du fichier où Yaide garde son jeton. Le bouton « Copier » met la commande complète, avec ces deux valeurs, dans le presse-papiers.

Pour opencode, copiez la configuration et ajoutez-la au fichier `opencode.json` du projet.

Le serveur demande un jeton à chaque requête. Le jeton est gardé dans un fichier que vous seul pouvez lire : les textes du dialogue le lisent dans ce fichier, sans jamais l'afficher ni le copier.

Un Claude Code ou un opencode réglé avant cette version doit l'être de nouveau, sinon le serveur le refuse. Pour Claude Code, lancez d'abord `claude mcp remove yaide` dans le dossier du projet, car il refuse d'ajouter un nom déjà pris, puis la commande copiée du dialogue. Pour opencode, remplacez l'ancien bloc `yaide` de `opencode.json` par la configuration du dialogue.

Le serveur n'écoute que sur cet ordinateur. Une page web ouverte dans le navigateur ne peut pas s'en servir.
