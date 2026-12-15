const STORAGE_PREFIX = "cf_requester_device_token_v1:"

function normalizeCodeKey(locatorCode?: string | null): string {
  return String(locatorCode || "").trim().toUpperCase()
}

export function saveRequesterDeviceToken(locatorCode: string, token: string): void {
  if (typeof window === "undefined") return
  const normCode = normalizeCodeKey(locatorCode)
  const cleanToken = String(token || "").trim()
  if (!normCode || !cleanToken) return
  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${normCode}`,
      JSON.stringify({
        locatorCode: normCode,
        token: cleanToken,
        savedAt: Date.now(),
      })
    )
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function getRequesterDeviceToken(locatorCode?: string | null): string | null {
  if (typeof window === "undefined") return null
  const normCode = normalizeCodeKey(locatorCode)
  if (!normCode) return null
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${normCode}`)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const tok = String(parsed?.token || "").trim()
    return tok || null
  } catch {
    return null
  }
}

export function clearRequesterDeviceToken(locatorCode?: string | null): void {
  if (typeof window === "undefined") return
  const normCode = normalizeCodeKey(locatorCode)
  if (!normCode) return
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${normCode}`)
  } catch {
    // Ignore storage errors
  }
}

export function shouldBypassRequesterAutoRedirect(searchStr?: string): boolean {
  if (typeof window === "undefined") return false
  const sp = new URLSearchParams(searchStr ?? window.location.search)
  const view = String(sp.get("view") || "").toLowerCase().trim()
  if (view === "guest" || sp.get("forceGuest") === "1" || sp.get("stay") === "1") {
    return true
  }
  const guestIdx = String(sp.get("guest") || sp.get("guestIndex") || sp.get("hospede") || "").trim()
  if (guestIdx === "2" || guestIdx === "3") {
    return true
  }
  return false
}
