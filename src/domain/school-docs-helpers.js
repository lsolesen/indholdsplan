/**
 * Ikke-destruktiv normalisering og opdeling af semestrets lovpligtige rammedokumenter (`sem.schoolDocs`).
 * Sikrer bagudkompatibilitet med eksisterende `purposeAndValues`, `pedagogicalCommunity` og `guidanceAndMentors`,
 * samtidig med at hvert lovkrav får sit eget dedikerede felt:
 * - `planPurpose`: Indholdsplanens formål & kursets profil
 * - `schoolValues`: Skolens formål & værdigrundlag (`law-11`)
 * - `mainAim`: Hovedsigte (livsoplysning, folkelig oplysning & demokratisk dannelse) (`law-1` / `law-12`)
 * - `pedagogicalCommunity`: Pædagogisk tilrettelagt samvær (`law-10`)
 * - `freeTimeAndBoarding`: Kostskoleliv & elevernes frie tid
 * - `guidanceDescription`: Uddannelses- og erhvervsvejledning (`law-8`)
 * - `mentorScheme`: Mentorelever & særlige elevgrupper (`law-13`)
 * - `teachingLanguage`: Undervisningssprog (`law-14`)
 * - `subjectGroupsOverview`: Overordnet beskrivelse af Fag & faggrupper (`Alle fag`)
 * - `teachersStatement`: Lærerne & brug af timelærere (`law-15`)
 */

/**
 * Kontrollerer om en HTML-streng har reelt tekstindhold.
 * @param {string | undefined | null} html
 * @param {number} [minChars=20]
 * @returns {boolean}
 */
export function hasMeaningfulDocHtml(html, minChars = 20) {
  return Boolean(
    html &&
      String(html)
        .replace(/<[^>]*>/g, '')
        .trim().length > minChars
  );
}

/**
 * Splitter en HTML-tekst forsigtigt ved den første underoverskrift (`<h2>`/`<h3>`/`<h4>`),
 * hvis overskriften matcher `headingRegex`. Bevarer al tekst uændret, hvis der ikke er et tydeligt skel.
 *
 * @param {string} rawHtml
 * @param {RegExp} headingRegex
 * @returns {{ first: string, second: string }}
 */
function splitHtmlAtMatchingHeading(rawHtml, headingRegex) {
  const str = String(rawHtml || '').trim();
  if (!str) return { first: '', second: '' };

  const headingPattern = /<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gi;
  let match = headingPattern.exec(str);
  while (match) {
    const plainHeading = match[1].replace(/<[^>]*>/g, '').trim();
    if (match.index > 30 && headingRegex.test(plainHeading)) {
      return {
        first: str.slice(0, match.index).trim(),
        second: str.slice(match.index).trim()
      };
    }
    match = headingPattern.exec(str);
  }
  return { first: str, second: '' };
}

/**
 * Returnerer alle normaliserede dokumentfelter for et semester med intelligent fallback fra de tidligere samlefelter.
 *
 * @param {Record<string, any> | null | undefined} rawDocs
 * @param {string} [valuesSummary='']
 */
export function getNormalizedSchoolDocs(rawDocs, valuesSummary = '') {
  const d = rawDocs && typeof rawDocs === 'object' ? rawDocs : {};

  // 1) Indholdsplanens formål
  const planPurpose =
    typeof d.planPurpose === 'string'
      ? d.planPurpose
      : valuesSummary
        ? `<p>${String(valuesSummary).trim()}</p>`
        : '';

  // 2) Værdigrundlag vs. Hovedsigte (fra legacy `purposeAndValues`)
  const hasExplicitValuesOrAim = typeof d.schoolValues === 'string' || typeof d.mainAim === 'string';
  const splitValuesAim = !hasExplicitValuesOrAim
    ? splitHtmlAtMatchingHeading(
        d.purposeAndValues || '',
        /hovedsigte|livsoplysning|folkelig\s+oplysning|demokratisk\s+dannelse|ubak|almen/i
      )
    : { first: '', second: '' };

  const schoolValues =
    typeof d.schoolValues === 'string' ? d.schoolValues : splitValuesAim.first || d.purposeAndValues || '';
  const mainAim = typeof d.mainAim === 'string' ? d.mainAim : splitValuesAim.second || '';

  // 3) Pædagogisk tilrettelagt samvær vs. Kostskoleliv & elevernes frie tid (fra legacy `pedagogicalCommunity`)
  const hasExplicitFreeTime = typeof d.freeTimeAndBoarding === 'string';
  const splitCommunityFree = !hasExplicitFreeTime
    ? splitHtmlAtMatchingHeading(
        d.pedagogicalCommunity || '',
        /frie?\s+tid|fritid|kostskole|hverdagsliv|weekend/i
      )
    : { first: d.pedagogicalCommunity || '', second: '' };

  const pedagogicalCommunity = hasExplicitFreeTime
    ? String(d.pedagogicalCommunity || '')
    : splitCommunityFree.first || String(d.pedagogicalCommunity || '');
  const freeTimeAndBoarding = hasExplicitFreeTime
    ? String(d.freeTimeAndBoarding || '')
    : splitCommunityFree.second || '';

  // 4) Uddannelses- og erhvervsvejledning vs. Mentorelever & særlige grupper (fra legacy `guidanceAndMentors`)
  const hasExplicitGuidanceSplit =
    typeof d.guidanceDescription === 'string' || typeof d.mentorScheme === 'string';
  const splitGuidanceMentor = !hasExplicitGuidanceSplit
    ? splitHtmlAtMatchingHeading(
        d.guidanceAndMentors || '',
        /mentor|særlig|fastholdelse|støtte|individuel\s+støtte|tillægstakst/i
      )
    : { first: '', second: '' };

  const guidanceDescription =
    typeof d.guidanceDescription === 'string'
      ? d.guidanceDescription
      : splitGuidanceMentor.first || String(d.guidanceAndMentors || '');
  const mentorScheme = typeof d.mentorScheme === 'string' ? d.mentorScheme : splitGuidanceMentor.second || '';

  return {
    planPurpose,
    schoolValues,
    mainAim,
    pedagogicalCommunity,
    freeTimeAndBoarding,
    guidanceDescription,
    mentorScheme,
    subjectGroupsOverview: String(d.subjectGroupsOverview || ''),
    teachingLanguage: String(d.teachingLanguage || ''),
    teachersStatement: String(d.teachersStatement || ''),
    teamFramework: String(d.teamFramework || ''),
    internalNotes: String(d.internalNotes || '')
  };
}

/**
 * Bygger en opdaterings-payload til `store.saveSchoolDocs(...)`, som samtidig holder de tre
 * bagudkompatible samlefelter (`purposeAndValues`, `pedagogicalCommunity`, `guidanceAndMentors`) synkroniseret,
 * så eksport, snapshots og korte kurser fortsat fungerer gnidningsfrit.
 *
 * @param {Record<string, any> | null | undefined} currentRawDocs
 * @param {Record<string, string>} patch
 * @param {string} [valuesSummary='']
 * @returns {Record<string, string>}
 */
export function buildSchoolDocsSavePatch(currentRawDocs, patch, valuesSummary = '') {
  const norm = {
    ...getNormalizedSchoolDocs(currentRawDocs, valuesSummary),
    ...patch
  };
  /** @type {Record<string, string>} */
  const out = { ...patch };

  if ('schoolValues' in patch || 'mainAim' in patch) {
    out.schoolValues = norm.schoolValues;
    out.mainAim = norm.mainAim;
    out.purposeAndValues = [norm.schoolValues, norm.mainAim].filter(Boolean).join('\n');
  }

  if ('pedagogicalCommunity' in patch || 'freeTimeAndBoarding' in patch) {
    out.pedagogicalCommunity = norm.pedagogicalCommunity;
    out.freeTimeAndBoarding = norm.freeTimeAndBoarding;
  }

  if ('guidanceDescription' in patch || 'mentorScheme' in patch) {
    out.guidanceDescription = norm.guidanceDescription;
    out.mentorScheme = norm.mentorScheme;
    out.guidanceAndMentors = [norm.guidanceDescription, norm.mentorScheme].filter(Boolean).join('\n');
  }

  return out;
}
