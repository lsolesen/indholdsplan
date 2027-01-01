# AGENTS.md — AI & Arkitektur-Grundlov for VIH Indholdsplan

Kritisk daglig infrastruktur for lærere og ledelse på Vejle Idrætshøjskole. Læs filkortet herunder før søgning, så kun relevante moduler indlæses.

## 1. 3-lags Arkitektur & 600-linjers Modul-disciplin
- `src/domain/`: Ren forretningslogik (ingen DOM/`window`, ingen Firebase-imports).
- `src/data/`: Firestore, Auth, IndexedDB (`persistentLocalCache()`) og `store-*.js` slices.
- `src/ui/`: DOM-rendering, events og komponenter (ingen direkte `firebase/*`-imports).
- **Loft på filstørrelse (~600 linjer / ~25 KB):** Prop ikke nye features, modaler, toolbars eller store-metoder ind i filer, der allerede er over ~600 linjer. Udtræk i stedet et fokuseret under-modul i samme lag (fx `src/ui/<område>-<del>.js` eller `src/data/store-<domæne>.js`).
- **Scroll & fokus ved re-render:** Brug `preserveViewportDuring` (`src/ui/viewport-anchor.js`) ved UI-opdateringer, så brugeren ikke mister scroll-position eller fokus.

## 2. Typesikkerhed, CSS-lag & Firestore
- **Vanilla JS (ES-moduler, ingen `.ts`):** JSDoc `@typedef` samles i `src/types.js`. `src/domain/` tjekkes med `strictNullChecks: true` (`jsconfig.domain.json`) — sæt eksplicitte null-guards og JSDoc-typer på valgfrie `= null`-parametre.
- **CSS Cascade Layers & 0 `!important`:** Indlæses via `src/styles.css` i rækkefølgen `@layer tokens, base, views, states;`. Brug ALDRIG `!important` (Biome fejler på `noImportantStyles`). Brug design tokens fra `src/styles/tokens.css`.
- **Firestore-disciplin:** Gem og kald altid `unsubscribe()` på `onSnapshot`-listeners. Hold store payloads (snapshots/revisioner/papirkurv) i subcollections eller chunks under 1 MiB.

## 3. Verificering & Hurtig Testkørsel
- Ved målrettet arbejde undervejs: kør kun den relevante testfil, fx `npx vitest run tests/schedule-and-blocks.test.js`.
- **Før afslutning (obligatorisk):** Kør altid `npm run lint:fix && npm run verify` (`typecheck`, Biome, Fallow `dead-code` og alle Vitest-suiter) og ret eventuelle fejl eller advarsler.

## 4. Arkitektur- & Filkort (gå direkte til rette fil)

| Område / Visning | UI-moduler (`src/ui/`) | Domæne & Store (`src/domain/` · `src/data/`) | CSS (`src/styles/`) | Målrettet Test (`tests/`) |
| :--- | :--- | :--- | :--- | :--- |
| **App-shell & Ruter** | `src/main.js`, `error-boundary.js`, `presence-bar.js` | `presence-service.js`, `idb-storage.js`, `store-local-persistence.js` | `shell-and-components.css` | `codebase-static-safety.test.js` |
| **Min hverdag (Puls)** | `pulse-view.js`, `pulse-status-panels.js` | `pulse-status-engine.js`, `daily-lookup.js` | `pulse.css` | `courses-ubak-and-compliance.test.js` |
| **Årskalender & SLKS Årsplan** | `master-calendar.js`, `master-calendar-matrix.js`, `master-calendar-modal.js`, `master-calendar-editorial.js`, `master-calendar-print.js`, `aarsplan-view.js` | `calendar-engine.js`, `calendar-day-items.js`, `calendar-filters.js`, `calendar-status.js`, `calendar-plan-bridge.js`, `aarsplan-engine.js` · `store-calendar-annual.js` | `calendar.css` | `calendar-and-aarsplan.test.js` |
| **Oversigt & Ugeskemaer (`/#/overview`)** | `overview-flow.js`, `overview-state.js`, `overview-week-header.js`, `overview-week-schedule-host.js`, `overview-templates-view.js`, `overview-daytypes-view.js`, `halfyear-calendar.js`, `proposals-bar.js` | `calendar-engine.js`, `schedule-app-import.js` · `store-weeks-and-templates.js`, `store-schedule-proposals.js` | `shell-and-components.css`, `courses-and-weeks.css` | `schedule-and-blocks.test.js` |
| **Visuel Skemaeditor & Brik-modal** | `visual-schedule.js`, `visual-schedule-header-palette.js`, `visual-schedule-grid.js`, `visual-schedule-dnd.js`, `visual-schedule-events.js`, `visual-schedule-block-modal.js`, `schedule-list-view.js`, `schedule-overlays.js`, `schedule-import-modal.js`, `schedule-print.js`, `palette-editor.js` | `schedule-layout.js`, `schedule-palette.js`, `schedule-time.js`, `schedule-block-id.js`, `schedule-text-io.js` | `visual-schedule.css` | `schedule-and-blocks.test.js`, `ui-views-smoke.test.js` |
| **Fag & Lektionsplaner** | `courses.js`, `course-overview.js`, `course-meta-and-todos.js`, `course-prose-and-stories.js`, `course-lessons-toolbar.js`, `course-lessons-cards.js`, `course-lessons-autosave.js`, `course-lessons-actions.js`, `course-sidepanel-dnd.js`, `course-move-and-print.js`, `course-history-modal.js`, `lesson-table-io.js` | `course-prose-helpers.js`, `lesson-ubak.js`, `faggrupper.js` · `store-offerings.js`, `store-offering-revisions-and-todos.js`, `archive-service.js` | `courses-and-weeks.css` | `courses-ubak-and-compliance.test.js` |
| **Rejser, Temauger & Spor** | `special-weeks.js`, `special-week-tracks-bar.js`, `special-week-modules-plan.js`, `module-plan-filter.js`, `touchpoints-widget.js` | `special-week-coverage.js`, `special-week-dates.js`, `special-week-tracks.js` · `store-special-weeks.js` | `courses-and-weeks.css` | `special-weeks-and-tracks.test.js` |
| **Korte kurser** | `short-courses-view.js`, `short-course-detail.js`, `short-course-week-frames.js`, `short-course-teacher-schedule.js`, `short-course-print.js` | `short-courses-engine.js` · `store-short-courses.js` | `short-courses.css` | `short-courses.test.js` |
| **Lærere (2 lag: Skole / Kursus)** | Global: `teachers.js` · Langt kursus: `course-teachers.js`, `teacher-multiselect.js` | `teacher-dedup.js`, `ubak-engine.js` · `store-teachers.js` | `courses-and-weeks.css` | `teachers-and-semester-import.test.js` |
| **Lovkrav, Tilsyn & Samlet PDF** | `dashboard.js`, `print-view.js`, `about-plan.js`, `checklist-view.js`, `guidance-teams.js`, `doc-website-link-bar.js` | `ubak-engine.js`, `law-checklist.js`, `website-compliance.js` · `store-checklist-and-docs.js` | `shell-and-components.css` | `courses-ubak-and-compliance.test.js`, `website-compliance.test.js` |
| **QR-deling, Fagcafe & Elev-portal** | `share-modal.js`, `student-portal.js`, `fagcafe-view.js`, `course-fagcafe-section.js` | `student-share.js`, `fagcafe-engine.js`, `qr-code.js` · `store-trash-and-shares.js`, `public-share-client.js` | `student-portal.css` | `security-archive-and-shares.test.js`, `fagcafe-groups.test.js` |
| **Admin, Sync, Backup & Sangbog** | `versions.js`, `settings-view.js`, `song-picker.js` | `semester-importer.js`, `semester-integrity.js`, `revision-utils.js`, `trash-bin.js` · `sync-engine.js`, `store-firestore.js`, `store-backups-and-snapshots.js`, `store-migration.js`, `songbook-service.js` | `shell-and-components.css` | `sync-and-migration.test.js`, `teachers-and-semester-import.test.js` |

**Tværgående UI-hjælpere (`src/ui/`):** `date-picker.js` (dansk datovælger), `rich-editor.js` + `sanitizer.js` (`html-whitelist.js`), `links-helper.js`, `flush-queue.js`, `viewport-anchor.js`, `utils.js`.
- **Statiske katalog- & seed-filer (`public/`):** `public/seeds/f2027.json` og `public/seeds/master-calendar.json` hentes dovent via `loadSeedsLazy()` i `src/data/store-migration.js` (samme mønster som `public/songbooks/` og `public/archive/`).
