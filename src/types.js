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
 * @typedef {'undervisning' | 'samvaer' | 'frivillig' | 'praktisk' | 'pause'} ScheduleBlockType
 * @typedef {'ide' | 'forespurgt' | 'bekraeftet'} LessonStatus
 * @typedef {'proposal' | 'planned' | 'confirmed' | 'tentative'} CalendarEventStatus
 */

/**
 * Firestore: `/teachers/{email}`
 * @typedef {Object} TeacherDoc
 * @property {string} id
 * @property {string} name
 * @property {string} initials
 * @property {EmploymentType} employment
 * @property {UserRole} [role]
 * @property {boolean} [archived]
 * @property {string} [updatedAt]
 */

/**
 * Eksternt link tilknyttet en lektion eller et temauge-modul.
 * @typedef {Object} ExternalLink
 * @property {string} url
 * @property {string} label
 */

/**
 * Enkelt lektion på et faghold.
 * @typedef {Object} LessonItem
 * @property {string} id
 * @property {string} date
 * @property {string} time
 * @property {string} [teacher]
 * @property {string[]} [teachers]
 * @property {LessonStatus} status
 * @property {string} title
 * @property {string} content
 * @property {string} [songs]
 * @property {ExternalLink[]} [links]
 * @property {number} ubakPct
 * @property {boolean} [cancelled]
 * @property {string} [cancelReason]
 * @property {boolean} [ignoreAutoCancel]
 * @property {boolean} [benched]
 * @property {boolean} [archived]
 */

/**
 * Firestore: `/semesters/{semesterId}/offerings/{offeringId}`
 * @typedef {Object} OfferingDoc
 * @property {string} id
 * @property {string} title
 * @property {SubjectGroupKey} group
 * @property {string} periodId
 * @property {string[]} teachers
 * @property {string} language
 * @property {number} plannedHours
 * @property {number} ubakPct
 * @property {string} purpose
 * @property {string} [description]
 * @property {string} ubakExamples
 * @property {string} [practiceStory]
 * @property {string} [internalNotes]
 * @property {LessonItem[]} lessons
 * @property {boolean} archived
 * @property {string} updatedAt
 * @property {string} updatedBy
 */

/**
 * Firestore: `/semesters/{semesterId}`
 * @typedef {Object} SemesterDoc
 * @property {string} id
 * @property {string} title
 * @property {string} startDate
 * @property {string} endDate
 * @property {number} totalWeeks
 * @property {OfferingDoc[]} [offerings]
 * @property {Object} schoolDocs
 */

/**
 * En rejseuge, temauge, hjemmespor eller særlig dag.
 * @typedef {Object} SpecialWeekDoc
 * @property {string} id
 * @property {number} week
 * @property {string} [startDate]
 * @property {string} [endDate]
 * @property {string} [startTime]
 * @property {string} [endTime]
 * @property {SpecialWeekCategory} category
 * @property {string} title
 * @property {string} [subtitle]
 * @property {number} [dayCount]
 * @property {number} [overnightNights]
 * @property {string[]} [leaders]
 * @property {SpecialWeekSubTrack[]} [subTracks]
 */

/**
 * Varigheds-vægtet UBAK-opgørelse på en lektionsplan.
 * @typedef {Object} WeightedUbakSummary
 * @property {number} activeCount
 * @property {number} totalHours
 * @property {number} ubakHours
 * @property {number} weightedUbakPct
 * @property {number} filledCount
 * @property {number} filledTotalHours
 * @property {number} filledUbakHours
 * @property {number} filledWeightedUbakPct
 */

/**
 * Enkelt punkt i lærerens daglige opslags-agenda (faglektion eller temauge-modul).
 * @typedef {Object} DailyAgendaItem
 * @property {string} id
 * @property {'lesson' | 'special_module'} kind
 * @property {string} date
 * @property {string} time
 * @property {string} courseTitle
 * @property {string} color
 * @property {string} title
 * @property {string} content
 * @property {boolean} isCancelled
 * @property {string} [cancelReason]
 * @property {string} [offeringId]
 * @property {string} [group]
 * @property {string} [lessonId]
 * @property {string} [specialWeekId]
 * @property {string} [status]
 * @property {number} [ubakPct]
 * @property {string} [songs]
 * @property {ExternalLink[]} [links]
 * @property {Array<any>} [agendaItems]
 */

/**
 * Én dags grupperede program i dagligt opslag.
 * @typedef {Object} DailyAgendaGroup
 * @property {string} date
 * @property {boolean} isToday
 * @property {boolean} isPast
 * @property {boolean} isNextUpcoming
 * @property {number} activeCount
 * @property {number} cancelledCount
 * @property {DailyAgendaItem[]} items
 */

/**
 * Resultat af dato-først tjek af om en kalenderdato/tidsrum er dækket af rejse, temauge eller særlig dag.
 * @typedef {Object} SpecialDateCoverage
 * @property {SpecialWeekDoc | null} sw
 * @property {'rejseuge' | 'temauge' | 'saerlig_dag'} kind
 * @property {'specialuge' | 'rejse_afrejse' | 'rejse_hjemkomst' | 'saerlig_dag'} source
 * @property {boolean} isDateBased
 * @property {string} text
 */

/**
 * Evalueret punkt på den lovpligtige FFD-tjekliste.
 * @typedef {Object} LawChecklistEvaluation
 * @property {string} id
 * @property {number} section
 * @property {string} label
 * @property {boolean} checked
 * @property {string} note
 * @property {string} targetView
 * @property {string} [targetSection]
 * @property {string} [actionLabel]
 * @property {string} pdfRef
 * @property {boolean} ok
 * @property {string} evidenceText
 */

/**
 * Samlet evaluering af den lovpligtige FFD-tjekliste.
 * @typedef {Object} LawChecklistReport
 * @property {LawChecklistEvaluation[]} items
 * @property {LawChecklistEvaluation[]} section1
 * @property {LawChecklistEvaluation[]} section2
 * @property {number} totalCount
 * @property {number} okCount
 * @property {number} checkedCount
 * @property {number} missingCount
 */

/**
 * Side-om-side kolonneplacering for en skemabrik på en dag.
 * @typedef {Object} ScheduleBlockLayout
 * @property {number} colIndex
 * @property {number} colSpan
 * @property {number} totalCols
 * @property {number} leftPct
 * @property {number} widthPct
 * @property {boolean} isSideBySide
 */

/**
 * Enkelt punkt i Go-Live parathedsrapporten.
 * @typedef {Object} GoLiveCheckItem
 * @property {string} id
 * @property {string} label
 * @property {'ok' | 'warn' | 'bad' | 'info'} status
 * @property {string} detail
 * @property {string} [targetView]
 * @property {'system' | 'semester'} [category]
 */

/**
 * Samlet Go-Live sundheds- og parathedsrapport.
 * @typedef {Object} GoLiveAuditReport
 * @property {GoLiveCheckItem[]} checks
 * @property {number} okCount
 * @property {number} warnCount
 * @property {number} badCount
 * @property {boolean} readyForLaunch
 */

/**
 * Optælling af de 3 planlægningsstadier i et kalenderinterval.
 * @typedef {Object} CalendarRangeStatusSummary
 * @property {number} proposalDays
 * @property {number} plannedDays
 * @property {number} confirmedDays
 * @property {number} proposalEvents
 * @property {number} plannedEvents
 * @property {number} confirmedEvents
 * @property {number} unplacedDrawerCount
 * @property {number} overlapDays
 */

/**
 * Live-kobling mellem en kalenderdato og semestrets særforløb, dagstyper eller ugeskemabrikker.
 * @typedef {Object} IsoPlanConnection
 * @property {string | null} semesterId
 * @property {number} weekNum
 * @property {boolean} hasPlanLink
 * @property {'special_week' | 'day_mode' | 'schedule_block' | null} kind
 * @property {string} badgeIcon
 * @property {string} label
 * @property {string} categoryId
 * @property {string | null} specialWeekId
 * @property {Array<{ semId: string, sw: SpecialWeekDoc }>} specialWeeks
 * @property {{ mode: 'alt_program' | 'off_day', label: string } | null} dayMode
 * @property {string | null} scheduleBlockId
 * @property {boolean} needsPlanLinkHint
 */

/**
 * Synkroniserings- og hus-koordineringsrapport for en Rejseuge, Temauge eller Særlig dag.
 * @typedef {Object} SpecialWeekCalendarSyncReport
 * @property {boolean} hasDates
 * @property {number} dateCount
 * @property {number} vihSyncedCount
 * @property {boolean} allSynced
 * @property {'proposal' | 'planned' | 'confirmed' | null} dominantStatus
 * @property {Array<{ date: string, label: string }>} viesOverlaps
 * @property {Array<{ date: string, label: string }>} kursusOverlaps
 * @property {Array<{ date: string, label: string }>} holidays
 * @property {Array<{ date: string, label: string }>} coordNotes
 */

/**
 * Et spor under en Rejseuge, Temauge eller Særlig dag, som nedarver fra Fællesskemaet (`sw.schedule`).
 * @typedef {Object} SpecialWeekSubTrack
 * @property {string} id
 * @property {string} name
 * @property {string} icon
 * @property {string} color
 * @property {boolean} [staffOnly]
 * @property {string[]} leaders
 * @property {Array<any>} schedule
 * @property {string[]} excludedCommonIds
 * @property {string} [updatedAt]
 */

/**
 * Opsummering af timer og UBAK på tværs af Fællesskema + under-spor på en rejse/temauge.
 * @typedef {Object} SubTracksUbakSummary
 * @property {boolean} hasTracks
 * @property {{ hours: number, ubakHours: number, samvaerHours: number, ubakPct: number, daysCount: number }} commonStats
 * @property {Array<{ track: SpecialWeekSubTrack, ownModuleCount: number, excludedCount: number, stats: { hours: number, ubakHours: number, samvaerHours: number, ubakPct: number, daysCount: number } }>} trackSummaries
 * @property {number} avgHours
 * @property {number} avgUbakHours
 * @property {number} worstUbakHours
 * @property {number} worstUbakPct
 * @property {number} maxDays
 */

/**
 * Multi-toggle filtertilstand for Semester- & Årskalenderen.
 * @typedef {Object} CalendarMultiFilterState
 * @property {Array<'proposal' | 'planned' | 'confirmed'>} enabledStages
 * @property {string[]} enabledCategories
 * @property {boolean} onlyOverlaps
 * @property {boolean} onlyUnlinked
 * @property {boolean} onlyViggoPending
 * @property {boolean} onlyActiveDays
 */

/**
 * En gendannelig post i Papirkurven (`sem.trashBin` eller `masterCalendar.trashBin`).
 * @typedef {Object} TrashEntry
 * @property {string} id
 * @property {string} kind
 * @property {string} kindLabel
 * @property {string} title
 * @property {string} [subtitle]
 * @property {string} deletedAt
 * @property {string} deletedBy
 * @property {string} deletedByName
 * @property {string} deletedByInitials
 * @property {any} payload
 */

/**
 * Aktiv kollega-session til live tilstedeværelse (Google Docs-stil).
 * @typedef {Object} PresenceSession
 * @property {string} sessionId
 * @property {string} userId
 * @property {string} userName
 * @property {string} initials
 * @property {string} semId
 * @property {string} view
 * @property {string} entityId
 * @property {string} fieldKey
 * @property {string} fieldLabel
 * @property {number} updatedAt
 * @property {string} [clientVersion]
 */

/**
 * Lærerens visningsindstillinger for elev-deling af en Temauge / Rejseuge / Særlig dag.
 * @typedef {Object} SpecialWeekShareConfig
 * @property {boolean} enabled
 * @property {string} shareId
 * @property {'list' | 'grid'} defaultLayout
 * @property {boolean} allowLayoutSwitch
 * @property {string} trackMode
 * @property {boolean} showDescriptions
 * @property {boolean} showTeachers
 * @property {boolean} showWeekLinks
 * @property {boolean} showScheduleNotes
 * @property {boolean} showPauses
 * @property {boolean} showPurpose
 * @property {string} studentMessage
 * @property {string} [updatedAt]
 */

/**
 * Lærerens visningsindstillinger for elev-deling af et fags Lektionsplan.
 * @typedef {Object} CourseShareConfig
 * @property {boolean} enabled
 * @property {string} shareId
 * @property {'upcoming' | 'all'} defaultFilter
 * @property {boolean} showContent
 * @property {boolean} showLinks
 * @property {boolean} showTeachers
 * @property {boolean} showCancelledAndSpecial
 * @property {boolean} showSongs
 * @property {boolean} showPurposeAndDesc
 * @property {string} studentMessage
 * @property {string} [updatedAt]
 */

/**
 * Saniteret, skrivebeskyttet elev-dokument i `/publicShares/{shareId}`.
 * @typedef {Object} PublicShareDoc
 * @property {string} shareId
 * @property {'special_week' | 'course_plan' | 'short_course'} kind
 * @property {string} [subKind]
 * @property {string} schoolName
 * @property {string} shortCode
 * @property {string} semesterTitle
 * @property {string} title
 * @property {string} [subtitle]
 * @property {string} [icon]
 * @property {string} updatedAt
 * @property {Record<string, any>} config
 * @property {Record<string, any>} data
 */

/**
 * Ét enkelt kort højskolekursus (fx Sommerkursus eller Nytårskursus) med skema, spor, krydsskema og UBAK.
 * @typedef {Object} ShortCourseDoc
 * @property {string} id
 * @property {string} annualCourseId
 * @property {string} department
 * @property {string} title
 * @property {string} subtitle
 * @property {string} icon
 * @property {string} startDate
 * @property {string} endDate
 * @property {string} startTime
 * @property {string} endTime
 * @property {boolean} isFamilyCourse
 * @property {number} expectedStudents
 * @property {string[]} leaders
 * @property {string} overviewHtml
 * @property {string} scheduleNotes
 * @property {string} internalNotes
 * @property {Record<string, string>} docOverrides
 * @property {boolean} inheritSharedWeekFrame
 * @property {string[]} [activeSharedFrameIds]
 * @property {string[]} excludedSharedWeekIds
 * @property {Array<{ url: string, label: string }>} links
 * @property {Array<any>} schedule
 * @property {SpecialWeekSubTrack[]} subTracks
 * @property {Array<any>} proposals
 * @property {string} approvedBy
 * @property {string} approvedDate
 * @property {Record<string, any>} shares
 * @property {string} updatedAt
 */

/**
 * Skoleårets samlede korte-kursus-pakke: Standard-indholdsplan (`yearDocs`), fælles ugerammer (`sharedWeekFrames`) og kurser (`courses`).
 * @typedef {Object} ShortCourseYearDoc
 * @property {string} id
 * @property {string} label
 * @property {string[]} departments
 * @property {Record<string, string>} yearDocs
 * @property {string} defaultApprover
 * @property {string} boardDelegationDate
 * @property {Record<string, { defaultApprover?: string, boardDelegationDate?: string, docs?: Record<string, string>, docsTimestamps?: Record<string, string>, updatedAt?: string }>} [seasonDocs]
 * @property {Array<{ id: string, weekKey: string, weekNum: number, season: string, startDate: string, endDate: string, updatedAt?: string }>} [plannedWeeks]
 * @property {Record<string, { week?: number, title?: string, schedule?: Array<any>, frames?: Array<{ id: string, name: string, icon?: string, defaultForAll?: boolean, schedule: Array<any>, updatedAt?: string }>, updatedAt?: string }>} sharedWeekFrames
 * @property {Array<{ id: string, name: string, initials: string, season: string, note?: string, employment?: 'timelaerer', isSeasonExternal?: boolean, archived?: boolean, updatedAt?: string }>} [externalTeachers]
 * @property {Record<string, { enabled: boolean, shareId: string, showMeals?: boolean, message?: string, updatedAt?: string }>} [teacherWeekShares]
 * @property {ShortCourseDoc[]} courses
 * @property {Record<string, string>} [deletedIds]
 * @property {string} updatedAt
 */

/**
 * Et importeret spor fra Smart Skema-tekst (`[Spor: ...]`).
 * @typedef {Object} SmartScheduleParsedTrack
 * @property {string} name
 * @property {string} icon
 * @property {string} color
 * @property {Array<any>} schedule
 */

/**
 * Resultat af parsing af Smart Skema-tekst (`parseSmartScheduleText`).
 * @typedef {Object} SmartScheduleParseResult
 * @property {Array<any>} commonBlocks
 * @property {SmartScheduleParsedTrack[]} tracks
 * @property {Array<any>} flatBlocks
 * @property {Array<{ lineNum: number, lineText: string, message: string }>} warnings
 * @property {number} totalModulesCount
 * @property {string[]} coveredDayKeys
 * @property {boolean} hasTracks
 */

export {};
