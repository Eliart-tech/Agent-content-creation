# Plume

Plume prépare tes posts LinkedIn et X dans ta voix. Il ne publie jamais : il écrit, vérifie et te laisse trancher.

## Ce qu'il fait

- **J'ai un sujet** : tu donnes un sujet, une idée ou un lien. Plume te propose 3 versions (type, angle, hook, plan, ce qui manque). Tu réponds à ses questions si tu veux, puis il écrit la version choisie. « Écrire direct » saute l'étape des versions.
- **Images et vidéos** : joins jusqu'à 4 médias au sujet (bouton, glisser-déposer ou coller), avec ou sans texte. Le navigateur réduit les images ; d'une vidéo, il extrait 3 à 8 images. Claude voit ces images, pas le son. Une miniature reste avec le post.
- **Inspire-moi** : il fait une veille de l'actu des 7 derniers jours et te propose 5 pistes, avec sa recommandation.
- **Le post** : 3 hooks au choix, le texte, le visuel à faire, les personnes à taguer, le premier commentaire et les sources vérifiées. S'il manque de la matière, il laisse un `[À COMPLÉTER…]` au lieu d'inventer.
- **Les contrôles** : tirets cadratins, tics d'IA, appâts à engagement, longueur, liens, hashtags, emojis, majuscules. Avant de te montrer un post, Plume le corrige une fois tout seul si besoin. Les contrôles se relancent à chaque frappe dans l'éditeur.
- **Retoucher** : « plus court », « plus parlé »… ou ta propre consigne. Les versions précédentes sont gardées.
- **Décliner pour X** : un tweet ou un fil tiré du post LinkedIn.
- **Historique** : brouillon, validé, publié.
- **Voix** : ton skill d'écriture, la veille, et tes paires « mot trop écrit → mot parlé ».

Types de posts : storytelling, analyse, tips niveau 0,5 à 1, tips niveau 2 à 3, annonce.

## Ta voix

Ta voix ne va jamais dans ce dépôt, qui est public. Colle ton skill une fois dans l'onglet **Voix** : il est stocké dans la base de l'outil (Redis en ligne, `data/` en local).

En local, tu peux aussi la mettre dans `voice/voix.md`, que git ignore. Sans voix, Plume utilise le modèle générique `voice/voix.example.md` et te le signale.

## Lancer en local

Il faut Node 20 ou plus.

```bash
npm install
```

```bash
cp .env.example .env
```

Renseigne `ANTHROPIC_API_KEY` dans `.env`, puis :

```bash
npm start
```

L'outil s'ouvre sur http://127.0.0.1:3355.

## Mettre en ligne sur Vercel

1. Sur Vercel, importe ce dépôt (aucun réglage de build).
2. Dans Settings, Environment Variables, ajoute `ANTHROPIC_API_KEY` et `APP_PASSWORD`. Sans mot de passe, n'importe qui qui trouve l'adresse peut générer des posts sur ta clé.
3. Dans Storage, ajoute l'intégration **Upstash Redis** et relie-la au projet. Sans elle, l'historique et la voix sont perdus entre deux appels.
4. Redéploie, ouvre l'adresse, entre le mot de passe, puis colle ton skill dans **Voix**.

Une génération prend de 30 secondes à 3 minutes. Sur Vercel, chaque appel est limité à 5 minutes. L'effort du modèle y est `medium` par défaut ; tu peux le changer avec `CLAUDE_EFFORT`.

## Règles X par défaut (à valider)

- Un tweet seul de 280 caractères au plus, ou un fil de 4 à 8 tweets.
- Les tweets d'un fil sont séparés par une ligne `---`.
- 0 à 2 hashtags, pas de lien dans le premier tweet.

Elles sont dans `lib/agent.mjs` (consignes) et `public/checks.mjs` (contrôles).

## Tests

```bash
npm test
```

Pour essayer l'interface sans clé ni coût, lance la fausse API Claude :

```bash
node test/mock-anthropic.mjs 4010
```

Puis, dans un autre terminal :

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:4010 ANTHROPIC_API_KEY=test npm start
```

Les réponses de la fausse API sont des textes de démonstration.
