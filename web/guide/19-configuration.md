# Configuration et environnements

Yaide se règle par des fichiers JSON : un dossier `.yaide/` propre au projet, et un dossier de configuration propre à vous. Des panneaux les modifient sans quitter l'éditeur.

## Le dossier `.yaide/`

`.yaide/` est à la racine du projet. Yaide le crée au premier enregistrement (un réglage, un agent ou une conversation), jamais au simple lancement. Il garde les conversations de l'agent, les agents personnalisés et vos réglages d'interface. Un fichier de réglages illisible n'empêche pas Yaide de démarrer : un message nomme le fichier, et rien n'est écrasé avant votre prochain enregistrement.

## Le dialogue « Configuration »

Tapez Ctrl+P, puis `>`. Six commandes de Yaide sont proposées : « Providers LLM », « Profils de modèle », « Configuration », « Environnements », « Serveur MCP de Yaide » et « Raccourcis clavier ». Tapez `>conf` puis Entrée : le dialogue « Configuration » s'ouvre.

![Le dialogue « Configuration » sur la section « Interface » : les replis des panneaux, les cases des fonctions, la couleur de l'onglet et la case « Brancher Claude et opencode lancés par Yaide ».](images/config-interface.png)

La section « Interface » écrit `.yaide/interface.json`. Elle règle quatre choses :

- L'état des panneaux à l'ouverture : « Panneau de gauche », « Colonne de l'agent » et « Zone des shells » se mettent sur « Replié », « Déplié » ou « Comme la dernière fois ».
- Les fonctions activées : « Recherche », « Git », « Shells », « Agents » et « Claude ». Décochez une fonction pour retirer son bouton et ses commandes.
- « Couleur de l'onglet » : le fond du logo et de l'icône de l'onglet du navigateur. Laissez le champ vide pour la couleur calculée d'après le projet, ou tapez un code `#RRGGBB`.
- La case « Brancher Claude et opencode lancés par Yaide » : cochée, elle donne les outils de Yaide aux sessions ouvertes ensuite (pour opencode, après une relance de Yaide).

Cliquez sur « Enregistrer » : l'interface change au prochain rechargement de la page. Une fonction désactivée garde ses données ; recochez-la pour la retrouver. Le dialogue reste ouvert par Ctrl+P même avec toutes les fonctions désactivées.

La section « Couleurs markdown » écrit `.yaide/markdown.json` : voir le chapitre « Écrire en markdown ». Chaque section a son propre « Enregistrer ». Échap ou « Fermer » abandonne ce que vous n'avez pas enregistré.

La section « Agent » vaut pour tous vos projets. « Demander avant une commande » a trois choix : « Toujours », « Après une lecture du web » (seulement si la conversation a déjà cherché ou lu une page web) et « Jamais ». Avec « Jamais », vos agents travaillent sans surveillance, mais un texte piégé peut leur faire lancer une commande, ou envoyer votre clé d'API ou un secret du projet à une autre adresse.

## Les environnements

Un environnement est un nom et des variables, comme `ANTHROPIC_BASE_URL=https://prod.exemple.test/v1`. Il sert à lancer un shell, Claude Code ou opencode avec ces variables en plus de celles de Yaide. Les environnements sont dans le dossier de configuration de l'utilisateur et valent pour tous vos projets.

Tapez `>env` puis Entrée : le panneau « Environnements » s'ouvre. Sans environnement, il dit « Aucun environnement. »

![Le panneau « Environnements » : « dev » et « prod », chacun avec sa case « par défaut ».](images/environnements-liste.png)

Cliquez sur « Ajouter un environnement » : donnez un nom, puis une variable par ligne, sous la forme `NOM=valeur`. « Modifier » et « Supprimer » agissent sur une ligne de la liste ; Yaide demande confirmation avant de supprimer.

![La fiche de « prod » : le nom, les variables et la case « Environnement par défaut ».](images/environnements-fiche.png)

Cochez « Environnement par défaut » : il sert à chaque lancement sans choix, d'un simple clic sur « Nouveau shell », « Claude » ou « opencode ». Un seul environnement est par défaut, et vous pouvez n'en avoir aucun. Un shell déjà lancé garde les variables qu'il a reçues.

## Lancer avec un environnement

Faites un clic droit sur « Nouveau shell », « Claude » ou « opencode » : un menu liste vos environnements. Choisissez-en un, et le shell ou la session démarre avec ses variables.

![Le menu du clic droit sur « Nouveau shell » : les environnements « dev » et « prod ».](images/environnements-menu.png)
