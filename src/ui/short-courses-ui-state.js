const SC_UI_STORAGE_KEY = 'vih_sc_ui_state_v1';

function loadPersistedScUiState() {
  if (typeof sessionStorage === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(SC_UI_STORAGE_KEY);
    return raw ? JSON.parse(raw) || {} : {};
  } catch {
    return {};
  }
}

const persistedScUi = loadPersistedScUiState();

export const scUiState = {
  subTab: 'courses',
  dashboardStepFilter: 'all',
  selectedCourseId: /** @type {string | null} */ (persistedScUi.selectedCourseId || null),
  editingWeekFrame:
    /** @type {{ weekKey: string, frameId: string, returnCourseId: string | null } | null} */ (
      persistedScUi.editingWeekFrame || null
    ),
  viewingWeekTeachers: /** @type {{ weekKey: string, teacherId: string } | null} */ (
    persistedScUi.viewingWeekTeachers || null
  ),
  showExternalTeachersModal: false
};

export function persistScUiState() {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(
      SC_UI_STORAGE_KEY,
      JSON.stringify({
        selectedCourseId: scUiState.selectedCourseId || null,
        editingWeekFrame: scUiState.editingWeekFrame || null,
        viewingWeekTeachers: scUiState.viewingWeekTeachers || null
      })
    );
  } catch {}
}
