/**
 * Ren domænemotor for lovpligtig offentliggørelse på skolens hjemmeside (Højskoleloven § 15, § 17 & Tilskudsbekendtgørelsen).
 */

/**
 * Renser og normaliserer en valgfri offentlig URL (kun http/https).
 * @param {string | undefined | null} raw
 * @returns {string}
 */
export function sanitizePublicWebsiteUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(s)) return `https://${s}`;
  return '';
}

/**
 * Finder den årsplan i `annualPlansMap`, der tidsmæssigt dækker det aktive semester.
 * @param {any} sem
 * @param {Record<string, any> | null | undefined} annualPlansMap
 * @returns {any | null}
 */
function resolveMatchingAnnualPlanForSemester(sem, annualPlansMap) {
  if (!annualPlansMap || typeof annualPlansMap !== 'object') return null;
  const plans = Object.values(annualPlansMap).filter(Boolean);
  if (plans.length === 0) return null;

  const startIso = String(sem?.startDate || '');
  if (startIso) {
    const exact = plans.find(
      (p) => p.startDate && p.endDate && startIso >= String(p.startDate) && startIso <= String(p.endDate)
    );
    if (exact) return exact;
    const yr = Number(startIso.slice(0, 4));
    const mo = Number(startIso.slice(5, 7));
    if (yr) {
      const guessId = mo >= 8 ? `${yr}/${yr + 1}` : `${yr - 1}/${yr}`;
      const byId = plans.find((p) => String(p.id) === guessId);
      if (byId) return byId;
    }
  }
  return plans.sort((a, b) => String(b.id || '').localeCompare(String(a.id || '')))[0] || null;
}

/**
 * Evaluerer status på de 4 lovpligtige hjemmeside-offentliggørelser + engelsksprogede fag.
 * @param {any} sem
 * @param {Record<string, any> | null | undefined} annualPlansMap
 */
export function evaluateMandatoryWebsiteLinks(sem, annualPlansMap) {
  const docs = sem?.schoolDocs && typeof sem.schoolDocs === 'object' ? sem.schoolDocs : {};
  const matchedPlan = resolveMatchingAnnualPlanForSemester(sem, annualPlansMap);

  const items = [
    {
      id: 'values',
      storeTarget: 'schoolDocs',
      urlKey: 'schoolValuesWebsiteUrl',
      checkedAtKey: 'schoolValuesWebsiteCheckedAt',
      checkedByKey: 'schoolValuesWebsiteCheckedBy',
      label: 'Værdigrundlag',
      lawRef: 'Højskoleloven § 17, stk. 1',
      url: sanitizePublicWebsiteUrl(docs.schoolValuesWebsiteUrl),
      checkedAt: String(docs.schoolValuesWebsiteCheckedAt || ''),
      checkedBy: String(docs.schoolValuesWebsiteCheckedBy || ''),
      targetView: 'about',
      targetSection: 'about-sec-values'
    },
    {
      id: 'annual_plan',
      storeTarget: 'annualPlan',
      annualYearId: matchedPlan?.id || '',
      urlKey: 'websiteUrl',
      checkedAtKey: 'websiteCheckedAt',
      checkedByKey: 'websiteCheckedBy',
      label: matchedPlan ? `Årsplan (${matchedPlan.id})` : 'Årsplan',
      lawRef: 'Højskoleloven § 17, stk. 2',
      url: sanitizePublicWebsiteUrl(matchedPlan?.websiteUrl),
      checkedAt: String(matchedPlan?.websiteCheckedAt || ''),
      checkedBy: String(matchedPlan?.websiteCheckedBy || ''),
      targetView: 'calendar',
      targetSub: 'aarsplan',
      targetSection: ''
    },
    {
      id: 'guidance',
      storeTarget: 'schoolDocs',
      urlKey: 'guidanceWebsiteUrl',
      checkedAtKey: 'guidanceWebsiteCheckedAt',
      checkedByKey: 'guidanceWebsiteCheckedBy',
      label: 'Uddannelses- og erhvervsvejledning (strategi & redegørelse)',
      lawRef: 'Højskoleloven § 15, stk. 4',
      url: sanitizePublicWebsiteUrl(docs.guidanceWebsiteUrl),
      checkedAt: String(docs.guidanceWebsiteCheckedAt || ''),
      checkedBy: String(docs.guidanceWebsiteCheckedBy || ''),
      targetView: 'guidance',
      targetSection: 'guidance-sec-career'
    },
    {
      id: 'mentors',
      storeTarget: 'schoolDocs',
      urlKey: 'mentorWebsiteUrl',
      checkedAtKey: 'mentorWebsiteCheckedAt',
      checkedByKey: 'mentorWebsiteCheckedBy',
      label: 'Mentorindsats / særlig støtte',
      lawRef: 'Tilskudsbekendtgørelsen (SLKS)',
      url: sanitizePublicWebsiteUrl(docs.mentorWebsiteUrl),
      checkedAt: String(docs.mentorWebsiteCheckedAt || ''),
      checkedBy: String(docs.mentorWebsiteCheckedBy || ''),
      targetView: 'guidance',
      targetSection: 'guidance-sec-mentors'
    }
  ].map((it) => ({
    ...it,
    hasUrl: Boolean(it.url),
    isChecked: Boolean(it.url && it.checkedAt)
  }));

  const nonDanishCourses = (sem?.offerings || []).filter(
    (o) => o && !o.archived && /engelsk/i.test(String(o.language || ''))
  );
  const nonDanishChecked = nonDanishCourses.filter(
    (o) => Boolean(sanitizePublicWebsiteUrl(o.websiteUrl)) && o.websiteStatus === 'ok'
  ).length;

  const readyCount = items.filter((i) => i.isChecked).length;
  const linkedCount = items.filter((i) => i.hasUrl).length;

  return {
    items,
    totalCount: items.length,
    linkedCount,
    readyCount,
    allOk: readyCount === items.length,
    nonDanishCoursesCount: nonDanishCourses.length,
    nonDanishCheckedCount: nonDanishChecked
  };
}
