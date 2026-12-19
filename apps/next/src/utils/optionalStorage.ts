// Preference storage is best-effort, never a prerequisite for rendering the app.
export const optionalLocalStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
  getItem(key) {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key, value) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // Pinia keeps the current session's preferences in memory.
    }
  },
  removeItem(key) {
    try {
      window.localStorage.removeItem(key)
    } catch {
      // Unavailable storage must not interrupt clearing the current state.
    }
  },
}

// Preview and navigation hints must not prevent loading when storage is unavailable.
export const optionalSessionStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
  getItem(key) {
    try {
      return window.sessionStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key, value) {
    try {
      window.sessionStorage.setItem(key, value)
    } catch {
      // The destination can load its content without the cached hint.
    }
  },
  removeItem(key) {
    try {
      window.sessionStorage.removeItem(key)
    } catch {
      // Unavailable storage must not interrupt navigation or cleanup.
    }
  },
}
