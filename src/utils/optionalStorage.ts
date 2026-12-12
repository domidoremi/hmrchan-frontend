// Optional persistence is never a prerequisite for rendering the app.
function createOptionalStorage(
  name: 'localStorage' | 'sessionStorage'
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  return {
    getItem(key) {
      try {
        return window[name].getItem(key)
      } catch {
        return null
      }
    },
    setItem(key, value) {
      try {
        window[name].setItem(key, value)
      } catch {
        // The app remains usable without optional persistence.
      }
    },
    removeItem(key) {
      try {
        window[name].removeItem(key)
      } catch {
        // Clearing optional persistence must not interrupt the current session.
      }
    },
  }
}

export const optionalLocalStorage = createOptionalStorage('localStorage')
export const optionalSessionStorage = createOptionalStorage('sessionStorage')
