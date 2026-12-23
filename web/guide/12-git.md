# Git et les worktrees

La vue Git montre les changements du projet, les indexe, crée les commits et change de branche. Elle demande que `git` soit installé sur le serveur.

## Voir les changements

Cliquez sur « Git » dans le rail de gauche. Le panneau montre la branche, le champ « Message », le bouton « Commit », puis les fichiers « Modifications indexées » et « Modifications ». Chaque ligne porte une lettre à droite : M modifié, U nouveau, A ajouté (indexé), D supprimé, R renommé, C conflit.

![Le panneau Git : le choix « Worktree », la branche avec ses boutons, le champ « Message », « Commit », deux fichiers modifiés et le début de « Historique ».](images/git-panneau.png)

Cliquez sur un fichier pour voir son diff dans un onglet en lecture seule. Ouvrir un autre diff remplace cet onglet.

![Le diff de « README.md » : la ligne ajoutée est précédée de « + ».](images/git-diff.png)

La branche courante est aussi dans la barre d'état. L'arborescence colore les fichiers selon leur statut, et un changement fait dans un shell apparaît tout seul en quelques secondes.

## Indexer et valider

Sur une ligne, cliquez sur « Indexer » (ou tapez I) pour mettre le fichier dans le prochain commit. Écrivez un message, puis cliquez sur « Commit » ou tapez Ctrl+Entrée dans le champ. Sans fichier indexé ou sans message, Yaide refuse et dit pourquoi.

## Branches, pull et push

Choisissez une branche locale dans la liste « Branche » : le changement part dès le choix. Créer une branche se fait dans un shell. Pour la supprimer, utilisez « Supprimer une branche » : Yaide demande confirmation et git refuse une branche pas encore fusionnée.

« Pull » et « Push » lancent la commande. Si git refuse ou veut un mot de passe, le message de git s'affiche et vous renvoie vers le shell.

## Lire l'historique

Sous les changements, la section « Historique » liste les commits, du plus récent au plus ancien. Chaque ligne montre le graphe des branches, l'étiquette « HEAD » sur le commit courant, les branches et les tags posés sur le commit, puis le début du message. Survolez une ligne : l'info-bulle donne le hash court, l'auteur, la date et le message entier. Les 500 derniers commits sont affichés. La section suit les commits faits dans un shell, en quelques secondes.

![La section « Historique » du panneau Git : le graphe des commits, l'étiquette « HEAD » sur « main », les branches « fonction » et « essai » et le tag « v1 ».](images/git-historique.png)

Cliquez sur une ligne, ou tapez Entrée : l'onglet « Comparer avec » s'ouvre. À gauche, vos fichiers sur le disque ; à droite, les fichiers du commit. Choisissez un fichier dans la liste « Fichiers qui diffèrent » pour voir ses différences. Choisir un autre commit change le même onglet.

Pour revenir à la version du commit, cliquez sur « Reprendre ce bloc du commit » à côté d'un bloc : il remplace le texte du disque. Ctrl+Z défait le report, Ctrl+S écrit le fichier.

## Travailler dans un worktree

Un worktree est un autre dossier de travail du même dépôt, sur sa propre branche. Créez-le dans un shell :

```
git worktree add ../essai -b essai
```

Quelques secondes plus tard, la liste « Worktree » apparaît dans les vues « Fichiers » et « Git ». Les deux listes vont ensemble : choisir « essai » dans l'une la change dans l'autre.

![La vue « Fichiers » sur le worktree « essai » : son arborescence et son nom en tête.](images/git-worktree.png)

Tant que « essai » est choisi, l'arborescence, la création de fichiers, les changements, les commits et la barre d'état agissent dans ce worktree. L'ouverture rapide et la recherche restent sur le projet. Après un rechargement de la page, c'est de nouveau le projet qui est choisi.

Pour retirer un worktree, choisissez-le puis cliquez sur « Supprimer le worktree ». Le projet lui-même ne se supprime pas, et git refuse un worktree qui a des changements.
