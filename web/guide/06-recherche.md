# Rechercher et remplacer

Yaide cherche un texte dans tous les fichiers du projet, ou dans le fichier que vous modifiez, et peut le remplacer.

## Chercher dans tous les fichiers

Cliquez sur « Recherche » dans le rail, tapez le texte, puis appuyez sur Entrée. Les résultats sont groupés par fichier, avec le numéro de ligne et le texte trouvé en couleur. Cliquez sur un résultat pour ouvrir le fichier à cette ligne.

![Le panneau « Recherche » : le champ « Rechercher » et les résultats groupés par fichier, avec le texte trouvé mis en évidence.](images/recherche-fichiers.png)

La recherche ne tient pas compte des majuscules. Elle saute les fichiers binaires, ceux de plus de 5 Mo et ceux que git ignore. Elle s'arrête à 500 résultats et le dit : précisez alors votre recherche.

## Chercher dans le fichier ouvert

Appuyez sur Ctrl+F dans l'éditeur d'un fichier markdown ou CSV, ou dans un whiteboard. Une fenêtre de recherche s'ouvre en haut du fichier :

- Tapez le texte : les occurrences sont marquées, avec leur nombre.
- F3 va à l'occurrence suivante, Maj+F3 à la précédente.
- Échap ferme la fenêtre.

Sur un autre type de fichier, Ctrl+F garde le rôle du navigateur.

## Remplacer

Appuyez sur Ctrl+H, dans l'éditeur de n'importe quel fichier, dans un tableur CSV ou dans un whiteboard. Le champ « Remplacer par » apparaît sous le champ de recherche :

- « Remplacer » change l'occurrence courante. Entrée fait de même.
- « Tout remplacer » change toutes les occurrences d'un coup.

Sur macOS, Ctrl+H s'écrit aussi avec Ctrl, pas avec Cmd.

![La fenêtre de recherche et de remplacement d'un fichier : les champs « Rechercher » et « Remplacer par », les boutons « Respecter la casse » et « Expression régulière ».](images/recherche-document.png)

## Casse et expression régulière

Deux boutons suivent le champ de recherche :

- « Respecter la casse » : « Note » ne trouve plus « note ».
- « Expression régulière » : le texte devient une expression régulière. Par exemple `\d+` trouve les nombres.

Les deux boutons sont relâchés à chaque ouverture de la fenêtre. Un clic sur l'un d'eux relance la recherche tout de suite.
