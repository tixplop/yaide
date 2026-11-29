# Les kanbans

Un kanban est un tableau de colonnes et de cartes pour suivre un travail : « À faire », « En cours », « Fait ». Il s'enregistre dans un fichier `.jkbn`, que Yaide écrit toujours de la même façon, pour des différences lisibles dans git.

## Créer un kanban

Faites un clic droit sur un dossier de la vue « Fichiers », choisissez « Nouveau… » puis « Nouveau kanban ». Tapez le chemin : `.jkbn` s'ajoute si vous l'oubliez. Le kanban s'ouvre dans un onglet, en mode « Édition ».

Deux boutons, à droite des onglets, choisissent le mode : « Édition » et « Utilisation ». Un kanban qui a des colonnes s'ouvre en « Utilisation », un kanban vide en « Édition ».

En mode « Édition », vous préparez le tableau :

- « Ajouter une colonne » ajoute une colonne à droite. Son nom est un champ : tapez le vôtre.
- « Ajouter une swimlane » ajoute un rang en bas, qui traverse toutes les colonnes. Les cartes déjà là passent dans la première swimlane.
- Chaque colonne et chaque swimlane a un bouton pour la supprimer. Si elle a des cartes, Yaide demande d'abord confirmation.

![Un kanban en mode « Utilisation » : trois colonnes, « À faire », « En cours » et « Fait », et leurs cartes, certaines colorées.](images/kanban-tableau.png)

## Gérer les cartes

Passez en mode « Utilisation ». Dans chaque colonne, cliquez sur « Ajouter une carte » : le dialogue « Nouvelle carte » demande un « Nom », une « Description » et une « Couleur ». Cliquez sur « Créer » : la carte va à la fin de la colonne.

![Le dialogue « Nouvelle carte » : les champs « Nom », « Description » et « Couleur », puis les boutons « Annuler » et « Créer ».](images/kanban-nouvelle-carte.png)

- Double-cliquez sur une carte, ou appuyez sur Entrée quand elle a le focus, pour la modifier. « Valider » enregistre le changement, « Supprimer la carte » retire la carte.
- Glissez une carte vers une autre colonne, ou vers une autre place de sa colonne.
- Au clavier, Maj+Haut et Maj+Bas montent et descendent la carte. Maj+Gauche et Maj+Droite la mettent à la fin de la colonne voisine.

Les changements restent dans l'onglet, avec son point de modification, jusqu'à Ctrl+S. Fermez l'onglet sans enregistrer : le fichier reste comme avant.
