# Les agents personnalisés

Un agent personnalisé a un nom, un rôle, des consignes et une mémoire à lui. Vous en créez autant que vous voulez par projet : un relecteur, un testeur, un rédacteur. Ils se retrouvent dans une même conversation, ou se déclenchent seuls.

## Créer un agent

Cliquez sur « Agents » dans le rail de droite : la colonne affiche la liste des agents du projet. Cliquez sur « Nouvel agent ».

![La liste des agents : « Relecteur » et « Testeur », cochés, avec le bouton de modification de chaque ligne.](images/agents-liste.png)

Donnez un nom à l'agent (obligatoire, unique), un avatar d'un ou deux caractères (une lettre ou un emoji, sinon la première lettre du nom), une couleur et un profil de modèle. Cliquez sur « Enregistrer » : Yaide crée le dossier `.yaide/agents/` de l'agent dans votre projet. Les agents sont des fichiers du projet : vous pouvez les versionner avec git.

La couleur sert à l'avatar et au filet de ses réponses dans la conversation. Pour modifier un agent, cliquez sur son bouton « Modifier ».

## Partir d'un template

Un template est un agent déjà préparé pour un métier : architecte logiciel, juriste, comptable, rédacteur… Dans la fiche d'un nouvel agent, cliquez sur « Créer à partir d'un template… ». Le dialogue « Templates d'agents » range les templates par catégorie, chacun avec son avatar, son nom et sa description.

![Le dialogue « Templates d'agents » : la catégorie « Logiciel » et ses premiers templates, chacun avec son avatar, son nom et sa description.](images/agents-templates.png)

Choisissez un template : le dialogue se ferme et la fiche reprend son nom, son avatar et sa couleur. La fiche dit quel template est retenu. Changez ce que vous voulez, puis cliquez sur « Enregistrer » : l'agent reçoit les consignes et le persona du template. Rien n'est écrit avant. Ensuite, l'agent n'a plus de lien avec le template. Les agents de Yaide peuvent aussi créer un agent à partir d'un template, avec l'outil `save_agent`.

## Écrire ses consignes et sa mémoire

La fiche d'un agent propose trois fichiers : « AGENTS.md », « PERSONA.md » et « MEMOIRE.md ». Cliquez sur l'un d'eux : il s'ouvre dans l'éditeur. Modifiez-le, puis sauvegardez avec Ctrl+S.

- « PERSONA.md » dit qui est l'agent : son rôle, son ton.
- « AGENTS.md » porte ses consignes. L'agent lit aussi le `AGENTS.md` de la racine du projet.
- « MEMOIRE.md » est la mémoire de l'agent. Il l'écrit lui-même : il y note ce qu'il juge utile pour plus tard, ou ce que vous lui demandez de retenir. Il la relit à chaque nouvelle conversation. Vous pouvez la corriger à la main.

Un fichier supprimé est recréé vide quand vous cliquez dessus.

## Les skills d'un agent

Un skill est une marche à suivre que l'agent applique quand c'est utile. Les skills d'un agent sont dans le dossier `.yaide/agents/<dossier>/skills/` : un sous-dossier par skill, avec un fichier `SKILL.md`. Ils sont à lui seul : les autres agents ne les voient pas. L'agent les écrit lui-même, avec ses outils, quand vous lui demandez d'apprendre un skill. Il les voit dès sa conversation suivante. Vous pouvez aussi les écrire ou les corriger à la main.

## Démarrer une conversation à plusieurs

Cochez un ou plusieurs agents, puis cliquez sur « Démarrer une conversation ». Un onglet s'ouvre, avec ces agents dans l'ordre de la liste.

![Une conversation entre « Relecteur » et « Testeur » : chaque réponse porte le nom, l'avatar et la couleur de son agent.](images/agents-conversation.png)

À chaque message, chaque agent répond à son tour, avec son profil et ses outils. Chaque agent voit vos messages et les réponses des autres. Les agents d'une conversation ne changent plus : pour une autre équipe, démarrez une nouvelle conversation. L'onglet porte le nom de ses agents. Il n'y a plus de choix de profil : chaque agent a le sien.

Tapez `/` en début de message : la liste « Skills » propose les skills des agents de la conversation. Seuls les agents qui ont le skill choisi l'invoquent ; les autres reçoivent le message tel quel.

## Supprimer des agents

Cochez un ou plusieurs agents : le bouton « Supprimer » apparaît après « Démarrer une conversation ». Cliquez dessus, puis confirmez. Le dossier entier de chaque agent coché est effacé, avec sa mémoire et ses skills, sans corbeille. Une conversation déjà commencée avec un agent supprimé reste lisible.

## Soumettre des fichiers à un agent

Faites un clic droit sur un fichier ou un dossier de l'arborescence, puis choisissez « Soumettre à un agent… ». Sélectionnez plusieurs lignes d'abord pour les soumettre ensemble.

![Le dialogue « Soumettre à un agent » : la phrase « Soumettre docs/a.md à un agent. » et la liste des agents.](images/agents-soumettre.png)

Choisissez l'agent dans la liste : « Agent (profil par défaut) » est choisi d'office. Cliquez sur « Soumettre » : une nouvelle conversation s'ouvre, et le message « Consulte `docs/a.md`. » part aussitôt. L'agent lit les fichiers avec ses outils.

## Déclencher un agent seul

Dans la fiche d'un agent, la section « Déclencheurs » réveille l'agent sans que vous écriviez. Cliquez sur « Ajouter un déclencheur » et choisissez un type :

- « Fichier » : un fichier du projet change.
- « Dossier » : un fichier change dans un dossier, sous-dossiers compris.
- « Commit » : un commit est fait.
- « Commande shell » : une commande tapée dans un shell contient votre texte.
- « Configuration de Yaide » : la configuration change.
- « Planification » : une heure revient, écrite en expression cron.
- « Kanban » : une carte d'un fichier `.jkbn` change.

![La fiche de « Relecteur » : ses trois fichiers, un déclencheur « Fichier » sur `docs/a.md` et un déclencheur « Planification ».](images/agents-fiche.png)

Les chemins partent de la racine du projet. Pour une planification, cliquez sur « Modèles » : « Chaque jour à 9 h » ou « Du lundi au vendredi à 9 h » remplissent le champ, et les trois prochaines dates s'affichent dessous. Cliquez sur « Enregistrer » pour garder les déclencheurs.

Quand un évènement arrive, Yaide ouvre une nouvelle conversation avec cet agent seul et lui décrit l'évènement. Le serveur vérifie toutes les 3 secondes, même si aucune page n'est ouverte. Un agent ne se déclenche pas lui-même : tant qu'un de ses tours tourne, ses évènements sont ignorés. Ce qui change pendant que Yaide est arrêté ne déclenche rien.

### Déclencheurs en attente

Un agent venu du projet (après un `git pull`), ou dont les déclencheurs ont changé hors de Yaide, n'écoute pas tout de suite. Dans la liste, « Déclencheurs en attente » s'affiche sous son nom. Ouvrez sa fiche : un message dit que rien n'écoute. Vérifiez les déclencheurs. Puis cliquez sur « Enregistrer » : le message disparaît et l'agent écoute.

## Suivre les notifications

Un message apparaît quand un tour déclenché commence, puis quand il finit.

![Le message « Relecteur démarre : fichier `docs/a.md` modifié. ».](images/agents-notification.png)

Ouvrez « Conversations » dans un onglet Agent pour relire la conversation : elle est titrée par son évènement. Aucun onglet ne s'ouvre de lui-même.
