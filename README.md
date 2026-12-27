# limeeBox — Strumenti Didattici

Sito di giochi, schede e strumenti didattici per la scuola primaria.

**Sito online:** https://limeebox.pages.dev

**Limee (lavagna interattiva):** https://limee.pages.dev — progetto separato nel repository [`romaruss/limee`](https://github.com/romaruss/limee). Limeebox non incorpora più la lavagna: i link "Lavagna" aprono Limee in una nuova scheda e la vecchia rotta `/lavagna` reindirizza all'app. I due siti condividono lo stesso account Google (progetto Firebase), ma richiedono un accesso separato per ciascun sito.

La versione mostrata nell'interfaccia viene letta automaticamente da `version` in `package.json`.

## Architettura

- **Frontend:** Vue 3 + Vite + Tailwind, pubblicato su Cloudflare Pages.
- **API:** Cloudflare Pages Functions (`functions/api/[[path]].ts`, Hono) con binding `DB` (D1) e `CANVA_BUCKET` (R2).
- **Database:** Cloudflare D1, schema e dati iniziali in `migrations/`.
- **Canva:** export PNG salvato su R2; i PDF non sono più supportati in importazione.
- **Auth:** Firebase Authentication con verifica JWT lato Functions (`jose`).

## Sviluppo locale

Requisiti: Node 22 (`>=22.13.0`).

```sh
npm install --legacy-peer-deps
cp .env.example .env
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

`npm run dev` avvia Vite su `http://localhost:3000` (proxy `/api` → `http://localhost:8788`) e Cloudflare Pages Functions in locale con Wrangler su `http://localhost:8788`. Wrangler usa lo stato locale in `.wrangler/state`.

Per un'anteprima full-stack senza HMR:

```sh
npm run preview
```

### Comandi utili

```sh
npm run type-check
npm run build
npm run lint:check
npm run db:migrate:local
npm run db:migrate:remote
```

## Configurazione Cloudflare

Il progetto Pages si chiama `limeebox` e la configurazione è in `wrangler.toml` (`pages_build_output_dir = "dist"`).

1. **D1**
   ```sh
   npx wrangler d1 create limeebox-db
   ```
   Copia il `database_id` restituito in `wrangler.toml` (binding `DB`).

2. **R2**
   ```sh
   npx wrangler r2 bucket create limeebox-canva
   ```
   Il binding in `wrangler.toml` è `CANVA_BUCKET`.

3. **Migrazioni e seed**
   ```sh
   npm run db:migrate:remote
   ```
   Le migrazioni creano le tabelle e inseriscono le attività dimostrative.

4. **Secret del progetto Pages**
   ```sh
   npx wrangler pages secret put FIREBASE_PROJECT_ID --project-name limeebox
   npx wrangler pages secret put ADMIN_UIDS --project-name limeebox
   npx wrangler pages secret put CANVA_CLIENT_ID --project-name limeebox
   npx wrangler pages secret put CANVA_CLIENT_SECRET --project-name limeebox
   npx wrangler pages secret put CANVA_ADMIN_TOKEN --project-name limeebox
   ```
   `APP_BASE_URL` (`https://limeebox.pages.dev` o dominio personalizzato) e `CANVA_SCOPES` sono in `[vars]` di `wrangler.toml`. Per lo sviluppo locale usa `.dev.vars`.

5. **Firebase:** aggiungi il dominio Pages (e l'eventuale dominio personalizzato) tra gli Authorized domains di Firebase Authentication.

6. **Canva:** nel Canva Developer Portal crea un'app pubblica con scope `design:meta:read design:content:read` e Redirect URL `${APP_BASE_URL}/api/canva/callback`.

### Deploy

Con i secret del repository `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`, il workflow `.github/workflows/deploy-pages.yml` esegue build e deploy di `dist/` insieme alle Functions di `functions/` a ogni push su `main`.

Pubblicazione manuale:

```sh
npm run build
npx wrangler pages project create limeebox --production-branch=main
npx wrangler pages deploy dist --project-name=limeebox --branch=main
```

Se colleghi il repository dalla dashboard Cloudflare, usa:

- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Produzione:** branch `main`
- **Node:** 22 (`.node-version`)

## Migrazione dei dati locali

I vecchi dati restano in `data/schede.db` e `data/canva/` (ignorati da Git). Dopo aver applicato le migrazioni remote:

```sh
node scripts/migrate-local-data.mjs
npx wrangler d1 execute DB --remote --file=data/d1-import.sql
for file in data/canva/*; do
  npx wrangler r2 object put "limeebox-canva/$(basename "$file")" --file "$file" --remote
done
```

Il comando R2 carica i file mantenendo lo stesso nome già salvato come `objectKey` nella tabella `canva_assets`. Gli eventuali PDF storici restano serviti se presenti in R2 e nel DB; i nuovi import Canva producono solo PNG.

## Limee e lavagna interattiva

La lavagna interattiva è un'applicazione separata, **Limee**, disponibile su https://limee.pages.dev e nell'app desktop scaricabile dalle [release GitHub](https://github.com/romaruss/limee/releases). Limeebox non contiene più codice né asset della lavagna.

- Navigazione e scheda strumento "Lavagna" → https://limee.pages.dev/app/ (nuova scheda).
- Rotta legacy `/lavagna` → reindirizzamento automatico a Limee.
- Login: stesso account Google su entrambi i siti, ma sessione separata per origine; dopo il reindirizzamento può essere richiesto un nuovo accesso.
- Versioni: Limeebox mostra `version` di `package.json`; Limee mostra la versione del progetto separato.
