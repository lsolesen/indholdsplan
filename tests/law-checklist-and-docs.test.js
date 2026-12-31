import { describe, expect, it } from 'vitest';
import { evaluateLawChecklistReport } from '../src/domain/law-checklist.js';
import { buildSchoolDocsSavePatch, getNormalizedSchoolDocs } from '../src/domain/school-docs-helpers.js';
import { calculateCompliance } from '../src/domain/ubak-engine.js';
import { renderAboutPlan } from '../src/ui/about-plan.js';
import { renderDashboard, setComplianceSubTab } from '../src/ui/dashboard.js';
import { renderGuidanceTeams } from '../src/ui/guidance-teams.js';
import { createTestContainer, installDomTestHarness } from './helpers/dom-harness.js';
import { createInitialSeed } from './helpers/seed-fixtures.js';

installDomTestHarness();

describe('Lovpligtig FFD-tjekliste (kompakt 2-niveaus fold-ud) & særskilte lovkravsfelter på Om indholdsplanen', () => {
  it('splitter og bevarer eksisterende schoolDocs ikke-destruktivt i særskilte lovkravsfelter og synkroniserer ved gem', () => {
    const legacyDocs = {
      purposeAndValues:
        '<p>Vejle Idrætshøjskoles værdigrundlag bygger på fællesskab og bevægelsesglæde.</p><h3>Hovedsigte og livsoplysning</h3><p>Kurset opfylder lovens hovedsigte om livsoplysning, folkelig oplysning og demokratisk dannelse.</p>',
      pedagogicalCommunity:
        '<p>Det pædagogisk tilrettelagte samvær omfatter fællesmøder, teammøder og højskoleaftener.</p><h3>Elevernes frie tid</h3><p>I fritiden har eleverne adgang til haller og værksteder.</p>',
      guidanceAndMentors:
        '<p>Skolen tilbyder kollektiv og individuel uddannelses- og erhvervsvejledning.</p><h3>Mentorelever</h3><p>Elever med særligt støttebehov tilknyttes en fast mentor.</p>',
      teachingLanguage: '<p>Undervisningen foregår på dansk med enkelte engelske valgfag.</p>'
    };

    const norm = getNormalizedSchoolDocs(legacyDocs, 'Kursets overordnede formål.');
    expect(norm.planPurpose).toContain('Kursets overordnede formål.');
    expect(norm.schoolValues).toContain('værdigrundlag');
    expect(norm.mainAim).toContain('Hovedsigte og livsoplysning');
    expect(norm.pedagogicalCommunity).toContain('fællesmøder, teammøder');
    expect(norm.freeTimeAndBoarding).toContain('Elevernes frie tid');
    expect(norm.guidanceDescription).toContain('uddannelses- og erhvervsvejledning');
    expect(norm.mentorScheme).toContain('Mentorelever');

    const patch = buildSchoolDocsSavePatch(legacyDocs, {
      schoolValues: '<p>Opdateret værdigrundlag for VIH.</p>'
    });
    expect(patch.schoolValues).toContain('Opdateret værdigrundlag');
    expect(patch.purposeAndValues).toContain('Opdateret værdigrundlag');
    expect(patch.purposeAndValues).toContain('Hovedsigte og livsoplysning');
  });

  it('renderer separate sammenklappelige kort med toolbar på Om indholdsplanen og Vejledning samt kompakt sammenklappelig tjekliste med dybdelinks', () => {
    const seed = createInitialSeed();
    const sem = seed.semesters.F2027;
    const comp = calculateCompliance(sem, seed.teachers);
    const report = evaluateLawChecklistReport(sem, comp);

    expect(report.totalCount).toBe(15);
    expect(report.items.find((x) => x.id === 'law-10')?.targetSection).toBe('about-sec-community');
    expect(report.items.find((x) => x.id === 'law-11')?.targetSection).toBe('about-sec-values');
    expect(report.items.find((x) => x.id === 'law-12')?.targetSection).toBe('about-sec-main-aim');
    expect(report.items.find((x) => x.id === 'law-8')?.targetSection).toBe('guidance-sec-career');
    expect(report.items.find((x) => x.id === 'law-13')?.targetSection).toBe('guidance-sec-mentors');

    const fakeStore = {
      state: { teachers: seed.teachers },
      currentUser: { id: 'admin@vih.dk', role: 'admin' },
      getSemester: () => sem,
      isAdmin: () => true,
      saveSchoolDocs: (patch) => {
        sem.schoolDocs = { ...(sem.schoolDocs || {}), ...patch };
      },
      updateSemesterMeta: () => {},
      updateLawChecklistNote: () => {},
      toggleLawChecklist: () => {},
      addFlyttedag: async () => {},
      deleteFlyttedag: () => {}
    };

    const root = createTestContainer();

    // 1) Om indholdsplanen har selvstændige sammenklappelige <details>-kort med toolbar
    renderAboutPlan(root, fakeStore);
    expect(root.querySelector('#about-sec-meta')?.tagName).toBe('DETAILS');
    expect(root.querySelector('#about-sec-plan-purpose')?.tagName).toBe('DETAILS');
    expect(root.querySelector('#about-sec-values')?.tagName).toBe('DETAILS');
    expect(root.querySelector('#about-sec-main-aim')?.tagName).toBe('DETAILS');
    expect(root.querySelector('#about-sec-community')?.tagName).toBe('DETAILS');
    expect(root.querySelector('#about-sec-language')?.tagName).toBe('DETAILS');
    expect(root.querySelectorAll('.rte-toolbar').length).toBeGreaterThanOrEqual(6);

    // 2) Tjeklisten kan foldes sammen både som helhed og pr. punkt, og "Gå til felt →" fokuserer det rigtige kort
    setComplianceSubTab('checklist');
    renderDashboard(root, fakeStore, () => {});
    const checklistCard = /** @type {HTMLDetailsElement} */ (root.querySelector('#law-checklist-card'));
    expect(checklistCard?.tagName).toBe('DETAILS');
    expect(checklistCard?.open).toBe(true);

    // Opfyldte punkter starter kompakt (is-collapsed), og klik på rækken folder punktet ud (is-open)
    const law11Row = /** @type {HTMLElement} */ (root.querySelector('.law-ev-item[data-law-id="law-11"]'));
    expect(law11Row?.classList.contains('is-collapsed')).toBe(true);
    /** @type {HTMLElement} */ (law11Row.querySelector('[data-toggle-law="law-11"]')).click();
    expect(law11Row?.classList.contains('is-open')).toBe(true);

    // Klik på "Gå til felt →" på law-10 (Pædagogisk samvær) åbner selv et lukket kort på Om indholdsplanen
    let navTarget = '';
    const onNav = (ev) => {
      navTarget = /** @type {CustomEvent} */ (ev).detail?.view || '';
    };
    window.addEventListener('vih:navigate', onNav, { once: true });
    const jumpCommunityBtn = /** @type {HTMLElement} */ (
      root.querySelector('.law-ev-item[data-law-id="law-10"] .law-jump')
    );
    expect(jumpCommunityBtn).toBeTruthy();
    jumpCommunityBtn.click();
    expect(navTarget).toBe('about');

    // Luk Pædagogisk samvær i præferencer først og verificér at dybdelinket tvinger det åbent ved ankomst!
    renderAboutPlan(root, fakeStore);
    const commDet = /** @type {HTMLDetailsElement} */ (root.querySelector('#about-sec-community'));
    expect(commDet?.open).toBe(true);

    // 3) Vejledning har to adskilte sammenklappelige kort til Vejledning (law-8) og Mentorelever (law-13)
    renderGuidanceTeams(root, fakeStore, 'guidance');
    expect(root.querySelector('#guidance-sec-career')?.tagName).toBe('DETAILS');
    expect(root.querySelector('#guidance-sec-mentors')?.tagName).toBe('DETAILS');
  });

  it('understøtter både H3 og H4 i rich-editorens toolbar og normaliserer subjectGroupsOverview til Alle fag', async () => {
    const { createRichEditorHtml } = await import('../src/ui/rich-editor.js');
    const html = createRichEditorHtml('rte-doc-subject-groups', '', '', '<h3>Idræt</h3><h4>Selvværd</h4>');
    expect(html).toContain('data-val="H3"');
    expect(html).toContain('data-val="H4"');

    const norm = getNormalizedSchoolDocs({
      subjectGroupsOverview: '<p>Undervisningen er struktureret omkring faggrupperne.</p>'
    });
    expect(norm.subjectGroupsOverview).toContain('faggrupperne');
  });
});
