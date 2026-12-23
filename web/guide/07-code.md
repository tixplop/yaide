# L'intelligence de code

Dans un fichier de code, Yaide vous aide à écrire et à vous repérer : erreurs soulignées, complétion, aller à la définition, renommer un symbole. Ce travail est fait par un serveur de langage, un par langage.

## Les serveurs de langage

Yaide choisit le serveur d'après l'extension du fichier :

- Rust : rust-analyzer ;
- JavaScript et TypeScript : typescript-language-server ;
- C et C++ : clangd ;
- Java : jdtls ;
- Python : pyright ;
- Go : gopls.

Un fichier markdown, un tableur CSV, un whiteboard ou un kanban n'a pas de serveur. Pour chaque langage, un seul serveur sert tous les onglets d'un même projet.

Un serveur de langage peut exécuter du code du projet. Yaide vous demande donc votre accord, une fois par projet, à l'ouverture du premier fichier de code. Cliquez sur « Faire confiance » si vous connaissez l'origine du projet. Sinon, cliquez sur « Pas maintenant » : vous pouvez lire, modifier et enregistrer vos fichiers, mais sans erreurs soulignées, ni complétion, ni « Aller à la définition ». Les outils `lsp_*` des agents ne marchent pas non plus. Pour revoir la question, rechargez la page.

Si le serveur n'est pas installé, Yaide l'installe seul, à l'ouverture du premier fichier. Un toast « Installation de rust-analyzer… » montre l'avancement, puis « rust-analyzer est installé. ». Vous pouvez écrire pendant ce temps. Si l'installation échoue, un toast le dit : le fichier reste utilisable, sans ces aides.

## Lire les erreurs

Une erreur est soulignée d'un trait ondulé rouge, un avertissement d'un trait tireté jaune. Passez le pointeur sur le texte souligné pour lire le message.

![Un fichier Rust : le mot `foo` souligné d'un trait ondulé rouge et, au-dessus, la bulle « Erreur : cannot find value `foo` in this scope ».](images/code-survol.png)

Le bouton « Problèmes » du rail de gauche, ou la touche P quand le rail a le focus, ouvre la liste des problèmes que les serveurs de langage signalent, groupés par fichier, avec leur ligne et leur colonne. Le rail en donne le nombre. Cliquez sur un problème, ou appuyez sur Entrée, pour aller à sa place.

![Le panneau « Problèmes » : les erreurs et les avertissements du projet, groupés par fichier.](images/code-problemes.png)

## Écrire plus vite

- La complétion s'ouvre quand vous tapez, par exemple après un point. Ctrl+Espace l'ouvre à la demande. Bas et Haut choisissent, Entrée ou Tab insère, Échap ferme.
- Passez le pointeur sur un mot pour lire son type et sa documentation.
- L'aide à la signature s'ouvre quand vous tapez `(` ou `,` dans un appel. Ctrl+Maj+Espace l'ouvre à la demande. Le paramètre en cours est en évidence.

![La liste de complétion sous le texte tapé, le choix courant en bleu.](images/code-completion.png)

## Se déplacer dans le code

- F12, ou Ctrl+clic sur un mot, va à sa définition. Ctrl+F12 va à son implémentation.
- « Aller au type » n'a pas de raccourci : appuyez sur Ctrl+P, tapez `>`, puis choisissez « Aller au type ».
- Maj+F12 liste les références du mot dans le panneau Recherche, sous « Références de » suivi du mot. Cliquez sur une ligne pour l'ouvrir.
- Ctrl+Maj+O liste les symboles du fichier : c'est Ctrl+P avec `@`. Tapez le début d'un nom pour filtrer, puis Entrée.
- Ctrl+T liste les symboles de tout le projet : c'est Ctrl+P avec `#`. Dans un navigateur ordinaire, Ctrl+T ouvre un nouvel onglet : tapez alors Ctrl+P, puis `#`.

Une définition hors du projet, dans la bibliothèque standard par exemple, ne s'ouvre pas : un toast le dit.

## Modifier le code

- F2 lance « Renommer le symbole » : le symbole sous le curseur change de nom dans tout le projet. Tapez le nouveau nom, puis Entrée : Yaide montre d'abord les fichiers touchés et le nombre de modifications. « Appliquer » fait le changement, « Annuler » ne change rien.
- Ctrl+. ouvre « Actions de code » : les actions proposées par le serveur, par exemple un correctif rapide pour une erreur. Choisissez-en une avec Bas et Entrée.
- Maj+Alt+O lance « Organiser les imports ».
- Maj+Alt+F lance « Formater le document ». « Formater la sélection » formate le texte choisi, ou la ligne du curseur ; elle n'a pas de raccourci, mais elle est dans Ctrl+P, `>`.

![L'aperçu du renommage de `aide` en `saluer` : les fichiers touchés, chacun avec son nombre de modifications, et les boutons « Appliquer » et « Annuler ».](images/code-renommer.png)

Le clic droit dans le code ouvre un menu avec toutes ces commandes, chacune avec son raccourci. La touche Menu ou Maj+F10 l'ouvre au clavier, à la place du curseur.

![Le menu du clic droit dans le code : « Aller à la définition », « Renommer le symbole », « Actions de code », « Formater le document » et les autres commandes, avec leurs raccourcis.](images/code-menu.png)

## Changer un raccourci

Appuyez sur Ctrl+P, tapez `>`, puis choisissez « Raccourcis clavier ». Le dialogue liste les commandes de l'éditeur avec leur raccourci. Tapez dans « Filtrer » pour en réduire la liste.

Cliquez sur « Modifier » à côté d'une commande, tapez le nouveau raccourci, puis appuyez sur Entrée. Yaide dit sous le raccourci s'il est déjà pris. « Rétablir » rend le raccourci d'origine. Un raccourci vaut pour tous les projets et pour tous les onglets ouverts, tout de suite.

![Le dialogue « Raccourcis clavier » : le champ « Filtrer » et la liste des commandes, chacune avec son raccourci et son bouton « Modifier ».](images/raccourcis-clavier.png)

Les agents se servent aussi des serveurs de langage : voir le chapitre « L'agent de Yaide ».
