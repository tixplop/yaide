# Les workflows

Un workflow enchaîne des actions toutes seules : quand un fichier change, à heure fixe ou à la demande d'un agent. Vous le dessinez comme un schéma, avec des boîtes (les nœuds) reliées entre elles. Un workflow est un fichier de votre projet : `.yaide/workflows/<nom>.json`.

Le bouton « Workflows » est au pied du rail de droite, juste au-dessus de « Base de connaissance ». Il existe tant que les agents sont activés.

## Créer un workflow

Cliquez sur « Workflows ». Le dialogue liste les workflows du projet, chacun avec son état : « Brouillon » ou « Publié ». Cliquez sur « Nouveau workflow », écrivez un nom, puis cliquez sur « Créer ». Le nom ne change plus. Le workflow s'ouvre dans un onglet de l'éditeur.

![Le dialogue « Workflows » : « Revue des notes » et « Planifié », deux brouillons, avec « Modifier », « Publier » et « Supprimer ».](images/workflows-liste.png)

## Dessiner le schéma

À gauche, la surface montre les nœuds ; à droite, le panneau « Nœuds » liste les types. Cliquez sur un type pour ajouter un nœud, ou glissez-le sur la surface. Un nœud ajouté pendant qu'un autre est choisi est relié après lui.

Il y a deux familles de nœuds.

- Les déclencheurs lancent le workflow : « Fichiers d'un dossier » (un fichier créé, modifié ou supprimé), « Planification » (une expression cron), « Appel par un agent », « Kanban » (une carte d'un fichier `.jkbn` change) et « Fichier surveillé » (un fichier donné est créé, modifié ou supprimé).
- Les actions font le travail : « Agent », « Commande shell », « Session Claude », « Fichier » et « Trace ».

![L'éditeur d'un workflow : trois nœuds reliés, et les réglages de « Commande shell 1 » dans le panneau de droite.](images/workflows-editeur.png)

Cliquez sur un nœud : ses réglages remplacent la liste des types. Le champ « Après » choisit le nœud qui le précède. Pour relier deux nœuds à la souris, glissez de la sortie d'un nœud (à droite) vers l'entrée d'un autre (à gauche). Un lien qui ferait une boucle est refusé. Dans le texte d'une action, `{{entree}}` est remplacé par ce que le nœud précédent a produit. Pour retirer un nœud, choisissez-le et tapez Suppr. Échap le désélectionne. Faites glisser le fond pour déplacer la vue, et Ctrl+molette pour zoomer.

Sauvegardez avec Ctrl+S, comme un fichier. Un brouillon incomplet s'enregistre : les vérifications ont lieu à la publication.

Le déclencheur « Fichier surveillé » prend un chemin depuis la racine du projet, et les évènements à suivre : « Créé », « Modifié » et « Supprimé ». Le fichier n'a pas besoin d'exister encore. Le texte de l'évènement, par exemple « Évènement : fichier `docs/a.md` modifié. », passe à la première action.

## Publier

Un brouillon ne se lance jamais. Cliquez sur « Publier », dans le dialogue ou à droite des onglets : Yaide vérifie qu'il y a un déclencheur, au moins une action reliée et tous les champs remplis. S'il manque quelque chose, il liste les problèmes et ne publie rien. Un workflow publié est actif : son déclencheur écoute, même après un redémarrage de Yaide.

Un workflow publié ne se modifie pas. Cliquez sur « Dépublier » pour le modifier de nouveau.

Un workflow venu du projet, ou changé hors de Yaide, est « À publier de nouveau ». Rien ne le lance. Vous pouvez le modifier, le publier ou le supprimer. Vérifiez-le, puis cliquez sur « Publier ». Si son fichier a encore changé depuis son affichage, la publication est refusée. Relisez-le, puis publiez-le.

## Supprimer un brouillon

Dans le dialogue « Workflows », la ligne d'un brouillon a un bouton « Supprimer », après « Publier ». Cliquez dessus, puis confirmez : le fichier du workflow est effacé, sans corbeille, et son onglet se ferme. Un workflow publié n'a pas ce bouton : dépubliez-le d'abord. Les agents suppriment aussi un brouillon, avec l'outil `delete_workflow`.

## Suivre une exécution

Une exécution tourne sur le serveur, sans navigateur ouvert. Elle suit les liens, une action après l'autre. Une action qui échoue arrête tout. Dans le dialogue, cliquez sur « Suivre » pour ouvrir l'onglet d'un workflow publié. Il est en lecture seule, avec une ligne d'état : « En attente d'un évènement. » ou « En cours : Commande shell 1. ». Le nœud en cours porte un liseré et l'étiquette « En cours ».

![Un workflow publié : le message « Workflow publié : dépubliez-le pour le modifier. » et la ligne « En attente d'un évènement. ».](images/workflows-suivi.png)

Pour interrompre une exécution, cliquez sur « Arrêter ». Le workflow reste publié et continue d'écouter.

## Lire les traces

Chaque exécution laisse une trace dans les logs : début, fin, échec et arrêt (voir le chapitre « Les logs »). Le nœud « Trace » écrit en plus le message de votre choix. Plusieurs workflows tournent en même temps, mais un même workflow ne tourne qu'une fois à la fois.

## Lancer un workflow depuis un agent

Un workflow publié dont le déclencheur est « Appel par un agent » se lance par l'outil `run_workflow` : vos agents le proposent, et les outils branchés sur le serveur MCP de Yaide aussi (voir le chapitre « Les serveurs MCP »). L'agent donne le nom du workflow et, s'il veut, un texte d'entrée. L'outil n'attend pas la fin de l'exécution.
