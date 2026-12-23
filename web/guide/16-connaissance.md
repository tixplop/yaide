# La base de connaissance

La base de connaissance permet à l'agent de retrouver, dans vos fichiers, les passages qui répondent à une question. Elle appartient au projet : ses données sont dans `.yaide/connaissance/`. Elle est faite de collections, chacune un groupe de fichiers que vous nommez.

Le bouton « Base de connaissance » est au pied du rail de droite. Il existe tant que les agents sont activés.

## Configurer la base

Cliquez sur « Base de connaissance », puis sur l'onglet « Configuration ». La base calcule des vecteurs (des « embeddings ») avec un provider : choisissez-le dans « Provider », puis écrivez le nom du modèle dans « Modèle ». OpenAI, Google, OpenRouter, LiteLLM et Ollama le permettent ; Anthropic non. L'adresse et la clé sont celles du chapitre « L'agent de Yaide ».

![Le dialogue « Base de connaissance », onglet « Configuration » : « Provider » et « Modèle ».](images/connaissance-configuration.png)

Cliquez sur « Enregistrer ». Tant qu'une collection existe, le provider et le modèle ne changent plus : supprimez d'abord les collections.

## Ajouter des fichiers

Faites un clic droit sur un fichier ou un dossier de l'arborescence, puis choisissez « Ajouter à la base de connaissance… ». Sélectionnez plusieurs lignes d'abord pour les ajouter ensemble. Un dossier vaut pour tous ses fichiers texte, sans ce que git ignore.

![Le dialogue « Ajouter à la base de connaissance » : le nom de la nouvelle collection et le découpage.](images/connaissance-ajout.png)

Choisissez une collection, ou écrivez le nom d'une nouvelle : de 1 à 40 lettres sans accent, chiffres, `-` ou `_`. Pour une nouvelle collection, réglez aussi le découpage :

- « Taille fixe » : des lignes entières, avec un « Recouvrement » en lignes.
- « Paragraphes » : des paragraphes entiers.
- « Sections Markdown » : une section par titre.

« Taille maximale » donne la taille d'un passage en caractères. Le découpage ne change plus ensuite : pour en changer, supprimez la collection et ajoutez de nouveau ses fichiers. Cliquez sur « Ajouter » : le dialogue se ferme, et un message dit quand l'ajout est fini.

## Voir les fichiers de la base

Dans l'arborescence, un fichier de la base porte une petite icône à droite de son nom. Survolez-la : l'info-bulle nomme ses collections.

![L'arborescence : les fichiers de `docs/` portent l'icône de la base de connaissance.](images/connaissance-arbre.png)

Un dossier ajouté reste suivi : ses nouveaux fichiers entrent seuls dans la collection. Un fichier modifié ou supprimé est mis à jour seul. Pour forcer la mise à jour, faites un clic droit puis choisissez « Mettre à jour dans la base de connaissance ». Quand vous sauvegardez un fichier de la base avec Ctrl+S, il est aussi remis à jour.

## Gérer les collections

Dans le dialogue, l'onglet « Collections » liste les collections avec leur nombre de fichiers et de passages. Cliquez sur « Fichiers de » une collection pour voir ses fichiers et son découpage. Deux réglages de recherche sont là : « Nombre de passages » (de 1 à 50, 10 par défaut) et « Score minimal » (vide : sans seuil). Cliquez sur « Enregistrer » pour les garder. Pour supprimer une collection, utilisez son bouton de suppression : Yaide demande d'abord une confirmation.

## Chercher dans la base

Dans l'onglet « Recherche », écrivez votre phrase dans « Question », choisissez une « Collection » (ou « Toutes les collections »), puis tapez Entrée. Les passages les plus proches s'affichent, du plus proche au moins proche, avec leur collection et leur score.

![L'onglet « Recherche » : la question, et les passages trouvés avec leur chemin, leurs lignes et leur score.](images/connaissance-recherche.png)

Cliquez sur le chemin d'un passage : le fichier s'ouvre à la première ligne du passage, et le dialogue se ferme.

## Utiliser la base avec l'agent

L'agent de Yaide a deux outils : `knowledge_list` liste les collections, `knowledge_search` les interroge. Il les appelle seul quand la base est configurée. Pour lui désigner une collection, tapez `#` dans votre message : la liste des collections s'ouvre, choisissez-en une. Claude Code et opencode, eux, consultent la base seulement quand ils sont branchés sur le serveur MCP de Yaide : voir le chapitre « Les serveurs MCP ».
