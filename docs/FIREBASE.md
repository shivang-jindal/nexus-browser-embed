# Firebase

- **Project:** `nexhub-github` (all Nex sites share this project).
- **Hosting site:** https://nexusbrowser-nexhigh.web.app
- **Web app:** none registered for this site; reuse the shared web config below.
- **Web config (public by design - the apiKey is not a secret):**
  ```js
  { apiKey: "AIzaSyARiystwHlevMcBQQRtmhn6ABlLz72Dzos", authDomain: "nexhub-github.firebaseapp.com",
    projectId: "nexhub-github", storageBucket: "nexhub-github.firebasestorage.app", messagingSenderId: "558198861790" }
  ```
- **Deploy:** `npm run build`, then `firebase deploy --only hosting:nexusbrowser-nexhigh --project nexhub-github`
  (requires a hosting block with this site; point `public` at the static bundle to publish - the renderer build lands in `dist/renderer`).
- **Authorized domains:** Firebase console -> Authentication -> Settings -> Authorized domains -> add `nexusbrowser-nexhigh.web.app`.
- **Project quota:** new Firebase projects cannot be created (the org is at its 9-project limit), so sites live inside existing projects.
