/**
 * Hjælpefunktioner til:
 * 1) Opdeling af Formål (`offering.purpose`) og Kort fagbeskrivelse (`offering.description`)
 * 2) Flere selvstændige Praksisfortællinger (`offering.practiceStories`) med forfatter & dato
 * Fuldt bagudkompatibel med eksisterende F2026/F2027-data uden datatab.
 */

function stripHtmlText(htmlStr) {
  return String(htmlStr || '')
    .replace(/<[^>]*>/g, '')
    .trim();
}

export function getSplitPurposeAndDescription(offering) {
  if (!offering) return { purpose: '', description: '' };
  if (typeof offering.description === 'string') {
    return {
      purpose: offering.purpose || '',
      description: offering.description
    };
  }

  const raw = String(offering.purpose || '').trim();
  if (!raw) return { purpose: '', description: '' };

  const subHdrRe = /<h[23][^>]*>\s*(?:Kort\s+beskrivelse|Fagbeskrivelse)\s*:?\s*<\/h[23]>/i;
  const subMatch = subHdrRe.exec(raw);
  if (subMatch && subMatch.index > 0) {
    return {
      purpose: raw.slice(0, subMatch.index).trim(),
      description: raw.slice(subMatch.index + subMatch[0].length).trim()
    };
  }

  const firstUlEnd = raw.indexOf('</ul>');
  if (firstUlEnd !== -1) {
    const beforeAndUl = raw.slice(0, firstUlEnd + 5).trim();
    const afterUl = raw.slice(firstUlEnd + 5).trim();
    if (stripHtmlText(beforeAndUl).length >= 15 && stripHtmlText(afterUl).length >= 25) {
      return { purpose: beforeAndUl, description: afterUl };
    }
  }

  return { purpose: raw, description: '' };
}

function normalizeExistingStoryEntry(st, idx, tMap, fallbackUpdatedAt) {
  const found = st.authorId ? tMap.get(st.authorId) : null;
  return {
    id: st.id || `pstory-${idx + 1}`,
    title: (st.title || '').trim() || `Praksisfortælling #${idx + 1}`,
    content: st.content || '',
    authorId: st.authorId || found?.id || '',
    authorName: st.authorName || found?.name || '',
    authorInitials: st.authorInitials || found?.initials || '',
    date: st.date || (st.updatedAt ? String(st.updatedAt).slice(0, 10) : ''),
    updatedAt: st.updatedAt || fallbackUpdatedAt
  };
}

function buildMigratedStoryRecord({
  index,
  title,
  content,
  teacher,
  offering,
  fallbackAuthorId,
  fallbackDate,
  fallbackUpdatedAt
}) {
  return {
    id: `pstory-mig-${index}`,
    title,
    content,
    authorId: teacher?.id || fallbackAuthorId || '',
    authorName: teacher?.name || offering.updatedByName || '',
    authorInitials: teacher?.initials || offering.updatedByInitials || '',
    date: fallbackDate,
    updatedAt: fallbackUpdatedAt
  };
}

function parseLegacyStoryPart(
  part,
  nextIndex,
  { initMap, fallbackTeacher, offering, fallbackAuthorId, fallbackDate, fallbackUpdatedAt }
) {
  const h3Match = /^<h3[^>]*>([\s\S]*?)<\/h3>\s*([\s\S]*)$/i.exec(part);
  if (!h3Match) {
    if (!stripHtmlText(part)) return null;
    const defaultTitle =
      nextIndex === 1
        ? 'Praksisfortælling — konkret eksempel fra undervisningen'
        : `Praksisfortælling #${nextIndex}`;
    return buildMigratedStoryRecord({
      index: nextIndex,
      title: defaultTitle,
      content: part,
      teacher: fallbackTeacher,
      offering,
      fallbackAuthorId,
      fallbackDate,
      fallbackUpdatedAt
    });
  }

  const rawHeading = stripHtmlText(h3Match[1]);
  const bodyHtml = h3Match[2].trim();
  const hasBody = Boolean(stripHtmlText(bodyHtml));
  if (!hasBody && /^(praksisfortællinger|et praktisk eksempel:?)$/i.test(rawHeading)) {
    return null;
  }

  const parenInit = /\(([A-ZÆØÅ]{2,3})\)/.exec(rawHeading);
  const storyTeacher = (parenInit && initMap.get(parenInit[1])) || fallbackTeacher;
  return buildMigratedStoryRecord({
    index: nextIndex,
    title: rawHeading || `Praksisfortælling #${nextIndex}`,
    content: hasBody ? bodyHtml : `<p>${rawHeading}</p>`,
    teacher: storyTeacher,
    offering,
    fallbackAuthorId,
    fallbackDate,
    fallbackUpdatedAt
  });
}

export function getNormalizedPracticeStories(offering, teachersList = []) {
  if (!offering) return [];
  const list = teachersList || [];
  const tMap = new Map(list.map((t) => [t.id, t]));
  const fallbackUpdatedAt = offering.updatedAt || new Date().toISOString();

  if (Array.isArray(offering.practiceStories)) {
    return offering.practiceStories.map((st, idx) =>
      normalizeExistingStoryEntry(st, idx, tMap, fallbackUpdatedAt)
    );
  }

  const legacyHtml = String(offering.practiceStory || '').trim();
  if (!stripHtmlText(legacyHtml)) return [];

  const initMap = new Map(list.map((t) => [(t.initials || '').toUpperCase(), t]));
  const fallbackAuthorId =
    offering.updatedBy && tMap.has(offering.updatedBy) ? offering.updatedBy : offering.teachers?.[0] || '';
  const ctx = {
    initMap,
    fallbackTeacher: tMap.get(fallbackAuthorId) || null,
    offering,
    fallbackAuthorId,
    fallbackDate: fallbackUpdatedAt.slice(0, 10),
    fallbackUpdatedAt
  };

  const parts = legacyHtml
    .split(/(?=<h3[^>]*>)/i)
    .map((s) => s.trim())
    .filter(Boolean);
  /** @type {any[]} */
  const stories = [];
  for (const part of parts) {
    const parsed = parseLegacyStoryPart(part, stories.length + 1, ctx);
    if (parsed) stories.push(parsed);
  }
  return stories;
}

function escapeBasicEntities(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatStoryAuthorMeta(story) {
  /** @type {any[]} */
  const metaParts = [];
  if (story.authorName && story.authorInitials) {
    metaParts.push(`${story.authorName} (${story.authorInitials})`);
  } else if (story.authorName || story.authorInitials) {
    metaParts.push(story.authorName || story.authorInitials);
  }
  if (story.date) metaParts.push(story.date);
  return metaParts.length ? ` — ${metaParts.join(' · ')}` : '';
}

export function serializePracticeStoriesToLegacyHtml(stories = []) {
  if (!Array.isArray(stories) || stories.length === 0) return '';
  return stories
    .filter((s) => stripHtmlText(s.content) || (s.title || '').trim())
    .map((s) => {
      const safeTitle = escapeBasicEntities(s.title || 'Praksisfortælling');
      const safeMeta = escapeBasicEntities(formatStoryAuthorMeta(s));
      return `<h3>${safeTitle}${safeMeta}</h3>\n${s.content || ''}`;
    })
    .join('\n');
}
