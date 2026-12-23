# Les whiteboards

Un whiteboard est une surface libre, sans bord, où vous posez des boîtes de texte et les reliez par des liens. Il sert à dessiner une idée, un schéma ou un flux. Il s'enregistre dans un fichier `.jdiag`.

## Créer et ouvrir un whiteboard

Faites un clic droit sur un dossier de la vue « Fichiers », choisissez « Nouveau… » puis « Nouveau whiteboard ». Tapez le chemin, sans l'extension si vous voulez : `.jdiag` s'ajoute. Le whiteboard s'ouvre dans un onglet. Pour ouvrir un whiteboard existant, cliquez sur son fichier.

![Un whiteboard : trois boîtes de couleurs différentes reliées par des liens, dont un porte le texte « validé ».](images/whiteboard-surface.png)

## Poser et déplacer des boîtes

- Double-cliquez sur une partie vide pour y poser une boîte, ou cliquez sur « Ajouter une boîte ».
- Double-cliquez sur une boîte pour écrire son texte. Entrée va à la ligne, Échap termine.
- Glissez une boîte pour la déplacer, ou utilisez les flèches du clavier (10 px à la fois).
- Pour déplacer plusieurs boîtes ensemble, cliquez sur « Sélection » et tracez un rectangle autour d'elles, ou appuyez sur Ctrl+A pour tout choisir. Glissez ensuite le groupe depuis n'importe quel point, même entre deux boîtes.
- Appuyez sur Ctrl+C pour copier les objets choisis, puis sur Ctrl+V pour les coller, ici ou dans un autre whiteboard.
- Tirez la poignée du coin bas droit pour changer sa taille.
- Suppr efface la boîte choisie et ses liens.

## Relier les boîtes

Approchez le pointeur d'une boîte : des connecteurs apparaissent sur son bord. Glissez l'un d'eux jusqu'à une autre boîte : un lien est créé, et il suit les boîtes quand elles bougent. Double-cliquez sur un lien pour écrire un texte au milieu de son tracé.

## La boîte à outils

La boîte à outils est posée en bas à gauche de la surface. Elle regroupe :

- les outils : « Choisir », « Sélection », les formes (« Rectangle », « Rectangle arrondi », « Cercle », « Losange », « Note », « Texte »), « Symboles », « Lien » et « Flèche » ;
- la couleur, l'opacité, le trait et l'épaisseur ;
- la taille du texte et son style : « Gras », « Italique », « Souligné », « Barré » et la couleur du texte, même sur une partie du texte ;
- la position du texte, le style des liens, le premier plan et l'arrière-plan.

Un outil de forme pose cette forme d'un clic sur la surface, ou la trace d'un glisser. Après chaque objet posé, l'outil revient à « Choisir ». « Flèche » trace une flèche libre, qui ne tient à aucune boîte.

## Les symboles

Cliquez sur « Symboles » dans la boîte à outils : un dialogue montre les symboles, comme « Base de données », « Serveur », « Nuage » ou « Personne ». Choisissez-en un, puis cliquez sur la surface pour le poser. À la fin de la grille, « Point » (un petit disque plein) et « Barre » (une barre pleine) se posent de la même façon, sans texte.

![Le dialogue « Symboles » : la grille des symboles, chacun avec son dessin et son nom.](images/whiteboard-symboles.png)

## Ranger les liens et les boîtes

Deux boutons, à droite des onglets, rangent le whiteboard ouvert.

- « Router les liens » refait le tracé de tous les liens : ils évitent les boîtes, les images et, si possible, les flèches libres. Ils se répartissent le long des côtés des boîtes et se croisent le moins possible. « Réorganiser les boîtes » replace les boîtes pour que le schéma se lise mieux.
- Choisissez d'abord des boîtes ou une image : les boutons deviennent « Router les liens de la sélection » et « Réorganiser les boîtes choisies ». Ils n'agissent que sur elles, sur leurs liens et sur les liens qui passent dessus.
- Ctrl+Z défait un routage ou une réorganisation en un seul pas, Ctrl+Y le rétablit.

Pour ajuster un lien à la main, choisissez-le. Les poignées au milieu des segments d'un lien coudé ou courbe choisi ajustent son tracé : glissez-en une pour déplacer ce segment.

Les agents de Yaide lisent et écrivent les whiteboards avec les outils `whiteboard_read`, `whiteboard_write` et `whiteboard_layout`.

## Se déplacer, zoomer, annuler

- Glissez une partie vide, hors d'un groupe choisi, ou utilisez la molette, pour déplacer la vue.
- Ctrl+molette zoome, de 25 % à 400 %. Les boutons « Zoom arrière », « Zoom avant » et « Tout afficher » font de même au clavier.
- Ctrl+Z annule le dernier changement, Ctrl+Y le rétablit.
- Chaque changement s'enregistre tout seul dans le fichier : pas besoin de Ctrl+S.

## Coller un diagramme mermaid

Copiez un diagramme mermaid, cliquez sur la surface, puis appuyez sur Ctrl+V : le whiteboard est recréé à partir du diagramme. Ctrl+Maj+V recrée le dessin seul et garde le modèle du whiteboard. Ctrl+Z rend le whiteboard d'avant.

## Coller une image

Copiez une image, une capture d'écran ou un fichier image de l'explorateur de Windows, cliquez sur la surface, puis appuyez sur Ctrl+V, ou faites un clic droit et choisissez « Coller ». L'image se place au centre.

Vous pouvez aussi glisser une image (PNG, JPEG, GIF ou WebP) depuis la vue « Fichiers » jusque sur la surface : elle se place là où vous la lâchez. Son fichier ne bouge pas.

Tirez le carré de son coin pour changer sa taille : ses proportions sont gardées. Reliez-la comme une boîte.

Les images sont enregistrées dans le whiteboard, qui ne peut pas dépasser 20 Mo.

## Copier vers Klaxoon

Sélectionnez des boîtes, faites un clic droit sur la surface et choisissez « Copier au format Klaxoon ». Collez ensuite dans Klaxoon.

## Chercher et changer de thème

Ctrl+F cherche dans le texte des boîtes et des liens (voir le chapitre « Rechercher et remplacer »). Le bouton « Thème clair du whiteboard » passe tous les whiteboards en clair ou en sombre.
