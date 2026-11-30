# App Check when you run Mendcraft locally

The live site (https://mendcraft.web.app) needs nothing from you. This page is only for running the app from the repo with `npx vite`.

Every model call goes through Firebase AI Logic, and App Check runs first (reCAPTCHA Enterprise, limited use tokens). On `localhost` reCAPTCHA can't vouch for you, so the local dev server uses an App Check **debug token** instead. If App Check fails, Mendcraft builds no model at all and the screen tells you so.

## Set it up once

1. In the Firebase console, open **App Check → Apps → your web app → Manage debug tokens**, press **Add debug token**, and copy the UUID it shows (or generate your own v4 UUID and register that).
2. Give it to the dev server in one of these places (the first one found wins):
   - the environment variable `APPCHECK_DEBUG_TOKEN` (or `VITE_APPCHECK_DEBUG_TOKEN`), for example in `.env.local`;
   - a file holding just the token: `~/.secrets/mendcraft-appcheck-debug` or `.secrets/mendcraft-appcheck-debug` in the repo folder.
3. Start the app with `npx vite`. The terminal says where the token came from (never the value). A value that is not a UUID is ignored and named.

The same token is used for every local address (`localhost`, `127.0.0.1`, any port), so you register it once.

## Good to know

- The token is only injected into pages served by the local dev or preview server. It is never written into `dist` and never deployed.
- Never commit the token. `.env*` and `.secrets/` stay out of git.
- Without a token the app still loads; model steps stop with a message that points here.

Code: `src/firebase/debugToken.ts` (where the token is found), `vite.config.ts` (injects it locally), `src/firebase/appCheck.ts` (starts App Check).
