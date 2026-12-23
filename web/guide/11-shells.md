# Les shells

Un shell est un terminal ouvert dans le dossier du projet, avec votre `$SHELL` (ou `/bin/sh` à défaut). Yaide n'en lance jamais de lui-même : vous ouvrez le vôtre quand vous en avez besoin.

## Ouvrir et fermer un shell

Les commandes des shells sont dans le rail de gauche, en icônes.

![Le rail de gauche : les boutons « Nouveau shell », « Réduire le shell », « Shells réduits » et « Fermer le shell ».](images/shell-rail.png)

Cliquez sur « Nouveau shell » : un onglet « shell 1 » s'ouvre et le focus va dans le terminal. Un second clic ouvre « shell 2 », avec sa propre session. Le nombre de shells ouverts s'affiche sur l'icône.

![La zone des shells : les onglets « shell 1 » et « shell 2 », et le terminal de « shell 2 » après une commande.](images/shell-zone.png)

Pour fermer un shell, tapez `exit`, ou cliquez sur « Fermer le shell », ou sur la croix de son onglet. Avec le bouton ou la croix, Yaide demande confirmation : fermer un shell arrête ses programmes, sans retour possible. Quand le dernier shell est fermé, la zone des shells disparaît, sauf si l'onglet « Logs » ou « Processus » est ouvert.

## Travailler dans un shell

Quand le focus est dans un shell, toutes les touches vont au shell, Ctrl+S et Ctrl+P compris. Pour en sortir au clavier, tapez Ctrl+Maj+F : le focus passe sur le rail.

Les programmes plein écran, comme `vim` ou `top`, s'affichent à la bonne taille. Glissez la poignée au-dessus de la zone pour la hauteur que vous voulez.

Le bouton « Thème clair des shells » passe tous les shells en clair ou en sombre.

Un programme du terminal peut copier dans le presse-papiers, sans pouvoir le lire : votre presse-papiers reste privé.

Glisser à la souris sélectionne le texte, même dans `vi` ou `htop` ; Ctrl+C le copie, et un clic simple va au programme.

Glissez un onglet dans la barre pour changer l'ordre des shells.

## Réduire un shell

Cliquez sur « Réduire le shell » pour mettre de côté le shell actif sans l'arrêter : son programme continue de tourner. Quand plus aucun onglet n'est visible dans la zone des shells, elle disparaît et l'éditeur prend toute la hauteur.

![Le menu « Shells réduits », qui liste « shell 2 » à côté du bouton.](images/shell-reduits.png)

Cliquez sur « Shells réduits » pour voir la liste, puis choisissez un shell : son onglet revient à sa place.

## Les shells restent là

Fermez le navigateur : vos shells continuent de tourner sur le serveur. Revenez plus tard, la page les reprend avec leur affichage récent (le dernier Mo de sortie).

Quand vous arrêtez Yaide, ses shells sont arrêtés avec lui. Au prochain lancement, un message dit « Yaide a été arrêté. 2 shells ont été fermés. », et reste jusqu'au clic sur « Fermer ».

Pour lancer un shell avec des variables d'environnement, voir le chapitre « Configuration et environnements ».

## Voir les processus

Le bouton « Processus » de la barre d'état ouvre un onglet dans la zone des shells. Il liste les programmes lancés par Yaide : les shells et ce qu'ils lancent, les sessions Claude et les serveurs. Le tableau a quatre colonnes : « PID », « Commande », « Mémoire » et « CPU ». Il se relit toutes les 2 secondes.

![L'onglet « Processus » : le tableau des programmes lancés par Yaide, avec les deux shells, la ligne `sleep 300` choisie, et le bouton « Arrêter le processus ».](images/processus.png)

Cliquez sur une ligne pour la choisir. Le bouton « Arrêter le processus » arrête la ligne choisie, sans confirmation.

Au survol, l'info-bulle du bouton « Processus » donne le CPU et la mémoire de Yaide lui-même.
