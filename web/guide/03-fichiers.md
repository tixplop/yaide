# Les fichiers du projet

Le panneau « Fichiers » montre l'arborescence de votre projet. Servez-vous-en pour ouvrir, créer, renommer, déplacer, copier et supprimer des fichiers et des dossiers.

![Le panneau « Fichiers » : le nom du projet, la rangée de boutons et l'arborescence avec ses dossiers et ses fichiers.](images/arbre-fichiers.png)

## Ouvrir le panneau

Cliquez sur « Fichiers » dans le rail, à gauche. Cliquez sur un fichier pour l'ouvrir dans l'éditeur : le focus reste sur sa ligne. Appuyez sur Entrée pour l'ouvrir et placer le curseur dans l'éditeur. Cliquez sur un dossier, ou sur son chevron, pour le déplier ou le replier.

Le dossier `.git/` n'est pas affiché. L'arborescence se relit toute seule : un fichier créé dans un shell apparaît en quelques secondes. Dans un dépôt git, la couleur d'un fichier dit son état (modifié, ajouté, non suivi).

## Créer, renommer, supprimer

Les boutons à droite du nom du projet agissent sur la ligne choisie :

- « Nouveau fichier » et « Nouveau dossier » : tapez le chemin, puis cliquez sur « Créer ». Un chemin comme `docs/notes.md` crée aussi le dossier `docs/`.
- « Renommer » (F2) : changez le chemin, puis cliquez sur « Valider ». Changer le dossier du chemin déplace le fichier. Un onglet ouvert suit son fichier.
- « Supprimer » (Suppr) : confirmez en cliquant sur « Supprimer ». La suppression est définitive : il n'y a pas de corbeille.

## Le menu d'une ligne

Faites un clic droit sur une ligne pour ouvrir son menu : « Nouveau… » (fichier, dossier, whiteboard, kanban ou « Nouveau classeur »), « Copier », « Coller », « Renommer », « Supprimer », « Indexer », « Commit », « Ajouter à la base de connaissance… », « Mettre à jour dans la base de connaissance » et « Soumettre à un agent… ». Les trois derniers n'existent que si les agents sont activés. Sur l'image d'un graphique, le menu ajoute « Rafraîchir le graphique » et « Modifier le graphique… ». « Indexer » ajoute le fichier à l'index git. « Commit » vous mène au panneau « Git ». Ces deux commandes demandent un dépôt git. Un clic droit dans la partie vide de l'arbre agit sur le projet entier.

![Le menu d'une ligne de l'arborescence, avec « Nouveau… », « Copier », « Coller », « Renommer » et « Supprimer ».](images/menu-arbre.png)

## Choisir plusieurs lignes

Ctrl+clic ajoute une ligne à la sélection. Maj+clic choisit toutes les lignes entre deux clics. Les fichiers et les dossiers se choisissent de la même façon. « Supprimer » agit aussi sur plusieurs lignes choisies, après une seule confirmation qui les liste. « Copier », le glisser-déposer, l'ajout et la mise à jour dans la base de connaissance, et « Soumettre à un agent… » agissent aussi sur plusieurs lignes.

## Déplacer par glisser-déposer

Glissez une ligne sur un dossier pour l'y déplacer. Dépliez d'abord le dossier visé : il ne s'ouvre pas tout seul. Yaide n'écrase jamais un fichier : si le nom est pris, le déplacement est refusé et il vous le dit.

Glissée sur un whiteboard ouvert, une image y est ajoutée sans être déplacée : voir le chapitre « Les whiteboards ».

## Copier et coller

Choisissez des lignes, puis cliquez sur « Copier » ou appuyez sur Ctrl+C. Choisissez un dossier, puis cliquez sur « Coller » ou appuyez sur Ctrl+V : Yaide crée la copie dans ce dossier, avec tout son contenu.

Cela marche aussi avec l'explorateur de votre bureau :

- Copiez des fichiers dans l'explorateur, puis appuyez sur Ctrl+V sur une ligne de l'arborescence. Les fichiers et les dossiers arrivent dans le projet. Pour coller à la racine du projet, cliquez dans la partie vide sous les fichiers, puis appuyez sur Ctrl+V.
- Dans Yaide, copiez des lignes, puis collez-les dans l'explorateur de Windows. Cela demande que Yaide tourne sous WSL.

Une jauge de la barre d'état montre l'avancée d'un collage venu de l'explorateur ; elle disparaît à la fin.

Sur macOS, remplacez Ctrl par Cmd.

## Suivre le fichier actif

Cliquez sur « Suivre le fichier actif » pour que l'arborescence choisisse toute seule la ligne du fichier affiché dans l'éditeur, quand vous changez d'onglet ou ouvrez un fichier. Cliquez de nouveau pour arrêter. Yaide garde ce choix dans votre navigateur.
