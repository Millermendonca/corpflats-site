import React, { memo, useState, useEffect, useRef, useMemo } from "react"
import { useLocation } from "wouter"
import { FrozenSlot, useStableCallback } from "@/lib/render-freeze"
import {
  useBackLayer,
  useBackTabState,
  recordBackSelectionStep,
  clearBackStepsBySource
} from "@/lib/back-navigation"
import { Shell } from "@/components/layout"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"

const MemoComposerReservationSelect = memo(function MemoComposerReservationSelect({
  value,
  onValueChange,
  reservations,
}: {
  value: string
  onValueChange: (val: string) => void
  reservations: any[]
}) {
  const items = useMemo(
    () =>
      reservations.map((r: any) => (
        <SelectItem key={r.id} value={String(r.id)}>
          Flat {r.flatNumber} - {r.guestName} (#{r.code})
        </SelectItem>
      )),
    [reservations]
  )
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger className="h-7 text-[11px] rounded-lg w-full sm:w-[250px] bg-background">
        <SelectValue placeholder="Vincular Reserva / Flat (Opcional)" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">Sem reserva vinculada (E-mail livre)</SelectItem>
        {items}
      </SelectContent>
    </Select>
  )
})
import {
  Mail,
  Send,
  Clock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Settings,
  Play,
  Pause,
  Search,
  Eye,
  Building2,
  Calendar,
  User,
  Check,
  Trash2,
  Workflow,
  Inbox,
  Star,
  FileEdit,
  SendHorizontal,
  Archive,
  ShieldAlert,
  Plus,
  Tag,
  FolderPlus,
  Paperclip,
  Reply,
  ReplyAll,
  Forward,
  Printer,
  MoreHorizontal,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ChevronUp,
  ArrowLeft,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Minimize2,
  Maximize2,
  X,
  Sparkles,
  FileText,
  Download,
  Car,
  KeyRound,
  MailCheck,
  MailOpen,
  FolderInput,
  FolderOpen,
  RotateCcw,
  Bold,
  Italic,
  Underline,
  List,
  Link2,
  CheckSquare,
  Square,
  ExternalLink
} from "lucide-react"

// Utilitário de cor determinística para avatares
function getAvatarColor(nameOrEmail: string = "") {
  const palette = [
    "bg-blue-600 text-white",
    "bg-emerald-600 text-white",
    "bg-violet-600 text-white",
    "bg-amber-600 text-white",
    "bg-rose-600 text-white",
    "bg-cyan-600 text-white",
    "bg-indigo-600 text-white",
    "bg-teal-600 text-white"
  ]
  let hash = 0
  for (let i = 0; i < nameOrEmail.length; i++) {
    hash = nameOrEmail.charCodeAt(i) + ((hash << 5) - hash)
  }
  return palette[Math.abs(hash) % palette.length]
}

function getInitials(nameOrEmail: string = "") {
  const clean = String(nameOrEmail || "")
    .replace(/<[^>]+>/g, "")
    .replace(/["']/g, "")
    .trim()
  if (!clean) return "CF"
  const parts = clean.split(/[\s._@-]+/).filter(Boolean)
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase()
  }
  return clean.slice(0, 2).toUpperCase()
}

function formatSmartDate(dateStr?: string) {
  if (!dateStr) return ""
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return ""
    const tz = "America/Sao_Paulo"
    const now = new Date()
    const dDayStr = d.toLocaleDateString("pt-BR", { timeZone: tz })
    const nowDayStr = now.toLocaleDateString("pt-BR", { timeZone: tz })
    const timePart = d.toLocaleTimeString("pt-BR", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit"
    })

    if (dDayStr === nowDayStr) {
      return timePart
    }

    const yesterday = new Date(now.getTime() - 24 * 3600 * 1000)
    const yestDayStr = yesterday.toLocaleDateString("pt-BR", { timeZone: tz })
    if (dDayStr === yestDayStr) {
      return `Ontem, ${timePart}`
    }

    const datePart = d
      .toLocaleDateString("pt-BR", { timeZone: tz, day: "2-digit", month: "short" })
      .replace(".", "")
    return `${datePart}, ${timePart}`
  } catch {
    return ""
  }
}

function formatBytes(bytes?: number) {
  if (!bytes || bytes <= 0) return "PDF"
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

function scopeCssRuleBlock(cssText: string): string {
  return cssText.replace(/([^{}@]+)\{([^{}]*)\}/g, (_match, rawSelectors, declarations) => {
    const trimmedSelectors = String(rawSelectors).trim()
    if (!trimmedSelectors || /^(?:from|to|\d+%)$/i.test(trimmedSelectors)) {
      return `${rawSelectors}{${declarations}}`
    }
    const scopedSelectors = trimmedSelectors
      .split(",")
      .map(sel => {
        const s = sel.trim()
        if (!s) return ""
        if (s.includes(".cf-email-viewer-scope")) return s
        if (/^(?:html|body|:root)$/i.test(s)) return ".cf-email-viewer-scope"
        const cleaned = s.replace(/^(?:html|body)\s+/i, "")
        return `.cf-email-viewer-scope ${cleaned}`
      })
      .filter(Boolean)
      .join(", ")
    return `${scopedSelectors} {${declarations}}`
  })
}

function scopeEmailCss(cssContent: string): string {
  const withoutComments = String(cssContent || "").replace(/\/\*[\s\S]*?\*\//g, "")
  const mediaPlaceholders: string[] = []
  const withPlaceholders = withoutComments.replace(
    /(@media[^{]+)\{([\s\S]*?\})\s*\}/gi,
    (_m, mediaHeader, innerRules) => {
      const idx = mediaPlaceholders.length
      mediaPlaceholders.push(`${mediaHeader}{${scopeCssRuleBlock(innerRules)}}`)
      return `__CF_MEDIA_${idx}__`
    }
  )
  const scopedBase = scopeCssRuleBlock(withPlaceholders)
  return scopedBase.replace(/__CF_MEDIA_(\d+)__/g, (_m, idx) => mediaPlaceholders[Number(idx)] || "")
}

const BLOCKED_EMAIL_TAGS = new Set([
  "script", "iframe", "frame", "frameset", "object", "embed", "applet",
  "form", "input", "button", "textarea", "select", "option", "base",
  "meta", "link", "svg", "math", "noscript", "template", "audio", "video", "source"
])

const SAFE_URL_PROTOCOLS = /^(https?:|mailto:|tel:|cid:|#|\/)/i

function sanitizeCssTextSafe(css: string): string {
  return String(css || "")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/javascript\s*:/gi, "")
    .replace(/vbscript\s*:/gi, "")
    .replace(/@import[^;]+;?/gi, "")
    .replace(/behavior\s*:[^;]+;?/gi, "")
    .replace(/-moz-binding\s*:[^;]+;?/gi, "")
}

// #INS-016: Sanitização estrita de DOM (anti-Stored XSS) para qualquer HTML de e-mail
function sanitizeEmailHtmlStrict(rawHtml: string): string {
  const input = String(rawHtml || "")
  if (typeof window === "undefined" || typeof DOMParser === "undefined") {
    return input
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<(?:iframe|object|embed|form|base|meta|link|svg|math)[\s\S]*?(?:<\/(?:iframe|object|embed|form|svg|math)>|>)/gi, "")
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/(?:javascript|vbscript)\s*:/gi, "blocked:")
  }
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(input, "text/html")

    const walk = (node: Node) => {
      const children = Array.from(node.childNodes)
      for (const child of children) {
        if (child.nodeType === Node.COMMENT_NODE) {
          child.parentNode?.removeChild(child)
          continue
        }
        if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child as HTMLElement
          const tag = el.tagName.toLowerCase()
          if (BLOCKED_EMAIL_TAGS.has(tag)) {
            el.parentNode?.removeChild(el)
            continue
          }
          if (tag === "style") {
            el.textContent = scopeEmailCss(sanitizeCssTextSafe(el.textContent || ""))
            continue
          }
          const attrs = Array.from(el.attributes)
          for (const attr of attrs) {
            const name = attr.name.toLowerCase()
            const val = String(attr.value || "").trim()
            if (name.startsWith("on") || name === "srcdoc" || name === "formaction" || name === "xlink:href") {
              el.removeAttribute(attr.name)
              continue
            }
            if (name === "style") {
              el.setAttribute("style", sanitizeCssTextSafe(val))
              continue
            }
            if (name === "href" || name === "src" || name === "action" || name === "poster") {
              const normalized = val.replace(/[\u0000-\u0020]+/g, "")
              const isSafeDataImg = name === "src" && /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(normalized)
              if (!isSafeDataImg && !SAFE_URL_PROTOCOLS.test(normalized)) {
                el.removeAttribute(attr.name)
                continue
              }
            }
          }
          if (tag === "a" && el.getAttribute("href")) {
            el.setAttribute("target", "_blank")
            el.setAttribute("rel", "noopener noreferrer nofollow")
          }
          walk(el)
        }
      }
    }

    walk(doc.body)
    return doc.body.innerHTML
  } catch {
    return input
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\n/g, "<br/>")
  }
}

// Sanitiza e isola o HTML do e-mail para não vazar CSS global nem permitir Stored XSS na SPA
function formatEmailHtmlForViewer(rawHtml?: string, fallbackText?: string): string {
  if (!rawHtml || !rawHtml.trim()) {
    const safeText = String(fallbackText || "Sem conteúdo de texto.")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\n/g, "<br/>")
    return `<div class="cf-email-viewer-scope" style="font-size:13.5px;line-height:1.6;color:#1F2937;word-break:break-word;">${safeText}</div>`
  }

  let html = String(rawHtml)
  html = html.replace(/<!DOCTYPE[^>]*>/gi, "")
  html = html.replace(/<\/?(?:html|head|meta|title|body)[^>]*>/gi, "")
  html = sanitizeEmailHtmlStrict(html)
  html = html.replace(/padding:\s*32px\s+16px\s*;?/gi, "padding: 8px 4px;")
  html = html.replace(/padding:\s*36px\s+40px\s*;?/gi, "padding: 16px 14px;")
  const responsiveReset = `<style>
    .cf-email-viewer-scope { width: 100%; max-width: 100%; overflow-x: auto; word-break: break-word; box-sizing: border-box; }
    .cf-email-viewer-scope * { box-sizing: border-box; }
    .cf-email-viewer-scope img { max-width: 100% !important; height: auto !important; }
    .cf-email-viewer-scope table { max-width: 100% !important; }
    @media (max-width: 640px) {
      .cf-email-viewer-scope table[width], .cf-email-viewer-scope td[width] { width: 100% !important; min-width: 0 !important; }
      .cf-email-viewer-scope .container, .cf-email-viewer-scope .wrapper { width: 100% !important; max-width: 100% !important; padding-left: 4px !important; padding-right: 4px !important; }
    }
  </style>`
  return `<div class="cf-email-viewer-scope">${responsiveReset}${html}</div>`
}

function buildSandboxedEmailSrcDoc(rawHtml?: string, fallbackText?: string): string {
  const safeBody = formatEmailHtmlForViewer(rawHtml, fallbackText)
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline'; font-src https: data:;"><style>html,body{margin:0;padding:8px;background:#F8FAFC;color:#1F2937;font-family:Inter,system-ui,-apple-system,sans-serif;font-size:13.5px;line-height:1.6;word-break:break-word;}img{max-width:100%;height:auto;}a{color:#0F3D4C;}</style></head><body>${safeBody}</body></html>`
}

// ══════════════════════════════════════════════════════════════════════════════
// MOTOR DE CACHE PERSISTENTE + MEMÓRIA & DELTA INCREMENTAL (STALE-WHILE-REVALIDATE)
// Mantém e-mails, pastas, contadores e detalhes salvos em RAM + Web Storage,
// evitando que a lista suma ao trocar de tela/pasta e aplicando apenas adições/remoções.
// ══════════════════════════════════════════════════════════════════════════════
const WEBMAIL_CACHE_STORAGE_KEY = "cf_webmail_cache_v2"
const WEBMAIL_DETAILS_STORAGE_KEY = "cf_webmail_details_v2"

const DEFAULT_WEBMAIL_STATUS = {
  oauthConfigured: false,
  oauthConnected: false,
  primaryEmailAddress: "reservas@corpflats.com.br",
  dc: "com",
  smtpConfigured: false,
  smtpHost: "smtp.zoho.com",
  smtpPort: 465,
  smtpUser: "",
  fromName: "CorpFlats",
  fromEmail: "reservas@corpflats.com.br",
  engineEnabled: true,
  receptionEmail: "soho@promenade.com.br",
  garageEmail: "promenadesoho@pfbestacionamentos.com.br"
}

interface CachedViewEntry {
  ids: string[]
  updatedAt: number
  remoteSyncedAt: number
}

interface CachedDetailEntry {
  message: any
  threadMessages: any[]
  updatedAt: number
}

const webmailClientStore = {
  hydrated: false,
  hasAnyCachedData: false,
  webmailStatus: { ...DEFAULT_WEBMAIL_STATUS } as any,
  systemFolders: [] as any[],
  customFolders: [] as any[],
  labels: [] as any[],
  activeReservations: [] as any[],
  selectedFolder: "inbox",
  selectedLabelId: "",
  quickFilter: "all",
  activeMessageId: null as string | null,
  messagesById: new Map<string, any>(),
  views: new Map<string, CachedViewEntry>(),
  detailsById: new Map<string, CachedDetailEntry>(),
  prefetchedIds: new Set<string>()
}

function buildWebmailViewKey(folder: string, labelId: string, quickFilter: string, search: string): string {
  return `${folder || "inbox"}::${labelId || ""}::${quickFilter || "all"}::${String(search || "").trim().toLowerCase()}`
}

function stripHeavyFieldsForClientStorage(m: any) {
  if (!m || typeof m !== "object") return m
  const isDraft = m.folder === "drafts" || m.status === "draft"
  if (isDraft) return m
  const { bodyHtml, bodyText, ...rest } = m
  return rest
}

function hydrateWebmailClientStoreOnce() {
  if (webmailClientStore.hydrated) return
  webmailClientStore.hydrated = true

  try {
    const raw = localStorage.getItem(WEBMAIL_CACHE_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === "object") {
        if (parsed.webmailStatus) {
          webmailClientStore.webmailStatus = { ...DEFAULT_WEBMAIL_STATUS, ...parsed.webmailStatus }
        }
        if (Array.isArray(parsed.systemFolders)) webmailClientStore.systemFolders = parsed.systemFolders
        if (Array.isArray(parsed.customFolders)) webmailClientStore.customFolders = parsed.customFolders
        if (Array.isArray(parsed.labels)) webmailClientStore.labels = parsed.labels
        if (Array.isArray(parsed.activeReservations)) webmailClientStore.activeReservations = parsed.activeReservations
        if (typeof parsed.selectedFolder === "string" && parsed.selectedFolder) {
          webmailClientStore.selectedFolder = parsed.selectedFolder
        }
        if (typeof parsed.selectedLabelId === "string") {
          webmailClientStore.selectedLabelId = parsed.selectedLabelId
        }
        if (typeof parsed.quickFilter === "string" && parsed.quickFilter) {
          webmailClientStore.quickFilter = parsed.quickFilter
        }
        if (typeof parsed.activeMessageId === "string") {
          webmailClientStore.activeMessageId = parsed.activeMessageId
        }
        if (Array.isArray(parsed.messages)) {
          for (const m of parsed.messages) {
            if (m && m.id) webmailClientStore.messagesById.set(m.id, m)
          }
        }
        if (parsed.views && typeof parsed.views === "object") {
          for (const [k, v] of Object.entries(parsed.views)) {
            const entry = v as any
            if (entry && Array.isArray(entry.ids)) {
              webmailClientStore.views.set(k, {
                ids: entry.ids,
                updatedAt: Number(entry.updatedAt) || 0,
                remoteSyncedAt: 0 // Ao recarregar a página, permite sync incremental em background
              })
            }
          }
        }
        if (webmailClientStore.messagesById.size > 0 || webmailClientStore.systemFolders.length > 0) {
          webmailClientStore.hasAnyCachedData = true
        }
      }
    }
  } catch {
    // Ignora falha de leitura de storage privado/corrompido
  }

  try {
    const rawDetails = sessionStorage.getItem(WEBMAIL_DETAILS_STORAGE_KEY)
    if (rawDetails) {
      const parsedDetails = JSON.parse(rawDetails)
      if (Array.isArray(parsedDetails)) {
        for (const [id, entry] of parsedDetails) {
          if (id && entry?.message) {
            webmailClientStore.detailsById.set(id, entry)
            webmailClientStore.prefetchedIds.add(id)
          }
        }
      }
    }
  } catch {}
}

let persistCacheTimer: ReturnType<typeof setTimeout> | null = null

function schedulePersistWebmailClientStore() {
  if (persistCacheTimer) clearTimeout(persistCacheTimer)
  persistCacheTimer = setTimeout(() => {
    persistCacheTimer = null
    try {
      const allMsgs = Array.from(webmailClientStore.messagesById.values())
        .sort((a, b) => new Date(b?.created_at || 0).getTime() - new Date(a?.created_at || 0).getTime())
        .slice(0, 400)
        .map(stripHeavyFieldsForClientStorage)

      const allowedIds = new Set(allMsgs.map(m => m.id))
      const serializedViews: Record<string, CachedViewEntry> = {}
      const viewEntries = Array.from(webmailClientStore.views.entries())
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .slice(0, 25)

      for (const [k, v] of viewEntries) {
        serializedViews[k] = {
          ids: v.ids.filter(id => allowedIds.has(id)),
          updatedAt: v.updatedAt,
          remoteSyncedAt: v.remoteSyncedAt
        }
      }

      const payload = {
        webmailStatus: webmailClientStore.webmailStatus,
        systemFolders: webmailClientStore.systemFolders,
        customFolders: webmailClientStore.customFolders,
        labels: webmailClientStore.labels,
        activeReservations: webmailClientStore.activeReservations,
        selectedFolder: webmailClientStore.selectedFolder,
        selectedLabelId: webmailClientStore.selectedLabelId,
        quickFilter: webmailClientStore.quickFilter,
        activeMessageId: webmailClientStore.activeMessageId,
        messages: allMsgs,
        views: serializedViews
      }
      localStorage.setItem(WEBMAIL_CACHE_STORAGE_KEY, JSON.stringify(payload))
    } catch {}

    try {
      const detailEntries = Array.from(webmailClientStore.detailsById.entries())
        .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
        .slice(0, 18)
        .filter(([, entry]) => {
          const htmlLen = String(entry?.message?.bodyHtml || "").length
          return htmlLen < 160000
        })
      sessionStorage.setItem(WEBMAIL_DETAILS_STORAGE_KEY, JSON.stringify(detailEntries))
    } catch {}
  }, 450)
}

function filterCachedMessagesLocally(
  all: any[],
  folder: string,
  labelId: string,
  quickFilter: string,
  search: string
): any[] {
  const cleanSearch = String(search || "").trim().toLowerCase()
  const todayBrStr = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })

  const filtered = all.filter(m => {
    if (!m) return false
    if (labelId) {
      if (m.direction !== "inbound" || m.folder === "trash" || m.folder === "spam") return false
      if (!Array.isArray(m.labels) || !m.labels.includes(labelId)) return false
    } else {
      if (folder === "starred") {
        if (!m.isStarred || m.folder === "trash") return false
      } else if (folder === "archive") {
        if (m.folder === "trash" || m.folder === "spam" || m.folder === "drafts") return false
      } else {
        if (m.folder !== folder) return false
      }
    }

    if (quickFilter === "unread" && m.isRead) return false
    if (quickFilter === "starred" && !m.isStarred) return false
    if (quickFilter === "hasAttachment" && !m.hasAttachments && !(m.matchedReservation?.attachmentsAvailableCount > 0)) {
      return false
    }
    if (quickFilter === "hasReservation" && !m.matchedReservation) return false
    if (quickFilter === "failed" && m.status !== "failed") return false

    if (quickFilter === "today") {
      const refIso = folder === "queue" && !labelId ? m.scheduledFor || m.created_at : m.created_at
      const msgBrStr = new Date(refIso || 0).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
      if (msgBrStr !== todayBrStr) return false
    }

    const toStr = Array.isArray(m.to) ? m.to.join(" ") : String(m.to || "")
    const ccStr = Array.isArray(m.cc) ? m.cc.join(" ") : String(m.cc || "")
    const recLow = `${m.recipient || ""} ${toStr} ${ccStr}`.toLowerCase()
    const subjLow = String(m.subject || "").toLowerCase()
    const tplLow = String(m.templateKey || "").toLowerCase()

    if (quickFilter === "sent_guests") {
      if (recLow.includes("promenade.com.br") || recLow.includes("pfbestacionamentos")) return false
      if (!m.matchedReservation && (subjLow.includes("portaria") || subjLow.includes("garagem"))) return false
    }
    if (quickFilter === "sent_portaria") {
      if (!recLow.includes("promenade.com.br") && !subjLow.includes("portaria") && !subjLow.includes("liberação de acesso")) {
        return false
      }
    }
    if (quickFilter === "sent_garage") {
      if (!recLow.includes("pfbestacionamentos") && !subjLow.includes("garagem") && !subjLow.includes("vaga de estacionamento")) {
        return false
      }
    }
    if (quickFilter === "queue_24h") {
      const schedMs = new Date(m.scheduledFor || m.created_at || 0).getTime()
      if (schedMs > Date.now() + 24 * 3600 * 1000) return false
    }
    if (quickFilter === "queue_checkin") {
      const isCheckin =
        tplLow.includes("checkin") ||
        tplLow.includes("arrival") ||
        subjLow.includes("check-in") ||
        subjLow.includes("instruções de chegada") ||
        subjLow.includes("liberação") ||
        subjLow.includes("garagem")
      if (!isCheckin) return false
    }
    if (quickFilter === "queue_welcome") {
      const isWelcome =
        tplLow.includes("welcome") ||
        subjLow.includes("bem-vindo") ||
        subjLow.includes("boas-vindas") ||
        subjLow.includes("confirmação")
      if (!isWelcome) return false
    }
    if (quickFilter === "queue_checkout") {
      const isCheckout =
        tplLow.includes("checkout") || subjLow.includes("check-out") || subjLow.includes("agradecimento")
      if (!isCheckout) return false
    }

    if (cleanSearch) {
      const haystack = [
        m.subject,
        m.fromName,
        m.fromEmail,
        m.recipient,
        m.cc,
        m.snippet,
        m.reservation_id,
        m.reservationCode,
        m.matchedReservation?.code,
        m.matchedReservation?.guestName,
        m.matchedReservation?.flatNumber ? `flat ${m.matchedReservation.flatNumber}` : ""
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      if (!haystack.includes(cleanSearch)) return false
    }

    return true
  })

  if (folder === "queue" && !labelId) {
    filtered.sort(
      (a, b) => new Date(a.scheduledFor || a.created_at || 0).getTime() - new Date(b.scheduledFor || b.created_at || 0).getTime()
    )
  } else {
    filtered.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
  }

  return filtered
}

function getInstantMessagesForView(
  folder: string,
  labelId: string,
  quickFilter: string,
  search: string
): any[] {
  hydrateWebmailClientStoreOnce()
  const vKey = buildWebmailViewKey(folder, labelId, quickFilter, search)
  const cachedView = webmailClientStore.views.get(vKey)
  if (cachedView) {
    return cachedView.ids.map(id => webmailClientStore.messagesById.get(id)).filter(Boolean)
  }
  if (webmailClientStore.messagesById.size > 0) {
    return filterCachedMessagesLocally(
      Array.from(webmailClientStore.messagesById.values()),
      folder,
      labelId,
      quickFilter,
      search
    )
  }
  return []
}

function buildOptimisticDetailFromSummary(summary: any) {
  if (!summary) return null
  const fallbackSafe = String(summary.bodyText || summary.snippet || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br/>")
  const optimisticMsg = {
    ...summary,
    bodyHtml: summary.bodyHtml || (fallbackSafe ? `<p>${fallbackSafe}</p>` : ""),
    attachments: Array.isArray(summary.attachments) ? summary.attachments : [],
    _optimisticPreview: !summary.bodyHtml
  }
  return {
    message: optimisticMsg,
    threadMessages: [optimisticMsg]
  }
}

export default function EmailHub() {
  hydrateWebmailClientStoreOnce()
  const [, setLocation] = useLocation()
  const { toast } = useToast()

  // ── Estado Responsivo Web & Mobile ────────────────────────────────────────
  const [mobileView, setMobileView] = useState<"list" | "detail">("list")
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false)
  const [readingMaximized, setReadingMaximized] = useState<boolean>(false)
  const [isFullscreenApp, setIsFullscreenApp] = useState<boolean>(false)
  const [shellSidebarPinned, setShellSidebarPinned] = useState<boolean>(() => {
    try {
      return localStorage.getItem("gfm_sidebar_pinned") === "true"
    } catch {
      return false
    }
  })

  useEffect(() => {
    const checkPin = () => {
      try {
        setShellSidebarPinned(localStorage.getItem("gfm_sidebar_pinned") === "true")
      } catch {}
    }
    const handleCustomPin = (e: Event) => {
      const custom = e as CustomEvent<{ isPinned?: boolean }>
      if (typeof custom.detail?.isPinned === "boolean") {
        setShellSidebarPinned(custom.detail.isPinned)
      } else {
        checkPin()
      }
    }
    window.addEventListener("storage", checkPin)
    window.addEventListener("gfm-sidebar-pin-changed", handleCustomPin)
    return () => {
      window.removeEventListener("storage", checkPin)
      window.removeEventListener("gfm-sidebar-pin-changed", handleCustomPin)
    }
  }, [])

  // ── Estado Global do Motor & Status Zoho (Hidratado Instantaneamente do Cache) ──
  const [webmailStatus, setWebmailStatus] = useState<any>(() => webmailClientStore.webmailStatus)
  const [togglingEngine, setTogglingEngine] = useState(false)

  // ── Navegação 3-Pane (Pastas, Etiquetas, Filtros e Busca) ────────────────
  const [systemFolders, setSystemFolders] = useState<any[]>(() => webmailClientStore.systemFolders)
  const [customFolders, setCustomFolders] = useState<any[]>(() => webmailClientStore.customFolders)
  const [labels, setLabels] = useState<any[]>(() => webmailClientStore.labels)
  const [activeReservations, setActiveReservations] = useState<any[]>(() => webmailClientStore.activeReservations)

  const [selectedFolder, setSelectedFolder] = useState<string>(() => webmailClientStore.selectedFolder || "inbox")
  const [selectedLabelId, setSelectedLabelId] = useState<string>(() => webmailClientStore.selectedLabelId || "")
  const [quickFilter, setQuickFilter] = useState<string>(() => webmailClientStore.quickFilter || "all")
  const [searchQuery, setSearchQuery] = useState<string>("")

  // ── Lista de Mensagens (Coluna 2) & Seleção em Lote (0ms a partir do Cache) ──
  const [messages, setMessages] = useState<any[]>(() =>
    getInstantMessagesForView(
      webmailClientStore.selectedFolder || "inbox",
      webmailClientStore.selectedLabelId || "",
      webmailClientStore.quickFilter || "all",
      ""
    )
  )
  const [loadingMessages, setLoadingMessages] = useState<boolean>(false)
  const [syncingRemote, setSyncingRemote] = useState<boolean>(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])

  // ── Mensagem Aberta & Thread (Coluna 3 - Restaurada Instantaneamente) ────
  const initialActiveId = useMemo(() => {
    const initMsgs = getInstantMessagesForView(
      webmailClientStore.selectedFolder || "inbox",
      webmailClientStore.selectedLabelId || "",
      webmailClientStore.quickFilter || "all",
      ""
    )
    const savedId = webmailClientStore.activeMessageId
    if (savedId && initMsgs.some(m => m.id === savedId)) return savedId
    return initMsgs[0]?.id || null
  }, [])

  const initialDetailBundle = useMemo(() => {
    if (!initialActiveId) return null
    const cached = webmailClientStore.detailsById.get(initialActiveId)
    if (cached) return cached
    const summary = webmailClientStore.messagesById.get(initialActiveId)
    return buildOptimisticDetailFromSummary(summary)
  }, [initialActiveId])

  const [activeMessageId, setActiveMessageId] = useState<string | null>(initialActiveId)
  const [messageDetail, setMessageDetail] = useState<any | null>(() => initialDetailBundle?.message || null)
  const [threadMessages, setThreadMessages] = useState<any[]>(() => initialDetailBundle?.threadMessages || [])
  const [expandedThreadIds, setExpandedThreadIds] = useState<string[]>(() => {
    if (!initialDetailBundle?.threadMessages?.length) return []
    const newestId = initialDetailBundle.threadMessages[0]?.id
    return Array.from(new Set([newestId, initialActiveId].filter(Boolean))) as string[]
  })
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false)

  // Quick Reply no rodapé do painel de leitura
  const [quickReplyOpen, setQuickReplyOpen] = useState<boolean>(false)
  const [quickReplyText, setQuickReplyText] = useState<string>("")
  const [sendingQuickReply, setSendingQuickReply] = useState<boolean>(false)

  // Ações de Fila e Retry
  const [dispatchingQueueId, setDispatchingQueueId] = useState<string | null>(null)
  const [resendingCommId, setResendingCommId] = useState<string | null>(null)

  // ── Janela Flutuante de Composição (Docked Compose - Estilo Gmail) ───────
  const [composeOpen, setComposeOpen] = useState<boolean>(false)
  const [composeMinimized, setComposeMinimized] = useState<boolean>(false)
  const [composeMaximized, setComposeMaximized] = useState<boolean>(false)
  const [composePreviewMode, setComposePreviewMode] = useState<boolean>(false)

  const [draftId, setDraftId] = useState<string | null>(null)
  const [composeToChips, setComposeToChips] = useState<string[]>([])
  const [composeToInput, setComposeToInput] = useState<string>("")
  const [showCcBcc, setShowCcBcc] = useState<boolean>(false)
  const [composeCcChips, setComposeCcChips] = useState<string[]>([])
  const [composeCcInput, setComposeCcInput] = useState<string>("")
  const [composeBccChips, setComposeBccChips] = useState<string[]>([])
  const [composeBccInput, setComposeBccInput] = useState<string>("")
  const [composeSubject, setComposeSubject] = useState<string>("")
  const [composeBody, setComposeBody] = useState<string>("")
  const [composeRichHtml, setComposeRichHtml] = useState<string>("")
  const [composeReservationId, setComposeReservationId] = useState<string>("none")
  const [composeTemplateKey, setComposeTemplateKey] = useState<string>("custom")
  const [composeUseTransactional, setComposeUseTransactional] = useState<boolean>(true)
  const [composeAttachResDocs, setComposeAttachResDocs] = useState<boolean>(false)
  const [composeAttachments, setComposeAttachments] = useState<any[]>([])
  const [composeReplyType, setComposeReplyType] = useState<string>("")
  const [composeInReplyTo, setComposeInReplyTo] = useState<string>("")
  const [draftSaveStatus, setDraftSaveStatus] = useState<string>("")
  const [sendingCompose, setSendingCompose] = useState<boolean>(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const composeTextareaRef = useRef<HTMLTextAreaElement | null>(null)

  // ── Modais Auxiliares (Nova Pasta, Nova Etiqueta, Config Zoho OAuth/SMTP, Teste SMTP) ──
  const [newFolderModalOpen, setNewFolderModalOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState("")
  const [newLabelModalOpen, setNewLabelModalOpen] = useState(false)
  const [newLabelName, setNewLabelName] = useState("")
  const [newLabelColor, setNewLabelColor] = useState("#10B981")

  const [configModalOpen, setConfigModalOpen] = useState(false)
  const [oauthClientId, setOauthClientId] = useState("")
  const [oauthClientSecret, setOauthClientSecret] = useState("")
  const [oauthRefreshToken, setOauthRefreshToken] = useState("")
  const [oauthGrantCode, setOauthGrantCode] = useState("")
  const [oauthAccountId, setOauthAccountId] = useState("")
  const [oauthDc, setOauthDc] = useState("com")
  const [savingOauth, setSavingOauth] = useState(false)

  const [smtpHost, setSmtpHost] = useState("smtp.zoho.com")
  const [smtpPort, setSmtpPort] = useState(465)
  const [smtpUser, setSmtpUser] = useState("")
  const [smtpPass, setSmtpPass] = useState("")
  const [smtpFromName, setSmtpFromName] = useState("CorpFlats")
  const [smtpFromEmail, setSmtpFromEmail] = useState("")
  const [savingSmtp, setSavingSmtp] = useState(false)

  const [testModalOpen, setTestModalOpen] = useState(false)
  const [testTargetEmail, setTestTargetEmail] = useState("")
  const [testingSmtp, setTestingSmtp] = useState(false)

  // ── Carregamento Cache-First + Sincronização Incremental (Delta) ──────────
  const fetchSeqRef = useRef<number>(0)
  const detailSeqRef = useRef<number>(0)

  useEffect(() => {
    fetchWebmailStatus()
  }, [])

  // Se o detalhe inicial veio apenas como prévia otimista (sem HTML completo em cache), hidrata silenciosamente
  useEffect(() => {
    if (initialActiveId && !webmailClientStore.detailsById.has(initialActiveId)) {
      openMessageDetail(initialActiveId, false, false)
    }
  }, [])

  useEffect(() => {
    webmailClientStore.selectedFolder = selectedFolder
    webmailClientStore.selectedLabelId = selectedLabelId
    webmailClientStore.quickFilter = quickFilter

    // 1. Renderização Instantânea (0ms) a partir do Cache Local sem apagar a tela!
    const instantList = getInstantMessagesForView(selectedFolder, selectedLabelId, quickFilter, searchQuery)
    setMessages(prev => {
      if (
        prev.length === instantList.length &&
        prev.every((item, idx) => item === instantList[idx] || (item.id === instantList[idx]?.id && item._digest && item._digest === instantList[idx]?._digest))
      ) {
        return prev
      }
      return instantList
    })

    if (instantList.length > 0 && (!activeMessageId || !instantList.some(m => m.id === activeMessageId))) {
      openMessageDetail(instantList[0].id, false, false)
    }

    // 2. Estágio Rápido (< 20ms): busca delta na memória do servidor + Estágio 2 em background no Zoho se necessário
    let cancelled = false
    const vKey = buildWebmailViewKey(selectedFolder, selectedLabelId, quickFilter, searchQuery)
    const lastRemoteSync = webmailClientStore.views.get(vKey)?.remoteSyncedAt || 0
    const needsBackgroundZohoSync =
      selectedFolder !== "queue" &&
      selectedFolder !== "outbox" &&
      selectedFolder !== "drafts" &&
      !searchQuery.trim() &&
      Date.now() - lastRemoteSync > 25000

    ;(async () => {
      await fetchMessages(false, true)
      if (!cancelled && needsBackgroundZohoSync) {
        await fetchMessages(true, true)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [selectedFolder, selectedLabelId, quickFilter, searchQuery])

  // Atualização periódica incremental em background (apenas acrescenta/remove novidades sem recarregar tudo)
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchMessages(true, true)
      }
    }, 45000)
    return () => clearInterval(interval)
  }, [selectedFolder, selectedLabelId, quickFilter, searchQuery])

  // Pré-carregamento inteligente (Prefetch) em background dos primeiros 6 e-mails visíveis para leitura em 0ms
  useEffect(() => {
    if (!messages.length) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const candidates = messages
        .slice(0, 6)
        .filter(
          m =>
            m &&
            m.id &&
            m.folder !== "drafts" &&
            m.status !== "draft" &&
            !webmailClientStore.detailsById.has(m.id) &&
            !webmailClientStore.prefetchedIds.has(m.id)
        )

      for (const item of candidates) {
        if (cancelled) break
        webmailClientStore.prefetchedIds.add(item.id)
        try {
          const res = await fetch(`/api/webmail/messages/${encodeURIComponent(item.id)}?prefetch=1`)
          if (res.ok && !cancelled) {
            const d = await res.json()
            if (d?.message) {
              const tList = Array.isArray(d.threadMessages) ? d.threadMessages : [d.message]
              webmailClientStore.detailsById.set(item.id, {
                message: d.message,
                threadMessages: tList,
                updatedAt: Date.now()
              })
              schedulePersistWebmailClientStore()
            }
          }
        } catch {
          webmailClientStore.prefetchedIds.delete(item.id)
        }
      }
    }, 650)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [messages])

  const fetchWebmailStatus = async () => {
    try {
      const res = await fetch("/api/webmail/status")
      if (res.ok) {
        const d = await res.json()
        setWebmailStatus(d)
        webmailClientStore.webmailStatus = d
        if (Array.isArray(d.systemFolders)) {
          setSystemFolders(d.systemFolders)
          webmailClientStore.systemFolders = d.systemFolders
        }
        if (Array.isArray(d.customFolders)) {
          setCustomFolders(d.customFolders)
          webmailClientStore.customFolders = d.customFolders
        }
        if (Array.isArray(d.labels)) {
          setLabels(d.labels)
          webmailClientStore.labels = d.labels
        }
        if (Array.isArray(d.activeReservations)) {
          setActiveReservations(d.activeReservations)
          webmailClientStore.activeReservations = d.activeReservations
        }
        webmailClientStore.hasAnyCachedData = true
        schedulePersistWebmailClientStore()

        if (d.oauthConfigMasked) {
          setOauthClientId(d.oauthConfigMasked.clientId || "")
          setOauthClientSecret(d.oauthConfigMasked.hasClientSecret ? "••••••••" : "")
          setOauthRefreshToken(d.oauthConfigMasked.hasRefreshToken ? "••••••••" : "")
          setOauthAccountId(d.oauthConfigMasked.accountId || "")
          setOauthDc(d.oauthConfigMasked.dc || "com")
        }
        setSmtpHost(d.smtpHost || "smtp.zoho.com")
        setSmtpPort(d.smtpPort || 465)
        setSmtpUser(d.smtpUser || "")
        setSmtpFromName(d.fromName || "CorpFlats")
        setSmtpFromEmail(d.fromEmail || "")
        if (d.fromEmail && !testTargetEmail) setTestTargetEmail(d.fromEmail)
      }
    } catch (err) {
      console.error("Erro ao carregar status do webmail:", err)
    }
  }

  const fetchMessages = useStableCallback(async (syncRemote = false, silentBackground = false) => {
    const reqFolder = selectedFolder
    const reqLabel = selectedLabelId
    const reqFilter = quickFilter
    const reqSearch = searchQuery
    const vKey = buildWebmailViewKey(reqFolder, reqLabel, reqFilter, reqSearch)
    const seq = ++fetchSeqRef.current

    const hasCachedForView =
      webmailClientStore.views.has(vKey) ||
      webmailClientStore.hasAnyCachedData ||
      messages.length > 0

    // NUNCA apaga os e-mails da tela! Só mostra skeleton se for a primeiríssima abertura sem nenhum dado em cache.
    if (syncRemote) {
      setSyncingRemote(true)
    } else if (!silentBackground && !hasCachedForView) {
      setLoadingMessages(true)
    } else if (!silentBackground) {
      setSyncingRemote(true)
    }

    try {
      const existingView = webmailClientStore.views.get(vKey)
      let knownDigests: Record<string, string> | null = null
      if (existingView && existingView.ids.length > 0) {
        const digestMap: Record<string, string> = {}
        let allHaveDigests = true
        for (const id of existingView.ids) {
          const item = webmailClientStore.messagesById.get(id)
          if (!item || !item._digest) {
            allHaveDigests = false
            break
          }
          digestMap[id] = item._digest
        }
        if (allHaveDigests) {
          knownDigests = digestMap
        }
      }

      const res = await fetch("/api/webmail/messages/delta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folder: reqFolder,
          labelId: reqLabel,
          quickFilter: reqFilter,
          search: reqSearch,
          sync: syncRemote,
          knownDigests
        })
      })

      if (!res.ok) return
      const d = await res.json()

      // Atualiza metadados globais de contadores e pastas
      if (Array.isArray(d.systemFolders)) {
        webmailClientStore.systemFolders = d.systemFolders
        setSystemFolders(d.systemFolders)
      }
      if (Array.isArray(d.customFolders)) {
        webmailClientStore.customFolders = d.customFolders
        setCustomFolders(d.customFolders)
      }
      if (Array.isArray(d.labels)) {
        webmailClientStore.labels = d.labels
        setLabels(d.labels)
      }
      if (d.zohoStatus) {
        webmailClientStore.webmailStatus = { ...webmailClientStore.webmailStatus, ...d.zohoStatus }
        setWebmailStatus((prev: any) => ({ ...prev, ...d.zohoStatus }))
      }
      webmailClientStore.hasAnyCachedData = true

      const nowMs = Date.now()
      let resolvedList: any[] = []

      if (d.deltaMode) {
        if (d.unchanged && existingView) {
          webmailClientStore.views.set(vKey, {
            ...existingView,
            updatedAt: nowMs,
            remoteSyncedAt: syncRemote ? nowMs : existingView.remoteSyncedAt
          })
          schedulePersistWebmailClientStore()
          return
        }

        const upsertedArr = Array.isArray(d.upserted) ? d.upserted : []
        const upsertedIdSet = new Set<string>()
        for (const u of upsertedArr) {
          if (u && u.id) {
            upsertedIdSet.add(u.id)
            webmailClientStore.messagesById.set(u.id, u)
          }
        }

        const orderedIds: string[] = Array.isArray(d.orderedIds) ? d.orderedIds : []
        webmailClientStore.views.set(vKey, {
          ids: orderedIds,
          updatedAt: nowMs,
          remoteSyncedAt: syncRemote ? nowMs : (existingView?.remoteSyncedAt || 0)
        })

        // Ignora se o usuário já trocou de pasta/filtro enquanto essa requisição estava em trânsito
        if (seq !== fetchSeqRef.current) {
          schedulePersistWebmailClientStore()
          return
        }

        // Reconciliação incremental cirúrgica: preserva 100% das referências de e-mails que não mudaram!
        setMessages(prev => {
          const prevById = new Map(prev.map(m => [m.id, m]))
          const next = orderedIds
            .map(id => {
              if (!upsertedIdSet.has(id) && prevById.has(id)) {
                return prevById.get(id)!
              }
              return webmailClientStore.messagesById.get(id)
            })
            .filter(Boolean)
          resolvedList = next
          return next
        })

        // Se a mensagem aberta recebeu nova resposta na conversa, atualiza a thread aberta sem piscar
        if (activeMessageId && upsertedIdSet.has(activeMessageId)) {
          const updatedSummary = webmailClientStore.messagesById.get(activeMessageId)
          const cachedDet = webmailClientStore.detailsById.get(activeMessageId)
          if (
            updatedSummary &&
            cachedDet &&
            Number(updatedSummary.threadCount || 1) !== Number(cachedDet.threadMessages?.length || 1)
          ) {
            openMessageDetail(activeMessageId, false, false)
          }
        }
      } else {
        // Carga inicial completa da visão (quando ainda não havia knownDigests)
        const incoming = Array.isArray(d.messages) ? d.messages : []
        for (const item of incoming) {
          if (item && item.id) {
            webmailClientStore.messagesById.set(item.id, item)
          }
        }
        const orderedIds = incoming.map((m: any) => m.id)
        webmailClientStore.views.set(vKey, {
          ids: orderedIds,
          updatedAt: nowMs,
          remoteSyncedAt: syncRemote ? nowMs : (existingView?.remoteSyncedAt || 0)
        })

        if (seq !== fetchSeqRef.current) {
          schedulePersistWebmailClientStore()
          return
        }

        setMessages(prev => {
          const prevById = new Map(prev.map(m => [m.id, m]))
          const next = incoming.map((item: any) => {
            const old = prevById.get(item.id)
            if (old && old._digest && item._digest && old._digest === item._digest) {
              return old
            }
            return item
          })
          resolvedList = next
          return next
        })
      }

      schedulePersistWebmailClientStore()

      const checkList =
        resolvedList.length > 0
          ? resolvedList
          : (webmailClientStore.views.get(vKey)?.ids || [])
              .map(id => webmailClientStore.messagesById.get(id))
              .filter(Boolean)

      if (checkList.length > 0 && (!activeMessageId || !checkList.some((m: any) => m.id === activeMessageId))) {
        openMessageDetail(checkList[0].id, false, false)
      } else if (checkList.length === 0) {
        setActiveMessageId(null)
        setMessageDetail(null)
        setThreadMessages([])
        setMobileView("list")
      }
    } catch (err) {
      console.error("Erro ao sincronizar mensagens incrementalmente:", err)
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoadingMessages(false)
        setSyncingRemote(false)
      }
    }
  })

  // Smart Back Navigation: Webmail folders, mobile reading pane, drawers, compose & fullscreen modes
  const [isMobileWebmailViewport, setIsMobileWebmailViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  )
  useEffect(() => {
    const syncViewport = () => setIsMobileWebmailViewport(window.innerWidth < 768)
    window.addEventListener("resize", syncViewport)
    return () => window.removeEventListener("resize", syncViewport)
  }, [])
  useEffect(() => {
    clearBackStepsBySource("webmail-msg-switch")
  }, [selectedFolder, selectedLabelId])

  useBackTabState(
    selectedFolder,
    (folder) => {
      setSelectedLabelId("")
      setSelectedFolder(folder)
      setQuickFilter("all")
    },
    { id: "webmail-folder-tabs" }
  )
  useBackLayer(
    isMobileWebmailViewport && mobileView === "detail",
    () => {
      clearBackStepsBySource("webmail-msg-switch")
      setMobileView("list")
    },
    "webmail-mobile-detail"
  )
  useBackLayer(mobileDrawerOpen, () => setMobileDrawerOpen(false), "webmail-mobile-drawer")
  useBackLayer(composeOpen && !composeMinimized, () => setComposeOpen(false), "webmail-compose")
  useBackLayer(readingMaximized, () => setReadingMaximized(false), "webmail-reading-maximized")
  useBackLayer(isFullscreenApp, () => setIsFullscreenApp(false), "webmail-fullscreen")

  const openMessageDetail = useStableCallback(async (id: string, markReadOptimistic = true, switchToMobileDetail = false) => {
    if (
      switchToMobileDetail &&
      activeMessageId &&
      activeMessageId !== id &&
      (!isMobileWebmailViewport || mobileView === "detail")
    ) {
      const prevId = activeMessageId
      recordBackSelectionStep(
        "webmail-msg-switch",
        () => {
          openMessageDetail(prevId, false, false)
        },
        10
      )
    }
    const detSeq = ++detailSeqRef.current
    setActiveMessageId(id)
    webmailClientStore.activeMessageId = id
    setQuickReplyOpen(false)
    setQuickReplyText("")
    if (switchToMobileDetail) {
      setMobileView("detail")
    }

    const summaryInStore = webmailClientStore.messagesById.get(id)
    const wasUnread = summaryInStore ? !summaryInStore.isRead : false

    if (markReadOptimistic) {
      if (summaryInStore && !summaryInStore.isRead) {
        const updatedSummary = { ...summaryInStore, isRead: true, _digest: undefined }
        webmailClientStore.messagesById.set(id, updatedSummary)
      }
      setMessages(prev => prev.map(m => (m.id === id && !m.isRead ? { ...m, isRead: true, _digest: undefined } : m)))
    }

    // 1. Verifica se o HTML e a thread já estão no Cache de Detalhes -> abertura instantânea em 0ms!
    const cachedDetail = webmailClientStore.detailsById.get(id)
    if (cachedDetail) {
      const msgView = markReadOptimistic ? { ...cachedDetail.message, isRead: true } : cachedDetail.message
      setMessageDetail(msgView)
      setThreadMessages(cachedDetail.threadMessages)
      const newestId = cachedDetail.threadMessages[0]?.id
      setExpandedThreadIds(Array.from(new Set([newestId, id].filter(Boolean))))
      setLoadingDetail(false)
      schedulePersistWebmailClientStore()

      // Se o e-mail já está cacheado e já estava lido (e threadCount bate), nem precisa esperar rede!
      // Caso estivesse não lido ou threadCount mudou, sincroniza silenciosamente em background sem loadingDetail
      const expectedThreadLen = Number(summaryInStore?.threadCount || 1)
      const cachedThreadLen = Number(cachedDetail.threadMessages?.length || 1)
      if (!wasUnread && expectedThreadLen === cachedThreadLen) {
        return
      }
    } else {
      // 2. Se ainda não tem detalhe completo, exibe imediatamente o cabeçalho + prévia otimista sem tela branca!
      const optimistic = buildOptimisticDetailFromSummary(webmailClientStore.messagesById.get(id))
      if (optimistic) {
        setMessageDetail(optimistic.message)
        setThreadMessages(optimistic.threadMessages)
        setExpandedThreadIds([id])
      }
      setLoadingDetail(true)
    }

    try {
      const res = await fetch(`/api/webmail/messages/${encodeURIComponent(id)}`)
      if (res.ok) {
        const d = await res.json()
        const tList = Array.isArray(d.threadMessages) ? d.threadMessages : [d.message]
        webmailClientStore.detailsById.set(id, {
          message: d.message,
          threadMessages: tList,
          updatedAt: Date.now()
        })
        webmailClientStore.prefetchedIds.add(id)
        schedulePersistWebmailClientStore()

        if (detSeq === detailSeqRef.current) {
          setMessageDetail(d.message)
          setThreadMessages(tList)
          const newestId = tList[0]?.id
          setExpandedThreadIds(Array.from(new Set([newestId, id].filter(Boolean))))
        }
      }
    } catch (err) {
      console.error("Erro ao abrir mensagem:", err)
    } finally {
      if (detSeq === detailSeqRef.current) {
        setLoadingDetail(false)
      }
    }
  })

  // Navegação rápida para mensagem anterior / próxima na lista atual
  const activeMessageIndex = useMemo(() => {
    if (!activeMessageId) return -1
    return messages.findIndex(m => m.id === activeMessageId)
  }, [messages, activeMessageId])

  const navigateAdjacentMessage = useStableCallback((delta: -1 | 1) => {
    if (activeMessageIndex < 0) return
    const nextIdx = activeMessageIndex + delta
    if (nextIdx >= 0 && nextIdx < messages.length) {
      openMessageDetail(messages[nextIdx].id, true, true)
    }
  })

  // ── Auto-Save de Rascunho com Debounce (1.4s) ────────────────────────────
  useEffect(() => {
    if (!composeOpen) return
    const hasContent =
      composeToChips.length > 0 ||
      composeToInput.trim().length > 0 ||
      composeSubject.trim().length > 0 ||
      composeBody.trim().length > 0

    if (!hasContent) return

    setDraftSaveStatus("Salvando nos rascunhos...")
    const timer = setTimeout(async () => {
      try {
        const allTo = [...composeToChips, ...(composeToInput.trim() ? [composeToInput.trim()] : [])]
        const allCc = [...composeCcChips, ...(composeCcInput.trim() ? [composeCcInput.trim()] : [])]
        const allBcc = [...composeBccChips, ...(composeBccInput.trim() ? [composeBccInput.trim()] : [])]

        const res = await fetch("/api/webmail/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: draftId || undefined,
            to: allTo,
            cc: allCc,
            bcc: allBcc,
            subject: composeSubject,
            bodyText: composeBody,
            bodyHtml: composeRichHtml || undefined,
            reservationId: composeReservationId !== "none" ? composeReservationId : null,
            templateKey: composeTemplateKey,
            useTransactionalLayout: composeUseTransactional,
            attachReservationDocs: composeAttachResDocs
          })
        })
        if (res.ok) {
          const d = await res.json()
          if (d.draft?.id && !draftId) setDraftId(d.draft.id)
          if (Array.isArray(d.systemFolders)) {
            webmailClientStore.systemFolders = d.systemFolders
            setSystemFolders(d.systemFolders)
          }
          const timeStr = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
          setDraftSaveStatus(`Salvo nos rascunhos às ${timeStr}`)
        }
      } catch {
        setDraftSaveStatus("")
      }
    }, 1400)

    return () => clearTimeout(timer)
  }, [
    composeOpen,
    composeToChips,
    composeToInput,
    composeCcChips,
    composeCcInput,
    composeBccChips,
    composeBccInput,
    composeSubject,
    composeBody,
    composeReservationId,
    composeTemplateKey,
    composeUseTransactional,
    composeAttachResDocs
  ])

  // ── Controles do Motor Automático ─────────────────────────────────────────
  const handleToggleEngine = useStableCallback(async (newState: boolean) => {
    setTogglingEngine(true)
    try {
      const res = await fetch("/api/emails/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: newState })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        webmailClientStore.webmailStatus = { ...webmailClientStore.webmailStatus, engineEnabled: newState }
        setWebmailStatus((prev: any) => ({ ...prev, engineEnabled: newState }))
        schedulePersistWebmailClientStore()
        toast({
          title: newState ? "🟢 Motor de E-mails Ativado" : "⏸️ Motor de E-mails Pausado",
          description: newState
            ? "Os disparos automáticos de reserva, portaria e fila serão processados normalmente."
            : "Disparos automáticos pausados. Você ainda pode antecipar envios manualmente na Fila Agendada."
        })
      }
    } catch (err: any) {
      toast({ title: "Erro ao alterar motor", description: err.message, variant: "destructive" })
    } finally {
      setTogglingEngine(false)
    }
  })

  // ── Ações Otimistas em Massa e Individuais (Sincronizadas com o Cache) ────
  const executeBulkAction = useStableCallback(async (
    ids: string[],
    action: string,
    extra: { targetFolderId?: string; labelId?: string; toastMsg?: string } = {}
  ) => {
    if (!ids.length) return
    const idSet = new Set(ids)

    const mutateItem = (m: any) => {
      let next = { ...m, _digest: undefined }
      if (action === "markAsRead") next.isRead = true
      if (action === "markAsUnread") next.isRead = false
      if (action === "star") next.isStarred = true
      if (action === "unstar") next.isStarred = false
      if (action === "archive") next.folder = "archive"
      if (action === "trash") next.folder = "trash"
      if (action === "moveToInbox") next.folder = "inbox"
      if (action === "moveToFolder" && extra.targetFolderId) next.folder = extra.targetFolderId
      if (action === "applyLabel" && extra.labelId) {
        next.labels = Array.from(new Set([...(m.labels || []), extra.labelId]))
      }
      if (action === "removeLabel" && extra.labelId) {
        next.labels = (m.labels || []).filter((l: string) => l !== extra.labelId)
      }
      return next
    }

    const shouldRemoveFromCurrentView =
      (action === "archive" && selectedFolder !== "archive") ||
      (action === "trash" && selectedFolder !== "trash") ||
      (action === "moveToInbox" && selectedFolder !== "inbox") ||
      action === "deleteForever" ||
      Boolean(action === "moveToFolder" && extra.targetFolderId && extra.targetFolderId !== selectedFolder) ||
      Boolean(action === "removeLabel" && extra.labelId && selectedLabelId === extra.labelId) ||
      Boolean(action === "markAsRead" && quickFilter === "unread") ||
      Boolean(action === "unstar" && (selectedFolder === "starred" || quickFilter === "starred"))

    // Sincroniza imediatamente com o Cache em Memória + Storage para nunca "voltar fantasma"
    for (const targetId of ids) {
      if (action === "deleteForever") {
        webmailClientStore.messagesById.delete(targetId)
        webmailClientStore.detailsById.delete(targetId)
      } else {
        const existing = webmailClientStore.messagesById.get(targetId)
        if (existing) {
          webmailClientStore.messagesById.set(targetId, mutateItem(existing))
        }
        const det = webmailClientStore.detailsById.get(targetId)
        if (det?.message) {
          webmailClientStore.detailsById.set(targetId, {
            ...det,
            message: mutateItem(det.message)
          })
        }
      }
    }

    if (shouldRemoveFromCurrentView) {
      const curKey = buildWebmailViewKey(selectedFolder, selectedLabelId, quickFilter, searchQuery)
      const curView = webmailClientStore.views.get(curKey)
      if (curView) {
        webmailClientStore.views.set(curKey, {
          ...curView,
          ids: curView.ids.filter(x => !idSet.has(x))
        })
      }
      // Invalida outras views afetadas pela mudança de pasta para recalcularem limpas
      if (action === "archive" || action === "trash" || action === "moveToInbox" || action === "moveToFolder" || action === "deleteForever") {
        for (const [vk] of webmailClientStore.views.entries()) {
          if (vk !== curKey) webmailClientStore.views.delete(vk)
        }
      }
    }
    schedulePersistWebmailClientStore()

    // Atualização otimista imediata na UI (acrescentando/removendo sem recarregar tudo)
    setMessages(prev => {
      return prev
        .map(m => (idSet.has(m.id) ? mutateItem(m) : m))
        .filter(m => !(idSet.has(m.id) && shouldRemoveFromCurrentView))
    })

    const removesCurrent = Boolean(activeMessageId && idSet.has(activeMessageId) && shouldRemoveFromCurrentView)

    if (removesCurrent) {
      setMobileView("list")
      const remaining = messages.filter(m => !idSet.has(m.id))
      if (remaining.length > 0) {
        openMessageDetail(remaining[0].id, false, false)
      } else {
        setActiveMessageId(null)
        webmailClientStore.activeMessageId = null
        setMessageDetail(null)
        setThreadMessages([])
      }
    } else if (messageDetail && idSet.has(messageDetail.id)) {
      setMessageDetail((p: any) => (p ? mutateItem(p) : p))
    }

    try {
      const res = await fetch("/api/webmail/messages/bulk", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageIds: ids,
          action,
          targetFolderId: extra.targetFolderId,
          labelId: extra.labelId
        })
      })
      if (res.ok) {
        const d = await res.json()
        if (Array.isArray(d.systemFolders)) {
          webmailClientStore.systemFolders = d.systemFolders
          setSystemFolders(d.systemFolders)
        }
        if (Array.isArray(d.customFolders)) {
          webmailClientStore.customFolders = d.customFolders
          setCustomFolders(d.customFolders)
        }
        if (Array.isArray(d.labels)) {
          webmailClientStore.labels = d.labels
          setLabels(d.labels)
        }
        schedulePersistWebmailClientStore()
        setSelectedIds([])
        if (extra.toastMsg) {
          toast({ title: extra.toastMsg })
        }
      }
    } catch (err: any) {
      toast({ title: "Erro ao sincronizar ação", description: err.message, variant: "destructive" })
      fetchMessages(false, true)
    }
  })

  // ── Ações da Fila Agendada ("Enviar Agora" e "Cancelar") & Reenvio de Falhas ──
  const handleQueueSendNow = useStableCallback(async (queueId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setDispatchingQueueId(queueId)
    try {
      const res = await fetch(`/api/emails/queue/${queueId}/send-now`, { method: "POST" })
      const d = await res.json()
      if (res.ok && d.success) {
        webmailClientStore.messagesById.delete(queueId)
        setMessages(prev => prev.filter(m => m.id !== queueId && m.queueId !== queueId))
        toast({
          title: "⚡ E-mail Agendado Enviado Agora!",
          description: "O disparo foi antecipado com sucesso e movido para Enviados."
        })
        fetchMessages(false, true)
      } else {
        toast({
          title: "Falha ao antecipar envio",
          description: d.error || "Verifique as configurações de SMTP.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro de conexão", description: err.message, variant: "destructive" })
    } finally {
      setDispatchingQueueId(null)
    }
  })

  const handleCancelQueueItem = useStableCallback(async (queueId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    try {
      const res = await fetch(`/api/emails/queue/${queueId}`, { method: "DELETE" })
      if (res.ok) {
        webmailClientStore.messagesById.delete(queueId)
        setMessages(prev => prev.filter(m => m.id !== queueId && m.queueId !== queueId))
        toast({ title: "Agendamento Cancelado", description: "O e-mail foi removido da fila programada." })
        fetchMessages(false, true)
      }
    } catch (err: any) {
      toast({ title: "Erro ao cancelar", description: err.message, variant: "destructive" })
    }
  })

  const handleResendFailed = useStableCallback(async (commId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setResendingCommId(commId)
    try {
      const res = await fetch(`/api/pms/reservations/communications/${commId}/resend`, { method: "POST" })
      const d = await res.json()
      if (res.ok && d.success) {
        webmailClientStore.detailsById.delete(commId)
        toast({ title: "✓ E-mail Reenviado com Sucesso!", description: "O disparo foi processado pelo servidor SMTP." })
        fetchMessages(false, true)
        if (activeMessageId === commId) openMessageDetail(commId, false)
      } else {
        toast({ title: "Falha no Reenvio", description: d.error || "Erro ao reenviar", variant: "destructive" })
      }
    } catch (err: any) {
      toast({ title: "Erro ao reenviar", description: err.message, variant: "destructive" })
    } finally {
      setResendingCommId(null)
    }
  })

  // ── Abertura e Controle da Janela Flutuante de Composição (Docked Compose) ──
  const openComposer = useStableCallback((opts: {
    mode?: "new" | "reply" | "replyall" | "forward" | "draft"
    sourceMessage?: any
    reservationId?: string
    templateKey?: string
  } = {}) => {
    const mode = opts.mode || "new"
    const msg = opts.sourceMessage

    setComposeOpen(true)
    setComposeMinimized(false)
    setComposePreviewMode(false)
    setDraftSaveStatus("")
    setComposeAttachments([])

    if (mode === "draft" && msg) {
      setDraftId(msg.draftId || msg.id)
      const toArr = String(msg.recipient || "")
        .split(/[,;]/)
        .map(s => s.trim())
        .filter(Boolean)
      setComposeToChips(toArr)
      setComposeToInput("")
      const ccArr = String(msg.cc || "")
        .split(/[,;]/)
        .map(s => s.trim())
        .filter(Boolean)
      setComposeCcChips(ccArr)
      setComposeCcInput("")
      setShowCcBcc(ccArr.length > 0)
      setComposeSubject(msg.subject === "(Rascunho sem assunto)" ? "" : msg.subject || "")
      setComposeBody(msg.bodyText || "")
      setComposeRichHtml(msg.bodyHtml || "")
      setComposeReservationId(msg.reservation_id ? String(msg.reservation_id) : "none")
      setComposeTemplateKey(msg.templateKey || "custom")
      setComposeAttachResDocs(Boolean(msg.attachReservationDocs))
      setComposeReplyType("")
      setComposeInReplyTo("")
      return
    }

    setDraftId(null)
    setComposeCcChips([])
    setComposeCcInput("")
    setComposeBccChips([])
    setComposeBccInput("")
    setShowCcBcc(false)
    setComposeRichHtml("")

    if ((mode === "reply" || mode === "replyall") && msg) {
      const targetEmail = msg.direction === "inbound" ? msg.fromEmail : msg.recipient
      setComposeToChips(targetEmail ? [targetEmail] : [])
      setComposeToInput("")
      if (mode === "replyall" && msg.cc) {
        const ccList = String(msg.cc).split(/[,;]/).map(s => s.trim()).filter(Boolean)
        setComposeCcChips(ccList)
        setShowCcBcc(ccList.length > 0)
      }
      const cleanSubj = String(msg.subject || "").replace(/^re:\s*/i, "")
      setComposeSubject(`Re: ${cleanSubj}`)
      setComposeBody(`\n\n---\nEm ${new Date(msg.created_at).toLocaleString("pt-BR")}, ${msg.fromName || msg.fromEmail} escreveu:\n> ${msg.snippet || ""}`)
      setComposeReservationId(msg.matchedReservation?.id ? String(msg.matchedReservation.id) : "none")
      setComposeTemplateKey("custom")
      setComposeAttachResDocs(false)
      setComposeReplyType(mode)
      setComposeInReplyTo(msg.zohoMessageId || msg.id)
      return
    }

    if (mode === "forward" && msg) {
      setComposeToChips([])
      setComposeToInput("")
      const cleanSubj = String(msg.subject || "").replace(/^enc:\s*|^fwd:\s*/i, "")
      setComposeSubject(`Enc: ${cleanSubj}`)
      setComposeBody(`\n\n---------- Mensagem encaminhada ----------\nDe: ${msg.fromName} <${msg.fromEmail}>\nAssunto: ${msg.subject}\nPara: ${msg.recipient}\n\n${msg.bodyText || msg.snippet || ""}`)
      setComposeReservationId(msg.matchedReservation?.id ? String(msg.matchedReservation.id) : "none")
      setComposeTemplateKey("custom")
      setComposeAttachResDocs(false)
      setComposeReplyType("forward")
      setComposeInReplyTo(msg.zohoMessageId || msg.id)
      return
    }

    // Novo E-mail
    setComposeToChips([])
    setComposeToInput("")
    setComposeSubject("")
    setComposeBody("")
    setComposeReplyType("")
    setComposeInReplyTo("")
    const initialResId = opts.reservationId || "none"
    setComposeReservationId(initialResId)
    const initialTpl = opts.templateKey || "custom"
    setComposeTemplateKey(initialTpl)
    setComposeAttachResDocs(false)

    if (initialResId !== "none" || initialTpl !== "custom") {
      applyComposerTemplate(initialTpl, initialResId)
    }
  })

  const applyComposerTemplate = async (tplKey: string, resId: string = composeReservationId) => {
    setComposeTemplateKey(tplKey)
    if (tplKey === "custom" && resId === "none") {
      setComposeRichHtml("")
      return
    }

    try {
      const res = await fetch("/api/webmail/composer-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateKey: tplKey,
          reservationId: resId !== "none" ? resId : undefined
        })
      })
      if (res.ok) {
        const d = await res.json()
        if (d.to) {
          setComposeToChips(String(d.to).split(/[,;]/).map(s => s.trim()).filter(Boolean))
          setComposeToInput("")
        }
        if (d.subject) setComposeSubject(d.subject)
        if (d.bodyText) setComposeBody(d.bodyText)
        if (d.bodyHtml) setComposeRichHtml(d.bodyHtml)
        else setComposeRichHtml("")
        if (d.attachReservationDocs !== undefined) {
          setComposeAttachResDocs(Boolean(d.attachReservationDocs))
        }
      }
    } catch (err) {
      console.error("Erro ao aplicar template no compositor:", err)
    }
  }

  // Adição de chips de destinatário (Para, Cc, Cco)
  const handleChipKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    inputVal: string,
    setInputVal: (v: string) => void,
    chips: string[],
    setChips: (c: string[]) => void
  ) => {
    if (e.key === "Enter" || e.key === "," || e.key === ";") {
      e.preventDefault()
      const clean = inputVal.replace(/[,;]/g, "").trim()
      if (clean && !chips.includes(clean)) {
        setChips([...chips, clean])
      }
      setInputVal("")
    } else if (e.key === "Backspace" && !inputVal && chips.length > 0) {
      setChips(chips.slice(0, -1))
    }
  }

  // Inserção de formatação no editor do compositor
  const insertComposerFormat = (prefix: string, suffix: string = prefix) => {
    const el = composeTextareaRef.current
    if (!el) return
    const start = el.selectionStart
    const end = el.selectionEnd
    const selected = composeBody.substring(start, end) || "texto"
    const updated = composeBody.substring(0, start) + prefix + selected + suffix + composeBody.substring(end)
    setComposeBody(updated)
    setComposeRichHtml("") // Usa a versão editada pelo usuário
  }

  // Upload de Anexos (Drag & Drop ou Seletor)
  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return
    Array.from(files).forEach(file => {
      const reader = new FileReader()
      reader.onload = () => {
        setComposeAttachments(prev => [
          ...prev,
          {
            name: file.name,
            filename: file.name,
            size: file.size,
            contentType: file.type || "application/octet-stream",
            dataUrl: reader.result
          }
        ])
      }
      reader.readAsDataURL(file)
    })
  }

  // Disparo final do Compositor Flutuante
  const handleSendCompose = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    const finalTo = [...composeToChips, ...(composeToInput.trim() ? [composeToInput.trim()] : [])]
    const finalCc = [...composeCcChips, ...(composeCcInput.trim() ? [composeCcInput.trim()] : [])]
    const finalBcc = [...composeBccChips, ...(composeBccInput.trim() ? [composeBccInput.trim()] : [])]

    if (finalTo.length === 0 || !composeSubject.trim() || (!composeBody.trim() && !composeRichHtml)) {
      toast({
        title: "Campos obrigatórios",
        description: "Informe ao menos um destinatário, o assunto e a mensagem.",
        variant: "destructive"
      })
      return
    }

    setSendingCompose(true)
    try {
      const res = await fetch("/api/webmail/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          draftId,
          to: finalTo,
          cc: finalCc,
          bcc: finalBcc,
          subject: composeSubject.trim(),
          bodyText: composeBody.trim(),
          bodyHtml: composeRichHtml || undefined,
          reservationId: composeReservationId !== "none" ? composeReservationId : undefined,
          useTransactionalLayout: composeUseTransactional,
          attachReservationDocs: composeAttachResDocs,
          attachments: composeAttachments,
          replyType: composeReplyType || undefined,
          inReplyTo: composeInReplyTo || undefined
        })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        toast({
          title: "✈️ E-mail Enviado com Sucesso!",
          description: `Disparado para ${finalTo.join(", ")}${composeAttachResDocs ? " com documentação da reserva anexada" : ""}.`
        })
        setComposeOpen(false)
        if (draftId) {
          webmailClientStore.messagesById.delete(draftId)
          webmailClientStore.detailsById.delete(draftId)
        }
        if (composeInReplyTo) {
          webmailClientStore.detailsById.delete(composeInReplyTo)
        }
        webmailClientStore.views.delete(buildWebmailViewKey("sent", "", "all", ""))
        setDraftId(null)
        fetchMessages(false, true)
      } else {
        toast({
          title: "Falha no Envio",
          description: d.error || "Verifique as configurações de envio.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro ao enviar e-mail", description: err.message, variant: "destructive" })
    } finally {
      setSendingCompose(false)
    }
  }

  // Envio pelo Quick Reply no rodapé da mensagem aberta
  const handleSendQuickReply = useStableCallback(async () => {
    if (!messageDetail || !quickReplyText.trim()) return
    setSendingQuickReply(true)
    try {
      const targetEmail = messageDetail.direction === "inbound" ? messageDetail.fromEmail : messageDetail.recipient
      const cleanSubj = String(messageDetail.subject || "").replace(/^re:\s*/i, "")
      const res = await fetch("/api/webmail/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: [targetEmail],
          subject: `Re: ${cleanSubj}`,
          bodyText: quickReplyText.trim(),
          reservationId: messageDetail.matchedReservation?.id || undefined,
          useTransactionalLayout: true,
          replyType: "reply",
          inReplyTo: messageDetail.zohoMessageId || messageDetail.id
        })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        toast({
          title: "✓ Resposta enviada!",
          description: `Respondido para ${targetEmail}.`
        })
        setQuickReplyText("")
        setQuickReplyOpen(false)
        // Invalida o detalhe cacheado para carregar a nova resposta no topo do acordeão
        webmailClientStore.detailsById.delete(messageDetail.id)
        webmailClientStore.views.delete(buildWebmailViewKey("sent", "", "all", ""))
        fetchMessages(false, true)
        openMessageDetail(messageDetail.id, false)
      } else {
        toast({ title: "Erro ao responder", description: d.error, variant: "destructive" })
      }
    } catch (err: any) {
      toast({ title: "Erro ao responder", description: err.message, variant: "destructive" })
    } finally {
      setSendingQuickReply(false)
    }
  })

  // ── Criação de Pastas e Etiquetas Customizadas ────────────────────────────
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newFolderName.trim()) return
    try {
      const res = await fetch("/api/webmail/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newFolderName.trim() })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        setCustomFolders(d.customFolders || [])
        setNewFolderName("")
        setNewFolderModalOpen(false)
        toast({ title: "📁 Pasta criada com sucesso!" })
      }
    } catch (err: any) {
      toast({ title: "Erro ao criar pasta", description: err.message, variant: "destructive" })
    }
  }

  const handleCreateLabel = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newLabelName.trim()) return
    try {
      const res = await fetch("/api/webmail/labels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newLabelName.trim(), color: newLabelColor })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        setLabels(d.labels || [])
        setNewLabelName("")
        setNewLabelModalOpen(false)
        toast({ title: "🏷️ Etiqueta criada com sucesso!" })
      }
    } catch (err: any) {
      toast({ title: "Erro ao criar etiqueta", description: err.message, variant: "destructive" })
    }
  }

  // ── Salvar Configurações Zoho OAuth2 e SMTP ───────────────────────────────
  const handleSaveOauthConfig = async (testNow = false) => {
    setSavingOauth(true)
    try {
      const res = await fetch("/api/webmail/oauth-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: oauthClientId,
          clientSecret: oauthClientSecret,
          refreshToken: oauthRefreshToken,
          grantCode: oauthGrantCode || undefined,
          accountId: oauthAccountId,
          dc: oauthDc,
          testNow
        })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        toast({ title: "🟢 Zoho OAuth2 Atualizado!", description: d.message })
        setOauthGrantCode("")
        fetchWebmailStatus()
        fetchMessages(true)
      } else {
        toast({
          title: "Aviso na validação Zoho OAuth2",
          description: d.error || "Verifique as credenciais informadas.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro de conexão", description: err.message, variant: "destructive" })
    } finally {
      setSavingOauth(false)
    }
  }

  const handleSaveSmtpConfig = async () => {
    setSavingSmtp(true)
    try {
      const res = await fetch("/api/settings/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: smtpHost,
          port: Number(smtpPort),
          user: smtpUser,
          pass: smtpPass || undefined,
          fromName: smtpFromName,
          fromEmail: smtpFromEmail
        })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        toast({ title: "✓ Configurações SMTP Salvas!", description: "Servidor Zoho SMTP atualizado com sucesso." })
        setSmtpPass("")
        fetchWebmailStatus()
      } else {
        toast({ title: "Erro ao salvar SMTP", description: d.error, variant: "destructive" })
      }
    } catch (err: any) {
      toast({ title: "Erro", description: err.message, variant: "destructive" })
    } finally {
      setSavingSmtp(false)
    }
  }

  const handleTestSmtp = async () => {
    if (!testTargetEmail.trim()) return
    setTestingSmtp(true)
    try {
      const res = await fetch("/api/settings/email/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ testEmail: testTargetEmail.trim() })
      })
      const d = await res.json()
      if (res.ok && d.success) {
        toast({
          title: "🟢 Conexão SMTP Operacional!",
          description: `E-mail de teste enviado para ${testTargetEmail}.`
        })
        setTestModalOpen(false)
        fetchMessages(false)
      } else {
        toast({
          title: "Falha no Teste SMTP",
          description: d.error || "Verifique usuário e senha de aplicativo do Zoho.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro no teste", description: err.message, variant: "destructive" })
    } finally {
      setTestingSmtp(false)
    }
  }

  // Helper para renderizar ícone da pasta
  const renderFolderIcon = (iconName: string, isActive: boolean, accent?: string) => {
    const cls = `w-4 h-4 shrink-0 ${
      isActive
        ? "text-primary font-bold"
        : accent === "amber"
        ? "text-amber-500"
        : accent === "rose"
        ? "text-rose-500"
        : "text-muted-foreground"
    }`
    switch (iconName) {
      case "Inbox":
        return <Inbox className={cls} />
      case "Sparkles":
        return <Sparkles className={cls} />
      case "Star":
        return <Star className={cls} />
      case "FileEdit":
        return <FileEdit className={cls} />
      case "Clock":
        return <Clock className={cls} />
      case "SendHorizontal":
        return <SendHorizontal className={cls} />
      case "Send":
        return <Send className={cls} />
      case "Archive":
        return <Archive className={cls} />
      case "ShieldAlert":
        return <ShieldAlert className={cls} />
      case "Trash2":
        return <Trash2 className={cls} />
      default:
        return <Mail className={cls} />
    }
  }

  // Pílulas de Filtro Rápido Contextuais por Caixa
  const contextualQuickFilterPills = useMemo(() => {
    if (!selectedLabelId && selectedFolder === "sent") {
      return [
        { id: "all", label: "Todos" },
        { id: "today", label: "Hoje" },
        { id: "sent_guests", label: "Hóspedes (Reservas)" },
        { id: "sent_portaria", label: "Portaria Soho" },
        { id: "sent_garage", label: "Garagem PFB" },
        { id: "hasAttachment", label: "Com Anexo" }
      ]
    }
    if (!selectedLabelId && selectedFolder === "queue") {
      return [
        { id: "all", label: "Todos" },
        { id: "queue_24h", label: "Hoje / 24h" },
        { id: "queue_checkin", label: "Pré-Check-in & Chegada" },
        { id: "queue_welcome", label: "Boas-vindas" },
        { id: "queue_checkout", label: "Check-out" }
      ]
    }
    return [
      { id: "all", label: "Todos" },
      { id: "today", label: "Hoje" },
      { id: "unread", label: "Não lidos" },
      { id: "hasReservation", label: "Com Reserva" },
      { id: "hasAttachment", label: "Com Anexo" },
      { id: "starred", label: "Com Estrela" }
    ]
  }, [selectedFolder, selectedLabelId])

  // Mapa rápido de etiquetas por ID
  const labelsById = useMemo(() => {
    const map: Record<string, any> = {}
    labels.forEach(l => {
      map[l.id] = l
    })
    return map
  }, [labels])

  const allSelected = messages.length > 0 && selectedIds.length === messages.length

  const toggleSelectAll = useStableCallback(() => {
    if (allSelected) setSelectedIds([])
    else setSelectedIds(messages.map(m => m.id))
  })

  const toggleSelectOne = useStableCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  })

  // Reserva selecionada no compositor flutuante
  const selectedComposeReservation = useMemo(() => {
    if (composeReservationId === "none") return null
    return activeReservations.find(r => String(r.id) === String(composeReservationId) || r.code === composeReservationId) || null
  }, [composeReservationId, activeReservations])

  const counts = useMemo(() => {
    const inbox = systemFolders.find(f => f.id === "inbox")
    const queue = systemFolders.find(f => f.id === "queue")
    const failed = systemFolders.find(f => f.id === "failed")
    const drafts = systemFolders.find(f => f.id === "drafts")
    return {
      inboxUnread: Number(inbox?.unread || 0),
      inboxTotal: Number(inbox?.total || 0),
      queueTotal: Number(queue?.total || 0),
      failedTotal: Number(failed?.total || 0),
      draftsTotal: Number(drafts?.total || 0)
    }
  }, [systemFolders])

  const activeFolderLabel = useMemo(() => {
    if (selectedLabelId) {
      return `Etiqueta: ${labelsById[selectedLabelId]?.name || ""}`
    }
    return (
      systemFolders.find(f => f.id === selectedFolder)?.name ||
      customFolders.find(f => f.id === selectedFolder)?.name ||
      "Caixa de Entrada"
    )
  }, [selectedLabelId, labelsById, systemFolders, customFolders, selectedFolder])

  const handleSelectComposeReservation = useStableCallback((val: string) => {
    setComposeReservationId(val)
    if (composeTemplateKey !== "custom") {
      applyComposerTemplate(composeTemplateKey, val)
    } else if (val !== "none") {
      applyComposerTemplate("portaria", val)
    }
  })

  const isEmailOverlayOpen =
    composeOpen ||
    configModalOpen ||
    newFolderModalOpen ||
    newLabelModalOpen ||
    testModalOpen

  return (
    <Shell>
      <div
        className={`flex flex-col w-full px-2 pt-2 pb-1.5 md:px-4 md:py-3 overflow-hidden select-none ${
          isFullscreenApp
            ? "fixed inset-0 z-40 h-[100dvh] bg-background"
            : "-mb-20 md:mb-0 h-[calc(100dvh-7.5rem)] md:flex-1 md:min-h-0 md:h-full min-h-[420px] md:min-h-[520px]"
        }`}
      >
        <FrozenSlot
          freeze={isEmailOverlayOpen}
          deps={[
            mobileView,
            mobileDrawerOpen,
            sidebarCollapsed,
            readingMaximized,
            isFullscreenApp,
            shellSidebarPinned,
            webmailStatus,
            togglingEngine,
            systemFolders,
            customFolders,
            labels,
            selectedFolder,
            selectedLabelId,
            quickFilter,
            searchQuery,
            messages,
            loadingMessages,
            syncingRemote,
            selectedIds,
            activeMessageId,
            messageDetail,
            threadMessages,
            expandedThreadIds,
            loadingDetail,
            quickReplyOpen,
            quickReplyText,
            sendingQuickReply,
            dispatchingQueueId,
            resendingCommId,
            counts,
            activeFolderLabel,
            composeOpen,
          ]}
          render={() => (
            <>
        {/* ════════════════════════════════════════════════════════════════════
            TOPBAR INTEGRADA (WEB & MOBILE): STATUS DO MOTOR, ZOHO API & AÇÕES
           ════════════════════════════════════════════════════════════════════ */}
        <div
          className={`flex items-center justify-between gap-2 pb-2 mb-2 border-b border-border shrink-0 transition-all ${
            !shellSidebarPinned && !isFullscreenApp ? "md:pl-20" : ""
          } ${mobileView === "detail" ? "hidden md:flex" : "flex"}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {/* Botão Mobile/Tablet/Compacto para abrir Gaveta de Pastas e Etiquetas */}
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className={`${
                shellSidebarPinned && !isFullscreenApp ? "xl:hidden" : "lg:hidden"
              } relative p-2 rounded-xl border border-border bg-card hover:bg-muted text-foreground shrink-0 shadow-2xs`}
              title="Pastas, Etiquetas e Caixas"
            >
              <FolderOpen className="w-4 h-4 text-primary" />
              {(counts.inboxUnread || 0) > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center">
                  {counts.inboxUnread}
                </span>
              )}
            </button>

            <div className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-slate-900 dark:bg-amber-500/20 text-white dark:text-amber-400 hidden sm:flex items-center justify-center shadow-2xs shrink-0">
              <Mail className="w-4 h-4" />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
                <h1 className="text-sm md:text-base font-bold tracking-tight text-foreground leading-none truncate">
                  CorpFlats Webmail
                </h1>
                <Badge
                  variant="outline"
                  onClick={() => setConfigModalOpen(true)}
                  className={`cursor-pointer text-[9.5px] md:text-[10px] px-1.5 md:px-2 py-0 h-4.5 md:h-5 font-semibold gap-1 rounded-full transition-colors shrink-0 ${
                    webmailStatus.oauthConnected
                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800"
                      : "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      webmailStatus.oauthConnected ? "bg-emerald-500" : "bg-sky-500"
                    }`}
                  />
                  <span className="hidden sm:inline">
                    {webmailStatus.oauthConnected
                      ? "Zoho REST API Conectada"
                      : "Zoho SMTP Ativo • Configurar OAuth2"}
                  </span>
                  <span className="sm:hidden">
                    {webmailStatus.oauthConnected ? "Zoho API" : "SMTP Ativo"}
                  </span>
                </Badge>
              </div>
              <p className="text-[10px] md:text-[11px] text-muted-foreground mt-0.5 font-mono truncate hidden sm:block">
                {webmailStatus.primaryEmailAddress || "reservas@corpflats.com.br"} • Recepção:{" "}
                {webmailStatus.receptionEmail}
              </p>
              <p className="text-[10px] text-muted-foreground mt-0.5 font-semibold truncate sm:hidden">
                {activeFolderLabel} ({messages.length})
              </p>
            </div>
          </div>

          {/* Controles Operacionais Direitos */}
          <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
            {/* Switch do Motor Automático Preservado */}
            <div className="flex items-center gap-1.5 bg-card px-2 py-1 rounded-xl border border-border shadow-2xs">
              <div className="flex items-center gap-1">
                {webmailStatus.engineEnabled ? (
                  <Play className="w-3 h-3 md:w-3.5 md:h-3.5 text-emerald-600 fill-emerald-600 shrink-0" />
                ) : (
                  <Pause className="w-3 h-3 md:w-3.5 md:h-3.5 text-amber-500 fill-amber-500 shrink-0" />
                )}
                <span className="text-[10px] md:text-[11px] font-bold text-foreground whitespace-nowrap">
                  <span className="hidden sm:inline">Motor </span>
                  {webmailStatus.engineEnabled ? "Ativo" : "Pausado"}
                </span>
              </div>
              <Switch
                checked={webmailStatus.engineEnabled !== false}
                disabled={togglingEngine}
                onCheckedChange={handleToggleEngine}
                className="scale-75 md:scale-90 data-[state=checked]:bg-emerald-600"
              />
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocation("/jornada-reservas")}
              className="hidden sm:inline-flex h-8 text-[11px] font-semibold gap-1.5 rounded-xl bg-amber-500/10 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 px-2.5"
              title="Mapa da Jornada"
            >
              <Workflow className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Mapa da Jornada</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setTestModalOpen(true)}
              className="hidden sm:inline-flex h-8 text-[11px] font-semibold gap-1.5 rounded-xl px-2.5"
              title="Testar Disparo SMTP"
            >
              <Send className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="hidden lg:inline">Testar SMTP</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfigModalOpen(true)}
              className="h-8 text-[11px] font-semibold gap-1.5 rounded-xl px-2 md:px-2.5"
              title="Configurar Zoho API & SMTP"
            >
              <Settings className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Zoho API & SMTP</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsFullscreenApp(prev => !prev)}
              className="hidden md:inline-flex h-8 w-8 p-0 rounded-xl shrink-0"
              title={isFullscreenApp ? "Sair da Tela Cheia" : "Expandir Webmail em Tela Cheia"}
            >
              {isFullscreenApp ? (
                <Minimize2 className="w-3.5 h-3.5 text-primary" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </Button>
          </div>
        </div>

        {/* ════════════════════════════════════════════════════════════════════
            GAVETA DESLIZANTE MOBILE/TABLET (PASTAS, ETIQUETAS & ATALHOS)
           ════════════════════════════════════════════════════════════════════ */}
        {mobileDrawerOpen && (
          <div
            className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs ${
              shellSidebarPinned && !isFullscreenApp ? "xl:hidden" : "lg:hidden"
            } flex`}
            onClick={() => setMobileDrawerOpen(false)}
          >
            <div
              className="w-[285px] max-w-[85vw] h-full bg-card border-r border-border shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-left duration-200"
              onClick={e => e.stopPropagation()}
            >
              <div className="p-3.5 border-b border-border flex items-center justify-between gap-2 bg-muted/20">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-slate-900 dark:bg-amber-500/20 text-white dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Mail className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-foreground truncate">CorpFlats Webmail</div>
                    <div className="text-[10px] text-muted-foreground font-mono truncate">
                      {webmailStatus.primaryEmailAddress || "reservas@corpflats.com.br"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 border-b border-border space-y-2">
                <Button
                  onClick={() => {
                    setMobileDrawerOpen(false)
                    openComposer({ mode: "new" })
                  }}
                  className="w-full h-10 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 dark:text-slate-950 text-white font-bold text-xs gap-2 shadow-sm"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>Escrever E-mail</span>
                </Button>
              </div>

              <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
                {/* Caixas do Sistema */}
                <div className="space-y-0.5">
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80">
                    Caixas & Motor
                  </div>
                  {systemFolders.map(fld => {
                    const isActive = selectedFolder === fld.id && !selectedLabelId
                    const badgeCount = fld.badgeType === "unread" ? fld.unread : fld.total
                    return (
                      <button
                        key={fld.id}
                        type="button"
                        onClick={() => {
                          setSelectedLabelId("")
                          setSelectedFolder(fld.id)
                          setQuickFilter("all")
                          setMobileView("list")
                          setMobileDrawerOpen(false)
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-all ${
                          isActive
                            ? "bg-primary/12 text-primary font-bold shadow-2xs"
                            : "text-foreground/85 hover:bg-muted/70 font-medium"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {renderFolderIcon(fld.icon, isActive, fld.accent)}
                          <span className="truncate">{fld.name}</span>
                        </div>
                        {badgeCount > 0 && fld.badgeType !== "none" && (
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                              (fld.id === "inbox" || fld.id === "newsletters") && fld.unread > 0
                                ? "bg-blue-600 text-white"
                                : fld.accent === "amber"
                                ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                                : fld.accent === "rose"
                                ? "bg-rose-600 text-white"
                                : isActive
                                ? "bg-primary/20 text-primary"
                                : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {badgeCount}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>

                {/* Etiquetas Coloridas (Exclusivas para Recebidos) */}
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between px-2.5 py-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80">
                      Etiquetas (Recebidos)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileDrawerOpen(false)
                        setNewLabelModalOpen(true)
                      }}
                      className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {labels.map(lb => {
                    const isActive = selectedLabelId === lb.id
                    return (
                      <button
                        key={lb.id}
                        type="button"
                        onClick={() => {
                          if (selectedLabelId === lb.id) setSelectedLabelId("")
                          else setSelectedLabelId(lb.id)
                          setQuickFilter("all")
                          setMobileView("list")
                          setMobileDrawerOpen(false)
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-all ${
                          isActive
                            ? "bg-primary/12 text-primary font-bold"
                            : "text-foreground/85 hover:bg-muted/70 font-medium"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: lb.color || "#10B981" }}
                          />
                          <span className="truncate">{lb.name}</span>
                        </div>
                        {lb.total > 0 && (
                          <span className="text-[10px] text-muted-foreground font-semibold">{lb.total}</span>
                        )}
                      </button>
                    )
                  })}
                </div>

                {/* Pastas Personalizadas (exibida apenas se houver pastas criadas pelo usuário) */}
                {customFolders.length > 0 ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between px-2.5 py-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80">
                        Pastas Personalizadas
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileDrawerOpen(false)
                          setNewFolderModalOpen(true)
                        }}
                        className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {customFolders.map(cf => {
                      const isActive = selectedFolder === cf.id && !selectedLabelId
                      return (
                        <button
                          key={cf.id}
                          type="button"
                          onClick={() => {
                            setSelectedLabelId("")
                            setSelectedFolder(cf.id)
                            setQuickFilter("all")
                            setMobileView("list")
                            setMobileDrawerOpen(false)
                          }}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-all ${
                            isActive
                              ? "bg-primary/12 text-primary font-bold"
                              : "text-foreground/85 hover:bg-muted/70 font-medium"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: cf.color || "#6366F1" }}
                            />
                            <span className="truncate">{cf.name}</span>
                          </div>
                          {cf.total > 0 && (
                            <span className="text-[10px] text-muted-foreground font-semibold">{cf.total}</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="px-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileDrawerOpen(false)
                        setNewFolderModalOpen(true)
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>+ Criar Pasta Personalizada</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Rodapé da Gaveta com Atalhos Operacionais */}
              <div className="p-2.5 border-t border-border bg-muted/20 grid grid-cols-2 gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMobileDrawerOpen(false)
                    setTestModalOpen(true)
                  }}
                  className="h-8 text-[11px] font-semibold gap-1.5 rounded-xl"
                >
                  <Send className="w-3 h-3 text-primary" />
                  <span>Testar SMTP</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMobileDrawerOpen(false)
                    setLocation("/jornada-reservas")
                  }}
                  className="h-8 text-[11px] font-semibold gap-1.5 rounded-xl text-amber-700 dark:text-amber-300"
                >
                  <Workflow className="w-3 h-3" />
                  <span>Jornada</span>
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════
            CONTAINER PRINCIPAL 3-PANE SPLIT VIEW (RESPONSIVO WEB & MOBILE)
           ════════════════════════════════════════════════════════════════════ */}
        <div className="flex-1 min-h-0 flex rounded-2xl border border-border bg-card shadow-xs overflow-hidden relative">
          {/* ──────────────────────────────────────────────────────────────────
              COLUNA 1 (DESKTOP lg+): SIDEBAR DE PASTAS E ETIQUETAS (COLAPSÁVEL)
             ────────────────────────────────────────────────────────────────── */}
          <aside
            className={`${
              shellSidebarPinned && !isFullscreenApp ? "hidden xl:flex" : "hidden lg:flex"
            } flex-col h-full shrink-0 border-r border-border bg-muted/20 overflow-hidden transition-all duration-200 ${
              sidebarCollapsed
                ? "w-[58px]"
                : shellSidebarPinned && !isFullscreenApp
                ? "w-[185px] 2xl:w-[220px]"
                : "w-[200px] xl:w-[230px]"
            }`}
          >
            {/* Botão Primário + Escrever + Botão Colapsar */}
            <div className="p-2.5 shrink-0 flex items-center gap-1.5">
              {sidebarCollapsed ? (
                <Button
                  onClick={() => openComposer({ mode: "new" })}
                  className="w-10 h-10 p-0 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 dark:text-slate-950 text-white shadow-sm mx-auto"
                  title="Escrever E-mail"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                </Button>
              ) : (
                <Button
                  onClick={() => openComposer({ mode: "new" })}
                  className="flex-1 h-9 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 dark:text-slate-950 text-white font-bold text-xs gap-1.5 shadow-sm transition-all"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span className="truncate">Escrever E-mail</span>
                </Button>
              )}
              <button
                type="button"
                onClick={() => setSidebarCollapsed(prev => !prev)}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted shrink-0"
                title={sidebarCollapsed ? "Expandir pastas" : "Recolher barra de pastas"}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
            </div>

            {/* Lista de Caixas do Sistema + Etiquetas (Recebidos) + Pastas Personalizadas */}
            <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-4">
              {/* Caixas do Sistema */}
              <div className="space-y-0.5">
                {!sidebarCollapsed && (
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80">
                    Caixas & Motor
                  </div>
                )}
                {systemFolders.map(fld => {
                  const isActive = selectedFolder === fld.id && !selectedLabelId
                  const badgeCount = fld.badgeType === "unread" ? fld.unread : fld.total
                  return (
                    <button
                      key={fld.id}
                      type="button"
                      title={fld.name}
                      onClick={() => {
                        setSelectedLabelId("")
                        setSelectedFolder(fld.id)
                        setQuickFilter("all")
                      }}
                      className={`w-full flex items-center ${
                        sidebarCollapsed ? "justify-center px-1 py-2" : "justify-between px-2.5 py-1.5"
                      } rounded-xl text-xs transition-all relative ${
                        isActive
                          ? "bg-primary/12 text-primary font-bold shadow-2xs"
                          : "text-foreground/85 hover:bg-muted/70 font-medium"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {renderFolderIcon(fld.icon, isActive, fld.accent)}
                        {!sidebarCollapsed && <span className="truncate">{fld.name}</span>}
                      </div>
                      {badgeCount > 0 && fld.badgeType !== "none" && !sidebarCollapsed && (
                        <span
                          className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                            (fld.id === "inbox" || fld.id === "newsletters") && fld.unread > 0
                              ? "bg-blue-600 text-white"
                              : fld.accent === "amber"
                              ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                              : fld.accent === "rose"
                              ? "bg-rose-600 text-white"
                              : isActive
                              ? "bg-primary/20 text-primary"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {badgeCount}
                        </span>
                      )}
                      {badgeCount > 0 && fld.badgeType !== "none" && sidebarCollapsed && (
                        <span className="w-2 h-2 rounded-full bg-blue-600 absolute top-1.5 right-1.5" />
                      )}
                    </button>
                  )
                })}
              </div>

              {/* Etiquetas Coloridas (Exclusivas para Recebidos) */}
              {!sidebarCollapsed && (
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between px-2.5 py-1">
                    <span
                      className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80"
                      title="Etiquetas inteligentes aplicadas exclusivamente aos e-mails recebidos"
                    >
                      Etiquetas (Recebidos)
                    </span>
                    <button
                      type="button"
                      onClick={() => setNewLabelModalOpen(true)}
                      className="text-muted-foreground hover:text-foreground p-0.5 rounded-md hover:bg-muted"
                      title="Nova Etiqueta"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {labels.map(lb => {
                    const isActive = selectedLabelId === lb.id
                    return (
                      <button
                        key={lb.id}
                        type="button"
                        onClick={() => {
                          if (selectedLabelId === lb.id) setSelectedLabelId("")
                          else setSelectedLabelId(lb.id)
                          setQuickFilter("all")
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                          isActive
                            ? "bg-primary/12 text-primary font-bold"
                            : "text-foreground/85 hover:bg-muted/70 font-medium"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: lb.color || "#10B981" }}
                          />
                          <span className="truncate">{lb.name}</span>
                        </div>
                        {lb.total > 0 && (
                          <span className="text-[10px] text-muted-foreground font-semibold">{lb.total}</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Pastas Personalizadas */}
              {!sidebarCollapsed && (
                customFolders.length > 0 ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between px-2.5 py-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80">
                        Pastas
                      </span>
                      <button
                        type="button"
                        onClick={() => setNewFolderModalOpen(true)}
                        className="text-muted-foreground hover:text-foreground p-0.5 rounded-md hover:bg-muted"
                        title="Criar Nova Pasta"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {customFolders.map(cf => {
                      const isActive = selectedFolder === cf.id && !selectedLabelId
                      return (
                        <button
                          key={cf.id}
                          type="button"
                          onClick={() => {
                            setSelectedLabelId("")
                            setSelectedFolder(cf.id)
                            setQuickFilter("all")
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                            isActive
                              ? "bg-primary/12 text-primary font-bold"
                              : "text-foreground/85 hover:bg-muted/70 font-medium"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: cf.color || "#6366F1" }}
                            />
                            <span className="truncate">{cf.name}</span>
                          </div>
                          {cf.total > 0 && (
                            <span className="text-[10px] text-muted-foreground font-semibold">{cf.total}</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="px-1 pt-1">
                    <button
                      type="button"
                      onClick={() => setNewFolderModalOpen(true)}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span className="truncate">+ Nova Pasta</span>
                    </button>
                  </div>
                )
              )}
            </div>
          </aside>

          {/* ──────────────────────────────────────────────────────────────────
              COLUNA 2: LISTA DE E-MAILS / THREADS (RESPONSIVA MOBILE & WEB)
             ────────────────────────────────────────────────────────────────── */}
          <section
            className={`${
              mobileView === "list" ? "flex w-full" : "hidden"
            } ${
              readingMaximized && messageDetail
                ? "md:hidden"
                : shellSidebarPinned && !isFullscreenApp
                ? "md:flex md:w-[275px] lg:w-[295px] xl:w-[320px] 2xl:w-[375px]"
                : "md:flex md:w-[300px] lg:w-[330px] xl:w-[370px] 2xl:w-[405px]"
            } shrink-0 md:border-r border-border flex-col h-full bg-background overflow-hidden`}
          >
            {/* Barra Horizontal de Pastas Rápidas para Mobile, Tablet & Compacto */}
            <div
              className={`${
                shellSidebarPinned && !isFullscreenApp ? "xl:hidden" : "lg:hidden"
              } px-2.5 pt-2 pb-1.5 border-b border-border bg-muted/25 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0`}
            >
              {systemFolders.map(fld => {
                const isActive = selectedFolder === fld.id && !selectedLabelId
                const badgeCount = fld.badgeType === "unread" ? fld.unread : fld.total
                return (
                  <button
                    key={fld.id}
                    type="button"
                    onClick={() => {
                      setSelectedLabelId("")
                      setSelectedFolder(fld.id)
                      setQuickFilter("all")
                    }}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all shrink-0 ${
                      isActive
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "bg-card text-foreground/80 border border-border/70 hover:bg-muted"
                    }`}
                  >
                    <span>
                      {fld.id === "inbox"
                        ? "Entrada"
                        : fld.id === "newsletters"
                        ? "Promos"
                        : fld.id === "queue"
                        ? "Fila"
                        : fld.id === "failed"
                        ? "Falhas"
                        : fld.id === "starred"
                        ? "Estrela"
                        : fld.id === "all"
                        ? "Todos"
                        : fld.name}
                    </span>
                    {badgeCount > 0 && fld.badgeType !== "none" && (
                      <span
                        className={`text-[9.5px] px-1.5 rounded-full font-bold ${
                          isActive ? "bg-white/25 text-white" : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                className="px-2.5 py-1 rounded-xl text-[11px] font-semibold whitespace-nowrap flex items-center gap-1 bg-card text-primary border border-primary/30 shrink-0"
              >
                <Tag className="w-3 h-3" />
                <span>Pastas & Etiquetas</span>
              </button>
            </div>

            {/* Barra de Busca Instantânea + Quick Toggles Contextuais */}
            <div className="p-2.5 border-b border-border space-y-2 shrink-0 bg-card/50">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Buscar remetente, assunto, #RES ou Flat..."
                  className="pl-8 pr-7 h-8 text-xs rounded-xl bg-background"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Pílulas de Filtro Rápido Contextuais */}
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                {contextualQuickFilterPills.map(pill => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setQuickFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      quickFilter === pill.id
                        ? "bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950"
                        : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Barra de Ações em Massa (Bulk Actions Toolbar) */}
            <div className="px-3 py-1.5 border-b border-border bg-muted/30 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs shrink-0"
                  title="Selecionar todos"
                >
                  {allSelected ? (
                    <CheckSquare className="w-4 h-4 text-primary" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>

                {selectedIds.length > 0 ? (
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-bold text-primary mr-1">
                      {selectedIds.length} sel.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        executeBulkAction(selectedIds, "markAsRead", { toastMsg: "Marcados como lidos" })
                      }
                      className="p-1 rounded-lg hover:bg-muted text-foreground"
                      title="Marcar como lido"
                    >
                      <MailOpen className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        executeBulkAction(selectedIds, "markAsUnread", {
                          toastMsg: "Marcados como não lidos"
                        })
                      }
                      className="p-1 rounded-lg hover:bg-muted text-foreground"
                      title="Marcar como não lido"
                    >
                      <Mail className="w-3.5 h-3.5" />
                    </button>
                    {selectedFolder === "trash" ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            executeBulkAction(selectedIds, "moveToInbox", {
                              toastMsg: "Restaurados para a Caixa de Entrada"
                            })
                          }
                          className="p-1 rounded-lg hover:bg-emerald-500/15 text-emerald-600"
                          title="Restaurar para a Caixa de Entrada"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            executeBulkAction(selectedIds, "deleteForever", {
                              toastMsg: "Excluídos permanentemente"
                            })
                          }
                          className="p-1 rounded-lg hover:bg-rose-500/15 text-rose-600"
                          title="Excluir Permanentemente"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            executeBulkAction(selectedIds, "archive", { toastMsg: "Conversas arquivadas" })
                          }
                          className="p-1 rounded-lg hover:bg-muted text-foreground"
                          title="Arquivar"
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            executeBulkAction(selectedIds, "trash", { toastMsg: "Movidos para a lixeira" })
                          }
                          className="p-1 rounded-lg hover:bg-rose-500/15 text-rose-600"
                          title="Excluir"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] font-semibold text-muted-foreground truncate">
                      {activeFolderLabel} ({messages.length})
                    </span>
                    {syncingRemote && (
                      <span className="text-[10px] font-medium text-primary/80 animate-pulse shrink-0">
                        • Atualizando
                      </span>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => fetchMessages(true)}
                disabled={loadingMessages || syncingRemote}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors shrink-0"
                title="Sincronizar Agora com Zoho Mail"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingMessages || syncingRemote ? "animate-spin text-primary" : ""}`}
                />
              </button>
            </div>

            {/* Aviso Contextual se estiver na pasta Fila Agendada e o Motor estiver Pausado */}
            {selectedFolder === "queue" && !webmailStatus.engineEnabled && (
              <div className="px-3 py-2 bg-amber-500/15 border-b border-amber-300 dark:border-amber-800 flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300 shrink-0">
                <span className="font-medium">⏸️ Motor automático pausado.</span>
                <button
                  type="button"
                  onClick={() => handleToggleEngine(true)}
                  className="font-bold underline hover:opacity-80 shrink-0"
                >
                  Ativar agora
                </button>
              </div>
            )}

            {/* Lista de Cards de Linha do E-mail */}
            <div className="flex-1 overflow-y-auto divide-y divide-border/70 pb-16 md:pb-0">
              {loadingMessages || (messages.length === 0 && syncingRemote) ? (
                <div className="p-6 space-y-3">
                  {[1, 2, 3, 4, 5].map(n => (
                    <div key={n} className="animate-pulse flex items-start gap-3">
                      <div className="w-8 h-8 rounded-full bg-muted shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3 bg-muted rounded w-2/3" />
                        <div className="h-2.5 bg-muted rounded w-full" />
                        <div className="h-2 bg-muted rounded w-1/2" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : messages.length === 0 ? (
                <div className="p-10 text-center text-muted-foreground">
                  <Inbox className="w-9 h-9 mx-auto text-muted-foreground/30 mb-2.5" />
                  <p className="text-xs font-bold text-foreground">Nenhuma mensagem nesta visualização</p>
                  <p className="text-[11px] mt-1">
                    {searchQuery
                      ? "Tente ajustar o termo pesquisado ou limpar os filtros rápidos."
                      : "Sua caixa está limpa e organizada."}
                  </p>
                </div>
              ) : (
                messages.map(item => {
                  const isSelected = selectedIds.includes(item.id)
                  const isActive = activeMessageId === item.id
                  const isUnread = !item.isRead
                  const isScheduled = item.status === "scheduled" || item.folder === "queue"
                  const isFailed = item.status === "failed"
                  const isDraft = item.status === "draft" || item.folder === "drafts"

                  const displayParty =
                    item.direction === "inbound"
                      ? item.fromName || item.fromEmail
                      : `Para: ${item.recipient || "(Sem destinatário)"}`

                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        if (isDraft) {
                          openComposer({ mode: "draft", sourceMessage: item })
                        } else {
                          openMessageDetail(item.id, true, true)
                        }
                      }}
                      className={`group relative px-3 py-2.5 cursor-pointer transition-colors flex items-start gap-2.5 ${
                        isActive
                          ? "bg-primary/10 dark:bg-primary/15"
                          : isSelected
                          ? "bg-primary/5"
                          : isUnread
                          ? "bg-blue-50/45 dark:bg-blue-950/20 hover:bg-muted/70"
                          : "bg-background hover:bg-muted/50"
                      }`}
                    >
                      {/* Indicador lateral azul para Não Lidos */}
                      {isUnread && (
                        <span className="w-1 h-full bg-blue-600 absolute left-0 top-0 bottom-0" />
                      )}

                      {/* Coluna Esquerda do Card: Checkbox + Estrela + Avatar */}
                      <div className="flex flex-col items-center gap-1.5 pt-0.5 shrink-0">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={e => toggleSelectOne(item.id, e)}
                            className="text-muted-foreground hover:text-foreground p-0.5"
                          >
                            {isSelected ? (
                              <CheckSquare className="w-3.5 h-3.5 text-primary" />
                            ) : (
                              <Square className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation()
                              executeBulkAction([item.id], item.isStarred ? "unstar" : "star")
                            }}
                            className="text-muted-foreground hover:text-amber-500 p-0.5"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                item.isStarred ? "fill-amber-400 text-amber-500" : "opacity-50 group-hover:opacity-100"
                              }`}
                            />
                          </button>
                        </div>

                        <div
                          className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold ${getAvatarColor(
                            item.direction === "inbound" ? item.fromEmail : item.recipient
                          )}`}
                        >
                          {getInitials(item.direction === "inbound" ? item.fromName || item.fromEmail : item.recipient)}
                        </div>
                      </div>

                      {/* Conteúdo Central do Card */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isUnread && (
                              <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
                            )}
                            <span
                              className={`text-xs truncate ${
                                isUnread
                                  ? "font-bold text-[#111827] dark:text-white"
                                  : "font-medium text-[#4B5563] dark:text-slate-300"
                              }`}
                            >
                              {displayParty}
                            </span>
                            {item.threadCount > 1 && (
                              <span className="text-[10px] font-bold px-1 rounded bg-muted text-muted-foreground shrink-0">
                                {item.threadCount}
                              </span>
                            )}
                          </div>

                          <span
                            className={`text-[10px] whitespace-nowrap shrink-0 ${
                              isUnread ? "font-bold text-blue-600 dark:text-blue-400" : "text-muted-foreground"
                            }`}
                          >
                            {formatSmartDate(item.scheduledFor || item.created_at)}
                          </span>
                        </div>

                        {/* Linha de Assunto */}
                        <div className="flex items-center gap-1 mt-0.5">
                          <span
                            className={`text-xs truncate ${
                              isUnread
                                ? "font-semibold text-[#111827] dark:text-slate-100"
                                : "font-normal text-[#374151] dark:text-slate-300"
                            }`}
                          >
                            {item.subject}
                          </span>
                          {(item.hasAttachments || item.matchedReservation?.attachmentsAvailableCount > 0) && (
                            <Paperclip className="w-3 h-3 text-muted-foreground shrink-0" />
                          )}
                        </div>

                        {/* Snippet de 1 linha */}
                        <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {item.snippet || "Sem pré-visualização de texto."}
                        </p>

                        {/* Badges Inferiores: Reserva Vinculada, Status da Fila/Erro e Etiquetas */}
                        <div className="flex items-center gap-1 flex-wrap mt-1.5">
                          {item.matchedReservation && (
                            <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.2 rounded-md bg-slate-900/8 dark:bg-white/10 text-foreground border border-border">
                              <Building2 className="w-2.5 h-2.5 text-amber-600" />
                              Flat {item.matchedReservation.flatNumber} • #{item.matchedReservation.code}
                            </span>
                          )}

                          {isScheduled && (
                            <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.2 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              ⏳ Agendado
                            </span>
                          )}

                          {isFailed && (
                            <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.2 rounded-md bg-rose-500/15 text-rose-600 dark:text-rose-400">
                              ⚠️ Falha SMTP
                            </span>
                          )}

                          {isDraft && (
                            <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.2 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300">
                              📝 Rascunho
                            </span>
                          )}

                          {Array.isArray(item.labels) &&
                            item.labels.slice(0, 3).map((lid: string) => {
                              const lb = labelsById[lid]
                              if (!lb) return null
                              return (
                                <span
                                  key={lid}
                                  className="text-[9.5px] font-bold px-1.5 py-0.2 rounded-md"
                                  style={{
                                    backgroundColor: `${lb.color}20`,
                                    color: lb.color
                                  }}
                                >
                                  {lb.name}
                                </span>
                              )
                            })}
                        </div>

                        {/* Botões Diretos Visíveis no Mobile para Fila Agendada ou Falha SMTP (Sem depender de Hover) */}
                        {((isScheduled && item.queueId) || (isFailed && item.communicationId)) && (
                          <div
                            onClick={e => e.stopPropagation()}
                            className="flex md:hidden items-center gap-1.5 mt-2 pt-1.5 border-t border-border/50"
                          >
                            {isScheduled && item.queueId && (
                              <>
                                <button
                                  type="button"
                                  disabled={dispatchingQueueId === item.queueId}
                                  onClick={e => handleQueueSendNow(item.queueId, e)}
                                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-bold flex items-center gap-1"
                                >
                                  <Send className="w-2.5 h-2.5" />
                                  <span>Enviar Agora</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={e => handleCancelQueueItem(item.queueId, e)}
                                  className="px-2 py-1 rounded-lg bg-rose-500/10 text-rose-600 text-[10px] font-bold flex items-center gap-1"
                                >
                                  <Trash2 className="w-2.5 h-2.5" />
                                  <span>Cancelar</span>
                                </button>
                              </>
                            )}
                            {isFailed && item.communicationId && (
                              <button
                                type="button"
                                disabled={resendingCommId === item.communicationId}
                                onClick={e => handleResendFailed(item.communicationId, e)}
                                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-bold flex items-center gap-1"
                              >
                                <RefreshCw className="w-2.5 h-2.5" />
                                <span>Reenviar Agora</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Hover Quick Actions (Desktop) */}
                      <div
                        onClick={e => e.stopPropagation()}
                        className="hidden md:group-hover:flex items-center gap-1 absolute right-2 top-2 bg-card/95 backdrop-blur-xs border border-border shadow-sm rounded-xl px-1.5 py-1 z-10"
                      >
                        {isScheduled && item.queueId ? (
                          <>
                            <button
                              type="button"
                              disabled={dispatchingQueueId === item.queueId}
                              onClick={e => handleQueueSendNow(item.queueId, e)}
                              className="px-2 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-bold flex items-center gap-1"
                              title="Antecipar e Enviar Agora"
                            >
                              <Send className="w-2.5 h-2.5" />
                              <span>Enviar Agora</span>
                            </button>
                            <button
                              type="button"
                              onClick={e => handleCancelQueueItem(item.queueId, e)}
                              className="p-1 rounded-lg hover:bg-rose-500/15 text-rose-600"
                              title="Cancelar Agendamento"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : isFailed && item.communicationId ? (
                          <button
                            type="button"
                            disabled={resendingCommId === item.communicationId}
                            onClick={e => handleResendFailed(item.communicationId, e)}
                            className="px-2 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-bold flex items-center gap-1"
                            title="Reenviar E-mail"
                          >
                            <RefreshCw className="w-2.5 h-2.5" />
                            <span>Reenviar</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                executeBulkAction([item.id], "archive", { toastMsg: "Arquivado" })
                              }
                              className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground"
                              title="Arquivar"
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                executeBulkAction([item.id], item.isRead ? "markAsUnread" : "markAsRead")
                              }
                              className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground"
                              title={item.isRead ? "Marcar como não lido" : "Marcar como lido"}
                            >
                              {item.isRead ? (
                                <Mail className="w-3.5 h-3.5" />
                              ) : (
                                <MailOpen className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                executeBulkAction(
                                  [item.id],
                                  selectedFolder === "trash" ? "deleteForever" : "trash",
                                  {
                                    toastMsg:
                                      selectedFolder === "trash"
                                        ? "Excluído permanentemente"
                                        : "Movido para a lixeira"
                                  }
                                )
                              }
                              className="p-1 rounded-lg hover:bg-rose-500/15 text-rose-600"
                              title={selectedFolder === "trash" ? "Excluir Permanentemente" : "Excluir"}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </section>

          {/* ──────────────────────────────────────────────────────────────────
              COLUNA 3: PAINEL DE LEITURA E CONVERSA EM THREAD (MOBILE & WEB)
             ────────────────────────────────────────────────────────────────── */}
          <main
            className={`${
              mobileView === "detail"
                ? "fixed inset-0 z-[45] md:static md:z-auto flex w-full"
                : "hidden md:flex"
            } flex-1 min-w-0 flex-col h-full bg-card overflow-hidden`}
          >
            {!messageDetail ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 md:p-12 text-center text-muted-foreground">
                <div className="w-14 h-14 rounded-2xl bg-muted/60 flex items-center justify-center mb-3">
                  <Mail className="w-6 h-6 text-muted-foreground/50" />
                </div>
                <p className="text-sm font-bold text-foreground">Selecione um e-mail para leitura</p>
                <p className="text-xs mt-1 max-w-sm">
                  Visualize o histórico em conversa, anexos FNRH, vínculo com reservas ou clique em{" "}
                  <strong>+ Escrever E-mail</strong>.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setMobileView("list")}
                  className="mt-4 md:hidden rounded-xl text-xs gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Voltar para a Lista</span>
                </Button>
              </div>
            ) : (
              <>
                {/* Barra de Navegação Mobile (< md) no Topo da Leitura */}
                <div className="md:hidden px-2.5 py-2 border-b border-border flex items-center justify-between gap-1.5 bg-muted/25 shrink-0">
                  <button
                    type="button"
                    onClick={() => setMobileView("list")}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-card border border-border text-xs font-bold text-foreground shadow-2xs active:scale-95 transition-transform"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 text-primary" />
                    <span>Voltar</span>
                  </button>

                  <div className="flex items-center gap-1">
                    {/* Anterior / Próximo na Lista */}
                    <button
                      type="button"
                      disabled={activeMessageIndex <= 0}
                      onClick={() => navigateAdjacentMessage(-1)}
                      className="p-1.5 rounded-xl border border-border bg-card disabled:opacity-35 text-foreground"
                      title="Mensagem anterior"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={activeMessageIndex < 0 || activeMessageIndex >= messages.length - 1}
                      onClick={() => navigateAdjacentMessage(1)}
                      className="p-1.5 rounded-xl border border-border bg-card disabled:opacity-35 text-foreground"
                      title="Próxima mensagem"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        executeBulkAction([messageDetail.id], "archive", { toastMsg: "Conversa arquivada" })
                      }
                      className="p-1.5 rounded-xl border border-border bg-card text-foreground"
                      title="Arquivar"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>

                    <Select
                      value=""
                      onValueChange={val =>
                        executeBulkAction([messageDetail.id], "moveToFolder", {
                          targetFolderId: val,
                          toastMsg: "Movido para a pasta"
                        })
                      }
                    >
                      <SelectTrigger className="h-7 w-8 px-1.5 rounded-xl border border-border bg-card justify-center [&>svg:last-child]:hidden">
                        <FolderInput className="w-3.5 h-3.5 text-muted-foreground" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="inbox">📥 Caixa de Entrada</SelectItem>
                        <SelectItem value="archive">🗄️ Arquivo</SelectItem>
                        {customFolders.map(cf => (
                          <SelectItem key={cf.id} value={cf.id}>
                            📁 {cf.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select
                      value=""
                      onValueChange={val =>
                        executeBulkAction([messageDetail.id], "applyLabel", {
                          labelId: val,
                          toastMsg: "Etiqueta aplicada"
                        })
                      }
                    >
                      <SelectTrigger className="h-7 w-8 px-1.5 rounded-xl border border-border bg-card justify-center [&>svg:last-child]:hidden">
                        <Tag className="w-3.5 h-3.5 text-muted-foreground" />
                      </SelectTrigger>
                      <SelectContent>
                        {labels.map(lb => (
                          <SelectItem key={lb.id} value={lb.id}>
                            <div className="flex items-center gap-2">
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: lb.color }}
                              />
                              <span>{lb.name}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <button
                      type="button"
                      onClick={() =>
                        executeBulkAction(
                          [messageDetail.id],
                          selectedFolder === "trash" ? "deleteForever" : "trash",
                          {
                            toastMsg:
                              selectedFolder === "trash"
                                ? "Excluído permanentemente"
                                : "Movido para a lixeira"
                          }
                        )
                      }
                      className="p-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-500/10 text-rose-600"
                      title={selectedFolder === "trash" ? "Excluir Permanentemente" : "Excluir"}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Toolbar Superior da Mensagem Aberta (Web md+) */}
                <div className="hidden md:flex px-3 lg:px-4 py-2 border-b border-border items-center justify-between gap-2 bg-muted/15 shrink-0 flex-wrap">
                  <div className="flex items-center gap-1 flex-wrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setReadingMaximized(prev => !prev)}
                      className="h-8 text-xs font-semibold gap-1 rounded-xl px-2 text-muted-foreground hover:text-foreground"
                      title={readingMaximized ? "Mostrar lista de mensagens" : "Expandir painel de leitura"}
                    >
                      {readingMaximized ? (
                        <Minimize2 className="w-3.5 h-3.5 text-primary" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5" />
                      )}
                    </Button>

                    <div className="h-4 w-px bg-border mx-0.5" />

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openComposer({ mode: "reply", sourceMessage: messageDetail })}
                      className="h-8 text-xs font-semibold gap-1.5 rounded-xl px-2.5"
                    >
                      <Reply className="w-3.5 h-3.5" />
                      <span>Responder</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openComposer({ mode: "replyall", sourceMessage: messageDetail })}
                      className="h-8 text-xs font-semibold gap-1.5 rounded-xl px-2.5"
                    >
                      <ReplyAll className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Resp. a todos</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openComposer({ mode: "forward", sourceMessage: messageDetail })}
                      className="h-8 text-xs font-semibold gap-1.5 rounded-xl px-2.5"
                    >
                      <Forward className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Encaminhar</span>
                    </Button>

                    <div className="h-4 w-px bg-border mx-0.5" />

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        executeBulkAction([messageDetail.id], "archive", { toastMsg: "Conversa arquivada" })
                      }
                      className="h-8 text-xs font-semibold gap-1 rounded-xl px-2"
                      title="Arquivar"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </Button>

                    {/* Seletor Rápido para Mover para Pasta */}
                    <Select
                      value=""
                      onValueChange={val =>
                        executeBulkAction([messageDetail.id], "moveToFolder", {
                          targetFolderId: val,
                          toastMsg: "Movido para a pasta"
                        })
                      }
                    >
                      <SelectTrigger className="h-8 w-auto min-w-[95px] text-[11px] rounded-xl border-none bg-transparent hover:bg-muted px-2 gap-1">
                        <FolderInput className="w-3.5 h-3.5 text-muted-foreground" />
                        <SelectValue placeholder="Mover..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="inbox">📥 Caixa de Entrada</SelectItem>
                        <SelectItem value="archive">🗄️ Arquivo</SelectItem>
                        {customFolders.map(cf => (
                          <SelectItem key={cf.id} value={cf.id}>
                            📁 {cf.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {/* Seletor Rápido para Aplicar Etiqueta */}
                    <Select
                      value=""
                      onValueChange={val =>
                        executeBulkAction([messageDetail.id], "applyLabel", {
                          labelId: val,
                          toastMsg: "Etiqueta aplicada"
                        })
                      }
                    >
                      <SelectTrigger className="h-8 w-auto min-w-[95px] text-[11px] rounded-xl border-none bg-transparent hover:bg-muted px-2 gap-1">
                        <Tag className="w-3.5 h-3.5 text-muted-foreground" />
                        <SelectValue placeholder="Etiqueta..." />
                      </SelectTrigger>
                      <SelectContent>
                        {labels.map(lb => (
                          <SelectItem key={lb.id} value={lb.id}>
                            <div className="flex items-center gap-2">
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: lb.color }}
                              />
                              <span>{lb.name}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => window.print()}
                      className="h-8 text-xs font-semibold gap-1 rounded-xl px-2"
                      title="Imprimir e-mail"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </Button>

                    {selectedFolder === "trash" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          executeBulkAction([messageDetail.id], "moveToInbox", {
                            toastMsg: "Restaurado para a Caixa de Entrada"
                          })
                        }
                        className="h-8 text-xs font-semibold gap-1 rounded-xl px-2 text-emerald-600 hover:bg-emerald-500/10"
                        title="Restaurar para a Caixa de Entrada"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden xl:inline">Restaurar</span>
                      </Button>
                    )}

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        executeBulkAction(
                          [messageDetail.id],
                          selectedFolder === "trash" ? "deleteForever" : "trash",
                          {
                            toastMsg:
                              selectedFolder === "trash"
                                ? "Excluído permanentemente"
                                : "Movido para a lixeira"
                          }
                        )
                      }
                      className="h-8 text-xs font-semibold gap-1 rounded-xl px-2 text-rose-600 hover:bg-rose-500/10"
                      title={selectedFolder === "trash" ? "Excluir Permanentemente" : "Excluir"}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>

                  {/* Navegação Anterior / Próximo + Botões de Fila/Falha na Web */}
                  <div className="flex items-center gap-1.5">
                    {messageDetail.queueId && messageDetail.status === "scheduled" && (
                      <>
                        <Button
                          size="sm"
                          disabled={dispatchingQueueId === messageDetail.queueId}
                          onClick={() => handleQueueSendNow(messageDetail.queueId)}
                          className="h-8 text-xs font-bold gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Enviar Agora</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleCancelQueueItem(messageDetail.queueId)}
                          className="h-8 text-xs font-semibold rounded-xl text-rose-600 border-rose-200"
                        >
                          Cancelar Fila
                        </Button>
                      </>
                    )}

                    {messageDetail.status === "failed" && messageDetail.communicationId && (
                      <Button
                        size="sm"
                        disabled={resendingCommId === messageDetail.communicationId}
                        onClick={() => handleResendFailed(messageDetail.communicationId)}
                        className="h-8 text-xs font-bold gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            resendingCommId === messageDetail.communicationId ? "animate-spin" : ""
                          }`}
                        />
                        <span>Reenviar</span>
                      </Button>
                    )}

                    <div className="flex items-center gap-0.5 ml-1">
                      <button
                        type="button"
                        disabled={activeMessageIndex <= 0}
                        onClick={() => navigateAdjacentMessage(-1)}
                        className="p-1.5 rounded-lg hover:bg-muted disabled:opacity-30 text-muted-foreground hover:text-foreground"
                        title="E-mail anterior"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={activeMessageIndex < 0 || activeMessageIndex >= messages.length - 1}
                        onClick={() => navigateAdjacentMessage(1)}
                        className="p-1.5 rounded-lg hover:bg-muted disabled:opacity-30 text-muted-foreground hover:text-foreground"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Banner Mobile de Fila Agendada quando aberto no celular */}
                {messageDetail.queueId && messageDetail.status === "scheduled" && (
                  <div className="md:hidden px-3 py-2 bg-amber-500/15 border-b border-amber-300 dark:border-amber-800 flex items-center justify-between gap-2 shrink-0">
                    <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      ⏳ Disparo agendado na fila
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        disabled={dispatchingQueueId === messageDetail.queueId}
                        onClick={() => handleQueueSendNow(messageDetail.queueId)}
                        className="h-7 px-2.5 text-[11px] font-bold gap-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white"
                      >
                        <Send className="w-3 h-3" />
                        <span>Enviar Agora</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCancelQueueItem(messageDetail.queueId)}
                        className="h-7 px-2 text-[11px] font-semibold rounded-lg text-rose-600 border-rose-300"
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}

                {/* Banner de Rascunho para retomar edição rapidamente */}
                {(messageDetail.folder === "drafts" || messageDetail.status === "draft") && (
                  <div className="px-3.5 py-2 bg-amber-500/10 border-b border-amber-300/70 dark:border-amber-800 flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      <FileEdit className="w-3.5 h-3.5 shrink-0" />
                      <span>Este e-mail é um rascunho não enviado.</span>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => openComposer({ mode: "draft", sourceMessage: messageDetail })}
                      className="h-7 px-3 text-[11px] font-bold gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white shrink-0"
                    >
                      <FileEdit className="w-3 h-3" />
                      <span>Continuar Editando</span>
                    </Button>
                  </div>
                )}

                {/* Área Rolável de Leitura da Conversa */}
                <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-3 sm:p-4 md:p-5 space-y-3.5 md:space-y-4 select-text">
                  {/* Banner de Erro se o disparo falhou */}
                  {messageDetail.status === "failed" && (
                    <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-rose-700 dark:text-rose-300">
                      <div className="flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                        <div>
                          <div className="font-bold">Falha no envio SMTP</div>
                          <div className="text-[11px] opacity-90">
                            {messageDetail.metadata?.error || "Não foi possível entregar ao servidor SMTP."}
                          </div>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        disabled={resendingCommId === (messageDetail.communicationId || messageDetail.id)}
                        onClick={() => handleResendFailed(messageDetail.communicationId || messageDetail.id)}
                        className="h-7 text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-xl shrink-0 self-end sm:self-center"
                      >
                        Reenviar Agora
                      </Button>
                    </div>
                  )}

                  {/* SMART CRM CARD: Contexto da Reserva Vinculada */}
                  {messageDetail.matchedReservation && (
                    <div className="p-3 rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] border border-border flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
                      <div className="flex items-start gap-2.5">
                        <div className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 font-bold text-xs">
                          <Building2 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-foreground">
                              Flat {messageDetail.matchedReservation.flatNumber} •{" "}
                              {messageDetail.matchedReservation.guestName}
                            </span>
                            <Badge variant="outline" className="text-[10px] font-mono h-4 px-1.5">
                              #{messageDetail.matchedReservation.code}
                            </Badge>
                            <Badge
                              className={`text-[10px] h-4 px-1.5 font-bold ${
                                messageDetail.matchedReservation.fnhrCompleted
                                  ? "bg-emerald-600 text-white"
                                  : "bg-amber-500 text-white"
                              }`}
                            >
                              {messageDetail.matchedReservation.fnhrCompleted
                                ? "✓ FNRH Assinada"
                                : "FNRH Pendente"}
                            </Badge>
                            {messageDetail.matchedReservation.vehiclePlate && (
                              <Badge variant="secondary" className="text-[10px] font-mono h-4 px-1.5">
                                🚗 {messageDetail.matchedReservation.vehiclePlate}
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                            <span>
                              📅 Estadia: <strong>{messageDetail.matchedReservation.checkinDate}</strong> até{" "}
                              <strong>{messageDetail.matchedReservation.checkoutDate}</strong>
                            </span>
                            {messageDetail.matchedReservation.attachmentsAvailableCount > 0 && (
                              <span>
                                • 📎{" "}
                                <strong>
                                  {messageDetail.matchedReservation.attachmentsAvailableCount} doc(s) oficial(is)
                                </strong>{" "}
                                na reserva
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            openComposer({
                              mode: "new",
                              reservationId: String(messageDetail.matchedReservation.id),
                              templateKey: "portaria"
                            })
                          }
                          className="h-7 text-[11px] font-bold rounded-xl gap-1 flex-1 sm:flex-initial"
                        >
                          <Building2 className="w-3 h-3 text-blue-600" />
                          <span>Enviar p/ Portaria</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            openComposer({
                              mode: "new",
                              reservationId: String(messageDetail.matchedReservation.id),
                              templateKey: "garagem"
                            })
                          }
                          className="h-7 text-[11px] font-bold rounded-xl gap-1 flex-1 sm:flex-initial"
                        >
                          <Car className="w-3 h-3 text-amber-600" />
                          <span>Liberar Garagem</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Header Principal do Assunto + Etiquetas */}
                  <div className="space-y-2 pb-2.5 border-b border-border">
                    <div className="flex items-start justify-between gap-2.5">
                      <h2 className="text-base sm:text-lg md:text-[20px] font-semibold text-foreground leading-snug break-words">
                        {messageDetail.subject}
                      </h2>
                      <button
                        type="button"
                        onClick={() =>
                          executeBulkAction(
                            [messageDetail.id],
                            messageDetail.isStarred ? "unstar" : "star"
                          )
                        }
                        className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground shrink-0"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            messageDetail.isStarred ? "fill-amber-400 text-amber-500" : ""
                          }`}
                        />
                      </button>
                    </div>

                    {/* Pílulas de Etiquetas Aplicadas */}
                    {Array.isArray(messageDetail.labels) && messageDetail.labels.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {messageDetail.labels.map((lid: string) => {
                          const lb = labelsById[lid]
                          if (!lb) return null
                          return (
                            <span
                              key={lid}
                              className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-lg"
                              style={{
                                backgroundColor: `${lb.color}20`,
                                color: lb.color
                              }}
                            >
                              <span>{lb.name}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  executeBulkAction([messageDetail.id], "removeLabel", { labelId: lid })
                                }
                                className="hover:opacity-70"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Visualização em Thread (Acordeão de Mensagens da Conversa - Mais recente no topo) */}
                  <div className="space-y-3">
                    {threadMessages.length > 1 && (
                      <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-muted-foreground">
                        <span>
                          💬 Conversa agrupada ({threadMessages.length} mensagens • mais recente no topo)
                        </span>
                      </div>
                    )}
                    {threadMessages.map((tm, idx) => {
                      const isExpanded =
                        expandedThreadIds.includes(tm.id) || threadMessages.length === 1

                      return (
                        <div
                          key={tm.id}
                          className={`rounded-2xl border transition-all overflow-hidden ${
                            isExpanded ? "border-border bg-card shadow-2xs" : "border-border/60 bg-muted/20"
                          }`}
                        >
                          {/* Barra de Cabeçalho do Item da Thread (Acordeão) */}
                          <div
                            onClick={() => {
                              if (threadMessages.length <= 1) return
                              setExpandedThreadIds(prev =>
                                prev.includes(tm.id) ? prev.filter(x => x !== tm.id) : [...prev, tm.id]
                              )
                            }}
                            className="px-3 sm:px-4 py-2.5 sm:py-3 flex items-start sm:items-center justify-between gap-2 sm:gap-3 cursor-pointer hover:bg-muted/30"
                          >
                            <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
                              <div
                                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${getAvatarColor(
                                  tm.fromEmail || tm.recipient
                                )}`}
                              >
                                {getInitials(tm.fromName || tm.fromEmail)}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-bold text-foreground truncate">
                                    {tm.fromName || tm.fromEmail}
                                  </span>
                                  <span className="text-[10.5px] text-muted-foreground font-mono truncate hidden sm:inline">
                                    &lt;{tm.fromEmail}&gt;
                                  </span>
                                  {idx === 0 && threadMessages.length > 1 && (
                                    <span className="text-[9.5px] font-bold px-1.5 py-0.2 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                      Mais recente
                                    </span>
                                  )}
                                </div>
                                {isExpanded ? (
                                  <div className="text-[11px] text-muted-foreground break-all sm:break-normal">
                                    Para: <strong className="text-foreground">{tm.recipient}</strong>
                                    {tm.cc ? ` • Cc: ${tm.cc}` : ""}
                                  </div>
                                ) : (
                                  <p className="text-[11px] text-muted-foreground truncate max-w-xl">
                                    {tm.snippet}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 text-[10px] sm:text-[11px] text-muted-foreground">
                              <span>
                                {new Date(tm.scheduledFor || tm.created_at).toLocaleString("pt-BR", {
                                  timeZone: "America/Sao_Paulo",
                                  day: "2-digit",
                                  month: "short",
                                  hour: "2-digit",
                                  minute: "2-digit"
                                })}
                              </span>
                              {threadMessages.length > 1 &&
                                (isExpanded ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                ))}
                            </div>
                          </div>

                          {/* Corpo Renderizado e Anexos (Quando Expandido) */}
                          {isExpanded && (
                            <div className="px-2.5 sm:px-4 pb-3.5 sm:pb-4 pt-1.5 border-t border-border/60 space-y-3.5">
                              {tm._optimisticPreview && loadingDetail && (
                                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <RefreshCw className="w-3 h-3 animate-spin text-primary" />
                                  <span>Carregando formatação completa do e-mail...</span>
                                </div>
                              )}
                              <iframe
                                title={`Conteúdo do e-mail ${tm.subject || tm.id || ""}`}
                                sandbox="allow-popups allow-popups-to-escape-sandbox"
                                referrerPolicy="no-referrer"
                                srcDoc={buildSandboxedEmailSrcDoc(
                                  tm.bodyHtml,
                                  tm.bodyText || tm.snippet || ""
                                )}
                                className="cf-email-html-viewer w-full min-h-[340px] max-h-[680px] rounded-xl bg-[#F8FAFC] border border-[#E5E7EB]"
                              />

                              {/* Cards de Anexos */}
                              {Array.isArray(tm.attachments) && tm.attachments.length > 0 && (
                                <div className="space-y-2 pt-1">
                                  <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                    <Paperclip className="w-3.5 h-3.5" />
                                    <span>Anexos ({tm.attachments.length})</span>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {tm.attachments.map((att: any, aIdx: number) => (
                                      <a
                                        key={att.id || aIdx}
                                        href={att.downloadUrl || "#"}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl border border-border bg-muted/30 hover:bg-muted transition-colors group"
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                            <FileText className="w-4 h-4" />
                                          </div>
                                          <div className="min-w-0">
                                            <div className="text-xs font-bold text-foreground truncate">
                                              {att.filename || "Documento.pdf"}
                                            </div>
                                            <div className="text-[10px] text-muted-foreground">
                                              {formatBytes(att.size)} • Clique para abrir
                                            </div>
                                          </div>
                                        </div>
                                        <Download className="w-4 h-4 text-muted-foreground group-hover:text-foreground shrink-0" />
                                      </a>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  {/* Caixa de Resposta Rápida (Quick Reply) no Rodapé da Conversa */}
                  <div className="pt-2 pb-2">
                    {!quickReplyOpen ? (
                      <div className="hidden md:flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setQuickReplyOpen(true)}
                          className="flex-1 text-left px-4 py-3 rounded-2xl border border-border bg-muted/25 hover:bg-muted/50 text-xs text-muted-foreground transition-colors flex items-center justify-between"
                        >
                          <span>
                            Clique aqui para responder rapidamente a{" "}
                            <strong className="text-foreground">
                              {messageDetail.direction === "inbound"
                                ? messageDetail.fromName || messageDetail.fromEmail
                                : messageDetail.recipient}
                            </strong>
                            ...
                          </span>
                          <Reply className="w-4 h-4 text-muted-foreground" />
                        </button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openComposer({ mode: "forward", sourceMessage: messageDetail })}
                          className="h-11 rounded-2xl px-4 text-xs font-semibold gap-1.5"
                        >
                          <Forward className="w-3.5 h-3.5" />
                          <span>Encaminhar</span>
                        </Button>
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-primary/40 bg-card shadow-sm p-3.5 space-y-3">
                        <div className="flex items-center justify-between text-xs text-muted-foreground flex-wrap gap-1">
                          <span className="truncate">
                            Respondendo para:{" "}
                            <strong className="text-foreground">
                              {messageDetail.direction === "inbound"
                                ? messageDetail.fromEmail
                                : messageDetail.recipient}
                            </strong>
                          </span>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setQuickReplyOpen(false)
                                openComposer({ mode: "reply", sourceMessage: messageDetail })
                              }}
                              className="h-6 text-[11px] gap-1 px-2"
                            >
                              <Maximize2 className="w-3 h-3" />
                              <span>Expandir</span>
                            </Button>
                            <button
                              type="button"
                              onClick={() => setQuickReplyOpen(false)}
                              className="p-1 hover:bg-muted rounded-lg"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <Textarea
                          rows={4}
                          value={quickReplyText}
                          onChange={e => setQuickReplyText(e.target.value)}
                          placeholder="Escreva sua resposta rápida..."
                          className="text-xs rounded-xl"
                        />

                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="text-[10.5px] text-muted-foreground hidden sm:inline">
                            Enviado com assinatura e layout oficial CorpFlats
                          </span>
                          <div className="flex items-center gap-2 ml-auto">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setQuickReplyOpen(false)}
                              className="h-8 text-xs rounded-xl"
                            >
                              Cancelar
                            </Button>
                            <Button
                              size="sm"
                              disabled={sendingQuickReply || !quickReplyText.trim()}
                              onClick={handleSendQuickReply}
                              className="h-8 text-xs font-bold gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 text-white"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>{sendingQuickReply ? "Enviando..." : "Enviar Resposta"}</span>
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Barra de Ação Fixa no Rodapé da Leitura Mobile (< md) */}
                <div className="md:hidden px-3 py-2 border-t border-border bg-card/95 backdrop-blur-xs grid grid-cols-3 gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openComposer({ mode: "reply", sourceMessage: messageDetail })}
                    className="h-9 rounded-xl text-xs font-bold gap-1.5"
                  >
                    <Reply className="w-3.5 h-3.5 text-primary" />
                    <span>Responder</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openComposer({ mode: "replyall", sourceMessage: messageDetail })}
                    className="h-9 rounded-xl text-xs font-semibold gap-1.5"
                  >
                    <ReplyAll className="w-3.5 h-3.5" />
                    <span>Resp. Todos</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openComposer({ mode: "forward", sourceMessage: messageDetail })}
                    className="h-9 rounded-xl text-xs font-semibold gap-1.5"
                  >
                    <Forward className="w-3.5 h-3.5" />
                    <span>Encaminhar</span>
                  </Button>
                </div>
              </>
            )}
          </main>

          {/* Botão Flutuante (FAB) + Escrever no Mobile quando na Lista */}
          {mobileView === "list" && !composeOpen && (
            <button
              type="button"
              onClick={() => openComposer({ mode: "new" })}
              className="md:hidden fixed bottom-[4.75rem] right-4 z-30 h-12 px-4 rounded-full bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-bold text-xs shadow-xl flex items-center gap-2 active:scale-95 transition-transform border border-white/15"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Escrever</span>
            </button>
          )}
        </div>
            </>
          )}
        />

        {/* ════════════════════════════════════════════════════════════════════
            JANELA DE COMPOSIÇÃO (FULL-SCREEN NO MOBILE / DOCKED GMAIL NA WEB)
           ════════════════════════════════════════════════════════════════════ */}
        {composeOpen && (
          <div
            className={
              composeMaximized
                ? "fixed inset-0 sm:inset-4 md:inset-8 z-[60] bg-card border border-border sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
                : composeMinimized
                ? "fixed bottom-[4.5rem] sm:bottom-0 right-3 sm:right-6 z-[60] w-[280px] sm:w-[300px] bg-slate-900 text-white rounded-2xl sm:rounded-t-2xl sm:rounded-b-none shadow-xl overflow-hidden"
                : "fixed inset-0 z-[60] sm:inset-auto sm:bottom-0 sm:right-6 sm:z-50 sm:w-[560px] sm:max-h-[88vh] bg-card border border-border sm:rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"
            }
          >
            {/* Barra de Título da Janela de Composição */}
            <div
              onClick={() => {
                if (composeMinimized) setComposeMinimized(false)
              }}
              className="px-3.5 sm:px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2 cursor-pointer shrink-0"
            >
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation()
                    setComposeOpen(false)
                  }}
                  className="sm:hidden p-1 -ml-1 rounded-lg hover:bg-white/15 text-slate-200"
                  title="Voltar"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <Send className="w-3.5 h-3.5 text-amber-400 shrink-0 hidden sm:inline" />
                <span className="text-xs font-bold truncate">
                  {composeSubject.trim() || "Nova Mensagem • CorpFlats"}
                </span>
                {draftSaveStatus && !composeMinimized && (
                  <span className="text-[10px] text-slate-300 font-normal hidden sm:inline">
                    • {draftSaveStatus}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => {
                    setComposeMinimized(!composeMinimized)
                    setComposeMaximized(false)
                  }}
                  className="hidden sm:inline-flex p-1 rounded hover:bg-white/15 text-slate-200"
                  title="Minimizar"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setComposeMaximized(!composeMaximized)
                    setComposeMinimized(false)
                  }}
                  className="hidden sm:inline-flex p-1 rounded hover:bg-white/15 text-slate-200"
                  title="Maximizar"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  className="p-1 rounded hover:bg-white/15 text-slate-200"
                  title="Fechar (Salvo nos rascunhos)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Corpo do Compositor (Oculto quando minimizado) */}
            {!composeMinimized && (
              <div className="flex-1 overflow-y-auto p-3 sm:p-3.5 space-y-3 flex flex-col">
                {/* Superpoder Hoteleiro: Vínculo com Reserva + Templates Rápidos */}
                <div className="p-2.5 rounded-xl bg-muted/40 border border-border space-y-2 shrink-0">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>Contexto da Reserva & Templates:</span>
                    </div>

                    <MemoComposerReservationSelect
                      value={composeReservationId}
                      onValueChange={handleSelectComposeReservation}
                      reservations={activeReservations}
                    />
                  </div>

                  {/* Botões de Templates Rápidos */}
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5">
                    {[
                      { key: "portaria", label: "🏢 Portaria (Liberação)" },
                      { key: "garagem", label: "🚗 Garagem (PFB)" },
                      { key: "hospede_welcome", label: "👋 Confirmação Hóspede" },
                      { key: "acesso_wifi", label: "🔑 Acesso & Wi-Fi" },
                      { key: "lembrete_checkin", label: "⏰ Lembrete Check-in" },
                      { key: "b2b_credenciamento", label: "🟣 Agência B2B (Link Hóspede)" },
                      { key: "custom", label: "✍️ Livre" }
                    ].map(t => (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => applyComposerTemplate(t.key, composeReservationId)}
                        className={`px-2 py-1 rounded-lg text-[10.5px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                          composeTemplateKey === t.key
                            ? "bg-amber-600 text-white"
                            : "bg-background hover:bg-muted text-foreground border border-border"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {/* Opção de Anexar FNRH + Documento Oficial quando há reserva selecionada */}
                  {selectedComposeReservation && (
                    <div className="pt-1 border-t border-border/60 flex items-center justify-between gap-2 text-[11px]">
                      <label className="flex items-center gap-2 cursor-pointer font-semibold text-emerald-700 dark:text-emerald-400">
                        <input
                          type="checkbox"
                          checked={composeAttachResDocs}
                          onChange={e => setComposeAttachResDocs(e.target.checked)}
                          className="rounded border-border"
                        />
                        <span>
                          📎 Anexar FNRH PDF + Documento Oficial de{" "}
                          <strong>{selectedComposeReservation.guestName}</strong>
                        </span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Destinatários (Para, Cc, Cco em formato de Chips) */}
                <div className="space-y-1.5 shrink-0">
                  <div className="flex items-center gap-1.5 border-b border-border pb-1.5 flex-wrap">
                    <span className="text-xs font-bold text-muted-foreground w-10">Para:</span>
                    {composeToChips.map(chip => (
                      <span
                        key={chip}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/12 text-primary text-[11px] font-semibold max-w-full"
                      >
                        <span className="truncate">{chip}</span>
                        <button
                          type="button"
                          onClick={() => setComposeToChips(composeToChips.filter(c => c !== chip))}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <div className="flex items-center flex-1 min-w-[140px] gap-1">
                      <input
                        type="email"
                        value={composeToInput}
                        onChange={e => setComposeToInput(e.target.value)}
                        onKeyDown={e =>
                          handleChipKeyDown(
                            e,
                            composeToInput,
                            setComposeToInput,
                            composeToChips,
                            setComposeToChips
                          )
                        }
                        onBlur={() => {
                          if (composeToInput.trim() && !composeToChips.includes(composeToInput.trim())) {
                            setComposeToChips([...composeToChips, composeToInput.trim()])
                            setComposeToInput("")
                          }
                        }}
                        placeholder={
                          composeToChips.length === 0 ? "Digite o e-mail..." : ""
                        }
                        className="flex-1 bg-transparent text-xs outline-none"
                      />
                      {composeToInput.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            const clean = composeToInput.trim()
                            if (clean && !composeToChips.includes(clean)) {
                              setComposeToChips([...composeToChips, clean])
                            }
                            setComposeToInput("")
                          }}
                          className="px-1.5 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-bold"
                        >
                          +Add
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => {
                          const rec = webmailStatus.receptionEmail || "soho@promenade.com.br"
                          if (!composeToChips.includes(rec)) setComposeToChips([...composeToChips, rec])
                        }}
                        className="px-1.5 py-0.5 rounded bg-muted hover:bg-muted/80 text-muted-foreground font-semibold"
                        title="Adicionar e-mail da Portaria Soho"
                      >
                        +Portaria
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const gar =
                            webmailStatus.garageEmail || "promenadesoho@pfbestacionamentos.com.br"
                          if (!composeToChips.includes(gar)) setComposeToChips([...composeToChips, gar])
                        }}
                        className="px-1.5 py-0.5 rounded bg-muted hover:bg-muted/80 text-muted-foreground font-semibold"
                        title="Adicionar e-mail da Garagem PFB"
                      >
                        +Garagem
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowCcBcc(!showCcBcc)}
                        className="px-1.5 py-0.5 text-muted-foreground hover:text-foreground font-bold"
                      >
                        Cc/Cco
                      </button>
                    </div>
                  </div>

                  {showCcBcc && (
                    <>
                      <div className="flex items-center gap-1.5 border-b border-border pb-1.5 flex-wrap">
                        <span className="text-xs font-bold text-muted-foreground w-10">Cc:</span>
                        {composeCcChips.map(chip => (
                          <span
                            key={chip}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground text-[11px] font-semibold"
                          >
                            <span>{chip}</span>
                            <button
                              type="button"
                              onClick={() => setComposeCcChips(composeCcChips.filter(c => c !== chip))}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        <input
                          type="email"
                          value={composeCcInput}
                          onChange={e => setComposeCcInput(e.target.value)}
                          onKeyDown={e =>
                            handleChipKeyDown(
                              e,
                              composeCcInput,
                              setComposeCcInput,
                              composeCcChips,
                              setComposeCcChips
                            )
                          }
                          onBlur={() => {
                            if (composeCcInput.trim() && !composeCcChips.includes(composeCcInput.trim())) {
                              setComposeCcChips([...composeCcChips, composeCcInput.trim()])
                              setComposeCcInput("")
                            }
                          }}
                          placeholder="Com cópia..."
                          className="flex-1 bg-transparent text-xs outline-none"
                        />
                      </div>

                      <div className="flex items-center gap-1.5 border-b border-border pb-1.5 flex-wrap">
                        <span className="text-xs font-bold text-muted-foreground w-10">Cco:</span>
                        {composeBccChips.map(chip => (
                          <span
                            key={chip}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground text-[11px] font-semibold"
                          >
                            <span>{chip}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setComposeBccChips(composeBccChips.filter(c => c !== chip))
                              }
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        <input
                          type="email"
                          value={composeBccInput}
                          onChange={e => setComposeBccInput(e.target.value)}
                          onKeyDown={e =>
                            handleChipKeyDown(
                              e,
                              composeBccInput,
                              setComposeBccInput,
                              composeBccChips,
                              setComposeBccChips
                            )
                          }
                          onBlur={() => {
                            if (composeBccInput.trim() && !composeBccChips.includes(composeBccInput.trim())) {
                              setComposeBccChips([...composeBccChips, composeBccInput.trim()])
                              setComposeBccInput("")
                            }
                          }}
                          placeholder="Cópia oculta..."
                          className="flex-1 bg-transparent text-xs outline-none"
                        />
                      </div>
                    </>
                  )}

                  {/* Campo Assunto */}
                  <div className="flex items-center gap-1.5 border-b border-border pb-1.5">
                    <span className="text-xs font-bold text-muted-foreground w-14">Assunto:</span>
                    <input
                      type="text"
                      value={composeSubject}
                      onChange={e => setComposeSubject(e.target.value)}
                      placeholder="Assunto do e-mail..."
                      className="flex-1 bg-transparent text-xs font-semibold outline-none"
                    />
                  </div>
                </div>

                {/* Barra de Ferramentas Rich Text + Toggle de Preview 600px */}
                <div className="flex items-center justify-between gap-2 bg-muted/30 px-2 py-1 rounded-xl border border-border shrink-0">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => insertComposerFormat("<strong>", "</strong>")}
                      className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Negrito"
                    >
                      <Bold className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => insertComposerFormat("<em>", "</em>")}
                      className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Itálico"
                    >
                      <Italic className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => insertComposerFormat("<u>", "</u>")}
                      className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Sublinhado"
                    >
                      <Underline className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => insertComposerFormat("\n• ", "")}
                      className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Lista"
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      title="Anexar Arquivo"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={e => handleFilesSelected(e.target.files)}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 text-[10.5px] text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={composeUseTransactional}
                        onChange={e => setComposeUseTransactional(e.target.checked)}
                        className="rounded"
                      />
                      <span>Template 600px</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setComposePreviewMode(!composePreviewMode)}
                      className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold flex items-center gap-1 ${
                        composePreviewMode
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      <span>{composePreviewMode ? "Editar" : "Preview"}</span>
                    </button>
                  </div>
                </div>

                {/* Editor de Corpo ou Preview HTML 600px */}
                {composePreviewMode ? (
                  <div className="flex-1 min-h-[180px] sm:max-h-[300px] overflow-y-auto rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-2.5 sm:p-3">
                    {composeRichHtml ? (
                      <iframe
                        title="Pré-visualização do e-mail"
                        sandbox="allow-popups allow-popups-to-escape-sandbox"
                        referrerPolicy="no-referrer"
                        srcDoc={buildSandboxedEmailSrcDoc(composeRichHtml)}
                        className="cf-email-html-viewer w-full min-h-[240px] rounded-lg border-0 bg-[#F8FAFC]"
                      />
                    ) : (
                      <div className="bg-white border border-[#E5E7EB] rounded-lg p-4 sm:p-5 text-[#374151] text-xs space-y-3">
                        <div className="font-bold text-sm text-[#111827] border-b pb-2">
                          CorpFlats • Preview Transacional
                        </div>
                        <div className="font-semibold text-base text-[#111827]">
                          {composeSubject || "(Sem assunto)"}
                        </div>
                        <div className="whitespace-pre-wrap leading-relaxed bg-[#F9FAFB] p-3 rounded border">
                          {composeBody || "(Mensagem vazia)"}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <Textarea
                    ref={composeTextareaRef}
                    rows={composeMaximized ? 14 : 7}
                    value={composeBody}
                    onChange={e => {
                      setComposeBody(e.target.value)
                      if (composeTemplateKey === "custom") setComposeRichHtml("")
                    }}
                    onDragOver={e => e.preventDefault()}
                    onDrop={e => {
                      e.preventDefault()
                      handleFilesSelected(e.dataTransfer.files)
                    }}
                    placeholder="Escreva sua mensagem aqui (ou arraste arquivos para anexar)..."
                    className="flex-1 min-h-[160px] text-xs rounded-xl resize-none"
                  />
                )}

                {/* Lista de Anexos Adicionados no Compositor */}
                {composeAttachments.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-1 shrink-0">
                    {composeAttachments.map((att, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-muted text-xs font-medium"
                      >
                        <Paperclip className="w-3 h-3 text-primary" />
                        <span className="truncate max-w-[160px]">{att.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setComposeAttachments(composeAttachments.filter((_, i) => i !== idx))
                          }
                          className="text-muted-foreground hover:text-rose-600"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {/* Rodapé do Compositor Flutuante */}
                <div className="pt-2 border-t border-border flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      disabled={sendingCompose}
                      onClick={() => handleSendCompose()}
                      className="h-9 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold gap-1.5 shadow-sm"
                    >
                      {sendingCompose ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>{sendingCompose ? "Enviando..." : "Enviar Agora"}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 rounded-xl text-xs gap-1"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>Anexar</span>
                    </Button>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      if (draftId) {
                        await fetch(`/api/webmail/drafts/${draftId}`, { method: "DELETE" })
                      }
                      setComposeOpen(false)
                      setDraftId(null)
                      fetchMessages(false)
                    }}
                    className="p-2 rounded-xl text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10"
                    title="Descartar rascunho"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════════
            MODAL: CONFIGURAÇÃO ZOHO MAIL REST API (OAUTH2) & SERVIDOR SMTP
           ════════════════════════════════════════════════════════════════════ */}
        <Dialog open={configModalOpen} onOpenChange={setConfigModalOpen}>
          <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-base font-bold flex items-center gap-2">
                <Settings className="w-4 h-4 text-primary" />
                <span>Integração Zoho Mail REST API (OAuth2) & Motor SMTP</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Configure as credenciais OAuth2 para sincronização bidirecional com a Zoho Mail API ou mantenha o motor SMTP corporativo como transporte principal.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-5 py-2">
              {/* Bloco 1: Zoho Mail REST API (OAuth2) */}
              <div className="p-4 rounded-2xl border border-border bg-muted/20 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                    <span>1. Zoho Mail REST API (OAuth 2.0)</span>
                  </div>
                  <Badge
                    variant={webmailStatus.oauthConnected ? "default" : "outline"}
                    className="text-[10px]"
                  >
                    {webmailStatus.oauthConnected ? "🟢 OAuth2 Conectado" : "Modo Local + SMTP Ativo"}
                  </Badge>
                </div>

                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Para gerar as chaves gratuitamente no{" "}
                  <a
                    href="https://api-console.zoho.com"
                    target="_blank"
                    rel="noreferrer"
                    className="underline font-semibold text-foreground"
                  >
                    Zoho API Console (Self Client)
                  </a>
                  , crie um <strong>Self Client</strong>, copie o <code>Client ID</code> e{" "}
                  <code>Client Secret</code>, e gere um código com os escopos:{" "}
                  <code className="bg-muted px-1 rounded">
                    ZohoMail.accounts.READ,ZohoMail.messages.ALL,ZohoMail.folders.ALL,ZohoMail.tags.ALL
                  </code>
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-[11px] font-bold">ZOHO_CLIENT_ID</Label>
                    <Input
                      value={oauthClientId}
                      onChange={e => setOauthClientId(e.target.value)}
                      placeholder="1000.XXXXXXXXXXXXXXXXXXXXXXXX"
                      className="h-8 text-xs font-mono rounded-xl"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Data Center (ZOHO_DC)</Label>
                    <Select value={oauthDc} onValueChange={setOauthDc}>
                      <SelectTrigger className="h-8 text-xs rounded-xl">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="com">zoho.com (Global / BR)</SelectItem>
                        <SelectItem value="eu">zoho.eu (Europa)</SelectItem>
                        <SelectItem value="in">zoho.in (Índia)</SelectItem>
                        <SelectItem value="com.au">zoho.com.au (Austrália)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">ZOHO_CLIENT_SECRET</Label>
                    <Input
                      type="password"
                      value={oauthClientSecret}
                      onChange={e => setOauthClientSecret(e.target.value)}
                      placeholder="Client Secret do Zoho"
                      className="h-8 text-xs font-mono rounded-xl"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">ZOHO_REFRESH_TOKEN (Permanente)</Label>
                    <Input
                      type="password"
                      value={oauthRefreshToken}
                      onChange={e => setOauthRefreshToken(e.target.value)}
                      placeholder="1000.xxxx (ou use o Grant Code abaixo)"
                      className="h-8 text-xs font-mono rounded-xl"
                    />
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-300/60 dark:border-amber-800 space-y-1.5">
                  <Label className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                    ⚡ Gerador Automático de Refresh Token (Opcional — Cole o Grant Code do Self Client):
                  </Label>
                  <div className="flex items-center gap-2">
                    <Input
                      value={oauthGrantCode}
                      onChange={e => setOauthGrantCode(e.target.value)}
                      placeholder="Cole aqui o código temporário gerado na aba 'Generate Code' do Zoho..."
                      className="h-8 text-xs font-mono rounded-xl bg-background"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={savingOauth || !oauthGrantCode.trim()}
                      onClick={() => handleSaveOauthConfig(true)}
                      className="h-8 text-xs font-bold rounded-xl bg-amber-600 hover:bg-amber-500 text-white shrink-0"
                    >
                      Trocar por Refresh Token
                    </Button>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-300/60 dark:border-emerald-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                      🔔 Webhook em Tempo Real (Sincronização Instantânea a Cada Novo E-mail):
                    </Label>
                    <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-700 dark:text-emerald-300">
                      Ativo por Evento
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value={
                        (webmailStatus as any)?.webhookEndpoint ||
                        "https://corpflats.com.br/api/webmail/zoho-webhook"
                      }
                      className="h-8 text-xs font-mono rounded-xl bg-background"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const url =
                          (webmailStatus as any)?.webhookEndpoint ||
                          "https://corpflats.com.br/api/webmail/zoho-webhook"
                        navigator.clipboard?.writeText(url)
                        toast({
                          title: "URL do Webhook copiada!",
                          description: url
                        })
                      }}
                      className="h-8 text-xs font-bold rounded-xl shrink-0"
                    >
                      Copiar URL
                    </Button>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingOauth}
                    onClick={() => handleSaveOauthConfig(true)}
                    className="h-8 text-xs font-bold rounded-xl bg-slate-900 hover:bg-slate-800 text-white gap-1.5"
                  >
                    {savingOauth ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>Salvar & Testar Zoho API</span>
                  </Button>
                </div>
              </div>

              {/* Bloco 2: Servidor Zoho SMTP (Transporte Direto & Fallback) */}
              <div className="p-4 rounded-2xl border border-border bg-muted/20 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                  <Send className="w-3.5 h-3.5 text-primary" />
                  <span>2. Servidor Zoho SMTP (Motor Transacional & Fallback)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-[11px] font-bold">Servidor SMTP</Label>
                    <Input
                      value={smtpHost}
                      onChange={e => setSmtpHost(e.target.value)}
                      placeholder="smtp.zoho.com"
                      className="h-8 text-xs font-mono rounded-xl"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Porta SSL</Label>
                    <Input
                      type="number"
                      value={smtpPort}
                      onChange={e => setSmtpPort(Number(e.target.value))}
                      className="h-8 text-xs font-mono rounded-xl"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Conta SMTP (E-mail Zoho)</Label>
                    <Input
                      value={smtpUser}
                      onChange={e => setSmtpUser(e.target.value)}
                      placeholder="reservas@corpflats.com.br"
                      className="h-8 text-xs font-mono rounded-xl"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Senha / Senha de Aplicativo Zoho</Label>
                    <Input
                      type="password"
                      value={smtpPass}
                      onChange={e => setSmtpPass(e.target.value)}
                      placeholder="Deixe em branco para manter a atual"
                      className="h-8 text-xs font-mono rounded-xl"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={savingSmtp}
                    onClick={handleSaveSmtpConfig}
                    className="h-8 text-xs font-bold rounded-xl"
                  >
                    Salvar Configurações SMTP
                  </Button>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfigModalOpen(false)}
                className="rounded-xl text-xs"
              >
                Fechar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal: Criar Nova Pasta */}
        <Dialog open={newFolderModalOpen} onOpenChange={setNewFolderModalOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle className="text-sm font-bold">Criar Nova Pasta</DialogTitle>
              <DialogDescription className="text-xs">
                Organize seus e-mails em pastas sincronizadas.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreateFolder} className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nome da Pasta *</Label>
                <Input
                  required
                  value={newFolderName}
                  onChange={e => setNewFolderName(e.target.value)}
                  placeholder="ex: Hóspedes Mensalistas"
                  className="h-9 text-xs rounded-xl"
                />
              </div>
              <DialogFooter>
                <Button type="submit" size="sm" className="rounded-xl text-xs font-bold">
                  Criar Pasta
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal: Criar Nova Etiqueta */}
        <Dialog open={newLabelModalOpen} onOpenChange={setNewLabelModalOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle className="text-sm font-bold">Criar Nova Etiqueta Colorida</DialogTitle>
              <DialogDescription className="text-xs">
                Classifique conversas por categoria operacional.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreateLabel} className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nome da Etiqueta *</Label>
                <Input
                  required
                  value={newLabelName}
                  onChange={e => setNewLabelName(e.target.value)}
                  placeholder="ex: Faturamento Corporativo"
                  className="h-9 text-xs rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Cor da Etiqueta</Label>
                <div className="flex items-center gap-2">
                  {["#EF4444", "#F59E0B", "#10B981", "#3B82F6", "#8B5CF6", "#EC4899", "#14B8A6"].map(
                    c => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewLabelColor(c)}
                        className={`w-6 h-6 rounded-full transition-transform ${
                          newLabelColor === c ? "scale-125 ring-2 ring-offset-2 ring-primary" : ""
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    )
                  )}
                </div>
              </div>
              <DialogFooter>
                <Button type="submit" size="sm" className="rounded-xl text-xs font-bold">
                  Criar Etiqueta
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal: Teste Rápido SMTP */}
        <Dialog open={testModalOpen} onOpenChange={setTestModalOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-sm font-bold flex items-center gap-2">
                <Send className="w-4 h-4 text-primary" />
                <span>Testar Disparo SMTP Zoho</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Enviaremos um e-mail transacional de validação para confirmar que as credenciais e o servidor estão operando perfeitamente.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-2">
              <div className="space-y-1">
                <Label className="text-xs font-bold text-foreground">E-mail de Destino do Teste *</Label>
                <Input
                  type="email"
                  value={testTargetEmail}
                  onChange={e => setTestTargetEmail(e.target.value)}
                  placeholder="ex: seuemail@gmail.com"
                  className="text-xs h-9 rounded-xl"
                />
              </div>
              <div className="p-3 bg-muted/40 rounded-xl text-[11px] text-muted-foreground space-y-1">
                <div>
                  <strong>Host:</strong> {webmailStatus.smtpHost}:{webmailStatus.smtpPort}
                </div>
                <div>
                  <strong>Remetente:</strong> {webmailStatus.fromName} (
                  {webmailStatus.fromEmail || webmailStatus.smtpUser})
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTestModalOpen(false)}
                className="rounded-xl text-xs"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={testingSmtp || !testTargetEmail}
                onClick={handleTestSmtp}
                className="rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white gap-1.5"
              >
                {testingSmtp ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{testingSmtp ? "Validando..." : "Disparar E-mail de Teste"}</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </Shell>
  )
}
