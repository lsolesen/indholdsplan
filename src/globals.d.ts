interface Window {
  __vihSettings?: any;
  __vihGlobalVschedDragGuard?: boolean;
  __vihEscBound?: boolean;
  __toastTimer?: ReturnType<typeof setTimeout>;
}

interface WindowEventMap {
  'vih:navigate': CustomEvent<{
    view: string;
    sub?: string | null;
    yearId?: string | null;
    openShortAnnualCourse?: string | null;
    focusLessonId?: string | null;
    focusWeekNum?: number | null;
    calendarRange?: {
      startDate?: string;
      endDate?: string;
      focusIso?: string | null;
      subView?: string | null;
    } | null;
  }>;
  'vih:saved': CustomEvent<{ at?: string | Date }>;
  'vih:sync-complete': CustomEvent<{ count?: number }>;
  'vih:network-online': CustomEvent<void>;
  'beforeinstallprompt': any;
}

interface ImportMetaEnv {
  readonly [key: string]: string | undefined;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
