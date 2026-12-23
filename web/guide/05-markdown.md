# Écrire en markdown

Un fichier markdown (`.md`) s'écrit en texte simple, et Yaide le montre mis en forme : titres, listes, tableaux, images et diagrammes.

![Un fichier markdown en mode hybride, avec la barre « Mise en forme » au-dessus du texte : titre, tableau rendu et cases à cocher.](images/hybride.png)

## Le mode hybride

À l'ouverture, un fichier markdown est en mode hybride : le texte est mis en forme dans l'éditeur même. Seule la ligne où se trouve le curseur reste en texte brut, pour que vous la modifiez. Le bouton « Mode hybride » l'active ou le désactive, onglet par onglet.

## L'aperçu

Cliquez sur « Aperçu » pour voir le document rendu à côté du texte. L'aperçu suit votre frappe. Cliquez de nouveau pour le masquer. Un clic sur un lien de l'aperçu le suit. Un fichier HTML a aussi un « Aperçu » : il montre la page, mise à jour à chaque sauvegarde. Une copie faite dans l'aperçu d'un HTML garde son style au collage.

## La barre « Mise en forme »

Au-dessus d'un fichier markdown en mode hybride, la barre « Mise en forme » a un bouton pour chaque élément : « Titre », « Gras », « Italique », « Souligné », « Barré », « Code en ligne », « Lien », « Image », « Whiteboard », « Citation », « Liste à puces », « Liste numérotée », « Bloc de code », « Tableau » et « Séparateur ». Sélectionnez du texte, puis cliquez sur un bouton.

Les raccourcis : Ctrl+B pour le gras, Ctrl+I pour l'italique, Ctrl+U pour le souligné. Sur macOS, remplacez Ctrl par Cmd.

## Les tableaux

Un tableau s'affiche comme un vrai tableau. Cliquez dans une cellule pour la modifier : Entrée valide, Tab passe à la cellule suivante. Les disques sur les bords du tableau ajoutent une ligne ou une colonne.

## Les cases à cocher

Écrivez `- [ ] à faire` pour une case vide et `- [x] fait` pour une case cochée. Cliquez sur la case, dans l'aperçu ou en mode hybride, pour la cocher : Yaide change le texte du fichier, et Ctrl+Z annule.

Les listes imbriquées se distinguent par leur retrait et leur puce : « • », « ◦ » puis « ▪ ».

## Les liens

Dans l'aperçu, cliquez sur un lien pour le suivre. En mode hybride, un clic place le curseur : appuyez sur Ctrl+clic pour suivre le lien.

## Les images et les whiteboards

Écrivez `![[logo.png]]` pour afficher l'image `logo.png` du projet. Écrivez `![[plan.jdiag]]` pour afficher un whiteboard, `![[calc.xlsx]]` pour afficher les cellules d'un classeur (voir le chapitre « Tableurs et graphiques »). Yaide cherche d'abord à côté du document, puis dans tout le projet. Comme les images, les whiteboards et les classeurs, un kanban s'affiche par sa balise : `![[suivi.jkbn]]`. Le document ouvert se redessine quand ces fichiers changent sur le disque, sans perdre votre place ni votre texte. Le PDF exporté contient les images, les whiteboards, les kanbans et les classeurs.

Pour régler la taille et la place d'une image, d'un whiteboard ou d'un kanban, ajoutez des options après un `:`, par exemple `![[logo.png:w=320px;align=center]]`. Séparez-les par `;`.

- `w` donne la largeur et `h` la hauteur. La largeur peut aussi s'écrire en %, comme `w=50%`.
- `align` vaut `left`, `center` ou `right` : l'image est alors seule sur sa rangée.

Pour un classeur, ces options ne valent pas : le `:` choisit la feuille.

## Les diagrammes mermaid

Un bloc de code de langage `mermaid` s'affiche comme le diagramme qu'il décrit, dans l'aperçu et en mode hybride. Écrivez le langage `mermaid` après les trois accents graves qui ouvrent le bloc, comme sur GitHub. Placez le curseur dans le bloc pour le modifier.

## Les couleurs

Les couleurs du rendu se règlent pour chaque type d'élément et pour chaque thème, dans « Configuration » : voir le chapitre « Configuration et environnements ».
