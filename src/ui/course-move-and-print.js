/**
 * Flyt / Byt / Skub lektionsemner mellem aktive undervisningsdatoer samt A4-udskrift af lektionsplan
 * udskilt fra `src/ui/courses.js` (`src/ui/course-move-and-print.js`).
 */
import { parseSongsList } from '../data/songbook-service.js';
import {
  formatDanishDate,
  getIsoWeekNumber,
  isLessonEffectivelyCancelled
} from '../domain/calendar-engine.js';
import { normalizeLinksArray } from './links-helper.js';
import { escapeHtml, showToast } from './utils.js';

const normalizeLessonLinks = (rawLinks) => normalizeLinksArray(rawLinks);

/**
 * @param {{
 *   container: any,
 *   store: any,
 *   sem: any,
 *   offering: any,
 *   grp: any,
 *   periodObj: any,
 *   tMap: any,
 *   weightedUbak: any,
 *   activeLessons: any,
 *   nonCancelledLessons: any,
 *   lessonAlerts: any,
 *   getFlushedLessons: any,
 *   isLessonSlotEmpty: any
 * }} ctx
 */
export function bindCourseMoveAndPrintEvents({
  container,
  store,
  sem,
  offering,
  grp,
  periodObj,
  tMap,
  weightedUbak,
  activeLessons,
  nonCancelledLessons,
  lessonAlerts,
  getFlushedLessons,
  isLessonSlotEmpty
}) {
  // Hjælpefunktion: skub emne fra en dato fremad kun over AKTIVE (ikke-aflyste) datoer!
  const pushTopicForwardAcrossActiveDates = async (fromLid) => {
    const src = activeLessons.find((l) => l.id === fromLid);
    if (!src || isLessonSlotEmpty(src)) return;

    // Byg kæden: [src] + alle efterfølgende IKKE-aflyste datoer i tidsrækkefølge
    const srcPos = activeLessons.findIndex((l) => l.id === fromLid);
    const subsequentActive = activeLessons
      .slice(srcPos + 1)
      .filter((l) => !isLessonEffectivelyCancelled(l, lessonAlerts.get(l.id)));

    const chain = [src, ...subsequentActive];
    const topicsBefore = chain.map((l) => ({
      title: l.title || '',
      content: l.content || '',
      songs: l.songs || '',
      links: normalizeLessonLinks(l.links),
      ubakPct: l.ubakPct ?? offering.ubakPct,
      status: l.status || 'ide'
    }));

    const shiftedMap = new Map();
    shiftedMap.set(chain[0].id, {
      title: '',
      content: '',
      songs: '',
      links: [],
      ubakPct: offering.ubakPct,
      status: 'ide'
    });
    for (let i = 1; i < chain.length; i++) {
      shiftedMap.set(chain[i].id, topicsBefore[i - 1]);
    }

    const overflow = topicsBefore[topicsBefore.length - 1];
    const extraBench =
      overflow.title.trim() || overflow.content.trim() || parseSongsList(overflow.songs).length > 0
        ? [
            {
              id: `bench-${Date.now()}`,
              date: '',
              time: '',
              teacher: '',
              teachers: [],
              ...overflow,
              benched: true,
              archived: false
            }
          ]
        : [];

    const nextLessons = [
      ...getFlushedLessons().map((l) => (shiftedMap.has(l.id) ? { ...l, ...shiftedMap.get(l.id) } : l)),
      ...extraBench
    ];
    await store.upsertLessons(offering.id, nextLessons, `Skubbede emner 1 aktiv dato frem fra ${src.date}`);
    showToast(
      extraBench.length
        ? 'Emne skubbet til næste aktive dato (sidste emne lagt trygt på bænken 🪑)'
        : 'Emne skubbet 1 aktiv dato frem!'
    );
  };

  container.querySelectorAll('.btn-push-from-cancelled').forEach((btn) => {
    btn.addEventListener('click', () => pushTopicForwardAcrossActiveDates(btn.dataset.lid));
  });

  // Hurtig A4-udskrift af faget / dagens lektionsplan (inkl. aflysninger)
  container.querySelectorAll('.btn-print-course-trigger').forEach((pBtn) =>
    pBtn.addEventListener('click', () => {
      const fmtInits = (l) => {
        const arr = Array.isArray(l.teachers) ? l.teachers : l.teacher ? [l.teacher] : [];
        return arr.map((v) => tMap.get(v)?.initials || v).join(' + ') || '—';
      };
      const w = window.open('', '_blank', 'width=980,height=800');
      if (!w) {
        showToast('Tillad pop-up vinduer for at udskrive.');
        return;
      }
      w.document.write(`<!doctype html><html lang="da"><head><meta charset="UTF-8" />
      <title>${escapeHtml(offering.title)} — Lektionsplan</title>
      <style>
        @page { size: A4 portrait; margin: 12mm; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; }
        .bar { background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
        .bar button { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
        .sheet { max-width: 820px; margin: 16px auto; padding: 0 14px; }
        .hdr { border-bottom: 3px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; }
        h1 { margin: 0; font-size: 22px; }
        .meta { font-size: 12px; color: #475569; margin-top: 4px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; }
        th, td { border-bottom: 1px solid #cbd5e1; padding: 7px 6px; text-align: left; vertical-align: top; }
        th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #475569; }
        .canc-row { background: #fef2f2; color: #7f1d1d; opacity: .75; }
        @media print { .no-print { display: none !important; } .sheet { margin: 0; max-width: none; padding: 0; } }
      </style></head><body>
      <div class="bar no-print"><span>Udskriftsvisning: ${escapeHtml(offering.title)}</span><button onclick="window.print()">🖨 Udskriv / Gem PDF</button></div>
      <div class="sheet">
        <div class="hdr">
          <div>
            <div style="font-size:10px;font-weight:800;letter-spacing:1.5px;color:#1d4ed8;">VEJLE IDRÆTSHØJSKOLE · ${escapeHtml(sem.title)}</div>
            <h1>${escapeHtml(offering.title)}</h1>
            <div class="meta">${escapeHtml(grp.label)} · ${escapeHtml(periodObj ? periodObj.name : offering.periodId)} · ${nonCancelledLessons.length} aktive gange (${weightedUbak.totalHours} t.) · Vægtet UBAK: <strong>${weightedUbak.weightedUbakPct.toFixed(1).replace('.', ',')}%</strong> (${weightedUbak.ubakHours} t.)</div>
          </div>
          <div class="meta" style="text-align:right;">Udskrevet ${new Date().toLocaleDateString('da-DK')}</div>
        </div>
        <table>
          <thead><tr><th style="width:45px;">Uge</th><th style="width:92px;">Dato</th><th style="width:82px;">Tid</th><th style="width:68px;">Lærere</th><th>Tema, Indhold & Sange</th><th style="width:45px;">UBAK</th></tr></thead>
          <tbody>
            ${activeLessons
              .map((l) => {
                const al = lessonAlerts.get(l.id);
                const isCanc = isLessonEffectivelyCancelled(l, al);
                const cancReason = l.cancelled ? l.cancelReason || 'Aflyst' : al?.text || 'Aflyst';
                const sList = parseSongsList(l.songs);
                const lList = normalizeLessonLinks(l.links);
                const agList = Array.isArray(l.agendaItems) ? l.agendaItems : [];
                return `
                <tr class="${isCanc ? 'canc-row' : ''}">
                  <td><strong>U${getIsoWeekNumber(l.date) || ''}</strong></td>
                  <td style="${isCanc ? 'text-decoration:line-through;' : ''}">${escapeHtml(formatDanishDate(l.date))}</td>
                  <td style="${isCanc ? 'text-decoration:line-through;' : ''}">${escapeHtml(l.time)}</td>
                  <td><strong>${escapeHtml(fmtInits(l))}</strong></td>
                  <td>
                    ${
                      isCanc
                        ? `<strong>🚫 AFLYST</strong> — ${escapeHtml(cancReason)}`
                        : `<strong>${escapeHtml(l.title || (agList.length ? 'Fællesmøde / Dagsorden' : '(Tom undervisningsgang)'))}</strong>${agList.length ? `<div style="margin-top:2px;font-size:11px;color:#1e40af;">📢 Punkter: ${agList.map((a) => escapeHtml(a.title)).join(' · ')}</div>` : ''}${l.content ? `<div style="margin-top:2px;color:#334155;">${escapeHtml(l.content)}</div>` : ''}${sList.length ? `<div style="margin-top:3px;font-size:11px;color:#854d0e;">🎵 ${sList.map(escapeHtml).join(' · ')}</div>` : ''}${lList.length ? `<div style="margin-top:2px;font-size:11px;color:#0369a1;">🔗 ${lList.map((x) => escapeHtml(x.label)).join(' · ')}</div>` : ''}`
                    }
                  </td>
                  <td>${isCanc || isLessonSlotEmpty(l) ? '—' : `${l.ubakPct ?? offering.ubakPct}%`}</td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div></body></html>`);
      w.document.close();
    })
  );

  // ⇄ FLYT / BYT / SKUB EMNE MELLEM AKTIVE DATOER
  const moveModal = container.querySelector('#move-lesson-modal');
  const moveBody = container.querySelector('#move-lesson-body');
  container
    .querySelector('#btn-close-move')
    ?.addEventListener('click', () => moveModal.classList.add('hidden'));

  container.querySelectorAll('.btn-move-lesson').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lid = btn.dataset.lid;
      const srcIdx = activeLessons.findIndex((l) => l.id === lid);
      const src = activeLessons[srcIdx];
      if (!src) return;
      if (isLessonSlotEmpty(src)) {
        showToast('Denne dato har intet emne endnu — skriv et emne først eller hent fra bænken.');
        return;
      }
      const others = nonCancelledLessons.filter((l) => l.id !== lid);

      moveBody.innerHTML = `
        <p class="small" style="margin-top:0;">Emne: <strong>${escapeHtml(src.title || '(Sange/indhold)')}</strong> <span class="muted">(ligger nu på ${formatDanishDate(src.date)} ${escapeHtml(src.time)})</span></p>

        ${
          others.length
            ? `
          <div style="border:1px solid var(--border);border-radius:8px;padding:.75rem;margin-bottom:.75rem;">
            <label>1. Flyt eller byt emnet med en aktiv dato i planen
              <select id="sel-swap-target">
                ${others
                  .map((o) => {
                    const emp = isLessonSlotEmpty(o);
                    const wk = getIsoWeekNumber(o.date);
                    return `<option value="${escapeHtml(o.id)}">${emp ? '★ Tom dato (flyt hertil): ' : '⇄ Byt emne med: '}U${wk} · ${formatDanishDate(o.date)} (${o.time})${emp ? '' : ' — ' + escapeHtml(o.title)}</option>`;
                  })
                  .join('')}
              </select>
            </label>
            <div class="small muted" style="margin:-.35rem 0 .5rem;">Datoerne og deres klokkeslæt bliver stående — kun selve undervisningen flytter/bytter plads.</div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-do-swap-topic">Udfør flyt / byt</button>
          </div>
        `
            : ''
        }

        ${
          srcIdx < activeLessons.length - 1
            ? `
          <div style="border:1px solid var(--border);border-radius:8px;padding:.75rem;">
            <div style="font-weight:700;font-size:.86rem;margin-bottom:.25rem;">2. Udskyd: Skub dette og efterfølgende emner 1 aktiv dato frem</div>
            <div class="small muted" style="margin-bottom:.55rem;">Rykker "${escapeHtml(src.title)}" frem til næste ikke-aflyste undervisningsgang (springer aflyste dage over).</div>
            <button type="button" class="btn btn-outline btn-sm" id="btn-do-push-forward">⤵ Skub emner 1 aktiv dato frem</button>
          </div>
        `
            : ''
        }
      `;
      moveModal.classList.remove('hidden');

      moveBody.querySelector('#btn-do-swap-topic')?.addEventListener('click', async () => {
        const targetId = moveBody.querySelector('#sel-swap-target').value;
        const target = getFlushedLessons().find((l) => l.id === targetId);
        if (!target) return;

        const srcTopic = {
          title: src.title,
          content: src.content || '',
          songs: src.songs || '',
          links: normalizeLessonLinks(src.links),
          ubakPct: src.ubakPct ?? offering.ubakPct,
          status: src.status || 'ide'
        };
        const tgtTopic = {
          title: target.title || '',
          content: target.content || '',
          songs: target.songs || '',
          links: normalizeLessonLinks(target.links),
          ubakPct: target.ubakPct ?? offering.ubakPct,
          status: target.status || 'ide'
        };

        const nextLessons = getFlushedLessons().map((l) => {
          if (l.id === lid) return { ...l, ...tgtTopic };
          if (l.id === targetId) return { ...l, ...srcTopic };
          return l;
        });
        moveModal.classList.add('hidden');
        await store.upsertLessons(
          offering.id,
          nextLessons,
          `Flyttede/byttede emnet "${src.title}" til ${target.date}`
        );
        showToast(
          isLessonSlotEmpty(target)
            ? `Emne flyttet til ${formatDanishDate(target.date)} (gammel dato står nu tom)`
            : 'Emner byttet mellem de to datoer!'
        );
      });

      moveBody.querySelector('#btn-do-push-forward')?.addEventListener('click', async () => {
        moveModal.classList.add('hidden');
        await pushTopicForwardAcrossActiveDates(lid);
      });
    });
  });
}
