// Auto-save configuration
export const AUTO_SAVE_DELAY_MS = 4000; // Delay in milliseconds before auto-saving after user stops typing

// Global application state - using a mutable object to allow property assignment
const state = {
    currentNote: null,
    selectedNoteHashId: null,
    // A client-generated ID for a draft that has not reached the server yet.
    // Keeping it stable makes a retry (including an unload fallback) idempotent.
    newNoteHashId: null,
    notes: [],
    searchResults: null,
    searchTerm: '',
    isNotesQueryLoading: false,
    notesCursor: null,
    searchCursor: null,
    /** hash_id of the Default Published note (public.php with no id redirects here), or null */
    publicDefaultHashId: null,
    hasUnsavedChanges: false,
    savedTitle: '',
    savedContent: '',
    savedTags: [],
    currentTags: [],
    availableTags: [],
    activeTagFilters: [],
    showAllSidebarTags: false,
    originalVersion: null, // Store original version for conflict detection
    isIndicatorSaveInProgress: false,
    
    // Auto-save timer
    autoSaveTimer: null,
    changeCheckTimer: null,
    editRevision: 0,
    
    // Save queue state: prevents overlapping saves that could cause self-conflicts via optimistic locking.
    // The queue ensures only one save operation runs at a time, with subsequent saves queued and coalesced.
    saveQueue: {
        runnerPromise: null,            // Promise for the currently running save queue processor
        pending: false,                 // Whether a save is queued
        pendingShowFeedback: false,    // Whether the queued save should show feedback
        pendingForceOverwrite: false,  // Whether the queued save should force overwrite
        idleWaiters: []                // Promises waiting for the queue to become idle
    },
    
    // Prevent multiple simultaneous unload saves
    unloadSaveInProgress: false,
    
    // List view: 'all' = flat list by date, 'groups' = group by title prefix
    listView: 'groups',

    // Editor state
    isHtmlMode: false,
    // In HTML mode, we show formatted HTML for readability but keep a canonical raw string
    // for saving/change detection to avoid false "unsaved" states caused by pretty-printing.
    htmlModeRawHtml: '',
    htmlModeDirty: false
};

export default state;

// Also export constants and commonly used properties for convenience
export const API_ENDPOINT = 'api.php';

export const isHtmlMode = () => state.isHtmlMode;
