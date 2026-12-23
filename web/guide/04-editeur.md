# L'éditeur et ses onglets

L'éditeur ouvre vos fichiers dans des onglets, colore le code et garde votre texte. Il montre aussi les images.

![La barre d'onglets de l'éditeur : trois fichiers ouverts, dont un modifié, marqué d'un point.](images/onglets.png)

## Ouvrir un fichier

Double-cliquez sur un fichier de l'arborescence, ou appuyez sur Ctrl+P et tapez quelques lettres de son nom. Un fichier n'est ouvert qu'une fois : l'ouvrir de nouveau revient à son onglet.

- Le code est coloré pour la plupart des langages (Rust, JavaScript, Python, Go, HTML, CSS, JSON, YAML, Markdown, SQL, shell…). Les autres fichiers s'affichent en texte simple.
- Une image (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO) s'ouvre dans un onglet d'image.
- Un fichier SVG s'ouvre en texte et a, comme un fichier HTML, « Mode hybride » et « Aperçu » : l'aperçu montre le dessin seul, le mode hybride le texte et le dessin côte à côte.
- Un fichier binaire, ou de plus de 5 Mo, ne s'ouvre pas : Yaide le dit.

## Sauvegarder

Appuyez sur Ctrl+S. Un point sur l'onglet dit que le fichier a des modifications non sauvegardées. Fermez un onglet modifié : Yaide demande « Sauvegarder », « Abandonner » ou « Annuler ».

Un whiteboard ou un kanban s'enregistre tout seul à chaque changement. Un point sur son onglet dit que Yaide n'a pas encore pu l'écrire : la connexion est perdue, l'écriture est refusée ou une question attend votre réponse.

Même sans sauvegarder, Yaide garde votre texte dans le navigateur moins d'une seconde après la frappe. Si vous rechargez la page, vous le retrouvez.

## Quand le fichier change sur le disque

Yaide relit les fichiers ouverts toutes les 3 secondes. Si un fichier change ailleurs, par exemple dans un shell, et que vous aviez des modifications, une question s'affiche : « Garder ma version » ou « Prendre celle du disque ». Si le fichier est supprimé, son onglet reste avec son texte ; Ctrl+S le recrée.

## Le menu d'un onglet

Faites un clic droit sur un onglet : « Renommer l'onglet… », « Fermer les autres onglets » et « Fermer tous les onglets ». Renommer l'onglet ne renomme pas le fichier sur le disque : pour cela, voir le chapitre « Les fichiers du projet ». Laissez le nom vide pour reprendre le nom d'origine.

![Le menu d'un onglet : « Renommer l'onglet… », « Fermer les autres onglets » et « Fermer tous les onglets ».](images/menu-onglet.png)

## Ranger les onglets

- Glissez un onglet sur la barre d'onglets, entre deux autres, pour changer son ordre.
- Glissez un onglet sur le bord du contenu : l'éditeur se coupe en deux groupes, côte à côte ou l'un sur l'autre. Un onglet n'est que dans un groupe à la fois.
- Glissez la poignée entre deux groupes pour changer leur taille. Yaide garde la disposition au rechargement.

## Formater et exporter

Appuyez sur Ctrl+P, puis tapez `>` pour lister les commandes. Deux concernent le fichier actif :

- « Formater le document » : remet en forme le fichier, quand son type le permet.
- « Exporter en PDF » : écrit le document en PDF. Pour un markdown, on choisit d'abord le format (A4 ou Lettre US), l'orientation et les marges.
- « Exporter en HTML » : écrit le document en un seul fichier HTML, qui s'ouvre sans connexion ; vous choisissez la largeur, la taille du texte et le thème.

Dans un markdown, `![[suivi.jkbn]]` montre le kanban `suivi.jkbn` comme une image, et les deux exports le gardent.
