# VIH Indholdsplan, Ugeskema, Årskalender & SLKS Årsplan (v4.25)

Samlet planlægnings- og dokumentationsplatform for **Vejle Idrætshøjskole** (samt tværgående kalenderspor for **VIES** og **Kursuscentret**).

## 1. Lokal udvikling & Tests

Kræver Node.js 18+:

```bash
npm install
npm run dev      # Starter udviklingsserver på http://localhost:5173
npm test         # Kører automatiske tests (UBAK, SLKS 1,00/0,65 tilskudsuger, 3-vejs sync & XSS-sanitizer)
npm run build    # Bygger produktionsklar PWA i dist/ (med lazy-loadede seed-chunks)
```

I lokal tilstand (`USE_FIREBASE = false` i `src/firebase-config.js`) gemmes alle data asynkront i browserens **IndexedDB** (hundredvis af MB kapacitet uden 5 MB `localStorage`-loft) og synkroniserer live mellem åbne faner.

---

## 2. Opsætning til Live Multi-User Drift (30+ samtidige brugere på Firebase)

1. Opret et Firebase-projekt i [Firebase Console](https://console.firebase.google.com/).
2. **Authentication:** Aktivér **Google** som Sign-in provider (tillader `@vih.dk` til hele platformen og `@vies.dk` til den fælles Årskalender).
3. **Firestore Database:** Opret en Firestore-database (fx `eur3` eller `europe-west1`) og udrul sikkerhedsreglerne fra `firestore.rules`:
   ```bash
   firebase deploy --only firestore:rules
   ```
4. **Point-in-Time Recovery (PITR):** Aktivér *Point-in-Time Recovery* under Firestore-indstillinger i Google Cloud Console for 7 dages rullende sekund-for-sekund backup.
5. **Forbind appen:** Indsæt jeres Firebase-konfiguration i `src/firebase-config.js` og sæt `export const USE_FIREBASE = true;`.
6. Byg og host `dist/`-mappen (fx på Firebase Hosting, Cloudflare Pages eller Netlify). Første gang en `@vih.dk`-administrator logger ind på en tom database, initialiseres kataloget og `/appConfig/bootstrap` låses automatisk.
