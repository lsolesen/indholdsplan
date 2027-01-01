import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const tsMod = nodeRequire(
  fileURLToPath(new URL('../node_modules/typescript/lib/typescript.js', import.meta.url))
);
const ts = tsMod?.sys ? tsMod : tsMod?.default || tsMod;

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(THIS_DIR, '..');

function listJsFilesRecursive(dirPath) {
  const out = [];
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...listJsFilesRecursive(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out.sort();
}

describe('Codebase Static Safety Gate: TypeScript checkJs, Syntax, DOM IDs & Store Contract', () => {
  it('har 0 syntaks-, import- eller ReferenceError-fejl i hele src/ via TypeScript checkJs', {
    timeout: 30000
  }, () => {
    const configPath = path.join(PROJECT_ROOT, 'jsconfig.json');
    const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
    expect(configFile.error).toBeUndefined();

    const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, PROJECT_ROOT);
    const program = ts.createProgram({
      rootNames: parsed.fileNames,
      options: parsed.options
    });

    const diagnostics = ts.getPreEmitDiagnostics(program);
    const formattedErrors = diagnostics.map((diag) => {
      const msg = ts.flattenDiagnosticMessageText(diag.messageText, '\n');
      if (diag.file && typeof diag.start === 'number') {
        const pos = diag.file.getLineAndCharacterOfPosition(diag.start);
        const relFile = path.relative(PROJECT_ROOT, diag.file.fileName);
        return `${relFile}:${pos.line + 1}:${pos.character + 1} - TS${diag.code}: ${msg}`;
      }
      return `TS${diag.code}: ${msg}`;
    });

    expect(formattedErrors).toEqual([]);
  });

  it('har 0 JS-syntaksfejl i public/sw.js, seed-filer og alle testfiler', () => {
    const extraFiles = [
      path.join(PROJECT_ROOT, 'public/sw.js'),
      ...listJsFilesRecursive(path.join(PROJECT_ROOT, 'src/data')),
      ...listJsFilesRecursive(path.join(PROJECT_ROOT, 'tests'))
    ];

    const syntaxErrors = [];
    for (const filePath of extraFiles) {
      const sourceText = fs.readFileSync(filePath, 'utf-8');
      const result = ts.transpileModule(sourceText, {
        fileName: filePath,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext
        }
      });

      for (const diag of result.diagnostics || []) {
        if (diag.category === ts.DiagnosticCategory.Error) {
          const relFile = path.relative(PROJECT_ROOT, filePath);
          const msg = ts.flattenDiagnosticMessageText(diag.messageText, ' ');
          syntaxErrors.push(`${relFile} - TS${diag.code}: ${msg}`);
        }
      }
    }

    expect(syntaxErrors).toEqual([]);

    const f27Seed = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'public/seeds/f2027.json'), 'utf-8'));
    const calSeed = JSON.parse(
      fs.readFileSync(path.join(PROJECT_ROOT, 'public/seeds/master-calendar.json'), 'utf-8')
    );
    expect(f27Seed?.semesters?.F2027?.id).toBe('F2027');
    expect(Array.isArray(calSeed?.holidays)).toBe(true);
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'src/data/seed-f2027.js'))).toBe(false);
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'src/data/seed-calendar.js'))).toBe(false);
  });

  it('matcher alle document.getElementById(...) i src/main.js mod faktiske id-attributter i index.html', () => {
    const htmlSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf-8');
    const mainSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'src/main.js'), 'utf-8');

    const htmlIds = new Set();
    for (const m of htmlSrc.matchAll(/\bid="([^"]+)"/g)) {
      htmlIds.add(m[1]);
    }

    const missingIds = [];
    for (const m of mainSrc.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)) {
      if (!htmlIds.has(m[1])) {
        missingIds.push(m[1]);
      }
    }

    expect(missingIds).toEqual([]);
  });

  it('sikrer at alle store.<metode/felt>-opslag i src/ui/ og src/main.js findes på IndholdsplanStore', () => {
    const dataDir = path.join(PROJECT_ROOT, 'src/data');
    const storeSrc = fs
      .readdirSync(dataDir)
      .filter((f) => f === 'store.js' || (f.startsWith('store-') && f.endsWith('.js')))
      .map((f) => fs.readFileSync(path.join(dataDir, f), 'utf-8'))
      .join('\n');
    const storeMembers = new Set();
    for (const m of storeSrc.matchAll(/^\s{2}(?:async\s+)?(\w+)\s*\(/gm)) {
      storeMembers.add(m[1]);
    }
    for (const m of storeSrc.matchAll(/\bthis\.(\w+)\s*=/g)) {
      storeMembers.add(m[1]);
    }

    const uiFiles = [
      path.join(PROJECT_ROOT, 'src/main.js'),
      ...listJsFilesRecursive(path.join(PROJECT_ROOT, 'src/ui'))
    ];

    const invalidCalls = [];
    for (const filePath of uiFiles) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
      for (const m of stripped.matchAll(/\bstore\.(\w+)\b/g)) {
        const prop = m[1];
        if (prop === 'js') continue;
        if (!storeMembers.has(prop)) {
          invalidCalls.push(`${path.relative(PROJECT_ROOT, filePath)} -> store.${prop}`);
        }
      }
    }

    expect(invalidCalls).toEqual([]);
  });
  it('overholder eksplicitte modul- og DOM-kontrakter mellem udskilte UI-filer og store-facaden', () => {
    const strictUiModules = [
      'src/ui/course-meta-and-todos.js',
      'src/ui/doc-website-link-bar.js',
      'src/ui/course-prose-and-stories.js',
      'src/ui/course-lessons-toolbar.js',
      'src/ui/course-lessons-cards.js',
      'src/ui/course-lessons-autosave.js',
      'src/ui/course-lessons-actions.js',
      'src/ui/visual-schedule-header-palette.js',
      'src/ui/visual-schedule-grid.js',
      'src/ui/visual-schedule-dnd.js',
      'src/ui/visual-schedule-events.js',
      'src/ui/overview-week-header.js',
      'src/ui/overview-week-schedule-host.js'
    ];

    for (const relPath of strictUiModules) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(
        /@param\s+\{any\}/.test(content),
        `${relPath} bruger stadig løs @param {any} — brug eksplicit nøgle-kontrakt i JSDoc`
      ).toBe(false);
    }

    const storeContent = fs.readFileSync(path.resolve(process.cwd(), 'src/data/store.js'), 'utf8');
    const untypedDelegators = storeContent.match(
      /\(\s*\.\.\.args\s*\)\s*\{\s*return\s+[A-Za-z_$]+StoreSlice\./g
    );
    expect(untypedDelegators || []).toEqual([]);

    const domContractGroups = [
      {
        name: 'Fag & Lektionsplaner (courses)',
        producers: [
          'src/ui/courses.js',
          'src/ui/course-meta-and-todos.js',
          'src/ui/course-prose-and-stories.js',
          'src/ui/course-lessons-toolbar.js',
          'src/ui/course-lessons-cards.js',
          'src/ui/course-lessons-week-matrix.js',
          'src/ui/course-section-prefs.js',
          'src/ui/course-sidepanel-dnd.js',
          'src/ui/course-history-modal.js',
          'src/ui/lesson-table-io.js'
        ],
        requiredTokens: [
          'course-meta-form',
          'course-todo-add-form',
          'lesson-row',
          'lcard3',
          'les-date',
          'les-time',
          'les-title',
          'les-content',
          'les-ubak',
          'les-links-data',
          'les-links-box',
          'daycard-meta-drawer',
          'daycard-ubak-wrap',
          'lesson-weighted-ubak-bar',
          'practice-stories-section',
          'course-internal-notes',
          'move-lesson-modal',
          'occupied-drop-modal',
          'data-lid'
        ]
      },
      {
        name: 'Visuel Skemaeditor (visual-schedule)',
        producers: [
          'src/ui/visual-schedule.js',
          'src/ui/visual-schedule-header-palette.js',
          'src/ui/visual-schedule-grid.js',
          'src/ui/visual-schedule-block-modal.js',
          'src/ui/schedule-list-view.js',
          'src/ui/schedule-overlays.js',
          'src/ui/schedule-import-modal.js'
        ],
        requiredTokens: [
          'vsched-top-slot',
          'vsched-pal-slot',
          'vsched-grid-slot',
          'vsched-modals-slot',
          'vsched-drop-col',
          'drop-ghost',
          'vsched-block',
          'vb-resize',
          'palette-chip',
          'vsched-modal',
          'vm-form',
          'vm-delete',
          'btn-vsched-present',
          'btn-vsched-more-trigger',
          'vsched-more-dropdown',
          'data-bid',
          'data-day'
        ]
      },
      {
        name: 'Oversigt over forløb (overview-flow)',
        producers: [
          'src/ui/overview-flow.js',
          'src/ui/overview-week-header.js',
          'src/ui/overview-week-schedule-host.js'
        ],
        requiredTokens: ['wk-visual-host', 'wk-extra-below-host', 'day-mode-modal', 'wk-adv-popover']
      }
    ];

    for (const grp of domContractGroups) {
      const combinedMarkup = grp.producers
        .map((p) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8'))
        .join('\n');

      for (const token of grp.requiredTokens) {
        expect(
          combinedMarkup.includes(token),
          `DOM-kontraktbrud i ${grp.name}: tokenet "${token}" mangler i render-filerne`
        ).toBe(true);
      }
    }
  });
});
