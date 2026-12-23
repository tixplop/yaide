# Démarrer et se connecter

Yaide est l'IDE de l'ère des agents : specs, agents, workflows et code réunis dans un même espace de travail. Un seul binaire Rust, lancé sur votre projet sous Linux ou WSL, et tout s'ouvre dans votre navigateur. Ce chapitre vous apprend à définir votre mot de passe, lancer Yaide et vous connecter, puis à vous déconnecter, l'arrêter et le mettre à jour.

## Définir le mot de passe

Tapez cette commande dans un terminal :

```
yaide passwd
```

Yaide demande le mot de passe deux fois, sans l'afficher. Un mot de passe vide, ou deux saisies différentes, sont refusés : l'ancien mot de passe reste en place.

Un nouveau mot de passe vaut tout de suite pour les instances déjà lancées. Sans terminal, Yaide le lit une fois sur l'entrée standard.

## Lancer Yaide

Donnez le dossier du projet :

```
yaide mon-projet
```

Le port par défaut est 8443. Pour en choisir un autre, ajoutez `--port` :

```
yaide mon-projet --port 9000
```

Si le port est pris, Yaide essaie les 10 suivants et affiche celui qu'il a gardé. Le port choisi ou trouvé est gardé pour le projet : au lancement suivant, sans `--port`, Yaide le reprend. Vous pouvez lancer plusieurs instances, chacune sur son dossier et son port.

Ouvrez ensuite `https://localhost:8443` dans votre navigateur. Depuis une autre machine, écrivez `https://<adresse de la machine>:8443`. N'ouvrez pas `https://0.0.0.0:8443`.

Le certificat est créé au premier lancement et n'est garanti par personne : le navigateur affiche un avertissement. Choisissez « Avancé », puis « Continuer ».

## Se connecter

Tapez le mot de passe dans le champ « Mot de passe », puis cliquez sur « Se connecter » ou appuyez sur Entrée.

![L'écran de connexion : le chemin du projet, le champ « Mot de passe » et le bouton « Se connecter ».](images/connexion.png)

Après 5 échecs de suite, Yaide refuse tout essai pendant une minute, même avec le bon mot de passe. Votre connexion dure 30 jours.

## Se déconnecter ou arrêter Yaide

Ces deux boutons sont à droite de la barre de titre.

![Les boutons de la barre de titre : « Guide utilisateur », « Replier le panneau », « Replier les shells », « Thème clair », « Déconnexion » et « Arrêter Yaide ».](images/barre-titre.png)

- Cliquez sur « Déconnexion » pour fermer votre session. Yaide continue de tourner.
- Cliquez sur « Arrêter Yaide » pour l'arrêter. Les shells et les programmes qu'ils ont lancés s'arrêtent avec lui. Le texte non sauvegardé reste gardé dans votre navigateur.

Aucun des deux ne pose de question. Ensuite, un message confirme que vous êtes déconnecté. Pour revenir après un arrêt, relancez Yaide avec la commande de lancement.

## Voir la version et mettre à jour

La barre d'état, en bas, dit à droite si le serveur répond (« Connecté » ou « Déconnecté ») et quelle version tourne.

![La barre d'état : les boutons « Logs » et « Processus », le nom de la branche, « Connecté » et la version de Yaide.](images/barre-etat.png)

Un clic sur la version ouvre le dialogue « Évolutions de Yaide » : une phrase par évolution, version par version, avec la version installée en tête.

Quand une version plus récente existe, la barre d'état l'annonce avec un bouton « Mettre à jour ». Il installe la dernière version, sans redémarrer Yaide. Relancez Yaide ensuite pour l'utiliser. Une page restée ouverte se recharge alors toute seule, une fois votre saisie finie.

Depuis un terminal, la commande est la même :

```
yaide update
```

Elle demande `curl` ou `wget`, `tar` et `sha256sum`, et ne prend aucun argument.

## Afficher l'aide

```
yaide --help
```

Pour l'aide d'une action, écrivez `yaide passwd --help` ou `yaide update --help`.
