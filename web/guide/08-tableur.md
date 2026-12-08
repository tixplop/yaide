# Les fichiers CSV en tableur

Yaide ouvre un fichier `.csv` comme un tableur : une grille de cellules que vous modifiez sur place, sans voir les virgules ni les guillemets du fichier.

## Ouvrir un fichier CSV

Double-cliquez sur un fichier `.csv` dans la vue « Fichiers ». Le bouton « Mode hybride », à droite des onglets, est enfoncé : le tableur est affiché. La première rangée sert d'en-tête. Yaide reconnaît le séparateur tout seul : le point-virgule des fichiers de tableurs français, sinon la virgule.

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

Un fichier `.xlsx` (Excel) ou `.ods` (OpenOffice, LibreOffice) s'ouvre en double-cliquant dessus dans la vue « Fichiers », ou avec Ctrl+P, dans un onglet à lui, avec sa première feuille. Les onglets en bas de la grille sont les feuilles : cliquez sur l'un d'eux pour changer de feuille, sur « + » pour en ajouter une.

![Un classeur ouvert dans son onglet : la barre « Mise en forme des cellules », la barre de formule, la grille de la feuille « Stats » et les onglets des feuilles « Stats » et « Notes ».](images/classeur-grille.png)

Cliquez sur une cellule et tapez : Entrée valide. La barre de formule montre ce que la cellule contient. Une formule commence par `=` et utilise les fonctions d'Excel et de LibreOffice : `=SUM(B2:B3)`, `=IF(A1>2,"grand","petit")` ; une cellule d'une autre feuille s'écrit `Notes!A1`. Le résultat est recalculé à chaque frappe. Les changements restent dans l'onglet jusqu'à Ctrl+S : le fichier n'est écrit qu'à ce moment.

La barre « Mise en forme des cellules » règle la police, la taille, le gras, l'italique, le souligné, le barré, les couleurs, les bordures, les alignements, le renvoi à la ligne et le format des nombres. La grille reste sur fond blanc, même en thème sombre, pour que les couleurs du fichier restent celles que les autres tableurs montrent.

Les agents lisent et modifient les classeurs avec deux outils, `spreadsheet_read` et `spreadsheet_write`.

### Un classeur dans un markdown

Écrivez `![[calc.xlsx]]` dans un document markdown : l'aperçu et le mode hybride montrent en lecture seule les cellules de la première feuille à la place de la balise. Après le nom du fichier, `#` ou `:` choisit la partie à montrer : `![[calc.xlsx:Stats]]` la feuille « Stats », `![[calc.xlsx:Stats:A1:C12]]` les cellules de A1 à C12, `![[calc.xlsx:Stats:A3]]` de A3 à la dernière cellule remplie, `![[calc.xlsx#A1:C12]]` la plage de la première feuille. Yaide cherche le fichier comme une image. Le dessin est celui du fichier enregistré : après un changement dans l'onglet du classeur, faites Ctrl+S pour le voir dans le document. Si le fichier, la feuille ou la plage n'existe pas, ou si la plage est vide ou dépasse 10 000 cellules, la balise reste du texte. Le PDF et le HTML exportés contiennent aussi le dessin.
