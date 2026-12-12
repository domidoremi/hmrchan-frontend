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
      // Clearing optional persistence must not interrupt the current session.
    }
  },
}
