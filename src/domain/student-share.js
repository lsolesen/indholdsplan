import { VALID_BLOCK_TYPES } from './schedule-palette.js';
/**
 * Ren domænemotor til sikker, login-fri elev-deling via QR-kode & direkte link (`src/domain/student-share.js`).
 *
 * Sikkerhedsprincip:
 * - Bygger et strengt saniteret elev-dokument (`PublicShareDoc`) ud fra lærerens valgte visningsindstillinger.
 * - Fjerner altid interne lærernoter (`internalNotes`), `ubakPct`, bænken, arkiverede rækker,
 *   kladde-forslag (`proposals`), `todos`, `revisions`, `deletedIds`, lærer-e-mails og øvrige semesterdata.
 */

import {
  analyzeOfferingSchedule,
  buildDateRangeColumns,
  formatSpecialDateTimeSpan,
  getIsoWeekNumber,
  getWeekDatesMap,
  isLessonEffectivelyCancelled,
  normalizeScheduleForColumns
} from './calendar-engine.js';
import { getSplitPurposeAndDescription } from './course-prose-helpers.js';
import {
  extractCleanFallbackPitch,
  formatCafePitchRichHtml,
  getFagcafeOfferingsForPeriods,
  hasCafeTextContent,
  normalizeCafeConfig,
  normalizeFagcafeShareConfig,
  resolveOfferingLanguageMode,
  truncateCafePitch
} from './fagcafe-engine.js';
import { FAGGRUPPER } from './faggrupper.js';
import { sanitizeRichHtmlPure, sanitizeSvgMarkupPure } from './html-whitelist.js';
import { DAYS_5, DAYS_7 } from './schedule-palette.js';
import {
  buildCombinedShortCourseTeachers,
  buildCourseCommonWithSharedWeekFrame,
  buildShortCourseTeacherWeekSchedule,
  evaluateShortCourseCompliance
} from './short-courses-engine.js';
import { buildCombinedAllTracksSchedule, normalizeSpecialWeekSubTracks } from './special-week-tracks.js';

/**
 * Genererer et uforudsigeligt delings-ID (`sh_...`, >70 bits entropi).
 * @returns {string}
 */
export function generateRandomShareId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let token = 'sh_';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint8Array(15);
    crypto.getRandomValues(arr);
    for (let i = 0; i < arr.length; i++) {
      token += alphabet[arr[i] % alphabet.length];
    }
    return token;
  }
  for (let i = 0; i < 15; i++) {
    token += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return token;
}

/**
 * Tjekker om en URL-hash er en isoleret elev-visningsrute (`#/elev/<shareId>` eller `#/share/<shareId>`).
 * @param {string | undefined | null} hashStr
 * @returns {{ shareId: string } | null}
 */
export function parseStudentShareHash(hashStr) {
  const raw = String(hashStr || '')
    .replace(/^#\/?/, '')
    .trim();
  if (!raw) return null;
  const [route, rawId] = raw.split(/[/?&]/);
  if ((route === 'elev' || route === 'share') && rawId && /^sh_[a-zA-Z0-9_-]{6,48}$/.test(rawId)) {
    return { shareId: rawId };
  }
  return null;
}

/**
 * Bygger det fulde delingslink ud fra aktuel origin + pathname og `shareId`.
 * @param {string} baseOriginAndPath
 * @param {string} shareId
 * @returns {string}
 */
export function buildStudentShareUrl(baseOriginAndPath, shareId) {
  const cleanBase = String(baseOriginAndPath || '')
    .split('#')[0]
    .split('?')[0];
  return `${cleanBase}#/elev/${encodeURIComponent(shareId)}`;
}

function sanitizeSafeLinks(rawLinks) {
  if (!Array.isArray(rawLinks)) return [];
  /** @type {any[]} */
  const out = [];
  for (const item of rawLinks) {
    if (!item || typeof item !== 'object') continue;
    const url = String(item.url || '').trim();
    const low = url.toLowerCase();
    if (!low.startsWith('https://') && !low.startsWith('http://') && !low.startsWith('mailto:')) {
      continue;
    }
    out.push({
      url,
      label: String(item.label || url).trim() || 'Link'
    });
  }
  return out;
}

function resolveDisplayTeacherNames(idsOrInits, teachersList, mode = 'short') {
  if (!Array.isArray(idsOrInits) || idsOrInits.length === 0) return [];
  const byId = new Map();
  const byInit = new Map();
  for (const t of teachersList || []) {
    if (!t || !t.id) continue;
    byId.set(String(t.id).toLowerCase(), t);
    if (t.initials) byInit.set(String(t.initials).toUpperCase(), t);
  }

  return idsOrInits
    .map((raw) => {
      const s = String(raw || '').trim();
      if (!s) return '';
      const found = byId.get(s.toLowerCase()) || byInit.get(s.toUpperCase());
      if (!found) {
        return s.includes('@') ? s.split('@')[0] : s;
      }
      if (mode === 'initials') return found.initials || found.name;
      const firstName = String(found.name || '').split(' ')[0] || found.name;
      return found.initials ? `${firstName} (${found.initials})` : firstName;
    })
    .filter(Boolean);
}

/**
 * Normaliserer visningsindstillingerne for en Temauge / Rejseuge / Særlig dag.
 * @param {any} [raw]
 * @returns {import('../types.js').SpecialWeekShareConfig}
 */
export function normalizeSpecialWeekShareConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    shareId: String(src.shareId || '').trim(),
    defaultLayout: src.defaultLayout === 'grid' ? 'grid' : 'list',
    allowLayoutSwitch: src.allowLayoutSwitch !== false,
    trackMode: String(src.trackMode || 'student_choice').trim() || 'student_choice',
    showDescriptions: src.showDescriptions !== false,
    showTeachers: src.showTeachers !== false,
    showWeekLinks: src.showWeekLinks !== false,
    showScheduleNotes: src.showScheduleNotes !== false,
    showPauses: src.showPauses !== false,
    showPurpose: Boolean(src.showPurpose),
    studentMessage: String(src.studentMessage || '').trim(),
    updatedAt: src.updatedAt || ''
  };
}

/**
 * Normaliserer visningsindstillingerne for et fags Lektionsplan.
 * @param {any} [raw]
 * @returns {import('../types.js').CourseShareConfig}
 */
export function normalizeCourseShareConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    shareId: String(src.shareId || '').trim(),
    defaultFilter: src.defaultFilter === 'all' ? 'all' : 'upcoming',
    showContent: src.showContent !== false,
    showLinks: src.showLinks !== false,
    showTeachers: src.showTeachers !== false,
    showCancelledAndSpecial: src.showCancelledAndSpecial !== false,
    showSongs: src.showSongs !== false,
    showPurposeAndDesc: Boolean(src.showPurposeAndDesc),
    studentMessage: String(src.studentMessage || '').trim(),
    updatedAt: src.updatedAt || ''
  };
}

function sanitizeStudentScheduleBlock(blk, cfg, teachersList, { includeStaff = false } = {}) {
  if (!blk || typeof blk !== 'object') return null;
  if (!includeStaff && blk.staffOnly) return null;
  if (!cfg.showPauses && blk.type === 'pause') return null;
  return {
    id: String(blk.id || ''),
    day: String(blk.day || 'man'),
    start: String(blk.start || '08:00'),
    end: String(blk.end || '09:30'),
    title: String(blk.title || 'Modul'),
    type: VALID_BLOCK_TYPES.includes(blk.type) ? blk.type : 'undervisning',
    color: String(blk.color || '#2563eb'),
    textColor: String(blk.textColor || '#ffffff'),
    note: String(blk.note || '').trim(),
    ...(blk.tentative ? { tentative: true } : {}),
    ...(includeStaff && blk.staffOnly ? { staffOnly: true } : {}),
    ...(includeStaff && (blk.teacherNote || '').trim()
      ? { teacherNote: String(blk.teacherNote).trim() }
      : {}),
    content: cfg.showDescriptions ? String(blk.content || '').trim() : '',
    links: cfg.showDescriptions ? sanitizeSafeLinks(blk.links) : [],
    songs: cfg.showDescriptions ? String(blk.songs || '').trim() : '',
    teacherLabels: cfg.showTeachers ? resolveDisplayTeacherNames(blk.teachers, teachersList, 'short') : []
  };
}

/**
 * Bygger det offentlige, saniterede elev-dokument for en Temauge / Rejseuge / Særlig dag.
 * @param {any} semester
 * @param {any} sw
 * @param {Array<any>} [teachersList]
 * @param {any} [schoolSettings]
 * @returns {import('../types.js').PublicShareDoc | null}
 */
export function buildPublicSpecialWeekShareDoc(
  semester,
  sw,
  teachersList = [],
  schoolSettings = {},
  { audience = 'student' } = {}
) {
  if (!semester || !sw) return null;
  const isStaff = audience === 'staff';
  const rawShare = isStaff ? sw.staffShare : sw.studentShare;
  const cfg = normalizeSpecialWeekShareConfig(rawShare);
  if (!cfg.shareId) return null;

  const customDays = buildDateRangeColumns(sw.startDate, sw.endDate);
  const weekDates = semester && sw.week ? getWeekDatesMap(semester, sw.week) : {};
  const stdCols = (sw.dayCount === 7 ? DAYS_7 : DAYS_5).map((d) => ({
    key: d.key,
    label: d.label,
    isoDate: weekDates?.[d.key] || ''
  }));
  const dayColumns = customDays || stdCols;

  const rawCommon = customDays
    ? normalizeScheduleForColumns(
        (sw.schedule || []).map((b) => ({ ...b })),
        customDays
      )
    : (sw.schedule || []).map((b) => ({ ...b }));
  const commonSchedule = rawCommon
    .map((b) => sanitizeStudentScheduleBlock(b, cfg, teachersList, { includeStaff: isStaff }))
    .filter(Boolean);

  const allSubTracks = normalizeSpecialWeekSubTracks(sw.subTracks);
  const visibleSubTracks = isStaff ? allSubTracks : allSubTracks.filter((t) => !t.staffOnly);
  const filteredTracks =
    cfg.trackMode === 'common_only'
      ? []
      : cfg.trackMode !== 'student_choice' && visibleSubTracks.some((t) => t.id === cfg.trackMode)
        ? visibleSubTracks.filter((t) => t.id === cfg.trackMode)
        : visibleSubTracks;

  const subTracks = filteredTracks.map((tr) => {
    const normTrSched = customDays
      ? normalizeScheduleForColumns(
          tr.schedule.map((b) => ({ ...b })),
          customDays
        )
      : tr.schedule.map((b) => ({ ...b }));
    return {
      id: tr.id,
      name: tr.name,
      icon: tr.icon,
      color: tr.color,
      leaderLabels: cfg.showTeachers ? resolveDisplayTeacherNames(tr.leaders, teachersList, 'short') : [],
      ...(isStaff && tr.staffOnly ? { staffOnly: true } : {}),
      excludedCommonIds: [...tr.excludedCommonIds],
      schedule: normTrSched
        .map((b) => sanitizeStudentScheduleBlock(b, cfg, teachersList, { includeStaff: isStaff }))
        .filter(Boolean)
    };
  });

  const cleanTitle =
    String(sw.title || '')
      .replace(/^Uge\s*\d+\s*[—–-]\s*/i, '')
      .trim() || sw.title;

  return {
    shareId: cfg.shareId,
    kind: 'special_week',
    subKind: isStaff ? 'staff' : 'student',
    schoolName: String(schoolSettings?.schoolName || 'Vejle Idrætshøjskole'),
    shortCode: String(schoolSettings?.shortCode || 'VIH'),
    semesterTitle: String(semester.title || semester.id || ''),
    title: cleanTitle,
    subtitle: sw.subtitle || formatSpecialDateTimeSpan(sw),
    icon: String(sw.icon || (sw.category === 'rejseuge' ? '✈️' : '🎭')),
    updatedAt: new Date().toISOString(),
    config: cfg,
    data: {
      isStaffEdition: isStaff,
      week: Number(sw.week || 1),
      category: String(sw.category || 'temauge'),
      dateSpanLabel: formatSpecialDateTimeSpan(sw),
      leaderLabels: cfg.showTeachers ? resolveDisplayTeacherNames(sw.leaders, teachersList, 'short') : [],
      travelMeta: cfg.showScheduleNotes
        ? {
            startDate: sw.startDate || '',
            startTime: sw.startTime || '',
            endDate: sw.endDate || '',
            endTime: sw.endTime || ''
          }
        : null,
      weekLinks: cfg.showWeekLinks ? sanitizeSafeLinks(sw.links) : [],
      scheduleNotesHtml: cfg.showScheduleNotes ? sanitizeRichHtmlPure(sw.scheduleNotes || '') : '',
      purposeHtml: cfg.showPurpose ? sanitizeRichHtmlPure(sw.purpose || '') : '',
      dayColumns,
      commonSchedule,
      subTracks,
      lockedSingleTrack:
        cfg.trackMode !== 'student_choice' && cfg.trackMode !== 'common_only' && subTracks.length === 1
          ? subTracks[0].id
          : ''
    }
  };
}

/**
 * Bygger det offentlige, saniterede elev-dokument for et fags Lektionsplan.
 * @param {any} semester
 * @param {any} offering
 * @param {Array<any>} [teachersList]
 * @param {any} [schoolSettings]
 * @returns {import('../types.js').PublicShareDoc | null}
 */
export function buildPublicCourseShareDoc(semester, offering, teachersList = [], schoolSettings = {}) {
  if (!semester || !offering) return null;
  const cfg = normalizeCourseShareConfig(offering.studentShare);
  if (!cfg.shareId) return null;

  const grp = FAGGRUPPER[offering.group] || { label: offering.group || 'Fag', color: '#2563eb' };
  const periodObj = (semester.periods || []).find((p) => p.id === offering.periodId) || null;
  const activeRaw = (offering.lessons || [])
    .filter((l) => l && !l.archived && !l.benched)
    .sort(
      (a, b) =>
        (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '').localeCompare(b.time || '')
    );

  const { lessonAlerts } = analyzeOfferingSchedule(semester, offering, activeRaw, periodObj);

  let runningNum = 0;
  /** @type {any[]} */
  const lessons = [];
  for (const les of activeRaw) {
    const alert = lessonAlerts.get(les.id);
    const isCanc = isLessonEffectivelyCancelled(les, alert);
    if (isCanc && !cfg.showCancelledAndSpecial) continue;

    if (!isCanc) runningNum += 1;
    const cancelReason = les.cancelled
      ? String(les.cancelReason || 'Aflyst')
      : isCanc
        ? String(alert?.text || 'Undervisningsfri / Særprogram')
        : '';

    const lesTeacherIds =
      Array.isArray(les.teachers) && les.teachers.length > 0
        ? les.teachers
        : les.teacher
          ? [les.teacher]
          : [];

    lessons.push({
      id: String(les.id),
      num: isCanc ? null : runningNum,
      week: getIsoWeekNumber(les.date) || 0,
      date: String(les.date || ''),
      time: String(les.time || ''),
      title: String(les.title || '').trim(),
      content: cfg.showContent ? String(les.content || '').trim() : '',
      links: cfg.showLinks ? sanitizeSafeLinks(les.links) : [],
      songs: cfg.showSongs && offering.enableSongLog ? String(les.songs || '').trim() : '',
      agendaTitles: Array.isArray(les.agendaItems)
        ? les.agendaItems.map((a) => String(a?.title || '').trim()).filter(Boolean)
        : [],
      teacherLabels: cfg.showTeachers
        ? resolveDisplayTeacherNames(lesTeacherIds, teachersList, 'initials')
        : [],
      isCancelled: isCanc,
      cancelReason
    });
  }

  /** @type {any[]} */
  const specialBanners = [];
  if (cfg.showCancelledAndSpecial && periodObj) {
    const pStart = Number(periodObj.startWeek || 1);
    const pEnd = Number(periodObj.endWeek || 53);
    for (const w of semester.weeks || []) {
      if (w.week < pStart || w.week > pEnd) continue;
      if (w.kind === 'rejseuge' || w.kind === 'temauge' || w.kind === 'special') {
        specialBanners.push({
          week: Number(w.week),
          kind: String(w.kind),
          title: String(w.title || `Uge ${w.week}`)
        });
      }
    }
  }

  const splitProse = cfg.showPurposeAndDesc
    ? getSplitPurposeAndDescription(offering)
    : { purpose: '', description: '' };

  return {
    shareId: cfg.shareId,
    kind: 'course_plan',
    schoolName: String(schoolSettings?.schoolName || 'Vejle Idrætshøjskole'),
    shortCode: String(schoolSettings?.shortCode || 'VIH'),
    semesterTitle: String(semester.title || semester.id || ''),
    title: String(offering.title || 'Fag'),
    subtitle: periodObj
      ? `${periodObj.name} (Uge ${periodObj.startWeek}–${periodObj.endWeek})`
      : String(offering.periodId || ''),
    icon: '📚',
    updatedAt: new Date().toISOString(),
    config: cfg,
    data: {
      groupLabel: grp.label,
      groupColor: grp.color,
      periodLabel: periodObj
        ? `${periodObj.name} (U${periodObj.startWeek}–${periodObj.endWeek})`
        : String(offering.periodId || ''),
      language: String(offering.language || ''),
      teacherLabels: cfg.showTeachers
        ? resolveDisplayTeacherNames(offering.teachers, teachersList, 'short')
        : [],
      purposeHtml: cfg.showPurposeAndDesc ? sanitizeRichHtmlPure(splitProse.purpose) : '',
      descriptionHtml: cfg.showPurposeAndDesc ? sanitizeRichHtmlPure(splitProse.description) : '',
      lessons,
      specialBanners
    }
  };
}

/**
 * Normaliserer de 3 delingsprofiler på et kort kursus (`schedule`, `lessons`, `ministry`).
 * @param {any} [rawShares]
 */
export function normalizeShortCourseSharesMap(rawShares = {}) {
  const src = rawShares && typeof rawShares === 'object' ? rawShares : {};
  const ls = src.lessons && typeof src.lessons === 'object' ? src.lessons : {};
  const mn = src.ministry && typeof src.ministry === 'object' ? src.ministry : {};
  return {
    schedule: normalizeSpecialWeekShareConfig(src.schedule),
    lessons: {
      enabled: Boolean(ls.enabled),
      shareId: String(ls.shareId || '').trim(),
      showTeachers: ls.showTeachers !== false,
      showLinks: ls.showLinks !== false,
      studentMessage: String(ls.studentMessage || '').trim(),
      updatedAt: ls.updatedAt || ''
    },
    ministry: {
      enabled: Boolean(mn.enabled),
      shareId: String(mn.shareId || '').trim(),
      includeChecklist: mn.includeChecklist !== false,
      includeFrameworkDocs: mn.includeFrameworkDocs !== false,
      includeKrydsskema: mn.includeKrydsskema !== false,
      updatedAt: mn.updatedAt || ''
    }
  };
}

/**
 * Bygger offentligt delingsdokument for en af de 3 profiler på et kort højskolekursus:
 * - `'schedule'`: Mobil-skarpt kursist-skema (inkl. Fælles ugeramme + Kursets fællesskema + evt. Voksen-/Børnespor)
 * - `'lessons'`: Modul- og lektionsoversigt dag for dag med beskrivelser og links
 * - `'ministry'`: Komplet officiel Indholdsplan til Slots- og Kulturstyrelsen / vih.dk (inkl. Ministerie-tjekliste, årsrammer, Krydsskema & UBAK)
 *
 * @param {import('../types.js').ShortCourseYearDoc} yearDoc
 * @param {import('../types.js').ShortCourseDoc} course
 * @param {'schedule' | 'lessons' | 'ministry'} profileKey
 * @param {Array<any>} [teachersList]
 * @param {any} [schoolSettings]
 * @returns {any | null}
 */
export function buildPublicShortCourseShareDoc(
  yearDoc,
  course,
  profileKey,
  teachersList = [],
  schoolSettings = {}
) {
  if (!yearDoc || !course) return null;
  teachersList = buildCombinedShortCourseTeachers(teachersList, yearDoc);
  const shares = normalizeShortCourseSharesMap(course.shares);
  const customDays = buildDateRangeColumns(course.startDate, course.endDate) || [];
  const { mergedCommon } = buildCourseCommonWithSharedWeekFrame(course, yearDoc, customDays);

  if (profileKey === 'schedule') {
    const cfg = shares.schedule;
    if (!cfg.shareId) return null;
    const virtualSw = {
      ...course,
      week: getIsoWeekNumber(course.startDate) || 27,
      category: 'temauge',
      purpose: course.overviewHtml || '',
      schedule: mergedCommon,
      studentShare: cfg
    };
    return buildPublicSpecialWeekShareDoc(
      { id: yearDoc.id, title: `Kort kursus · ${yearDoc.label}` },
      virtualSw,
      teachersList,
      schoolSettings
    );
  }

  const subTracks = normalizeSpecialWeekSubTracks(course.subTracks).filter((t) => !t.staffOnly);
  const combinedBlocks =
    subTracks.length > 0 ? buildCombinedAllTracksSchedule(mergedCommon, subTracks) : mergedCommon;

  if (profileKey === 'lessons') {
    const cfg = shares.lessons;
    if (!cfg.shareId) return null;
    const nonPause = combinedBlocks.filter(
      (b) => b && !b.staffOnly && b.type !== 'pause' && b.type !== 'praktisk'
    );
    const colIsoMap = new Map(customDays.map((c) => [c.key, { label: c.label, isoDate: c.isoDate }]));

    const modules = nonPause.map((m, idx) => {
      const colMeta = colIsoMap.get(m.day) || { label: m.day, isoDate: '' };
      const dispTitle = m._fromSubTrackId && m._origTitle ? m._origTitle : m.title || 'Modul';
      const trackLabel = m._fromSubTrackId
        ? `${m._fromSubTrackIcon || ''} ${m._fromSubTrackName}`.trim()
        : m._isFromSharedWeekFrame
          ? '🏡 Fælles for ugen'
          : subTracks.length > 0
            ? '🌐 Fælles'
            : '';

      return {
        id: String(m.id || `m-${idx}`),
        num: idx + 1,
        dayLabel: colMeta.label,
        date: colMeta.isoDate || '',
        time: `${m.start || ''}–${m.end || ''}`,
        title: dispTitle,
        trackLabel,
        note: String(m.note || '').trim(),
        content: String(m.content || '').trim(),
        links: cfg.showLinks ? sanitizeSafeLinks(m.links) : [],
        songs: String(m.songs || '').trim(),
        teacherLabels: cfg.showTeachers ? resolveDisplayTeacherNames(m.teachers, teachersList, 'short') : []
      };
    });

    return {
      shareId: cfg.shareId,
      kind: 'short_course',
      subKind: 'lessons',
      schoolName: String(schoolSettings?.schoolName || 'Vejle Idrætshøjskole'),
      shortCode: String(schoolSettings?.shortCode || 'VIH'),
      semesterTitle: `Kort kursus · ${yearDoc.label}`,
      title: course.title,
      subtitle: course.subtitle || formatSpecialDateTimeSpan(course),
      icon: course.icon || '☀️',
      updatedAt: new Date().toISOString(),
      config: cfg,
      data: {
        leaderLabels: cfg.showTeachers
          ? resolveDisplayTeacherNames(course.leaders, teachersList, 'short')
          : [],
        overviewHtml: sanitizeRichHtmlPure(course.overviewHtml || ''),
        weekLinks: cfg.showLinks ? sanitizeSafeLinks(course.links) : [],
        modules
      }
    };
  }

  if (profileKey === 'ministry') {
    const cfg = shares.ministry;
    if (!cfg.shareId) return null;
    const comp = evaluateShortCourseCompliance(course, yearDoc, teachersList);
    const colIsoMap = new Map(customDays.map((c) => [c.key, { label: c.label, isoDate: c.isoDate }]));
    const nonPause = combinedBlocks.filter(
      (b) => b && !b.staffOnly && b.type !== 'pause' && b.type !== 'praktisk'
    );

    const modules = nonPause.map((m) => {
      const colMeta = colIsoMap.get(m.day) || { label: m.day, isoDate: '' };
      const dispTitle = m._fromSubTrackId && m._origTitle ? m._origTitle : m.title || 'Modul';
      const scopeLabel = m._fromSubTrackId
        ? `${m._fromSubTrackIcon || ''} ${m._fromSubTrackName}`.trim()
        : m._isFromSharedWeekFrame
          ? 'Fælles ugeramme'
          : subTracks.length > 0
            ? 'Fællesskema'
            : 'Alle';
      return {
        dayLabel: colMeta.label,
        date: colMeta.isoDate || '',
        time: `${m.start || ''}–${m.end || ''}`,
        title: dispTitle,
        scopeLabel,
        type: VALID_BLOCK_TYPES.includes(m.type) ? m.type : 'samvaer',
        ubakPct: m.type === 'undervisning' ? Number(m.ubakPct ?? 0) : null,
        content: String(m.content || '').trim(),
        teacherLabels: resolveDisplayTeacherNames(m.teachers, teachersList, 'short')
      };
    });

    return {
      shareId: cfg.shareId,
      kind: 'short_course',
      subKind: 'ministry',
      schoolName: String(schoolSettings?.schoolName || 'Vejle Idrætshøjskole'),
      shortCode: String(schoolSettings?.shortCode || 'VIH'),
      semesterTitle: yearDoc.label,
      title: course.title,
      subtitle: formatSpecialDateTimeSpan(course),
      icon: course.icon || '☀️',
      updatedAt: new Date().toISOString(),
      config: cfg,
      data: {
        department: course.department || '',
        isFamilyCourse: Boolean(course.isFamilyCourse),
        courseDays: comp.courseDays,
        subsidyWeeks: comp.subsidyWeeks,
        reqHours: comp.reqHours,
        reqDays: comp.reqDays,
        approvedBy: course.approvedBy || yearDoc.defaultApprover || '',
        approvedDate: course.approvedDate || '',
        boardDelegationDate: yearDoc.boardDelegationDate || '',
        leaderLabels: resolveDisplayTeacherNames(course.leaders, teachersList, 'short'),
        fastTeacherPct: comp.fastTeacherPct,
        hourlyTeacherPct: comp.hourlyTeacherPct,
        overviewHtml: sanitizeRichHtmlPure(course.overviewHtml || ''),
        scheduleNotesHtml: sanitizeRichHtmlPure(course.scheduleNotes || ''),
        effectiveDocs: cfg.includeFrameworkDocs
          ? comp.effectiveDocs.map((d) => ({
              title: d.title,
              lawRef: d.lawRef,
              isOverridden: d.isOverridden,
              html: sanitizeRichHtmlPure(d.html)
            }))
          : [],
        trackKrydsReports: comp.trackReports.map((tr) => ({
          trackName: tr.trackName,
          uvHours: tr.kryds.uvHours,
          samvaerHours: tr.kryds.samvaerHours,
          ubakHours: tr.kryds.ubakHours,
          ubakPct: tr.kryds.ubakPct,
          effectiveTeachingDays: tr.kryds.effectiveTeachingDays,
          dayRows: tr.kryds.dayRows
        })),
        ministryChecklist: cfg.includeChecklist ? comp.ministryChecklist : [],
        modules
      }
    };
  }

  return null;
}

/**
 * Normaliserer delingskonfiguration for et personligt Lærerskema på en kortkursus-uge.
 * @param {any} [raw]
 */
export function normalizeTeacherWeekShareConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    shareId: String(src.shareId || '').trim(),
    showMeals: Boolean(src.showMeals),
    message: String(src.message || '').trim(),
    updatedAt: src.updatedAt || ''
  };
}

/**
 * Bygger et strengt saniteret, login-frit offentligt Lærerskema-dokument (`PublicShareDoc`) for én underviser i én uge.
 * Eksponerer aldrig e-mailadresser, interne noter eller andre læreres skemaer.
 *
 * @param {any} yearDoc
 * @param {string} weekKey
 * @param {string} teacherId
 * @param {Array<any>} [globalTeachers]
 * @param {any} [schoolSettings]
 */
export function buildPublicShortCourseTeacherWeekShareDoc(
  yearDoc,
  weekKey,
  teacherId,
  globalTeachers = [],
  schoolSettings = {}
) {
  if (!yearDoc || !weekKey || !teacherId) return null;
  const rawCfg = yearDoc.teacherWeekShares?.[`${weekKey}::${teacherId}`];
  const cfg = normalizeTeacherWeekShareConfig(rawCfg);
  if (!cfg.shareId) return null;

  const combinedTeachers = buildCombinedShortCourseTeachers(globalTeachers, yearDoc);
  const rep = buildShortCourseTeacherWeekSchedule(yearDoc, weekKey, teacherId, globalTeachers);

  const sanitizeBlk = (b) => ({
    id: String(b.id || ''),
    day: String(b.day || ''),
    start: String(b.start || '08:00'),
    end: String(b.end || '09:30'),
    title: String(b._origTitle || b.title || 'Modul'),
    gridTitle: String(b.title || b._origTitle || 'Modul'),
    contextLabel: String(b.contextLabel || ''),
    type: VALID_BLOCK_TYPES.includes(b.type) ? b.type : 'undervisning',
    color: String(b.color || '#2563eb'),
    textColor: String(b.textColor || '#ffffff'),
    note: String(b.note || '').trim(),
    staffOnly: Boolean(b.staffOnly),
    teacherNote: String(b.teacherNote || '').trim(),
    content: String(b.content || '').trim(),
    links: sanitizeSafeLinks(b.links),
    songs: String(b.songs || '').trim(),
    hasConflict: Boolean(b._hasConflict),
    teacherLabels: resolveDisplayTeacherNames(b.teachers, combinedTeachers, 'short')
  });

  return {
    shareId: cfg.shareId,
    kind: 'short_course',
    subKind: 'teacher_week',
    schoolName: String(schoolSettings?.schoolName || 'Vejle Idrætshøjskole'),
    shortCode: String(schoolSettings?.shortCode || 'VIH'),
    semesterTitle: `Korte kurser · Uge ${rep.weekNum}`,
    title: `${rep.teacher.name} (${rep.teacher.initials})`,
    subtitle: `Uge ${rep.weekNum} · ${rep.minStart} – ${rep.maxEnd}`,
    icon: '👤',
    updatedAt: new Date().toISOString(),
    config: {
      showMeals: cfg.showMeals,
      message: cfg.message
    },
    data: {
      weekNum: rep.weekNum,
      minStart: rep.minStart,
      maxEnd: rep.maxEnd,
      teacherLabel: `${rep.teacher.name} (${rep.teacher.initials})`,
      isSeasonExternal: Boolean(rep.teacher.isSeasonExternal),
      totalActiveHours: rep.totalActiveHours,
      uvHours: rep.uvHours,
      samvaerHours: rep.samvaerHours,
      coursesInvolved: rep.coursesInvolved,
      dayColumns: rep.dayColumns.map((c) => ({
        key: c.key,
        label: c.label,
        isoDate: c.isoDate || ''
      })),
      blocks: rep.blocks.map(sanitizeBlk),
      mealBlocks: rep.mealBlocks.map(sanitizeBlk)
    }
  };
}

/**
 * Bygger et strengt saniteret, login-frit offentligt Elev-katalog for Fagcafe (`kind: 'fagcafe'`).
 * Indeholder kun de perioder og faggrupper, underviseren har åbnet for valg lige nu, samt kun eksterne/uploadede billed-URLs.
 *
 * @param {any} semester
 * @param {Array<any>} [teachersList]
 * @param {any} [schoolSettings]
 */
export function buildPublicFagcafeShareDoc(
  semester,
  teachersList = [],
  schoolSettings = {},
  { includeLocalBlobIds = false } = {}
) {
  if (!semester) return null;
  const cfg = normalizeFagcafeShareConfig(semester.fagcafeShare, semester);
  if (!cfg.shareId) return null;

  const offerings = getFagcafeOfferingsForPeriods(semester, cfg.activePeriodIds, cfg.enabledGroups);
  const activePeriods = (semester.periods || [])
    .filter((p) => cfg.activePeriodIds.includes(p.id))
    .map((p) => ({
      id: String(p.id),
      name: String(p.name || p.id),
      startWeek: Number(p.startWeek || 0),
      endWeek: Number(p.endWeek || 0)
    }));

  const tById = new Map((teachersList || []).filter(Boolean).map((t) => [String(t.id).toLowerCase(), t]));
  const resolveInitials = (emails) => {
    if (!Array.isArray(emails)) return [];
    const out = [];
    for (const raw of emails) {
      const k = String(raw || '')
        .trim()
        .toLowerCase();
      if (!k) continue;
      const found =
        tById.get(k) || (teachersList || []).find((t) => String(t?.initials || '').toLowerCase() === k);
      if (found?.initials) out.push(String(found.initials));
    }
    return [...new Set(out)];
  };

  const items = offerings.map((o) => {
    const cafe = normalizeCafeConfig(o.cafe, o.group);
    const grp = FAGGRUPPER[o.group] || { label: o.group, color: '#2563eb' };
    const langMode = resolveOfferingLanguageMode(o.language);
    const fallbackTxt = truncateCafePitch(extractCleanFallbackPitch(o.description || o.purpose || ''), 520);
    const pitchDaHtml = hasCafeTextContent(cafe.pitchDa)
      ? formatCafePitchRichHtml(cafe.pitchDa)
      : formatCafePitchRichHtml(fallbackTxt);
    const pitchEnHtml = hasCafeTextContent(cafe.pitchEn)
      ? formatCafePitchRichHtml(cafe.pitchEn)
      : langMode === 'en'
        ? formatCafePitchRichHtml(fallbackTxt)
        : '';

    const publicImages = cafe.images
      .filter((im) => (im.url && /^https?:\/\//i.test(im.url)) || (includeLocalBlobIds && im.localBlobId))
      .map((im) => ({
        url: im.url && /^https?:\/\//i.test(im.url) ? im.url : '',
        ...(includeLocalBlobIds && im.localBlobId ? { localBlobId: String(im.localBlobId) } : {}),
        focus: im.focus || 'center'
      }));

    return {
      id: String(o.id),
      title: String(o.title || ''),
      titleEn: cafe.titleEn || '',
      group: String(o.group || ''),
      groupLabel: String(grp.label || o.group),
      groupColor: String(grp.color || '#2563eb'),
      periodId: String(o.periodId || ''),
      language: String(o.language || 'Dansk'),
      langMode,
      initials: resolveInitials(o.teachers),
      pitchDaHtml,
      pitchEnHtml,
      images: publicImages
    };
  });

  const periodHeadline = activePeriods.length
    ? activePeriods.map((p) => `${p.name} (Uge ${p.startWeek}–${p.endWeek})`).join(' · ')
    : String(semester.title || 'Fagcafe');

  const safeLogoSvg = schoolSettings?.logoSvg ? sanitizeSvgMarkupPure(schoolSettings.logoSvg) : '';
  const safeLogoImg =
    schoolSettings?.logoImageUrl &&
    /^(data:image\/(png|jpeg|webp);base64,|https?:\/\/)/i.test(schoolSettings.logoImageUrl)
      ? String(schoolSettings.logoImageUrl)
      : '';

  return {
    shareId: cfg.shareId,
    kind: 'fagcafe',
    schoolName: String(schoolSettings?.schoolName || 'Vejle Idrætshøjskole'),
    shortCode: String(schoolSettings?.shortCode || 'VIH'),
    semesterTitle: String(semester.title || ''),
    title: periodHeadline,
    subtitle: String(semester.title || ''),
    icon: '☕',
    updatedAt: new Date().toISOString(),
    config: {
      activePeriodIds: cfg.activePeriodIds,
      enabledGroups: cfg.enabledGroups
    },
    data: {
      logoSvg: safeLogoSvg,
      logoImageUrl: safeLogoImg,
      periods: activePeriods,
      items
    }
  };
}
