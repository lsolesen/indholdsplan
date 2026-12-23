/**
 * Centrale JSDoc-datamodeller for VIH Indholdsplan & Firestore-kollektioner.
 * Importeres via JSDoc: `@typedef {import('./types.js').SemesterDoc} SemesterDoc`
 */

/**
 * @typedef {'admin' | 'teacher' | 'calendar_vies' | 'calendar_kursus'} UserRole
 * @typedef {'fast' | 'timelaerer'} EmploymentType
 * @typedef {'idraet_b1' | 'idraet_b2' | 'kompetence' | 'inspiration' | 'dgl' | 'faelles'} SubjectGroupKey
 * @typedef {'normal' | 'temauge' | 'rejseuge' | 'special'} WeekKind
 * @typedef {'temauge' | 'rejseuge' | 'hjemmespor' | 'saerlig_dag'} SpecialWeekCategory
 * @typedef {'undervisning' | 'samvaer' | 'pause'} ScheduleBlockType
 * @typedef {'ide' | 'forespurgt' | 'bekraeftet'} LessonStatus
 * @typedef {'confirmed' | 'tentative' | 'proposal'} CalendarEventStatus
 */

/**
 * Firestore: `/teachers/{email}`
 * @typedef {Object} TeacherDoc
 * @property {string} id - Lærerens e-mailadresse (altid lowercase, fx `karsten@vih.dk`)
 * @property {string} name - Fulde navn
 * @property {string} initials - 2–4 bogstavers initialer (fx `KL`)
 * @property {EmploymentType} employment - Fastansat eller timelærer (til 25%-lovkrav)
 * @property {UserRole} [role] - Brugerens rettighedsniveau
 * @property {boolean} [archived] - Soft-delete markering
 * @property {string} [updatedAt] - ISO-8601 tidsstempel
 */

/**
 * Eksternt link tilknyttet en lektion eller et temauge-modul.
 * @typedef {Object} ExternalLink
 * @property {string} url - Fuldt kvalificeret URL (`https://...` eller `mailto:...`)
 * @property {string} label - Kort visningstekst
 */

/**
 * Punkt på dagsordenen (fx Fællesmøde / Teammøde).
 * @typedef {Object} LessonAgendaItem
 * @property {string} id
 * @property {string} title
 * @property {string} [owner]
 */

/**
 * Enkelt lektion på et faghold (indlejret i `OfferingDoc.lessons`).
 * @typedef {Object} LessonItem
 * @property {string} id
 * @property {string} date - ISO-dato (`YYYY-MM-DD`) eller tom streng hvis på Bænken
 * @property {string} time - Tidsinterval (`HH:MM-HH:MM`)
 * @property {string} [teacher] - Primær undervisers e-mail
 * @property {string[]} [teachers] - Tildelte undervisere/initialer på lektionen
 * @property {LessonStatus} status
 * @property {string} title - Emne / overskrift for lektionen
 * @property {string} content - Pædagogisk indhold og UBAK-vinkel
 * @property {string} [songs] - Semikolon-/kommasepareret sangliste
 * @property {ExternalLink[]} [links]
 * @property {LessonAgendaItem[]} [agendaItems]
 * @property {number} ubakPct - UBAK-procent (0–100)
 * @property {boolean} [cancelled]
 * @property {string} [cancelReason]
 * @property {boolean} [ignoreAutoCancel]
 * @property {boolean} [benched] - Ligger på Bænken uden fast dato
 * @property {boolean} [archived]
 * @property {string|null} [checklistItemId]
 */

/**
 * Selvstændig praksisfortælling med forfatter og dato på et fag.
 * @typedef {Object} PracticeStoryItem
 * @property {string} id
 * @property {string} title
 * @property {string} content - Renset HTML
 * @property {string} [authorId] - Lærer-email
 * @property {string} [authorName]
 * @property {string} [authorInitials]
 * @property {string} [date] - ISO-dato (`YYYY-MM-DD`)
 * @property {string} [updatedAt] - ISO-8601 tidsstempel
 */

/**
 * Fagets lette praktiske huskeliste-punkt (`OfferingDoc.todos`).
 * @typedef {Object} CourseTodoItem
 * @property {string} id
 * @property {string} [date] - Valgfri ISO-dato
 * @property {string} title
 * @property {string} [owner] - Ansvarlig lærers e-mail
 * @property {boolean} done
 */

/**
 * Firestore: `/semesters/{semesterId}/offerings/{offeringId}/revisions/{revId}`
 * @typedef {Object} OfferingRevisionDoc
 * @property {string} id
 * @property {'checkpoint' | 'daily' | 'auto'} [kind]
 * @property {boolean} [pinned] - Låst version som aldrig ryddes af auto-gem
 * @property {string} timestamp - ISO-8601 tidsstempel
 * @property {string} user - E-mail på brugeren
 * @property {string} [userName]
 * @property {string} [userInitials]
 * @property {string} note - Beskrivelse af ændringen
 * @property {Object} snapshot - Frosset kopi af fagets stamdata, tekster og lektioner
 */

/**
 * Firestore: `/semesters/{semesterId}/offerings/{offeringId}`
 * @typedef {Object} OfferingDoc
 * @property {string} id
 * @property {string} title
 * @property {SubjectGroupKey} group
 * @property {string} periodId - Fx `P1`, `P2`, `P3`, `K1`, `K2`, `HELE`
 * @property {string} [scheduleBlockTitle] - Eksakt kobling til skemabrik for fællesfag
 * @property {string[]} teachers - Liste af lærer-emails
 * @property {string} language - `Dansk` | `Engelsk` | `Dansk / Engelsk`
 * @property {number} plannedHours
 * @property {number} ubakPct - Standard UBAK-procent (0–100)
 * @property {boolean} [useLessonAvgUbak]
 * @property {boolean} [enableSongLog]
 * @property {string} purpose - Renset HTML (Formål med faget)
 * @property {string} [description] - Renset HTML (Kort fagbeskrivelse)
 * @property {string} ubakExamples - Renset HTML (Overvejelser om faget & UBAK)
 * @property {string} [practiceStory] - Legacy samlet HTML-felt til bagudkompatibilitet
 * @property {PracticeStoryItem[]} [practiceStories] - Strukturerede praksisfortællinger
 * @property {string} [internalNotes] - Interne arbejdsnoter (udelades fra officiel PDF)
 * @property {CourseTodoItem[]} [todos]
 * @property {LessonItem[]} lessons
 * @property {OfferingRevisionDoc[]} [revisions] - Indlæses on-demand fra subcollection
 * @property {boolean} archived
 * @property {string} [lastReviewedAt]
 * @property {string} updatedAt - ISO-8601 tidsstempel
 * @property {string} updatedBy - Lærer-email
 */

/**
 * Visuel tidsbrik i grundskema, uge-override eller specialuge.
 * @typedef {Object} ScheduleBlock
 * @property {string} id
 * @property {string} day - Ugedagsnøgle (`man`..`son`) eller ISO-dato (`YYYY-MM-DD`) på særforløb
 * @property {string} title
 * @property {string} start - `HH:MM`
 * @property {string} end - `HH:MM`
 * @property {string} color - Hex-farve
 * @property {string} textColor - Hex-farve
 * @property {ScheduleBlockType} type
 * @property {number} ubakPct
 * @property {string} [note]
 * @property {string} [content] - Modul-indholdsplan på temauger/rejser
 * @property {string[]} [teachers] - Specifikke lærere på et temauge-modul
 * @property {ExternalLink[]} [links]
 * @property {string} [songs]
 * @property {boolean} [isDisruption]
 * @property {boolean} [keepOnOffDay]
 * @property {string} [checklistId]
 */

/**
 * Alternativt skemaforslag på en kursusuge eller specialuge.
 * @typedef {Object} ScheduleProposal
 * @property {string} id
 * @property {string} name
 * @property {string} [basis]
 * @property {string} createdAt
 * @property {string} updatedAt
 * @property {string} [authorEmail]
 * @property {string} [authorName]
 * @property {string} [authorInitials]
 * @property {string} [notes]
 * @property {ScheduleBlock[]} schedule
 */

/**
 * Firestore: `/semesters/{semesterId}/specialWeeks/{swId}`
 * @typedef {Object} SpecialWeekDoc
 * @property {string} id
 * @property {number} week - ISO-ugenummer
 * @property {string} [startDate] - `YYYY-MM-DD`
 * @property {string} [endDate] - `YYYY-MM-DD`
 * @property {string} [startTime] - `HH:MM`
 * @property {string} [endTime] - `HH:MM`
 * @property {SpecialWeekCategory} category
 * @property {'replace_daytime' | 'replace_all' | 'separate'} [weekIntegration]
 * @property {string} icon
 * @property {string} title
 * @property {string} [subtitle]
 * @property {number} dayCount
 * @property {string[]} leaders - Ansvarlige lærer-emails
 * @property {number} overnightNights
 * @property {string} purpose - Renset HTML
 * @property {string} [scheduleNotes] - Renset HTML (kort formateret note lige under skemaet)
 * @property {string} [internalNotes] - Interne noter/beredskabsplan (udelades fra officiel PDF)
 * @property {ExternalLink[]} [links]
 * @property {ScheduleBlock[]} schedule
 * @property {ScheduleProposal[]} [proposals]
 * @property {string} [updatedAt]
 */

/**
 * Firestore: `/semesters/{semesterId}/checklist/{itemId}`
 * @typedef {Object} ChecklistItemDoc
 * @property {string} id
 * @property {number} week - Startuge
 * @property {number} [weekEnd] - Slutuge i ugespænd
 * @property {string} category
 * @property {string} title
 * @property {'general' | 'special' | 'calendar'} [sourceType]
 * @property {string} [sourceId]
 * @property {string} [targetOfferingId] - Hvis målrettet ét bestemt fællesfag/fag
 * @property {string} [owner] - Ansvarlig lærer-email
 * @property {boolean} done
 * @property {boolean} archived
 * @property {string} [updatedAt]
 */

/**
 * Enkelt ugekonfiguration i `SemesterDoc.weeks`.
 * @typedef {Object} CourseWeekConfig
 * @property {number} week - ISO-ugenummer
 * @property {string} title
 * @property {WeekKind} kind
 * @property {string} [scheduleTemplateId]
 * @property {number} teachingDays
 * @property {number} teachingHours
 * @property {number} ubakHours
 * @property {number} overnightNights
 * @property {boolean} flyttedag
 * @property {string} notes - Kort 1-linjes ugebemærkning under ugeoverskriften
 * @property {string} [scheduleNotes] - Formateret HTML-note under ugeskemaet
 * @property {Record<string, {mode?: 'off_day'|'alt_program', label?: string, _cleared?: boolean}>} [offDays]
 * @property {Record<string, boolean>} [activeHolidayDays]
 * @property {ScheduleBlock[]|null} [overrideSchedule]
 * @property {ScheduleProposal[]} [proposals]
 */

/**
 * Skolens overordnede lovpligtige rammetekster på et semester.
 * @typedef {Object} SchoolDocs
 * @property {string} purposeAndValues - Renset HTML
 * @property {string} pedagogicalCommunity - Renset HTML
 * @property {string} guidanceAndMentors - Renset HTML
 * @property {string} teachingLanguage - Renset HTML
 * @property {string} teachersStatement - Renset HTML
 * @property {string} [internalNotes]
 */

/**
 * Firestore: `/semesters/{semesterId}/snapshots/{snapshotId}` (frosset godkendt udgave; rå JSON gemmes i `/chunks/{idx}`).
 * @typedef {Object} ApprovedSnapshotHeaderDoc
 * @property {string} id
 * @property {string} label
 * @property {string} createdAt
 * @property {string} approvedBy
 * @property {number} [chunkCount]
 * @property {number} [totalChars]
 * @property {{avgUbakPct: number, worstCaseUbakPct: number, totalOvernights: number, hourlyTeacherPct: number}} stats
 */

/**
 * Firestore: `/semesters/{semesterId}` (hoveddokument; i runtime samles `offerings`, `specialWeeks` og `checklist` herpå).
 * @typedef {Object} SemesterDoc
 * @property {string} id - Fx `F2026`, `F2027`
 * @property {string} title - Fx `Forårskursus 2027`
 * @property {string} startDate - `YYYY-MM-DD`
 * @property {string} endDate - `YYYY-MM-DD`
 * @property {number} totalWeeks
 * @property {number} bivuakMaxNights
 * @property {string} authors
 * @property {string} approver
 * @property {string} approvalDates
 * @property {string} valuesSummary
 * @property {ScheduleBlock[]} baseSchedule
 * @property {Array<{id: string, name: string, notes?: string, schedule: ScheduleBlock[]}>} [scheduleTemplates]
 * @property {Array<{date: string, name: string}>} holidays
 * @property {Array<{id: string, fromWeek: number, toWeek: number, note?: string}>} flyttedage
 * @property {Array<{id: string, name: string, startWeek: number, endWeek: number, groups: SubjectGroupKey[]}>} periods
 * @property {CourseWeekConfig[]} weeks
 * @property {Record<string, {sig: string, syncedAt: string, by?: string}>} [viggoSyncedDates]
 * @property {OfferingDoc[]} [offerings] - Lagres i subcollection `/offerings/{id}` i Firestore
 * @property {SpecialWeekDoc[]} [specialWeeks] - Lagres i subcollection `/specialWeeks/{id}` i Firestore
 * @property {ChecklistItemDoc[]} [checklist] - Lagres i subcollection `/checklist/{id}` i Firestore
 * @property {Array<{id: string, label: string, checked: boolean, note?: string}>} lawChecklist
 * @property {Record<string, {title: string, minUbakPct: number, description: string}>} groupMeta
 * @property {SchoolDocs} schoolDocs
 * @property {ApprovedSnapshotHeaderDoc[]} [snapshots]
 */

/**
 * Enkelt spor-post på en dato i den tværgående Årskalender (`vih`, `vies` eller `kursus`).
 * @typedef {Object} MasterCalendarTrackItem
 * @property {string} title
 * @property {string} [category]
 * @property {string} [weekendType]
 * @property {CalendarEventStatus} [status]
 * @property {'all' | 'staff'} [audience]
 * @property {string} [time]
 * @property {string} [notes]
 * @property {{synced: boolean, sig?: string, by?: string, at?: string}} [viggo]
 * @property {boolean} [_cleared]
 * @property {string} [updatedAt]
 */

/**
 * Firestore: `/masterCalendar/year_{YYYY}` + `/masterCalendar/meta`
 * @typedef {Object} MasterCalendarDayEntry
 * @property {MasterCalendarTrackItem} [vih]
 * @property {MasterCalendarTrackItem} [vies]
 * @property {MasterCalendarTrackItem} [kursus]
 * @property {string} [coordNote]
 * @property {string} [updatedAt]
 */

/**
 * Firestore: `/masterCalendar/annualPlans` — SLKS Årsplan pr. skoleår (`2026/2027` osv.).
 * @typedef {Object} AnnualPlanYearDoc
 * @property {string} id - Skoleår, fx `2026/2027`
 * @property {string} label
 * @property {string} startDate - `YYYY-08-01`
 * @property {string} endDate - `YYYY-07-31`
 * @property {string} [approvedDate]
 * @property {string} [approvedBy]
 * @property {Array<{id: string, title: string, courseType: 'long'|'medium'|'short_1w'|'short_half'|'commercial', startDate: string, endDate: string, expectedStudents: number, nonCourseDays?: number, notes?: string}>} courses
 * @property {Array<{id: string, name: string, notes?: string, authorInitials?: string, courses: Array<Object>}>} [proposals]
 */

export {};