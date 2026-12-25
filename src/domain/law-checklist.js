/**
 * Ren domænelogik for den lovpligtige FFD-tjekliste og tilsynsoverblik (src/domain/).
 * Deles mellem topniveau-fanen (`⚖️ Lovkrav & Tilsyn`) og starten af den samlede PDF-udskrivning.
 */

/**
 * Kontrollerer om en HTML-streng har reelt tekstindhold.
 * @param {string | undefined | null} html
 * @param {number} [minChars=20]
 * @returns {boolean}
 */
function hasMeaningfulRichText(html, minChars = 20) {
  return Boolean(
    html &&
      String(html)
        .replace(/<[^>]*>/g, '')
        .trim().length > minChars
  );
}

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
  'law-12': 'Sektion 1, 2 & 4 (UBAK)',
  'law-13': 'Sektion 2 & 6 (Mentorer)',
  'law-14': 'Sektion 2 & 7 (Sprog)',
  'law-15': 'Sektion 2 (Lærere & timelærere)'
};

/**
 * @typedef {Object} LawEvalContext
 * @property {any} semester
 * @property {any} compliance
 * @property {Array<any>} activeOfferings
 * @property {Record<string, any>} docs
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
  return {
    semester,
    compliance,
    activeOfferings: (semester?.offerings || []).filter((o) => !o.archived),
    docs: semester?.schoolDocs || {},
    swList,
    swWithSched: swList.filter((s) => (s.schedule || []).length > 0).length,
    swDatedCount: swList.filter((s) => Boolean(s.startDate && s.endDate)).length
  };
}

/** @type {Record<string, (ctx: LawEvalContext) => { ok: boolean, evidenceText: string }>} */
const LAW_RULE_EVALUATORS = {
  'law-1': ({ semester, activeOfferings }) => ({
    ok: activeOfferings.length > 0,
    evidenceText: `Indholdsplan oprettet for ${semester.title} (${semester.id}) med ${activeOfferings.length} aktive fag.`
  }),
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
  'law-4': ({ compliance }) => ({
    ok: Boolean(compliance.weeklyOk),
    evidenceText: compliance.weeklyOk
      ? `Alle ${compliance.weekReports.length} uger opfylder kravet (5 dage / ≥ 21 t., inkl. ${compliance.flyttedageCount}/4 flyttedage).`
      : `${compliance.failingWeeks.length} uge(r) har advarsler — se ugeoversigten.`
  }),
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
  'law-8': ({ semester, docs }) => {
    const ok = hasMeaningfulRichText(docs.guidanceAndMentors);
    return {
      ok,
      evidenceText: `${ok ? 'Uddannelses- og erhvervsvejledning beskrevet' : 'Mangler beskrivelse'} · ${(semester.crossThemes || []).length} tværgående temaer registreret.`
    };
  },
  'law-9': ({ compliance }) => ({
    ok: Boolean(compliance.overnightsOk),
    evidenceText: `${compliance.totalOvernights} / ${compliance.maxAllowedOvernights} tilladte overnatninger ude (§ 17 stk. 1 · maks. ${compliance.maxConsecutiveNights}/16 døgn i træk).`
  }),
  'law-10': ({ docs }) => {
    const ok = hasMeaningfulRichText(docs.pedagogicalCommunity);
    return {
      ok,
      evidenceText: ok
        ? 'Pædagogisk tilrettelagt samvær er beskrevet under Om indholdsplanen.'
        : 'Mangler beskrivelse under Om indholdsplanen.'
    };
  },
  'law-11': ({ docs }) => {
    const ok = hasMeaningfulRichText(docs.purposeAndValues);
    return {
      ok,
      evidenceText: ok
        ? 'Skolens formål og værdigrundlag er udfyldt.'
        : 'Mangler beskrivelse af formål og værdigrundlag.'
    };
  },
  'law-12': ({ compliance }) => ({
    ok: Boolean(compliance.ubakOk),
    evidenceText: `Worst-case elev-UBAK: ${compliance.worstCaseUbakPct}% (Gns. ${compliance.avgUbakPct}%) — lovkrav ≥ 50%.`
  }),
  'law-13': ({ docs }) => {
    const ok = hasMeaningfulRichText(docs.guidanceAndMentors);
    return {
      ok,
      evidenceText: ok
        ? 'Mentorordning beskrevet under Vejledning & Teamsamtaler.'
        : 'Mangler beskrivelse af mentorelever.'
    };
  },
  'law-14': ({ activeOfferings, compliance }) => {
    const ok = compliance.missingLanguage.length === 0;
    return {
      ok,
      evidenceText: ok
        ? `Undervisningssprog er angivet på alle ${activeOfferings.length} fag.`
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

  return {
    id: item.id,
    section: Number(item.section || 2),
    label: item.label || '',
    checked: Boolean(item.checked),
    note: item.note || '',
    targetView: item.targetView || '',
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
