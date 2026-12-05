// ══════════════════════════════════════════════════════════════════════════════
// Guest Flow Manager - Client-side Authentication & Passkeys / Google One Tap
// ══════════════════════════════════════════════════════════════════════════════

export interface UserProfile {
  id: string | number
  guestId?: number
  guestCode?: string
  email: string
  name: string
  role?: string
  avatarUrl?: string
  phone?: string
  docType?: string
  document?: string
  birthDate?: string
  gender?: string
  nationality?: string
  profession?: string
  cep?: string
  address?: string
  street?: string
  streetNumber?: string
  number?: string
  complement?: string
  neighborhood?: string
  city?: string
  state?: string
  companyData?: {
    cnpj?: string
    companyName?: string
    companyEmail?: string
    companyPhone?: string
  } | null
  vehicle?: {
    plate?: string
    brand?: string
    model?: string
    color?: string
  } | null
  googleConnected?: boolean
  passkeysCount?: number
  docPhotoUrl?: string | null
  photoUrl?: string | null
  createdAt?: string
  lastLoginAt?: string
}

export interface AuthResponse {
  success: boolean
  user?: UserProfile
  token?: string
  message?: string
  error?: string
}

const API_BASE = "/api/v2/auth"

function getAuthHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extraHeaders }
  if (typeof window !== "undefined") {
    try {
      const token = localStorage.getItem("corpflats_guest_token")
      if (token) {
        headers["Authorization"] = `Bearer ${token}`
      }
    } catch {}
  }
  return headers
}

/**
 * Persiste sessão no armazenamento local para restauração síncrona instantânea
 */
export function saveSessionLocally(user: UserProfile, token?: string): void {
  if (typeof window === "undefined" || !user) return
  try {
    if (user.email) {
      localStorage.setItem("corpflats_guest_email", user.email)
    }
    if (token) {
      localStorage.setItem("corpflats_guest_token", token)
    }
    localStorage.setItem("corpflats_guest_profile", JSON.stringify(user))
  } catch {}
}

/**
 * Limpa armazenamento local de sessão
 */
export function clearLocalSession(): void {
  if (typeof window === "undefined") return
  try {
    localStorage.removeItem("corpflats_guest_email")
    localStorage.removeItem("corpflats_guest_token")
    localStorage.removeItem("corpflats_guest_profile")
  } catch {}
}

/**
 * 1. Login com E-mail, CPF ou Telefone/WhatsApp + Senha (Emite Cookie HttpOnly Seguro)
 */
export async function loginWithEmail(identifier: string, password: string): Promise<AuthResponse> {
  try {
    const res = await fetch(`${API_BASE}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ identifier, email: identifier, password })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Falha no login.")
    if (data.user) {
      saveSessionLocally(data.user, data.token)
      cancelGoogleOneTap()
    }
    return { success: true, user: data.user, token: data.token, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message || "Erro de conexão." }
  }
}

/**
 * 2. Cadastro de Nova Conta com Deduplicação Inteligente (CPF, E-mail, Telefone)
 */
export async function registerAccount(payload: {
  name: string
  email: string
  password: string
  phone?: string
  docType?: string
  document?: string
  birthDate?: string
  gender?: string
  nationality?: string
  profession?: string
  cep?: string
  address?: string
  street?: string
  streetNumber?: string
  complement?: string
  neighborhood?: string
  city?: string
  state?: string
  vehicle?: { plate?: string; model?: string; brand?: string; color?: string } | null
  companyData?: { cnpj?: string; companyName?: string; companyEmail?: string; companyPhone?: string } | null
}): Promise<AuthResponse> {
  try {
    const res = await fetch(`${API_BASE}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload)
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Erro ao criar conta.")
    if (data.user) {
      saveSessionLocally(data.user, data.token)
      cancelGoogleOneTap()
    }
    return { success: true, user: data.user, token: data.token, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message || "Erro ao conectar." }
  }
}

/**
 * 3. Login / Cadastro via Google One Tap (JWT)
 */
export async function loginWithGoogleCredential(credential: string): Promise<AuthResponse> {
  try {
    const res = await fetch(`${API_BASE}/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ credential })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Erro ao autenticar com o Google.")
    if (data.user) {
      saveSessionLocally(data.user, data.token)
      cancelGoogleOneTap()
    }
    return { success: true, user: data.user, token: data.token, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message || "Erro no Google Sign-In." }
  }
}

/**
 * 3.1 Login Oficial via Janela Popup do Google OAuth 2.0 (Token Client)
 */
export async function loginWithGooglePopup(onSuccess: (user: UserProfile) => void): Promise<AuthResponse> {
  return new Promise(async (resolve) => {
    try {
      let clientId = (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || ""
      if (!clientId) {
        const res = await fetch(`${API_BASE}/config`).catch(() => null)
        if (res && res.ok) {
          const data = await res.json()
          clientId = data.googleClientId || ""
        }
      }

      if (!clientId) {
        clientId = "231444843725-mndgdjij2nj29nd010oniqc8vu8vgqp2.apps.googleusercontent.com"
      }

      const launchOAuthPopup = () => {
        const google = (window as any).google
        if (google?.accounts?.oauth2) {
          const client = google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: "email profile openid",
            callback: async (tokenResponse: any) => {
              if (tokenResponse?.access_token) {
                try {
                  const userInfoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
                    headers: { Authorization: `Bearer ${tokenResponse.access_token}` }
                  })
                  const userInfo = await userInfoRes.json()
                  if (userInfo?.email) {
                    const authRes = await fetch(`${API_BASE}/google`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      credentials: "include",
                      body: JSON.stringify({
                        accessToken: tokenResponse.access_token,
                        email: userInfo.email,
                        name: userInfo.name || userInfo.email.split("@")[0],
                        picture: userInfo.picture || "",
                        sub: userInfo.sub || ""
                      })
                    })
                    const authData = await authRes.json()
                    if (authData.success && authData.user) {
                      saveSessionLocally(authData.user, authData.token)
                      cancelGoogleOneTap()
                      onSuccess(authData.user)
                      resolve({ success: true, user: authData.user, token: authData.token })
                      return
                    }
                  }
                } catch (e: any) {
                  resolve({ success: false, error: e.message })
                  return
                }
              }
              resolve({ success: false, error: "Janela fechada ou sem autorização." })
            },
            error_callback: (err: any) => {
              console.warn("Google OAuth error:", err)
              resolve({ success: false, error: err?.message || "Erro no popup do Google." })
            }
          })

          client.requestAccessToken({ prompt: "select_account" })
        } else {
          resolve({ success: false, error: "Serviço de autenticação Google indisponível no momento." })
        }
      }

      if ((window as any).google?.accounts?.oauth2) {
        launchOAuthPopup()
      } else {
        loadGoogleGsiScript().then(launchOAuthPopup).catch(() => {
          resolve({ success: false, error: "Falha ao carregar autenticação Google." })
        })
      }
    } catch (err: any) {
      resolve({ success: false, error: err.message })
    }
  })
}

let googleGsiLoadPromise: Promise<void> | null = null

/**
 * Carrega o SDK do Google Identity Services (gsi/client) estritamente sob demanda
 * com fetchPriority="low" para jamais competir com o LCP da página inicial.
 */
export function loadGoogleGsiScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve()
  if ((window as any).google?.accounts) return Promise.resolve()
  if (googleGsiLoadPromise) return googleGsiLoadPromise

  googleGsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]') as HTMLScriptElement | null
    if (existing) {
      if ((window as any).google?.accounts) {
        resolve()
        return
      }
      existing.addEventListener("load", () => resolve(), { once: true })
      existing.addEventListener("error", () => {
        googleGsiLoadPromise = null
        reject(new Error("Falha ao carregar Google GSI"))
      }, { once: true })
      return
    }

    const script = document.createElement("script")
    script.src = "https://accounts.google.com/gsi/client"
    script.async = true
    script.defer = true
    ;(script as any).fetchPriority = "low"
    script.onload = () => resolve()
    script.onerror = () => {
      googleGsiLoadPromise = null
      reject(new Error("Falha ao carregar Google GSI"))
    }
    document.head.appendChild(script)
  })

  return googleGsiLoadPromise
}

let inflightSessionPromise: Promise<UserProfile | null> | null = null

/**
 * 4. Obter Sessão Ativa Atual (Consome Cookie HttpOnly / Token Assinado, com deduplicação de chamadas concorrentes)
 */
export async function getCurrentSession(): Promise<UserProfile | null> {
  if (inflightSessionPromise) {
    return inflightSessionPromise
  }

  inflightSessionPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/me`, {
        credentials: "include",
        headers: getAuthHeaders()
      })
      if (res.ok) {
        const data = await res.json()
        if (data.user) {
          saveSessionLocally(data.user)
          return data.user
        }
      } else if (res.status === 401) {
        clearLocalSession()
        return null
      }
    } catch {
      // Fallback offline apenas se a rede falhar
      try {
        const raw = localStorage.getItem("corpflats_guest_profile")
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed && (parsed.email || parsed.name)) {
            return parsed
          }
        }
      } catch {}
    }

    return null
  })().finally(() => {
    inflightSessionPromise = null
  })

  return inflightSessionPromise
}

/**
 * 5. Logout Seguro (Invalida Sessão, Limpa Armazenamento Local e Cookie)
 */
export async function logoutAccount(): Promise<boolean> {
  clearLocalSession()
  cancelGoogleOneTap()
  try {
    await fetch(`${API_BASE}/logout`, {
      method: "POST",
      credentials: "include"
    })
    return true
  } catch {
    return false
  }
}

/**
 * 6. Solicitar Link / Token de Recuperação de Senha
 */
export async function requestPasswordReset(email: string): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, identifier: email })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Erro ao solicitar recuperação.")
    return { success: true, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}

/**
 * 7. Redefinir Senha com Token
 */
export async function submitPasswordReset(token: string, newPassword: string): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Token inválido ou expirado.")
    return { success: true, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}

/**
 * 8. Alterar Senha Autenticada
 */
export async function changeAccountPassword(currentPassword: string, newPassword: string): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/change-password`, {
      method: "POST",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({ currentPassword, newPassword })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Senha atual incorreta.")
    return { success: true, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}

/**
 * 9. Atualizar Dados do Perfil
 */
export async function updateAccountProfile(payload: Partial<UserProfile> & { newEmail?: string; newPassword?: string }): Promise<AuthResponse> {
  try {
    const res = await fetch(`${API_BASE}/profile`, {
      method: "PATCH",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify(payload)
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Erro ao atualizar perfil.")
    if (data.user) {
      saveSessionLocally(data.user)
    }
    return { success: true, user: data.user, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}

/**
 * 10. Passkeys / WebAuthn: Registrar Biometria (Touch ID / Face ID / Windows Hello)
 */
export async function registerPasskeyDevice(deviceName = "Dispositivo Biométrico"): Promise<{ success: boolean; message?: string; error?: string }> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) {
    return { success: false, error: "Seu navegador ou dispositivo não possui suporte a Passkeys/Biometria." }
  }

  try {
    // 1. Obtém desafio do servidor
    const optRes = await fetch(`${API_BASE}/passkeys/register-options`, {
      credentials: "include",
      headers: getAuthHeaders()
    })
    const options = await optRes.json()
    if (!optRes.ok) throw new Error(options.error || "Falha ao gerar desafio.")

    // 2. Cria credencial no dispositivo do usuário
    const challengeBuffer = Uint8Array.from(atob(options.challenge.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))
    const userIdBuffer = new TextEncoder().encode(String(options.user.id))

    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: challengeBuffer,
        rp: { name: "CorpFlats", id: window.location.hostname },
        user: {
          id: userIdBuffer,
          name: options.user.email,
          displayName: options.user.name || options.user.email
        },
        pubKeyCredParams: [{ alg: -7, type: "public-key" }, { alg: -257, type: "public-key" }],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "preferred"
        },
        timeout: 60000
      }
    }) as any

    if (!credential) throw new Error("Registro de biometria cancelado.")

    const toBase64Url = (buf: ArrayBuffer | null | undefined): string => {
      if (!buf) return ""
      const bytes = new Uint8Array(buf)
      let bin = ""
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
      return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    }

    const spkiBuf = typeof credential.response?.getPublicKey === "function"
      ? credential.response.getPublicKey()
      : null
    const publicKeyAlgorithm = typeof credential.response?.getPublicKeyAlgorithm === "function"
      ? credential.response.getPublicKeyAlgorithm()
      : -7
    if (!spkiBuf) {
      throw new Error("Seu navegador não expôs a chave pública WebAuthn (SPKI). Atualize o navegador para cadastrar Passkey com segurança.")
    }

    // 3. Envia para o servidor verificar e salvar chave pública criptográfica
    const verifyRes = await fetch(`${API_BASE}/passkeys/register-verify`, {
      method: "POST",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({
        credentialId: credential.id,
        deviceName,
        rawId: credential.id,
        challenge: options.challenge,
        publicKeySpki: toBase64Url(spkiBuf),
        publicKeyAlgorithm,
        clientDataJSON: toBase64Url(credential.response?.clientDataJSON),
        attestationObject: toBase64Url(credential.response?.attestationObject)
      })
    })
    const verifyData = await verifyRes.json()
    if (!verifyRes.ok) throw new Error(verifyData.error || "Erro ao salvar Passkey.")

    return { success: true, message: "Passkey biométrica registrada com sucesso!" }
  } catch (err: any) {
    return { success: false, error: err.message || "Erro no registro biométrico." }
  }
}

/**
 * 11. Passkeys / WebAuthn: Login com Biometria
 */
export async function loginWithPasskey(email?: string): Promise<AuthResponse> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) {
    return { success: false, error: "Dispositivo sem suporte a Passkeys." }
  }

  try {
    const optRes = await fetch(`${API_BASE}/passkeys/auth-options?email=${encodeURIComponent(email || "")}`)
    const options = await optRes.json()
    if (!optRes.ok) throw new Error(options.error || "Nenhuma Passkey encontrada para este e-mail.")

    const challengeBuffer = Uint8Array.from(atob(options.challenge.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: challengeBuffer,
        rpId: window.location.hostname,
        userVerification: "preferred",
        timeout: 60000
      }
    }) as any

    if (!assertion) throw new Error("Autenticação biométrica cancelada.")

    const toBase64Url = (buf: ArrayBuffer | null | undefined): string => {
      if (!buf) return ""
      const bytes = new Uint8Array(buf)
      let bin = ""
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
      return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    }

    const verifyRes = await fetch(`${API_BASE}/passkeys/auth-verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        credentialId: assertion.id,
        email: email || options.email,
        challenge: options.challenge,
        clientDataJSON: toBase64Url(assertion.response?.clientDataJSON),
        authenticatorData: toBase64Url(assertion.response?.authenticatorData),
        signature: toBase64Url(assertion.response?.signature)
      })
    })

    const data = await verifyRes.json()
    if (!verifyRes.ok) throw new Error(data.error || "Falha na verificação biométrica.")
    if (data.user) {
      saveSessionLocally(data.user, data.token)
      cancelGoogleOneTap()
    }
    return { success: true, user: data.user, token: data.token, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message || "Erro ao entrar com Passkey." }
  }
}

/**
 * 12.0 Cancela e remove qualquer prompt flutuante do Google One Tap
 */
export function cancelGoogleOneTap(): void {
  if (typeof window === "undefined") return
  try {
    const google = (window as any).google
    if (google?.accounts?.id?.cancel) {
      google.accounts.id.cancel()
    }
    const container = document.getElementById("credential_picker_container")
    if (container) container.remove()
    const iframe = document.getElementById("credential_picker_iframe")
    if (iframe) iframe.remove()
    const iframes = document.querySelectorAll("iframe[src*='accounts.google.com/gsi']")
    iframes.forEach(el => el.remove())
  } catch {}
}

/**
 * 12.0 Limpeza de Cooldown do Google One Tap
 */
export function clearGoogleCooldown(): void {
  if (typeof window === "undefined") return
  try {
    const host = window.location.hostname
    const parts = host.split(".")
    const domains = [
      "",
      host,
      "." + host,
      parts.slice(-2).join("."),
      "." + parts.slice(-2).join("."),
      "corpflats.com.br", "onrender.com",
      ".corpflats.com.br", ".onrender.com"
    ]
    const paths = ["/", "/reservar", ""]
    domains.forEach(d => {
      paths.forEach(p => {
        let cookieStr = "g_state=;expires=Thu, 01 Jan 1970 00:00:01 GMT;Max-Age=0;SameSite=Lax;"
        if (p) cookieStr += `path=${p};`
        if (d) cookieStr += `domain=${d};`
        document.cookie = cookieStr
      })
    })
  } catch {}
}

/**
 * 12. Inicializador do Google One Tap e Botão Google Sign-In
 */
export async function initGoogleOneTap(
  onSuccess: (user: UserProfile) => void,
  buttonContainerId?: string
): Promise<void> {
  if (typeof window === "undefined") return

  // Se já existe sessão local ou perfil salvo, NUNCA exibe o prompt do One Tap
  try {
    const savedEmail = localStorage.getItem("corpflats_guest_email")
    const savedProfile = localStorage.getItem("corpflats_guest_profile")
    if (savedEmail || savedProfile) {
      cancelGoogleOneTap()
      return
    }
  } catch {}

  try {
    // Busca client ID configurado pelo administrador ou no env
    let clientId = (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || ""
    if (!clientId) {
      const res = await fetch(`${API_BASE}/config`).catch(() => null)
      if (res && res.ok) {
        const data = await res.json()
        clientId = data.googleClientId || ""
      }
    }

    if (!clientId) {
      clientId = "231444843725-mndgdjij2nj29nd010oniqc8vu8vgqp2.apps.googleusercontent.com"
    }

    const setupGoogle = () => {
      try {
        const google = (window as any).google
        if (!google?.accounts?.id) return

        // Confere novamente se o usuário não logou entrementes
        const currentEmail = localStorage.getItem("corpflats_guest_email")
        if (currentEmail) {
          cancelGoogleOneTap()
          return
        }

        google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response: any) => {
            if (response?.credential) {
              const auth = await loginWithGoogleCredential(response.credential)
              if (auth.success && auth.user) {
                saveSessionLocally(auth.user)
                cancelGoogleOneTap()
                onSuccess(auth.user)
              }
            }
          },
          auto_select: false,
          cancel_on_tap_outside: false,
          itp_support: true,
          use_fedcm_for_prompt: true
        })

        // Renderiza o botão oficial caso um elemento container tenha sido fornecido
        if (buttonContainerId) {
          const btnEl = document.getElementById(buttonContainerId)
          if (btnEl) {
            google.accounts.id.renderButton(btnEl, {
              type: "standard",
              shape: "rectangular",
              theme: "outline",
              text: "continue_with",
              size: "large",
              logo_alignment: "left",
              width: 300
            })
          }
        }

        // Se NÃO há usuário logado e NÃO é renderização isolada de botão, solicita o prompt
        const activeEmail = localStorage.getItem("corpflats_guest_email")
        if (!activeEmail && !buttonContainerId) {
          google.accounts.id.prompt((notification: any) => {
            if (notification.isNotDisplayed()) {
              console.log("[Google One Tap] Não exibido:", notification.getNotDisplayedReason?.())
            } else if (notification.isSkippedMoment()) {
              console.log("[Google One Tap] Momento pulado:", notification.getSkippedReason?.())
            } else if (notification.isDismissedMoment()) {
              console.log("[Google One Tap] Usuário fechou:", notification.getDismissedReason?.())
            } else {
              console.log("[Google One Tap] Prompt exibido com sucesso!")
            }
          })
        }
      } catch (err) {
        console.warn("Google One Tap:", err)
      }
    }

    if ((window as any).google?.accounts?.id) {
      setupGoogle()
    } else {
      loadGoogleGsiScript().then(setupGoogle).catch(() => {})
    }
  } catch {}
}

/**
 * 12.1 Renderiza o Botão Oficial do Google Sign-In
 */
export async function renderGoogleButton(
  containerId: string,
  onSuccess: (user: UserProfile) => void
): Promise<void> {
  return initGoogleOneTap(onSuccess, containerId)
}

/**
 * 13. Exportação de Dados em Conformidade com a LGPD
 */
export async function exportUserData(): Promise<void> {
  try {
    const res = await fetch(`${API_BASE}/export-data`, { credentials: "include" })
    if (!res.ok) throw new Error("Falha ao exportar dados.")
    const blob = await res.blob()
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `dados-cadastrais-corpflats-${Date.now()}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    window.URL.revokeObjectURL(url)
  } catch (err: any) {
    alert(err.message || "Erro ao exportar dados.")
  }
}

/**
 * 14. Exclusão Definitiva de Conta (LGPD)
 */
export async function deleteUserAccount(): Promise<{ success: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/account`, {
      method: "DELETE",
      credentials: "include"
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Erro ao excluir conta.")
    return { success: true, message: data.message }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}
