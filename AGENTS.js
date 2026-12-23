# AGENTS.md — AI & Arkitektur-Grundlov for VIH Indholdsplan

Denne applikation er kritisk daglig infrastruktur for lærere og ledelse på Vejle Idrætshøjskole (skemalægning, fagplaner, lovpligtigt UBAK-regnskab, SLKS-årsplan og tværgående årskalender).

Alle ændringer — uanset om de skrives af mennesker eller AI-agenter — **skal** overholde nedenstående regler.

---

## 1. Streng 3-lags Arkitektur (`domain` / `data` / `ui`)

Al ny og refaktoreret kode skal placeres i ét af disse tre lag med ensrettet afhængighedsretning (`ui` → `data` → `domain`):

1. **`src/domain/` — Ren forretningslogik & domæneregler**
   - Beregningsmotorer (UBAK-lovkrav, kursusuger/0,65-uger, skema-overlejringer, dato-/ugeberegning, import-normalisering og domænekonstanter).
   - **FORBUDT i `src/domain/`:** Ingen `document`, `window`, `HTMLElement`, `localStorage`, `indexedDB` og **ingen** imports fra `firebase/*`, `src/data/` eller `src/ui/`.
   - Alle funktioner i `src/domain/` skal være deterministiske og lette at unit-teste direkte i Vitest.

2. **`src/data/` — Al Firestore-, Auth- og lokal cache-kommunikation**
   - Al kontakt med Firebase (`firebase/app`, `firebase/auth`, `firebase/firestore`), IndexedDB og synkroniseringskøer.
   - Firestore skal altid initialiseres med `persistentLocalCache()` (inkl. `persistentMultipleTabManager()` hvor tilgængeligt) for lynhurtig opstart og offline-robusthed.
   - **FORBUDT i `src/data/`:** Ingen DOM-manipulation og ingen imports fra `src/ui/`.

3. **`src/ui/` — DOM-rendering, events & genbrugelige komponenter**
   - Visninger, modaler, drag-and-drop og print-layouts.
   - **FORBUDT i `src/ui/`:** Må **aldrig** importere `firebase/*` eller kalde Firestore direkte. Al læsning og skrivning sker gennem data-/store-laget.
   - Al bruger- eller dokument-HTML skal altid renses gennem `sanitizeRichHtml` / `escapeHtml` før indsættelse i DOM.

> *Overgangsregel:* Eksisterende filer i `src/services/` migreres trinvis til `src/domain/` og `src/data/`. Der må **ikke** oprettes nye filer i `src/services/`.

---

## 2. Usynlig Typesikkerhed (Vanilla JS + JSDoc)

- Projektet bruger **ren Vanilla JavaScript (ES-moduler)** — opret **aldrig** `.ts`-filer eller bygge-trin, der kræver TypeScript-transpilering.
- Alle Firestore-dokumentmodeller og delte datastrukturer vedligeholdes i `src/types.js` med JSDoc `@typedef`.
- Enhver eksporteret funktion i `src/domain/`, `src/data/` og nye moduler i `src/ui/` **skal** have JSDoc med `@param` og `@returns` (samt `// @ts-check` øverst i nye/migrerede filer).

---

## 3. Design Tokens fremfor Magic Numbers (`src/styles/tokens.css`)

- Al ny og opdateret CSS skal bruge CSS custom properties fra `src/styles/tokens.css` (`--color-*`, `--space-*`, `--radius-*`, `--shadow-*`, `--font-*`, `--text-*`).
- Undgå rå hex-farvekoder (`#...`), tilfældige pixel-værdier og inline `style="..."` til layout/typografi.
- Eneste undtagelse for dynamiske farver er brugerdefinerede skemabrik-farver fra datamodellen (`block.color`).

---

## 4. Firestore-disciplin, Ydelse & Sikkerhed

- **Ingen ubegrænsede `onSnapshot`-listeners på hele kollektioner:**
  - Brug `getDoc` / `getDocs` med eksplicitte `query(..., where(...), limit(...))`-filtre som standard til opslag, historik, revisioner og arkiv-semestre.
  - Brug kun `onSnapshot` på afgrænsede dokumenter eller filtrerede udsnit, hvor realtids-samarbejde er påkrævet, og **gem og kald altid `unsubscribe()`** ved view-/semesterskift og log-ud.
- **1 MB dokumentgrænse i Firestore:** Store payloads (som låste semester-snapshots, faghold og revisioner) skal holdes i subcollections eller chunks — læg aldrig ubegrænsede historik-arrays ind på hoveddokumentet `/semesters/{semesterId}`.
- **Sikkerhedsregler (`firestore.rules`):** Enhver ændring i datamodellen skal afspejles i `firestore.rules` (inkl. adskillelsen mellem `@vih.dk` og `@vies.dk` samt admin-låste felter) og dækkes af emulator-tests.

---

## 5. Obligatorisk Verificering før Afslutning

Før en kodeændring betragtes som færdig, **skal** hele kvalitetstjekket køres og bestå uden fejl:

```bash
npm run verify afvikler i rækkefølge:

npm run typecheck — TypeScript JSDoc-kontrol (tsc -p jsconfig.json --noEmit)

npm run lint — Biome kodekvalitet og formateringstjek (biome check .)

npm run audit — Fallow tjek for dead code, duplikering, cirkulære imports og arkitekturgrænser (fallow)

npm run test — Vitest unit-tests (vitest run)

Efterlad aldrig ødelagte tests, cirkulære imports eller uafsluttede migreringer.
```