/**
 * Hjælpefunktioner til:
 * 1) Opdeling af Formål (`offering.purpose`) og Kort fagbeskrivelse (`offering.description`)
 * 2) Flere selvstændige Praksisfortællinger (`offering.practiceStories`) med forfatter & dato
 * Fuldt bagudkompatibel med eksisterende F2026/F2027-data uden datatab.
 */

function stripHtmlText(htmlStr) {
  return String(htmlStr || '').replace(/<[^>]*>/g, '').trim();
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

  // 1) Tjek eksplicit underoverskrift ("Kort beskrivelse" / "Fagbeskrivelse")
  const subHdrRe = /<h[23][^>]*>\s*(?:Kort\s+beskrivelse|Fagbeskrivelse)\s*:?\s*<\/h[23]>/i;
  const subMatch = subHdrRe.exec(raw);
  if (subMatch && subMatch.index > 0) {
    return {
      purpose: raw.slice(0, subMatch.index).trim(),
      description: raw.slice(subMatch.index + subMatch[0].length).trim()
    };
  }

  // 2) Hvis teksten har en <ul>...</ul> punktopstilling med mål efterfulgt af <p>...</p> brødtekst
  const firstUlEnd = raw.indexOf('</ul>');
  if (firstUlEnd !== -1) {
    const beforeAndUl = raw.slice(0, firstUlEnd + 5).trim();
    const afterUl = raw.slice(firstUlEnd + 5).trim();
    if (stripHtmlText(beforeAndUl).length >= 15 && stripHtmlText(afterUl).length >= 25) {
      return {
        purpose: beforeAndUl,
        description: afterUl
      };
    }
  }

  return { purpose: raw, description: '' };
}

export function getNormalizedPracticeStories(offering, teachersList = []) {
  if (!offering) return [];
  const tMap = new Map((teachersList || []).map(t => [t.id, t]));
  const initMap = new Map((teachersList || []).map(t => [(t.initials || '').toUpperCase(), t]));

  if (Array.isArray(offering.practiceStories)) {
    return offering.practiceStories.map((st, idx) => {
      const found = st.authorId ? tMap.get(st.authorId) : null;
      return {
        id: st.id || `pstory-${idx + 1}`,
        title: (st.title || '').trim() || `Praksisfortælling #${idx + 1}`,
        content: st.content || '',
        authorId: st.authorId || found?.id || '',
        authorName: st.authorName || found?.name || '',
        authorInitials: st.authorInitials || found?.initials || '',
        date: st.date || (st.updatedAt ? String(st.updatedAt).slice(0, 10) : ''),
        updatedAt: st.updatedAt || offering.updatedAt || new Date().toISOString()
      };
    });
  }

  const legacyHtml = String(offering.practiceStory || '').trim();
  if (!stripHtmlText(legacyHtml)) return [];

  const fallbackAuthorId = offering.updatedBy && tMap.has(offering.updatedBy)
    ? offering.updatedBy
    : (offering.teachers?.[0] || '');
  const fallbackTeacher = tMap.get(fallbackAuthorId) || null;
  const fallbackDate = offering.updatedAt ? String(offering.updatedAt).slice(0, 10) : new Date().toISOString().slice(0, 10);

  const parts = legacyHtml.split(/(?=<h3[^>]*>)/i).map(s => s.trim()).filter(Boolean);
  const stories = [];

  for (const part of parts) {
    const h3Match = /^<h3[^>]*>([\s\S]*?)<\/h3>\s*([\s\S]*)$/i.exec(part);
    if (h3Match) {
      const rawHeading = stripHtmlText(h3Match[1]);
      const bodyHtml = h3Match[2].trim();
      if (!stripHtmlText(bodyHtml) && /^(praksisfortællinger|et praktisk eksempel:?)$/i.test(rawHeading)) {
        continue;
      }
      let storyTeacher = fallbackTeacher;
      const parenInit = /\(([A-ZÆØÅ]{2,3})\)/.exec(rawHeading);
      if (parenInit && initMap.has(parenInit[1])) {
        storyTeacher = initMap.get(parenInit[1]);
      }
      stories.push({
        id: `pstory-mig-${stories.length + 1}`,
        title: rawHeading || `Praksisfortælling #${stories.length + 1}`,
        content: stripHtmlText(bodyHtml) ? bodyHtml : `<p>${rawHeading}</p>`,
        authorId: storyTeacher?.id || fallbackAuthorId || '',
        authorName: storyTeacher?.name || offering.updatedByName || '',
        authorInitials: storyTeacher?.initials || offering.updatedByInitials || '',
        date: fallbackDate,
        updatedAt: offering.updatedAt || new Date().toISOString()
      });
    } else if (stripHtmlText(part)) {
      stories.push({
        id: `pstory-mig-${stories.length + 1}`,
        title: stories.length === 0 ? 'Praksisfortælling — konkret eksempel fra undervisningen' : `Praksisfortælling #${stories.length + 1}`,
        content: part,
        authorId: fallbackTeacher?.id || fallbackAuthorId || '',
        authorName: fallbackTeacher?.name || offering.updatedByName || '',
        authorInitials: fallbackTeacher?.initials || offering.updatedByInitials || '',
        date: fallbackDate,
        updatedAt: offering.updatedAt || new Date().toISOString()
      });
    }
  }

  return stories;
}

export function serializePracticeStoriesToLegacyHtml(stories = []) {
  if (!Array.isArray(stories) || stories.length === 0) return '';
  return stories
    .filter(s => stripHtmlText(s.content) || (s.title || '').trim())
    .map(s => {
      const metaParts = [];
      if (s.authorName || s.authorInitials) {
        metaParts.push(s.authorName && s.authorInitials ? `${s.authorName} (${s.authorInitials})` : (s.authorName || s.authorInitials));
      }
      if (s.date) metaParts.push(s.date);
      const metaSuffix = metaParts.length ? ` — ${metaParts.join(' · ')}` : '';
      const safeTitle = String(s.title || 'Praksisfortælling')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const safeMeta = metaSuffix
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<h3>${safeTitle}${safeMeta}</h3>\n${s.content || ''}`;
    })
    .join('\n');
}
