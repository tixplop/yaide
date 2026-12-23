# L'écran de Yaide

L'écran de Yaide range tout ce dont vous avez besoin en zones : repérez-les, repliez celles qui gênent, agrandissez les autres, changez de thème et suivez ce qui se passe.

![L'écran de Yaide : la barre de titre, le rail et le panneau à gauche, un fichier ouvert au centre, un shell dessous et la barre d'état en bas.](images/ecran-entier.png)

## Les zones

- En haut, la barre de titre : le nom du projet, qui ouvre la recherche rapide, et les boutons « Guide utilisateur », « Replier le panneau », « Replier les shells », « Thème clair », « Déconnexion » et « Arrêter Yaide ».
- À gauche, le rail, puis le panneau.
- Au centre, l'éditeur. Les shells sont dessous.
- À droite, un second rail avec les boutons de l'agent, de Claude et d'opencode, puis, en bas, « Workflows », « Base de connaissance » et « Serveurs MCP ».
- En bas, la barre d'état.

## Le rail et le panneau

Le rail à gauche choisit ce que le panneau montre : « Fichiers », « Recherche », « Git » ou « Problèmes ».

![Le rail et le panneau « Fichiers » avec l'arborescence du projet.](images/rail-et-panneau.png)

Cliquez sur une icône du rail pour changer de vue. Quand le focus est sur le rail, les touches F, R, G et P choisissent « Fichiers », « Recherche », « Git » et « Problèmes ».

## Replier et agrandir

- « Replier le panneau » cache le panneau. Le même bouton le déplie.
- « Replier les shells » cache la zone des shells.
- Glissez la poignée entre deux zones pour changer leur taille. Quand le focus est sur une poignée, les flèches la déplacent.

Yaide garde les replis et les tailles dans votre navigateur : vous les retrouvez au rechargement.

## Les couleurs et le logo

Les icônes des rails et de la barre d'état sont en couleur : cela aide à les reconnaître d'un coup d'œil, sans rien dire de l'état. Un clic sur le logo de la barre de titre ouvre « À propos de Yaide » : la version et une présentation de Yaide. Le logo et l'icône de l'onglet du navigateur prennent la couleur du projet, pour le reconnaître parmi vos onglets. Pour la changer, voir « Couleur de l'onglet » dans le chapitre « Configuration et environnements ».

## Changer de thème

Cliquez sur « Thème clair » pour passer au thème clair. Cliquez de nouveau dessus pour revenir au thème sombre. Yaide garde votre choix dans votre navigateur.

## Ouvrir un fichier vite

Appuyez sur Ctrl+P, ou cliquez sur le nom du projet dans la barre de titre. Tapez quelques lettres du nom d'un fichier, puis appuyez sur Entrée pour l'ouvrir.

![L'ouverture rapide : la lettre « r » tapée dans le champ et les fichiers du projet qui la contiennent.](images/ouverture-rapide.png)

Tapez `>` pour lister les commandes de Yaide au lieu des fichiers.

## Lire la barre d'état

La barre d'état, en bas, montre les boutons « Logs » et « Processus », la branche git, la position du curseur, le langage du fichier, « Connecté » ou « Déconnecté », et la version de Yaide.

## Les messages

Yaide dit ce qui se passe dans de petites fenêtres en bas à droite, au-dessus de la barre d'état. On les appelle des toasts.

- Un message d'information ou de réussite part seul au bout de 6 secondes.
- Un message d'alerte ou d'erreur reste jusqu'à ce que vous cliquiez sur « Fermer ».
- Au plus quatre messages sont affichés à la fois.

## Quand la connexion est perdue

Si le serveur ne répond plus, un message d'alerte « Connexion perdue. Modifications gardées. » s'affiche et la barre d'état dit « Déconnecté ». Vos modifications restent gardées dans le navigateur. Pour sauvegarder un fichier, appuyez sur Ctrl+S : la sauvegarde part au retour de la connexion, et le message disparaît. Un whiteboard ou un kanban n'a pas besoin de Ctrl+S : il part tout seul au retour.
