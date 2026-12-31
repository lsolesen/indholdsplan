/**
 * Domænemotor til præcis validering og formatering af Flyttedage (Tilskudsbekendtgørelsen § 12 stk. 4).
 * Tjekker alle 6 lovkrav:
 * 1) Kurset skal være et langt kursus (≥ 12 uger).
 * 2) Højst 4 flyttedage pr. skoleår.
 * 3) Altid parret på tværs af to forskellige kursusuger på samme kursus (`fromWeek !== toWeek`).
 * 4) Højst 1 flyttedag pr. uge (hverken afsender- eller modtageruge må bruges flere gange).
 * 5) Time- og dagskrav opfyldt i begge ender (afsenderuge ≥ 4 dage / 17 t., modtageruge ≥ 6 dage / 25 t.).
 * 6) Må ikke afkorte kursusperioden (afsenderdagen må ikke ligge på kursets første eller sidste dato).
 */

const DAY_SHORT_DA = {
  man: 'Man',
  tir: 'Tir',
  ons: 'Ons',
  tor: 'Tor',
  fre: 'Fre',
  lor: 'Lør',
  son: 'Søn'
};

/**
 * @param {string | undefined | null} iso
 */
function fmtShortDayMonth(iso) {
  if (!iso || typeof iso !== 'string') return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

/**
 * Formaterer én side af en flyttedag, fx "Uge 7 (Fre 19/02)" eller "Uge 7".
 * @param {number} weekNum
 * @param {string} [dayKey]
 * @param {string} [isoDate]
 */
function formatFlyttedagSide(weekNum, dayKey = '', isoDate = '') {
  const dk = DAY_SHORT_DA[dayKey] || '';
  const dm = fmtShortDayMonth(isoDate);
  if (dk && dm) return `Uge ${weekNum} (${dk} ${dm})`;
  if (dk) return `Uge ${weekNum} (${dk})`;
  return `Uge ${weekNum}`;
}

/**
 * Formaterer en samlet flyttedag, fx "Uge 7 (Fre 19/02) → Uge 9 (Lør 27/02)".
 * @param {any} fd
 */
export function formatFlyttedagLabel(fd) {
  if (!fd) return '';
  return `${formatFlyttedagSide(fd.fromWeek, fd.fromDayKey, fd.fromDate)} → ${formatFlyttedagSide(fd.toWeek, fd.toDayKey, fd.toDate)}`;
}

/**
 * Finder evt. registreret flyttedag for en konkret ugedag (`weekNum`, `dayKey`).
 * @param {any} semester
 * @param {number} weekNum
 * @param {string} dayKey
 * @returns {{ role: 'from' | 'to', fd: any } | null}
 */
export function getFlyttedagForWeekDay(semester, weekNum, dayKey) {
  const wNum = Number(weekNum);
  if (!semester || !wNum || !dayKey) return null;
  for (const fd of semester.flyttedage || []) {
    if (!fd) continue;
    if (Number(fd.fromWeek) === wNum && fd.fromDayKey === dayKey) {
      return { role: 'from', fd };
    }
    if (Number(fd.toWeek) === wNum && fd.toDayKey === dayKey) {
      return { role: 'to', fd };
    }
  }
  return null;
}

/**
 * Evaluerer samtlige registrerede flyttedage på et semester mod lovreglerne i § 12 stk. 4.
 *
 * @param {any} semester
 * @param {Array<any>} [weekReports=[]]
 */
export function evaluateFlyttedageCompliance(semester, weekReports = []) {
  const list = Array.isArray(semester?.flyttedage) ? semester.flyttedage : [];
  const totalWeeks = Math.max(
    Number(semester?.totalWeeks || 0),
    Array.isArray(semester?.weeks) ? semester.weeks.length : 0
  );
  const courseEligible = totalWeeks >= 12;
  const quotaOk = list.length <= 4;
  const reportByWeek = new Map((weekReports || []).map((r) => [Number(r.week), r]));

  /** @type {Map<number, number>} */
  const fromCounts = new Map();
  /** @type {Map<number, number>} */
  const toCounts = new Map();
  for (const fd of list) {
    const fw = Number(fd?.fromWeek || 0);
    const tw = Number(fd?.toWeek || 0);
    if (fw) fromCounts.set(fw, (fromCounts.get(fw) || 0) + 1);
    if (tw) toCounts.set(tw, (toCounts.get(tw) || 0) + 1);
  }

  /** @type {string[]} */
  const globalIssues = [];
  if (list.length > 0 && !courseEligible) {
    globalIssues.push(`Flyttedage må kun bruges på kurser ≥ 12 uger (dette kursus er ${totalWeeks} uger).`);
  }
  if (!quotaOk) {
    globalIssues.push(`Der er registreret ${list.length} flyttedage — lovloftet er højst 4 pr. skoleår.`);
  }

  const items = list.map((fd) => {
    const fw = Number(fd?.fromWeek || 0);
    const tw = Number(fd?.toWeek || 0);
    /** @type {string[]} */
    const issues = [];
    /** @type {string[]} */
    const hints = [];

    if (!courseEligible) {
      issues.push('Kurset er under 12 uger.');
    }
    if (!fw || !tw) {
      issues.push('Mangler afsender- eller modtageruge.');
    } else if (fw === tw) {
      issues.push('Afsender- og modtageruge er ens (omlægning i samme uge er ikke en flyttedag).');
    }
    if (fw && (fromCounts.get(fw) || 0) > 1) {
      issues.push(`Uge ${fw} er reduceret mere end 1 gang (maks. 1 flyttedag pr. uge).`);
    }
    if (tw && (toCounts.get(tw) || 0) > 1) {
      issues.push(`Uge ${tw} er forøget mere end 1 gang (maks. 1 flyttedag pr. uge).`);
    }
    if (
      fd?.fromDate &&
      ((semester?.startDate && fd.fromDate === semester.startDate) ||
        (semester?.endDate && fd.fromDate === semester.endDate))
    ) {
      issues.push('Afsenderdagen ligger på kursets første/sidste dag (en flyttedag må ikke afkorte kurset).');
    }

    const fromRep = reportByWeek.get(fw);
    if (fromRep && (Number(fromRep.teachingDays || 0) < 4 || Number(fromRep.teachingHours || 0) < 17)) {
      issues.push(
        `Afsenderuge ${fw} har ${fromRep.teachingDays} dage / ${fromRep.teachingHours} t. (krav: ≥ 4 dage / 17 t.).`
      );
    }
    const toRep = reportByWeek.get(tw);
    if (toRep && (Number(toRep.teachingDays || 0) < 6 || Number(toRep.teachingHours || 0) < 25)) {
      issues.push(
        `Modtageruge ${tw} har ${toRep.teachingDays} dage / ${toRep.teachingHours} t. (krav: ≥ 6 dage / 25 t.).`
      );
    }

    if (!fd?.fromDayKey || !fd?.toDayKey) {
      hints.push('Præcis ugedag ikke angivet endnu (kan tilføjes fra ugeoversigten).');
    }

    return {
      fd,
      label: formatFlyttedagLabel(fd),
      ok: issues.length === 0 && quotaOk,
      issues,
      hints
    };
  });

  const allOk = globalIssues.length === 0 && items.every((x) => x.ok);

  return {
    count: list.length,
    maxAllowed: 4,
    courseEligible,
    quotaOk,
    allOk,
    globalIssues,
    items
  };
}
