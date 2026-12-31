import { describe, expect, it } from 'vitest';
import {
  evaluateFlyttedageCompliance,
  formatFlyttedagLabel,
  getFlyttedagForWeekDay
} from '../src/domain/flyttedage-engine.js';

describe('Flyttedage (§ 12 stk. 4): Præcis dagsregistrering og lovkravs-validering', () => {
  const baseWeeks = Array.from({ length: 16 }, (_, i) => ({ week: i + 1, kind: 'normal' }));
  const okReports = baseWeeks.map((w) => ({
    week: w.week,
    teachingDays: w.week === 7 ? 4 : w.week === 9 ? 6 : 5,
    teachingHours: w.week === 7 ? 19 : w.week === 9 ? 28 : 24
  }));

  it('godkender gyldig parret flyttedag med præcis dato og finder den via getFlyttedagForWeekDay', () => {
    const sem = {
      startDate: '2027-01-06',
      endDate: '2027-06-27',
      totalWeeks: 16,
      weeks: baseWeeks,
      flyttedage: [
        {
          id: 'fd-1',
          fromWeek: 7,
          fromDayKey: 'fre',
          fromDate: '2027-02-19',
          toWeek: 9,
          toDayKey: 'lor',
          toDate: '2027-02-27',
          note: 'Restitutionsfredag → Playitas lørdag'
        }
      ]
    };

    const res = evaluateFlyttedageCompliance(sem, okReports);
    expect(res.allOk).toBe(true);
    expect(res.count).toBe(1);
    expect(formatFlyttedagLabel(sem.flyttedage[0])).toBe('Uge 7 (Fre 19/02) → Uge 9 (Lør 27/02)');
    expect(getFlyttedagForWeekDay(sem, 7, 'fre')?.role).toBe('from');
    expect(getFlyttedagForWeekDay(sem, 9, 'lor')?.role).toBe('to');
    expect(getFlyttedagForWeekDay(sem, 7, 'tor')).toBeNull();
  });

  it('fanger regelbrud: kvote > 4, samme uge, dobbelt brug af samme uge, for få timer og afkortning af kurset', () => {
    const semBad = {
      startDate: '2027-01-06',
      endDate: '2027-06-27',
      totalWeeks: 16,
      weeks: baseWeeks,
      flyttedage: [
        { id: 'f1', fromWeek: 7, fromDayKey: 'fre', fromDate: '2027-01-06', toWeek: 7, toDayKey: 'lor' },
        { id: 'f2', fromWeek: 7, fromDayKey: 'tor', fromDate: '2027-02-18', toWeek: 9, toDayKey: 'lor' },
        { id: 'f3', fromWeek: 3, fromDayKey: 'fre', toWeek: 4, toDayKey: 'lor' },
        { id: 'f4', fromWeek: 5, fromDayKey: 'fre', toWeek: 6, toDayKey: 'lor' },
        { id: 'f5', fromWeek: 8, fromDayKey: 'fre', toWeek: 10, toDayKey: 'lor' }
      ]
    };

    const res = evaluateFlyttedageCompliance(semBad, okReports);
    expect(res.allOk).toBe(false);
    expect(res.quotaOk).toBe(false);
    expect(res.items[0].issues.some((s) => s.includes('samme uge'))).toBe(true);
    expect(res.items[0].issues.some((s) => s.includes('afkorte kurset'))).toBe(true);
    expect(res.items[0].issues.some((s) => s.includes('mere end 1 gang'))).toBe(true);
  });
});
