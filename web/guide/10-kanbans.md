# Les kanbans

Un kanban est un tableau de colonnes et de cartes pour suivre un travail : « À faire », « En cours », « Fait ». Il s'enregistre dans un fichier `.jkbn`, que Yaide écrit toujours de la même façon, pour des différences lisibles dans git.

## Créer un kanban

Faites un clic droit sur un dossier de la vue « Fichiers », choisissez « Nouveau… » puis « Nouveau kanban ». Tapez le chemin : `.jkbn` s'ajoute si vous l'oubliez. Le kanban s'ouvre dans un onglet, en mode « Édition ».

Un seul bouton, l'engrenage « Mode Édition », à droite des onglets, passe d'un mode à l'autre : pressé, vous êtes en mode « Édition » ; relâché, en mode « Utilisation ». Un kanban qui a des colonnes s'ouvre en « Utilisation », un kanban vide en « Édition ».

En mode « Édition », vous préparez le tableau :

- « Ajouter une colonne » ajoute une colonne à droite. Son nom est un champ : tapez le vôtre. Le titre d'une colonne s'affiche avec une majuscule : « à faire » devient « À faire ». Le fichier garde le nom tel qu'il est écrit.
- « Ajouter une swimlane » ajoute un rang en bas, qui traverse toutes les colonnes. Les cartes déjà là passent dans la première swimlane. Les swimlanes sont posées sur un fond teinté, et les colonnes sont séparées par un trait fin.
- Chaque colonne et chaque swimlane a un bouton pour la supprimer. Si cela doit effacer des cartes, Yaide demande d'abord confirmation. Supprimer la dernière swimlane garde les cartes.

![Un kanban en mode « Utilisation » : le bouton « Mode Édition » à droite des onglets, trois colonnes, « À faire », « En cours » et « Fait », deux swimlanes sur leur fond teinté et leurs cartes numérotées « T-1 », « T-2 » et « T-3 », dont une colorée, avec son échéance et sa complexité.](images/kanban-tableau.png)

## Gérer les cartes

Passez en mode « Utilisation ». Dans chaque colonne, cliquez sur « Ajouter une carte » : le dialogue « Nouvelle carte » demande un « Nom », une « Description », une « Couleur », une « Complexité » et une « Échéance ». Cliquez sur « Créer » : la carte va à la fin de la colonne.

![Le dialogue « Nouvelle carte » : les champs « Nom », « Description », « Couleur », « Complexité » et « Échéance », puis les boutons « Annuler » et « Créer ».](images/kanban-nouvelle-carte.png)

- Double-cliquez sur une carte, ou appuyez sur Entrée quand elle a le focus, pour la modifier. « Valider » enregistre le changement, « Supprimer la carte » demande confirmation, puis retire la carte.
- « Complexité » donne la taille de la carte : « Aucune », « XS », « S », « M », « L », « XL » ou « XXL ». « Échéance » est une date : choisissez-la dans le champ, ou cliquez sur « Vider l'échéance » pour la retirer.
- Sur la carte, la ligne du bas montre l'échéance, puis la complexité à sa droite, dans le coin. Une carte sans l'une ni l'autre n'a pas cette ligne.
- Glissez une carte vers une autre colonne, ou vers une autre place de sa colonne.
- Au clavier, Maj+Haut et Maj+Bas montent et descendent la carte. Maj+Gauche et Maj+Droite la mettent à la fin de la colonne voisine.

Chaque changement s'enregistre tout seul dans le fichier : pas besoin de Ctrl+S.

## Annuler un changement

Cliquez sur le tableau, puis appuyez sur Ctrl+Z : le dernier changement est annulé, même la suppression d'une carte ou d'une colonne. Ctrl+Y le rétablit.

Yaide garde les 100 derniers changements, dans les deux modes. Il les oublie quand vous fermez l'onglet, quand vous rechargez la page ou quand le tableau est repris du disque.

## Numéroter les cartes

Passez en mode « Édition » et tapez un modèle dans le champ « Numérotation des cartes », par exemple :

```
T-{n}
```

Yaide remplace `{n}` par le numéro de la carte : « T-1 », « T-2 »… Un modèle sans `{n}` reçoit le numéro à la fin : `T-` donne aussi « T-1 ». Pour retirer les identifiants, videz le champ.

![Le mode « Édition » d'un kanban : le champ « Numérotation des cartes » à `T-{n}`, puis les têtes des colonnes « à faire », « en cours » et « fait » et les swimlanes « Équipe A » et « Équipe B ».](images/kanban-edition.png)

L'identifiant s'affiche au-dessus du nom de la carte. Le numéro d'une carte ne change plus, même si vous la déplacez.

## Les agents et les kanbans

Les agents de Yaide lisent et modifient un kanban avec les outils `kanban_read` et `kanban_write`.

## Dans un markdown

Écrivez `![[suivi.jkbn]]` dans un document markdown : l'aperçu montre le tableau enregistré, et les exports en PDF et en HTML du document l'incluent.
