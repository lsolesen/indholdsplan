# AGENTS.md — AI & Arkitektur-Grundlov for VIH Indholdsplan

Denne applikation er kritisk daglig infrastruktur for lærere og ledelse på Vejle Idrætshøjskole.

## 1. 3-lags Arkitektur (`domain` / `data` / `ui`)
- `src/domain/`: Ren forretningslogik (ingen DOM/`window`, ingen Firebase-imports).
- `src/data/`: Al Firestore-, Auth- og lokal cache-kommunikation (`persistentLocalCache()`).
- `src/ui/`: DOM-rendering, events og komponenter (ingen direkte `firebase/*`-imports).

## 2. Usynlig Typesikkerhed
- Ren Vanilla JS (ES-moduler) — ingen `.ts`-filer.
- Brug JSDoc `@typedef` i `src/types.js` og dokumenterede signaturer.

## 3. Design Tokens
- Brug CSS custom properties fra `src/styles/tokens.css` fremfor løse hex-koder og magic numbers.

## 4. Firestore-disciplin
- Undgå ubegrænsede `onSnapshot`-listeners; gem og kald altid `unsubscribe()`.
- Hold store payloads (snapshots/revisioner) i subcollections eller chunks under 1 MiB.

## 5. Obligatorisk Verificering
Kør altid `npm run verify` efter ændringer og ret eventuelle fejl før afslutning.
