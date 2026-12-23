# Tableurs et graphiques

Yaide ouvre un fichier `.csv` comme un tableur, ouvre les classeurs Excel et OpenOffice, et dessine des graphiques en image. Ce chapitre dit comment modifier une grille, créer un classeur, copier des cellules et tracer un graphique.

Un fichier `.csv` s'ouvre comme une grille de cellules que vous modifiez sur place, sans voir les virgules ni les guillemets du fichier.

## Ouvrir un fichier CSV

Cliquez sur un fichier `.csv` dans la vue « Fichiers ». Le bouton « Mode hybride », à droite des onglets, est enfoncé : le tableur est affiché. La première rangée sert d'en-tête. Yaide reconnaît le séparateur tout seul : le point-virgule des fichiers de tableurs français, sinon la virgule.

![Le tableur d'un fichier CSV : une grille de trois colonnes, « nom », « ville » et « montant », dont la première rangée est l'en-tête.](images/tableur-grille.png)

Cliquez sur « Mode hybride » pour revenir au texte du fichier, puis de nouveau pour retrouver la grille. Si le fichier a un guillemet non fermé ou plus de 2 000 lignes, Yaide montre le texte et dit pourquoi.

## Modifier une cellule

Cliquez dans une cellule, ou appuyez sur Entrée ou F2 quand elle est active, puis tapez.

- Entrée valide la saisie.
- Échap l'abandonne.
- Tab valide et passe à la cellule suivante, Maj+Tab à la précédente.
- Les flèches déplacent la cellule active.

Ctrl+Z annule la dernière modification et Ctrl+Y la rétablit, comme dans le texte. Ctrl+S enregistre le fichier. Yaide ne change que la cellule modifiée : le reste du fichier reste tel quel.

## Ajouter et supprimer des lignes et des colonnes

Survolez une bordure de la grille : une aide apparaît. « Insérer une colonne » et « Insérer une ligne » ajoutent une colonne ou une ligne vide à cet endroit. « Supprimer la colonne » et « Supprimer la ligne » les retirent.

## Chercher dans le tableur

Appuyez sur Ctrl+F. Tapez le texte : les cellules qui le contiennent sont marquées et comptées. F3 va à la cellule suivante, Maj+F3 à la précédente, Échap ferme la fenêtre. Ctrl+H ajoute le remplacement (voir le chapitre « Rechercher et remplacer »).

![La fenêtre de recherche posée sur le tableur : le texte tapé et le nombre de cellules trouvées.](images/tableur-recherche.png)

## Thème du tableur

Le bouton « Thème clair du tableur », à droite des onglets, passe tous les tableurs en clair ou en sombre, quel que soit le thème de Yaide. Cliquez de nouveau pour revenir en arrière.

## Les classeurs Excel et OpenOffice

Un fichier `.xlsx` (Excel) ou `.ods` (OpenOffice, LibreOffice) s'ouvre d'un clic dans la vue « Fichiers », ou avec Ctrl+P, dans un onglet à lui, avec sa première feuille. Les onglets en bas de la grille sont les feuilles : cliquez sur l'un d'eux pour changer de feuille, sur « + » pour en ajouter une.

![Un classeur ouvert dans son onglet : la barre « Mise en forme des cellules », la barre de formule, la grille de la feuille « Stats » et les onglets des feuilles « Stats » et « Notes ».](images/classeur-grille.png)

Cliquez sur une cellule et tapez : Entrée valide. La barre de formule montre ce que la cellule contient. Une formule commence par `=` et utilise les fonctions d'Excel et de LibreOffice : `=SUM(B2:B3)`, `=IF(A1>2,"grand","petit")` ; une cellule d'une autre feuille s'écrit `Notes!A1`. Le résultat est recalculé dès que vous validez une saisie. Les changements restent dans l'onglet jusqu'à Ctrl+S : le fichier n'est écrit qu'à ce moment.

La barre « Mise en forme des cellules » règle la police, la taille, le gras, l'italique, le souligné, le barré, les couleurs, les bordures, les alignements, le renvoi à la ligne et le format des nombres. La grille reste sur fond blanc, même en thème sombre, pour que les couleurs du fichier restent celles que les autres tableurs montrent.

Les agents lisent et modifient les classeurs avec deux outils, `spreadsheet_read` et `spreadsheet_write`.

### Créer un classeur

Faites un clic droit sur une ligne de la vue « Fichiers », ou dans sa partie vide, puis « Nouveau… » et « Nouveau classeur ». Tapez le chemin, par exemple `docs/budget` : Yaide ajoute `.ods` s'il manque, crée le fichier avec une feuille vide « Feuil1 » et l'ouvre aussitôt. Un nom déjà pris est refusé.

### Copier et coller des cellules

Choisissez des cellules, puis appuyez sur Ctrl+C. Placez-vous sur une cellule et appuyez sur Ctrl+V : les valeurs, les formules et la mise en forme arrivent à partir de cette cellule. Cela marche d'un classeur à un autre. Avec les autres tableurs (Excel, LibreOffice), seules les valeurs passent, sans la mise en forme. Une ligne en tirets marque les cellules copiées.

Choisissez une plage plus grande que la copie avant Ctrl+V : la copie s'y répète, et les formules s'ajustent à chaque place. Un texte venu d'un autre programme ne se répète pas.

### Changer la taille des colonnes et des lignes

Glissez la séparation d'un en-tête pour changer la largeur d'une colonne ou la hauteur d'une ligne : un trait montre la future limite, Échap abandonne. Un double-clic sur la séparation ajuste la taille au texte le plus long ou au contenu le plus haut.

### Un classeur dans un markdown

Écrivez `![[calc.xlsx]]` dans un document markdown : l'aperçu et le mode hybride montrent en lecture seule les cellules de la première feuille à la place de la balise. Après le nom du fichier, `#` ou `:` choisit la partie à montrer : `![[calc.xlsx:Stats]]` la feuille « Stats », `![[calc.xlsx:Stats:A1:C12]]` les cellules de A1 à C12, `![[calc.xlsx:Stats:A3]]` de A3 à la dernière cellule remplie, `![[calc.xlsx#A1:C12]]` la plage de la première feuille. Yaide cherche le fichier comme une image. Le dessin est celui du fichier enregistré : après un changement dans l'onglet du classeur, faites Ctrl+S pour le voir dans le document. Si le fichier, la feuille ou la plage n'existe pas, ou si la plage est vide ou dépasse 10 000 cellules, la balise reste du texte. Le PDF et le HTML exportés contiennent aussi le dessin.

## Les graphiques

Un graphique est une image `.svg` ou `.png` que Yaide dessine lui-même, sans autre programme. Il en existe neuf types : « Courbes », « Points », « Aires », « Barres », « Barres horizontales », « Barres empilées », « Histogramme », « Secteurs » et « Anneau ».

### Créer un graphique

Dans un classeur, choisissez des cellules. Dans un fichier CSV, le graphique reprend tout le fichier. Faites un clic droit sur une cellule, puis cliquez sur « Créer un graphique… ». Le dialogue « Créer un graphique » s'ouvre, déjà rempli d'après votre choix.

![Le dialogue « Créer un graphique » : le type, le titre, les catégories, une série, le format et le fichier à créer.](images/graphique-dialogue.png)

Réglez le type, le titre et les catégories, puis les séries. Chaque série a un nom et une source : une plage d'un fichier du projet (`ventes.ods:Feuil1:B2:B13`), des valeurs séparées par `;` (`10; 20; 15`) ou une fonction de x (`sin(x)`, avec ses bornes « De » et « À »). Les valeurs d'une série viennent donc de valeurs écrites à la main, d'un CSV, d'un classeur ou d'une fonction. « Ajouter une série » en ajoute une, jusqu'à 20. « Afficher la légende » la montre ou la cache.

Choisissez le « Format » : « SVG » ou « PNG ». Le champ « Fichier » prend le chemin de l'image ; un fichier qui existe déjà est refusé. Cliquez sur « Créer » : l'image s'ouvre dans un onglet.

### Rafraîchir et modifier un graphique

Yaide garde les réglages dans l'image. Faites un clic droit sur elle dans la vue « Fichiers » : « Rafraîchir le graphique » la redessine d'après ses sources, « Modifier le graphique… » rouvre le dialogue avec ses réglages, et « Enregistrer » la réécrit. Un autre nom dans « Fichier » crée une nouvelle image et laisse l'ancienne telle quelle.

Vous n'avez pas besoin de rafraîchir : quand un fichier cité par une plage change, quel que soit celui qui le change, le dessin est refait seul, en quelques secondes, sans message. Pour un classeur ou un CSV ouvert avec des modifications non enregistrées, le graphique suit le fichier enregistré : faites Ctrl+S.

Si un fichier cité n'existe plus, Yaide retire les réglages quand vous ouvrez le menu de l'image, et le dit : l'image reste, mais c'est une image simple, sans les deux commandes du menu.

### Les graphiques des agents

Les agents dessinent et suivent les graphiques avec trois outils : `chart_write` écrit l'image, `chart_read` lit ses réglages et `chart_refresh` la redessine.
