# AGENTS.md — AI & Arkitektur-Grundlov for VIH Indholdsplan

Denne applikation er kritisk daglig infrastruktur for lærere og ledelse på Vejle Idrætshøjskole.

## 1. 3-lags Arkitektur (`domain` / `data` / `ui`)
- `src/domain/`: Ren forretningslogik (ingen DOM/`window`, ingen Firebase-imports).
- `src/data/`: Al Firestore-, Auth- og lokal cache-kommunikation (`persistentLocalCache()`). Hold forretningslogik opdelt i de eksisterende domæne-moduler (`store-*.js`) fremfor at lade `store.js` vokse igen.
- `src/ui/`: DOM-rendering, events og komponenter (ingen direkte `firebase/*`-imports). Hold store views opdelt i fokuserede moduler (fx `course-sidepanel-dnd.js`, `course-move-and-print.js`, `visual-schedule-block-modal.js`).
- **Scroll & fokus ved re-render:** Brug det eksisterende `preserveViewportDuring`-mønster ved UI-opdateringer, så brugeren ikke mister fokus eller scroll-position.

## 2. Usynlig Typesikkerhed
- Ren Vanilla JS (ES-moduler) — ingen `.ts`-filer.
- Brug JSDoc `@typedef` i `src/types.js` og dokumenterede signaturer.
- `src/domain/` kører med `strictNullChecks: true` via `jsconfig.domain.json` — tilføj altid rigtige null-guards og typer på valgfrie `= null`-parametre.

## 3. CSS, Cascade Layers & Design Tokens
- Alle stylesheets indlæses via `src/styles.css` i den faste lag-rækkefølge `@layer tokens, base, views, states;`.
- **0 `!important`:** Brug ALDRIG `!important` i CSS (Biome håndhæver `noImportantStyles: "error"`). Løs specificitet via kaskadelagene (`base.css`, view-CSS, `states.css`).
- Brug CSS custom properties fra `src/styles/tokens.css` fremfor løse hex-koder og magic numbers.

## 4. Firestore-disciplin
- Undgå ubegrænsede `onSnapshot`-listeners; gem og kald altid `unsubscribe()`.
- Hold store payloads (snapshots/revisioner) i subcollections eller chunks under 1 MiB.

## 5. Obligatorisk Verificering
- Kør altid `npm run lint:fix && npm run verify` efter kode- eller CSS-ændringer, og ret eventuelle fejl eller advarsler før afslutning.
- `verify` kører `typecheck` (inkl. `jsconfig.domain.json`), Biome, Fallow og alle Vitest-tests.
