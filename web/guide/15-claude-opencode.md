# Claude Code et opencode

Claude Code et opencode sont deux assistants de programmation que vous avez installés sur votre machine. Yaide les ouvre dans un onglet de l'éditeur, dans le dossier du projet, à côté de vos fichiers. Ils utilisent votre compte et vos réglages : Yaide ne leur en donne aucun.

## Afficher les boutons

Les boutons « Claude » et « opencode » sont dans le rail de droite, sous « Agents ». Ils n'apparaissent que si la commande `claude` ou la commande `opencode` (version 2) est trouvée : Yaide la cherche aussi hors du `PATH` du serveur, aux endroits où `claude` et `opencode` s'installent d'ordinaire. Sans elle, le bouton n'existe pas et le reste de l'écran ne change pas. Yaide cherche ces commandes à chaque chargement de la page.

## Ouvrir une session Claude Code

Cliquez sur « Claude ». Un onglet « Claude 1 » s'ouvre à côté de vos fichiers, avec le focus dans son terminal. Un second clic ouvre « Claude 2 », une session à part.

![Un onglet « Claude 1 » : le terminal de Claude Code, lancé dans le dossier du projet.](images/claude-onglet.png)

Tapez votre demande, comme dans un terminal. Maj+Entrée va à la ligne sans l'envoyer, et Ctrl+Retour arrière efface le dernier mot. Ctrl+V colle une image copiée : Claude Code la reçoit avec votre message. Le bouton « Thème clair de Claude » passe le terminal de Claude en clair ou en sombre. Le terminal reçoit Ctrl+P et Ctrl+S : ils n'ouvrent rien dans Yaide. Pour brancher Claude sur les outils de Yaide, voir le chapitre « Les serveurs MCP ». Pour sortir du terminal, tapez Ctrl+Maj+F : le focus va au rail.

Quand Claude Code écrit dans un fichier ouvert, l'onglet du fichier montre le nouveau contenu. Fermer l'onglet arrête la session.

Après un redémarrage de Yaide, chaque onglet Claude revient à sa place, et Claude Code y reprend sa conversation. Un tour en cours à l'arrêt n'est pas relancé.

## Ouvrir une session opencode

Cliquez sur « opencode ». Un onglet « opencode 1 » s'ouvre : ce n'est pas un terminal, mais une conversation. Écrivez votre message, puis tapez Entrée. Pour aller à la ligne, tapez Maj+Entrée.

![Un onglet « opencode 1 » : le message, la réponse, le champ de message, les listes « Modèle » et « Effort » et le compteur.](images/opencode-conversation.png)

La réponse s'écrit au fil de son arrivée, en markdown. Chaque appel d'outil est une ligne : cliquez dessus pour voir son résultat. Le raisonnement du modèle est replié : cliquez sur « Raisonnement » pour le lire. Pendant un tour, cliquez sur « Arrêter » pour l'interrompre.

Quand opencode demande votre accord (une commande, une écriture), la demande s'affiche dans l'onglet. Choisissez « Autoriser une fois », « Toujours autoriser » ou « Refuser ». Tant que vous ne répondez pas, la session attend. Un sous-agent lancé par opencode apparaît dans la conversation : cliquez sur « Ouvrir » pour le lire dans son propre onglet.

## Choisir le modèle et l'effort

Sous le champ de message, la liste « Modèle » choisit le modèle de la session, et la liste « Effort » son niveau d'effort (les noms d'opencode : `low`, `high`…). Changer de modèle remet l'effort à « Par défaut ». Votre dernier choix sert à la prochaine session du projet : Yaide le garde dans `.yaide/opencode.json`.

Le compteur à droite dit la place prise dans la fenêtre de contexte : les tokens de la dernière réponse, la taille de la fenêtre et le pourcentage.

## Compléter ce que vous tapez

Trois signes ouvrent une liste de suggestions au-dessus du champ.

- `/` au tout début du message : les commandes d'opencode.
- `@` au début d'un mot : les fichiers et les dossiers du projet. Le fichier choisi est joint au message.
- `$` au début d'un mot : les skills d'opencode.

![Le champ de message avec `/re` tapé : la liste « Commandes » propose deux commandes.](images/opencode-commandes.png)

Utilisez Haut et Bas pour choisir, puis Entrée ou Tab pour insérer la suggestion. Échap ferme la liste sans rien changer. Tant que la liste est ouverte, Entrée choisit : il n'envoie pas le message.

## Rouvrir une ancienne session

Cliquez sur « Sessions opencode », sous « opencode ». Le dialogue liste les sessions du projet, la plus récente d'abord, avec leur titre et la date de leur dernière activité. Choisissez-en une : elle s'ouvre dans un nouvel onglet, avec son historique, son modèle et son effort. Si un onglet la montre déjà, il devient actif.

![Le dialogue « Sessions opencode » : la liste des sessions du projet, avec leur titre et leur date.](images/opencode-sessions.png)

## À la sortie de Yaide

Quand Yaide s'arrête, il arrête aussi les sessions Claude Code et le serveur opencode, avec tout ce qu'ils ont lancé. opencode garde lui-même ses sessions : elles se rouvrent au retour de Yaide. Pour lancer une session dans un environnement précis, faites un clic droit sur le bouton : voir le chapitre « Configuration et environnements ».
