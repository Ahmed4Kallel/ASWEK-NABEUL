# ASWEK-NABEUL

## Description

Site web d'ASWEK Nabeul : catalogue de résines époxy, silicones, pigments, colorants, produits pour piscine, bougies et étanchéité. Le client parcourt les produits, prépare son panier et envoie sa commande directement via WhatsApp. Aucun paiement en ligne n'est intégré.

## Technologies utilisées

- HTML5, CSS3 et JavaScript (ES6+) — interface responsive.
- Node.js — serveur local (`server.js`), fonctions serverless Vercel (`api/`) et serveur d'administration optionnel (`tools/admin-server.js`).
- `localStorage` — persistance du panier et des préférences.
- API WhatsApp `https://wa.me/` — commande préremplie, envoyée manuellement par le client.
- Fichiers JSON/JS — catalogue produits, contenus et données SEO.

Aucune étape de compilation ou de build n'est nécessaire.

## Lancer le projet en local

Prérequis : Node.js installé.

```bash
cd ASWEK-NABEUL
node server.js
```

Ouvrir ensuite : http://127.0.0.1:8099

Il est également possible d'ouvrir `index.html` directement dans un navigateur, mais le serveur local est recommandé pour que les chargements de données JSON fonctionnent correctement.

### Administration des articles (`/admin`)

L'espace privé est disponible uniquement via `node server.js` :

```bash
node server.js
```

Puis ouvrir : http://127.0.0.1:8099/admin

- Connexion par e-mail + mot de passe vérifiés côté serveur (mot de passe haché `scrypt`, cookie de session `HttpOnly` / `SameSite=Lax` / `Secure` en HTTPS, limitation des tentatives, protection CSRF).
- Aucun lien « Administration » n'apparaît sur le site public.
- Le tableau de bord permet de lister, rechercher, ajouter, modifier, publier/brouillonner et supprimer les articles, avec import d'image principale.
- **Source de vérité** : `data/articles.json` (généré au premier démarrage à partir du catalogue réel `js/data.js` et de `data/product-content.json`). Les modifications alimentent dynamiquement `/api/catalog/overlay.js`, `/api/catalog/product-content.json` et `/api/catalog/short-descriptions.json` : seuls les articles `published` sont visibles publiquement, les brouillons ne sont jamais exposés.
- En local, les identifiants sont stockés hachés dans `data/admin/credentials.json` (ignoré par Git). Au premier démarrage, `ASWEK_ADMIN_EMAIL` / `ASWEK_ADMIN_PASSWORD` sont utilisés s'ils sont définis ; sinon le mot de passe de `data/admin/admin-password.txt` est adopté, ou un mot de passe aléatoire est généré et affiché une seule fois dans la console (et enregistré localement dans `data/admin/admin-credentials.txt`).
- Sur **Vercel**, l'administration fonctionne via les fonctions dans `api/` avec persistance dans le dépôt GitHub (`data/articles.json`). Voir [VERCEL.md](VERCEL.md) pour la configuration (3 variables d'environnement).

### Administration locale avancée (outils SEO/IA, hors ligne)

```bash
node tools/admin-server.js
```

Puis ouvrir : http://127.0.0.1:8299/admin/

### Variables d'environnement

- `ASWEK_ADMIN_EMAIL` / `ASWEK_ADMIN_PASSWORD` — identifiants de l'administration `/admin` (au premier démarrage en local ; obligatoires sur Vercel). En local, sans valeur, un mot de passe est généré ou repris de `data/admin/admin-password.txt` (fichiers ignorés par Git).
- `GITHUB_TOKEN` — sur Vercel uniquement, jeton GitHub avec accès `Contents: read and write` au dépôt `Ahmed4Kallel/ASWEK-NABEUL` (persistance des articles et des images). Facultatif : `GITHUB_REPO`, `GITHUB_BRANCH`.
- `GEMINI_API_KEY` — clé API pour les fonctionnalités IA optionnelles côté serveur. Ne jamais la exposer au navigateur ni la committer.

Exemple sous PowerShell :

```powershell
$env:ASWEK_ADMIN_PASSWORD = "votre-mot-de-passe-solide"
$env:GEMINI_API_KEY = "votre-cle-api"
node tools/admin-server.js
```

Les secrets, fichiers `.env`, mots de passe et clés API ne doivent pas être versionnés.
