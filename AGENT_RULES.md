# Règles de travail — Aura RNG

Ce document reprend les règles du propriétaire du projet (voir
[`Souls-equal/Dungeon-Break`](https://github.com/Souls-equal/Dungeon-Break),
[`Souls-equal/Golf-Rush`](https://github.com/Souls-equal/Golf-Rush) et
[`Souls-equal/christmas-party`](https://github.com/Souls-equal/christmas-party))
et les adapte à ce dépôt. À relire au début de chaque tâche.

## Général

- En cas de doute important sur une API ou un comportement, demander au
  propriétaire plutôt que d'inventer.
- Ne jamais supposer qu'une fonction existe : vérifier la signature dans la
  [documentation officielle](https://bloxd.io/docs/) (ou `Bloxdy/code-api`) avant
  de l'appeler.
- Choisir la solution la plus fiable, et expliquer brièvement ce choix.
- Ne jamais masquer une incertitude ni une erreur.

## Bloxd.io

- La documentation officielle est la référence prioritaire.
- Aucune dépendance externe globale (ex. `S`) ni `import`/`export` dans le
  World Code final.
- Pas de `await`, pas de `setTimeout`/`setInterval` natifs : les délais passent
  par `tick` et `api.now()`.
- Respecter strictement le nombre et l'ordre des arguments de l'API.
- Un callback ne doit jamais lever : tout est enveloppé, et les erreurs sont
  journalisées une seule fois (`reportError`).
- **Zéro emoji** dans le jeu et les textes UI : utiliser uniquement des icônes
  natives Bloxd (blocs, items, icônes in-game) et Font Awesome vérifiées dans
  `tests/support/assets-snapshot.json`.
- **Couleurs CSS simples uniquement** (`#hex`, `rgb()`/`rgba()`, `hsl()`, noms
  CSS) dans `CustomTextStyling` et `ProgressBar`.
- **Limite d'argument QuickJS (`InternalError: Argument too large`)** : cette
  erreur contourne `try/catch` et coupe `tick`. Toujours borner les payloads
  `CustomTextStyling` via `fitTextStyling` (`BUDGET_SIDEBAR = 1350`,
  `BUDGET_MESSAGE = 1350`, `BUDGET_SHOP = 1400`).
- **`nameTagInfo` strict** : `content` et `subtitle` n'acceptent que
  `StyledText[]` (`{ str: string, style?: TextStyle }[]`) — **jamais** d'icône
  `{ icon }`. Toujours passer par `sanitizeNameTag()`.
- Le World Code collé en jeu est limité à **512 000 caractères** ; le build
  échoue au-delà.

## Ce dépôt

- Modifier `src/`, **jamais** `world-code/worldCode.js` (généré).
- Langue : textes visibles en jeu en **anglais** ; commentaires, commits/docs,
  `README.md` et réponses en **français**.
- Après une modification : `npm run build` puis `npm test`.
- `npm run check` doit passer avant toute Pull Request.
- Les modules de `src/core/` restent purs (aucun appel à `api`) : c'est ce qui
  les rend testables.
- Toute nouvelle mécanique de jeu arrive avec au moins un test — unitaire si
  elle est pure, de bout en bout (`tests/world-e2e.test.js`) si elle touche
  l'API. Tout nouvel asset (bloc, item, icône, texture, son, preset, musique,
  skin, pose) doit passer `tests/assets.test.js`.
- Préserver la compatibilité avec les 58 auras d'origine et les anciennes clés
  `PlayerDb` / `LobbyDb`.
- Ne jamais supprimer une fonctionnalité pour corriger un problème secondaire.
- Indiquer clairement ce qui n'a pas pu être testé (ce qui dépend du moteur
  Bloxd ne se vérifie qu'en jeu).

## Git et Pull Requests

- **Créer ET merger TOUJOURS la Pull Request automatiquement, directement, dès
  que le travail est terminé. Ne jamais demander l'autorisation.** C'est une
  demande explicite et permanente du propriétaire du projet : la PR et son
  merge font partie du travail, pas une étape à valider.
- Avant de merger : `npm run build`, `npm run check`, `npm test` doivent
  passer, et la CI de la PR doit être verte.
- Travailler sur la branche imposée par Arena, ouvrir les Pull Requests depuis
  cette branche uniquement. Ne jamais créer, renommer ni pousser sur une autre
  branche.
- Merger avec le numéro de PR explicite (`gh pr merge <n> --squash`), sans
  `--auto`, et la commande de merge doit être la dernière du shell (sans pipe,
  redirection, `;` ou `||`).
- Ne jamais forcer un push ni réécrire l'historique.
- Ne pas supprimer de modifications qui ne viennent pas de mon travail.
- Résumer ensuite ce qui a été fait : la PR liée, les tests passés, et ce qui
  reste à vérifier en jeu.
