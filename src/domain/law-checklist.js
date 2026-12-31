/**
 * Ren domænelogik for den lovpligtige FFD-tjekliste og tilsynsoverblik (src/domain/).
 * Deles mellem topniveau-fanen (`⚖️ Lovkrav & Tilsyn`) og starten af den samlede PDF-udskrivning.
 */
import { evaluateFlyttedageCompliance } from './flyttedage-engine.js';
import { getNormalizedSchoolDocs, hasMeaningfulDocHtml } from './school-docs-helpers.js';

/**
 * Kort sektionshenvisning til hvor uddybningen findes i den samlede PDF-indholdsplan.
 * @type {Record<string, string>}
 */
const PDF_SECTION_REFS = {
  'law-1': 'Forside & Sektion 2–7',
  'law-2': 'Forside (Godkendelse)',
  'law-3': 'Forside & Sektion 4',
  'law-4': 'Sektion 4 (Ugeoversigt)',
  'law-5': 'Sektion 4 (Semesteroversigt)',
  'law-6': 'Sektion 3 & 5 (Skemaer)',
  'law-7': 'Sektion 7 (Fag & lektioner)',
  'law-8': 'Sektion 2 & 6 (Vejledning)',
  'law-9': 'Sektion 5 (Rejser & ekskursioner)',
  'law-10': 'Sektion 2 (Pæd. samvær)',
  'law-11': 'Sektion 2 (Værdigrundlag)',
  'law-12': 'Sektion 1, 2 & 4 (UBAK & Hovedsigte)',
  'law-13': 'Sektion 2 & 6 (Mentorer)',
  'law-14': 'Sektion 2 & 7 (Sprog)',
  'law-15': 'Sektion 2 (Lærere & timelærere)'
};

/**
 * Præcise dybdelinks fra FFD-tjeklisten til det eksakte kort/felt i appen, hvor kravet dokumenteres.
 * @type {Record<string, { view: string, sectionId?: string, label: string }>}
 */
const LAW_DEEP_TARGETS = {
  'law-1': { view: 'about', sectionId: 'about-sec-plan-purpose', label: 'Gå til felt →' },
  'law-2': { view: 'about', sectionId: 'about-sec-meta', label: 'Gå til godkendelse →' },
  'law-3': { view: 'about', sectionId: 'about-sec-meta', label: 'Gå til periode →' },
  'law-4': { view: 'overview', label: 'Se ugeskemaer →' },
  'law-5': { view: 'overview', label: 'Se forløb →' },
  'law-6': { view: 'overview', label: 'Se skemaer →' },
  'law-7': { view: 'fag', label: 'Se fag & planer →' },
  'law-8': { view: 'guidance', sectionId: 'guidance-sec-career', label: 'Gå til felt →' },
  'law-9': { view: 'special', label: 'Se rejser →' },
  'law-10': { view: 'about', sectionId: 'about-sec-community', label: 'Gå til felt →' },
  'law-11': { view: 'about', sectionId: 'about-sec-values', label: 'Gå til felt →' },
  'law-12': { view: 'about', sectionId: 'about-sec-main-aim', label: 'Gå til hovedsigte →' },
  'law-13': { view: 'guidance', sectionId: 'guidance-sec-mentors', label: 'Gå til felt →' },
  'law-14': { view: 'about', sectionId: 'about-sec-language', label: 'Gå til felt →' },
  'law-15': { view: 'courseteachers', sectionId: 'rte-doc-teachers', label: 'Gå til lærere →' }
};

/**
 * @typedef {Object} LawEvalContext
 * @property {any} semester
 * @property {any} compliance
 * @property {Array<any>} activeOfferings
 * @property {Record<string, any>} rawDocs
 * @property {ReturnType<typeof getNormalizedSchoolDocs>} normDocs
 * @property {Array<any>} swList
 * @property {number} swWithSched
 * @property {number} swDatedCount
 */

/**
 * @param {any} semester
 * @param {any} compliance
 * @returns {LawEvalContext}
 */
function buildLawEvalContext(semester, compliance) {
  const swList = semester?.specialWeeks || [];
  const rawDocs = semester?.schoolDocs || {};
  return {
    semester,
    compliance,
    activeOfferings: (semester?.offerings || []).filter((o) => !o.archived),
    rawDocs,
    normDocs: getNormalizedSchoolDocs(rawDocs, semester?.valuesSummary || ''),
    swList,
    swWithSched: swList.filter((s) => (s.schedule || []).length > 0).length,
    swDatedCount: swList.filter((s) => Boolean(s.startDate && s.endDate)).length
  };
}

/** @type {Record<string, (ctx: LawEvalContext) => { ok: boolean, evidenceText: string }>} */
const LAW_RULE_EVALUATORS = {
  'law-1': ({ semester, activeOfferings, normDocs }) => {
    const hasIntro = hasMeaningfulDocHtml(normDocs.planPurpose, 15);
    return {
      ok: activeOfferings.length > 0,
      evidenceText: `Indholdsplan oprettet for ${semester.title} (${semester.id}) med ${activeOfferings.length} aktive fag${hasIntro ? ' og beskrevet formål' : ''}.`
    };
  },
  'law-2': ({ semester }) => {
    const snaps = (semester.snapshots || []).length;
    return {
      ok: snaps > 0 && Boolean(semester.approver),
      evidenceText: `${semester.approver || 'Godkender mangler'} (${semester.approvalDates || 'dato mangler'}) · ${snaps} låst(e) snapshot(s) gemt.`
    };
  },
  'law-3': ({ semester, compliance }) => ({
    ok: Boolean(semester.startDate && semester.endDate),
    evidenceText: `${semester.startDate || '—'} til ${semester.endDate || '—'} (${semester.totalWeeks} uger / ${compliance.totalCourseDays} døgn).`
  }),
  'law-4': ({ semester, compliance }) => {
    const flytEval = evaluateFlyttedageCompliance(semester, compliance.weekReports);
    const ok = Boolean(compliance.weeklyOk) && flytEval.allOk;
    const flytSummary =
      flytEval.count > 0
        ? ` · ${flytEval.count}/4 flyttedage${flytEval.allOk ? ' (alle inden for § 12 stk. 4)' : ' (⚠ tjek flyttedagsregler)'}`
        : '';
    return {
      ok,
      evidenceText: ok
        ? `Alle ${compliance.weekReports.length} uger opfylder kravet (5 dage / ≥ 21 t.)${flytSummary}.`
        : `${compliance.failingWeeks.length > 0 ? `${compliance.failingWeeks.length} uge(r) har time-/dagsadvarsler` : 'Flyttedagsregel ikke opfyldt'}${flytSummary}.`
    };
  },
  'law-5': ({ semester }) => ({
    ok: (semester.weeks || []).length >= 1,
    evidenceText: `${(semester.weeks || []).length} kursusuger og ${(semester.periods || []).length} fagperioder beskrevet i forløbsoversigten.`
  }),
  'law-6': ({ semester, swList, swWithSched, swDatedCount }) => ({
    ok: (semester.baseSchedule || []).length > 0,
    evidenceText: `Grundskema har ${(semester.baseSchedule || []).length} moduler · ${swWithSched}/${swList.length} rejser/temauger har skema (${swDatedCount}/${swList.length} datofastsat).`
  }),
  'law-7': ({ activeOfferings, compliance }) => ({
    ok: activeOfferings.length > 0 && compliance.missingLessons.length === 0,
    evidenceText: `${activeOfferings.length} aktive fag i 5 faggrupper (${activeOfferings.length - compliance.missingLessons.length} har lektionsplan).`
  }),
  'law-8': ({ semester, normDocs }) => {
    const ok = hasMeaningfulDocHtml(normDocs.guidanceDescription);
    return {
      ok,
      evidenceText: `${ok ? 'Uddannelses- og erhvervsvejledning beskrevet' : 'Mangler beskrivelse af vejledning'} · ${(semester.crossThemes || []).length} tværgående temaer registreret.`
    };
  },
  'law-9': ({ compliance }) => ({
    ok: Boolean(compliance.overnightsOk),
    evidenceText: `${compliance.totalOvernights} / ${compliance.maxAllowedOvernights} tilladte overnatninger ude (§ 17 stk. 1 · maks. ${compliance.maxConsecutiveNights}/16 døgn i træk).`
  }),
  'law-10': ({ normDocs }) => {
    const ok = hasMeaningfulDocHtml(normDocs.pedagogicalCommunity);
    return {
      ok,
      evidenceText: ok
        ? 'Pædagogisk tilrettelagt samvær (fællesmøder, team, aftener m.m.) er beskrevet i eget felt.'
        : 'Mangler beskrivelse af pædagogisk tilrettelagt samvær under Om indholdsplanen.'
    };
  },
  'law-11': ({ normDocs }) => {
    const ok = hasMeaningfulDocHtml(normDocs.schoolValues);
    return {
      ok,
      evidenceText: ok
        ? 'Skolens formål og værdigrundlag er udfyldt i eget felt.'
        : 'Mangler beskrivelse af skolens formål og værdigrundlag.'
    };
  },
  'law-12': ({ compliance, normDocs }) => {
    const hasAimDoc = hasMeaningfulDocHtml(normDocs.mainAim || normDocs.schoolValues);
    return {
      ok: Boolean(compliance.ubakOk) && hasAimDoc,
      evidenceText: `Worst-case elev-UBAK: ${compliance.worstCaseUbakPct}% (Gns. ${compliance.avgUbakPct}% · lovkrav ≥ 50%)${hasAimDoc ? ' · Hovedsigte beskrevet.' : ' · Mangler tekst om hovedsigtet.'}`
    };
  },
  'law-13': ({ rawDocs, normDocs }) => {
    const hasExplicitMentorField = typeof rawDocs.mentorScheme === 'string';
    const ok = hasExplicitMentorField
      ? hasMeaningfulDocHtml(normDocs.mentorScheme, 10)
      : hasMeaningfulDocHtml(normDocs.mentorScheme || rawDocs.guidanceAndMentors);
    return {
      ok,
      evidenceText: ok
        ? 'Mentorordning og særlige elevgrupper er beskrevet under Vejledning & Mentorer.'
        : 'Mangler beskrivelse af mentorelever / særlige elevgrupper under Vejledning.'
    };
  },
  'law-14': ({ activeOfferings, compliance, normDocs }) => {
    const allHaveLang = compliance.missingLanguage.length === 0;
    const hasLangDoc = hasMeaningfulDocHtml(normDocs.teachingLanguage, 15);
    const ok = allHaveLang;
    return {
      ok,
      evidenceText: allHaveLang
        ? `Undervisningssprog er angivet på alle ${activeOfferings.length} fag${hasLangDoc ? ' og begrundet under Om indholdsplanen' : ''}.`
        : `${compliance.missingLanguage.length} fag mangler angivelse af undervisningssprog.`
    };
  },
  'law-15': ({ compliance }) => ({
    ok: Boolean(compliance.hourlyTeacherOk) && compliance.missingTeachers.length === 0,
    evidenceText: `Fastansatte: ${compliance.fastTeacherPct}% · Timelærere: ${compliance.hourlyTeacherPct}% (lovloft ≤ 25%) · ${compliance.missingTeachers.length} fag uden lærer.`
  })
};

/**
 * Evaluerer ét enkelt punkt på den lovpligtige tjekliste ud fra regel-tabellen.
 * @param {any} item
 * @param {LawEvalContext} ctx
 * @returns {import('../types.js').LawChecklistEvaluation}
 */
function evaluateLawChecklistItem(item, ctx) {
  const evaluator = LAW_RULE_EVALUATORS[item?.id];
  const result = evaluator ? evaluator(ctx) : { ok: true, evidenceText: '' };
  const deep = LAW_DEEP_TARGETS[item?.id] || null;

  return {
    id: item.id,
    section: Number(item.section || 2),
    label: item.label || '',
    checked: Boolean(item.checked),
    note: item.note || '',
    targetView: deep?.view || item.targetView || '',
    targetSection: deep?.sectionId || '',
    actionLabel: deep?.label || 'Se her →',
    pdfRef: PDF_SECTION_REFS[item.id] || '',
    ok: result.ok,
    evidenceText: result.evidenceText
  };
}

/**
 * Evaluerer hele den lovpligtige FFD-tjekliste opdelt i de to officielle sektioner.
 *
 * @param {any} semester
 * @param {any} compliance
 * @returns {import('../types.js').LawChecklistReport}
 */
export function evaluateLawChecklistReport(semester, compliance) {
  const ctx = buildLawEvalContext(semester, compliance);
  const rawList = Array.isArray(semester?.lawChecklist) ? semester.lawChecklist : [];
  const items = rawList.map((item) => evaluateLawChecklistItem(item, ctx));
  const section1 = items.filter((x) => x.section === 1);
  const section2 = items.filter((x) => x.section !== 1);
  const okCount = items.filter((x) => x.ok).length;
  const checkedCount = items.filter((x) => x.checked).length;

  return {
    items,
    section1,
    section2,
    totalCount: items.length,
    okCount,
    checkedCount,
    missingCount: items.length - okCount
  };
}
