# Déploiement Vercel avec administration `/admin` opérationnelle

Le site public et l'espace privé `/admin` sont servis par le même déploiement Vercel.
Les articles sont enregistrés dans **`data/articles.json` du dépôt GitHub** : chaque
ajout, modification, changement de statut, suppression ou import d'image effectué dans
`/admin` met à jour le dépôt via l'API GitHub, et le catalogue public se synchronise
immédiatement (aucune reconstruction du site nécessaire).

## Configuration (une seule fois, dans Vercel)

Ouvrir **Vercel Dashboard → aswekk → Settings → Environment Variables** et ajouter :

| Variable | Valeur | Rôle |
|---|---|---|
| `ASWEK_ADMIN_EMAIL` | `kamel.aswek@gmail.com` | E-mail de connexion à `/admin` |
| `ASWEK_ADMIN_PASSWORD` | votre mot de passe admin | Vérifié côté serveur, haché `scrypt` en mémoire, jamais exposé au navigateur |
| `GITHUB_TOKEN` | jeton GitHub (classique ou fine-grained) | Lecture/écriture de `data/articles.json` et `images/uploads/` dans `Ahmed4Kallel/ASWEK-NABEUL` |

Créer le `GITHUB_TOKEN` :
1. GitHub → **Settings → Developer settings → Personal access tokens → Tokens (classic)**.
2. Générer un nouveau token avec le scope **`repo`** (ou *Fine-grained token* : dépôt
   `Ahmed4Kallel/ASWEK-NABEUL`, permission **Contents: Read and write**).
3. Copier le token (`ghp_…`) et le coller dans Vercel. Ne jamais le committer.

Cocher **Production** (et **Preview** si souhaité), enregistrer, puis **Redeploy**
(ou attendre le prochain push sur `main`).

Variables facultatives : `GITHUB_REPO` (défaut `Ahmed4Kallel/ASWEK-NABEUL`),
`GITHUB_BRANCH` (défaut `main`).

## Vérification après déploiement

1. `https://aswekk.vercel.app/` : accueil, boutique, fiche produit, recherche — 48 articles.
2. `https://aswekk.vercel.app/admin` : page de connexion (aucun lien depuis le site public).
3. Se connecter avec `ASWEK_ADMIN_EMAIL` / `ASWEK_ADMIN_PASSWORD`.
4. Ajouter un article **Publié** → il apparaît immédiatement sur le site public.
5. Passer un article en **Brouillon** → il disparaît du site public, reste visible dans `/admin`.
6. Modifier puis supprimer un article → confirmation puis retrait du site public.
7. Importer une image → enregistrée dans `images/uploads/` sur GitHub et servie par
   `/images/uploads/...` via la fonction `api/catalog/[...path].js`.

## Sécurité

- Mot de passe vérifié côté serveur, haché `scrypt` avec sel aléatoire.
- Cookie de session signé HMAC-SHA256, `HttpOnly`, `SameSite=Lax`, `Secure` (HTTPS),
  8 h ; changer `ASWEK_ADMIN_PASSWORD` révoque les sessions existantes.
- 5 échecs de connexion → blocage 15 min (compteurs persistés avec clés hachées HMAC,
  sans adresse e-mail ni IP en clair dans le dépôt).
- En-tête `X-Admin-Request` + contrôle d'origine sur toutes les écritures (CSRF).
- `/admin/dashboard`, `/admin/articles`, `/admin/articles/new`, `/admin/articles/:id/edit`
  redirigent vers `/admin` si la session est absente ou invalide.
- Tout `/api/admin/*` renvoie `401` sans session valide.
- `.vercelignore` empêche l'exposition publique de `data/articles.json`, `data/admin/`,
  `server.js` et des outils locaux ; les sources serveur (`lib/`, `server.js`) ne sont
  pas exposées par Vercel, seules les fonctions compilées dans `api/` sont actives.

## Dépannage

- **`Administration non configurée`** à la connexion : `ASWEK_ADMIN_EMAIL` ou
  `ASWEK_ADMIN_PASSWORD` manquant dans Vercel → ajouter la variable et redéployer.
- **`GITHUB_TOKEN non configuré`** à l'enregistrement : ajouter `GITHUB_TOKEN` avec
  les droits `Contents: Read and write` sur le dépôt, puis redéployer.
- **`GitHub écriture impossible (403/404)`** : le token n'a pas accès au dépôt ou
  le scope est insuffisant.
- **Modifications non visibles** : vérifier que `GITHUB_BRANCH` correspond à la branche
  déployée (`main`), et que le commit apparaît bien dans `data/articles.json` sur GitHub.
