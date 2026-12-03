# Les logs

Les logs sont le journal de Yaide : tout ce qu'il vous dit, et tout ce qui a échoué, avec son détail. Servez-vous-en quand un message disparaît trop vite ou qu'une action ne donne rien.

## L'icône de la barre d'état

Le premier bouton de la barre d'état, à gauche de la branche, est celui des logs. Son icône dit la ligne la plus grave du journal :

- un « i » dans un cercle : rien à signaler ;
- un panneau d'avertissement jaune : au moins un avertissement ;
- un « ! » dans un cercle rouge : au moins une erreur.

![La barre d'état : l'icône rouge des logs, à gauche de la branche.](images/logs-icone.png)

## Ouvrir la console

Cliquez sur l'icône. La zone des shells apparaît si elle était absente ou repliée, et l'onglet « Logs » s'ouvre, après les shells. Le focus va dans le champ « Filtrer ». Ouvrir la console ne change pas l'icône.

![La console des logs : les colonnes « Heure », « Sévérité » et « Message », avec une erreur de git et sa sortie.](images/logs-console.png)

Chaque ligne a une heure, une sévérité (« Information », « Avertissement » ou « Erreur ») et un message. La sortie d'une commande, celle de git par exemple, est dessous en police à chasse fixe. La ligne la plus récente est en bas.

Les logs reçoivent les messages que Yaide affiche, même ceux qui ont déjà disparu, les démarrages et arrêts de opencode et des serveurs MCP, les erreurs du serveur et celles de la page. Ils gardent les 1 000 dernières lignes, les mêmes pour toutes les pages ouvertes. Un redémarrage de Yaide les efface.

## Filtrer et purger

Choisissez une sévérité dans la liste « Sévérité », ou tapez un texte dans « Filtrer » : seules les lignes qui le contiennent restent. Les deux filtres se combinent. Sans résultat, la console dit « Aucun log ne correspond aux filtres. »

Cliquez sur « Purger les logs » pour vider le journal. L'icône revient au « i », sur toutes les pages ouvertes.

Pour fermer la console, cliquez sur la croix de l'onglet « Logs » : rien ne s'arrête, et les lignes restent au journal.
