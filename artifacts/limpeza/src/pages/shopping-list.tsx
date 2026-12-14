import React, { useState, useEffect, useMemo, useRef, useCallback } from "react"
import { Shell } from "@/components/layout"
import { useBackTabState } from "@/lib/back-navigation"
import { useGetMe } from "@workspace/api-client-react"
import { useToast } from "@/hooks/use-toast"
import { ToastAction } from "@/components/ui/toast"
import {
  ShoppingCart,
  Plus,
  Check,
  Trash2,
  RefreshCw,
  CheckCircle2,
  GripVertical,
  Pencil,
  X,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

// ─── Types ───────────────────────────────────────────────────────────────────

interface ShoppingItem {
  id: string
  title: string
  quantity?: string
  category?: string
  categories?: string[]
  notes?: string
  completed: boolean
  sortOrder: number
  createdBy: { id: number; name: string; role: string }
  createdAt: string
  updatedAt?: string | null
  completedBy?: { id: number; name: string; role: string } | null
  completedAt?: string | null
}

interface CatalogEntry {
  id: number
  name: string
  useCount: number
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function normalizeText(t: string) {
  return t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim()
}

function parseCategories(item: ShoppingItem): string[] {
  if (item.categories && Array.isArray(item.categories) && item.categories.length > 0) return item.categories
  if (!item.category) return ["Geral"]
  try { const p = JSON.parse(item.category); if (Array.isArray(p)) return p } catch {}
  return [item.category]
}

const CATEGORY_COLORS: Record<string, string> = {
  "Alimentos":       "text-orange-700 bg-orange-500/10 border-orange-500/30",
  "Carnes":          "text-red-700 bg-red-500/10 border-red-500/30",
  "Frios":           "text-blue-700 bg-blue-500/10 border-blue-500/30",
  "Laticínios":      "text-sky-700 bg-sky-500/10 border-sky-500/30",
  "Padaria":         "text-amber-700 bg-amber-500/10 border-amber-500/30",
  "Bebidas":         "text-cyan-700 bg-cyan-500/10 border-cyan-500/30",
  "Secos & Grãos":   "text-yellow-700 bg-yellow-500/10 border-yellow-500/30",
  "Hortifrúti":      "text-green-700 bg-green-500/10 border-green-500/30",
  "Temperos":        "text-lime-700 bg-lime-500/10 border-lime-500/30",
  "Mercearia":       "text-teal-700 bg-teal-500/10 border-teal-500/30",
  "Conservas":       "text-indigo-700 bg-indigo-500/10 border-indigo-500/30",
  "Congelados":      "text-violet-700 bg-violet-500/10 border-violet-500/30",
  "Café da Manhã":   "text-amber-800 bg-amber-600/10 border-amber-600/30",
  "Limpeza":         "text-emerald-700 bg-emerald-500/10 border-emerald-500/30",
  "Higiene":         "text-pink-700 bg-pink-500/10 border-pink-500/30",
  "Governança":      "text-purple-700 bg-purple-500/10 border-purple-500/30",
  "Descartáveis":    "text-rose-700 bg-rose-500/10 border-rose-500/30",
  "Eletrônicos":     "text-gray-700 bg-gray-500/10 border-gray-500/30",
  "Geral":           "text-slate-700 bg-slate-500/10 border-slate-500/30",
}

function getCategoryColor(cat: string) {
  return CATEGORY_COLORS[cat] ?? "text-slate-700 bg-slate-500/10 border-slate-500/30"
}

// ─── Inline Edit Row ──────────────────────────────────────────────────────────

interface EditRowProps {
  item: ShoppingItem
  onSave: (id: string, fields: Partial<Pick<ShoppingItem, "title" | "quantity" | "notes">>) => void
  onCancel: () => void
}

function EditRow({ item, onSave, onCancel }: EditRowProps) {
  const [title, setTitle] = useState(item.title)
  const [quantity, setQuantity] = useState(item.quantity ?? "")
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.focus() }, [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    onSave(item.id, { title, quantity })
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap gap-1.5 w-full">
      <Input ref={inputRef} value={title} onChange={e => setTitle(e.target.value)}
        className="h-8 text-xs rounded-lg flex-1 min-w-0" required />
      <Input value={quantity} onChange={e => setQuantity(e.target.value)}
        placeholder="Qtd" className="h-8 text-xs rounded-lg w-20 shrink-0" />
      <Button type="submit" size="sm" className="h-8 px-3 text-xs rounded-lg shrink-0">Salvar</Button>
      <Button type="button" variant="ghost" size="sm" className="h-8 w-8 p-0 rounded-lg shrink-0" onClick={onCancel}>
        <X className="w-3.5 h-3.5" />
      </Button>
    </form>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

const SHOPPING_LIST_CACHE_KEY = "corpflats_shopping_list_cache_v1"
const SHOPPING_CATALOG_CACHE_KEY = "corpflats_shopping_catalog_cache_v1"

const BRAZIL_DAY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

function getTodayBrazilDateStr() {
  return BRAZIL_DAY_FORMATTER.format(new Date())
}

function isCompletedShoppingItemExpired(item: ShoppingItem, todayStr = getTodayBrazilDateStr()): boolean {
  if (!item || !item.completed) return false
  const raw = item.completedAt || item.updatedAt || item.createdAt
  if (!raw) return true
  const trimmed = String(raw).trim()
  if (!trimmed) return true
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed < todayStr
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return false
  return BRAZIL_DAY_FORMATTER.format(parsed) < todayStr
}

function loadCachedShoppingItems(): ShoppingItem[] {
  try {
    const raw = localStorage.getItem(SHOPPING_LIST_CACHE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const todayStr = getTodayBrazilDateStr()
    return parsed.filter((i: ShoppingItem) => i && !isCompletedShoppingItemExpired(i, todayStr))
  } catch {
    return []
  }
}

function saveCachedShoppingItems(items: ShoppingItem[]) {
  try {
    const todayStr = getTodayBrazilDateStr()
    const clean = items.filter(
      i => !String(i.id || "").startsWith("temp_") && !isCompletedShoppingItemExpired(i, todayStr)
    )
    localStorage.setItem(SHOPPING_LIST_CACHE_KEY, JSON.stringify(clean))
  } catch {}
}

function loadCachedCatalog(): CatalogEntry[] {
  try {
    const raw = localStorage.getItem(SHOPPING_CATALOG_CACHE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function dedupeShoppingItems(list: ShoppingItem[]): ShoppingItem[] {
  const seenIds = new Set<string>()
  const todayStr = getTodayBrazilDateStr()
  const out: ShoppingItem[] = []
  for (const item of list) {
    if (!item || !item.id) continue
    if (isCompletedShoppingItemExpired(item, todayStr)) continue
    const idStr = String(item.id)
    if (seenIds.has(idStr)) continue
    seenIds.add(idStr)
    out.push(item)
  }
  return out
}

function getPendingItemKey(title: string, quantity?: string, notes?: string) {
  return `${normalizeText(title)}|${normalizeText(quantity || "")}|${normalizeText(notes || "")}`
}

export default function ShoppingListPage() {
  const { data: user } = useGetMe()
  const { toast } = useToast()

  const [items, setItems] = useState<ShoppingItem[]>(() => dedupeShoppingItems(loadCachedShoppingItems()))
  const [catalog, setCatalog] = useState<CatalogEntry[]>(() => loadCachedCatalog())
  const [loading, setLoading] = useState(() => loadCachedShoppingItems().length === 0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const itemsCountRef = useRef(items.length)
  itemsCountRef.current = items.length
  const [activeTab, setActiveTab] = useState<"pending" | "completed">("pending")
  useBackTabState(activeTab, setActiveTab, { id: "shopping-list-tabs" })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])

  const toggleCategoryFilter = useCallback((cat: string) => {
    setSelectedCategories(prev =>
      prev.includes(cat) ? prev.filter(c => c !== cat) : [...prev, cat]
    )
  }, [])

  // ── Quick-add state ────────────────────────────────────────────────────────
  const [newTitle, setNewTitle] = useState("")
  const [newQuantity, setNewQuantity] = useState("")
  const [showQtyField, setShowQtyField] = useState(false)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [suggestionIdx, setSuggestionIdx] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)

  // ── Drag state ─────────────────────────────────────────────────────────────
  const dragItem = useRef<string | null>(null)
  const dragOver = useRef<string | null>(null)

  // ── Guards de concorrência (evita duplo clique e ressuscitação de deletados)
  const inFlightCreateKeys = useRef<Set<string>>(new Set())
  const deletingIds = useRef<Set<string>>(new Set())
  const canceledTempIds = useRef<Set<string>>(new Set())
  const hasHydratedFromServer = useRef(false)

  useEffect(() => {
    if (hasHydratedFromServer.current || items.length > 0) {
      saveCachedShoppingItems(items)
    }
  }, [items])

  // ── Fetch ──────────────────────────────────────────────────────────────────

  const applyServerItems = useCallback((res: Response, d: unknown) => {
    if (!Array.isArray(d)) return
    const source = res.headers.get("X-Shopping-Source")
    if (d.length === 0 && source === "memory-cache" && !hasHydratedFromServer.current && loadCachedShoppingItems().length > 0) {
      return
    }
    hasHydratedFromServer.current = true
    const serverClean = dedupeShoppingItems(d as ShoppingItem[]).filter(
      it => !deletingIds.current.has(String(it.id))
    )
    setItems(prev => {
      // Preserva apenas itens otimistas (temp_...) ainda em voo que não foram cancelados
      const pendingTemps = prev.filter(
        it => String(it.id).startsWith("temp_") && !canceledTempIds.current.has(String(it.id))
      )
      const merged = dedupeShoppingItems([...pendingTemps, ...serverClean])
      saveCachedShoppingItems(merged)
      return merged
    })
  }, [])

  const fetchItems = useCallback(async (forceRefresh = false) => {
    try {
      setIsRefreshing(true)
      if (itemsCountRef.current === 0) setLoading(true)
      const res = await fetch(forceRefresh ? "/api/shopping-list?refresh=1" : "/api/shopping-list")
      if (res.ok) { const d = await res.json(); applyServerItems(res, d) }
    } catch {
      toast({ title: "Erro ao carregar lista", variant: "destructive" })
    } finally {
      setLoading(false)
      setIsRefreshing(false)
    }
  }, [applyServerItems, toast])

  const fetchCatalog = useCallback(async () => {
    try {
      const res = await fetch("/api/shopping-list/catalog")
      if (res.ok) {
        const d = await res.json()
        if (Array.isArray(d) && d.length > 0) {
          setCatalog(d)
          try { localStorage.setItem(SHOPPING_CATALOG_CACHE_KEY, JSON.stringify(d)) } catch {}
        }
      }
    } catch {}
  }, [])

  const refresh = useCallback(async (forceRefresh = false) => {
    setIsRefreshing(true)
    if (itemsCountRef.current === 0) setLoading(true)
    try {
      const listUrl = forceRefresh ? "/api/shopping-list?refresh=1" : "/api/shopping-list"
      const [r1, r2] = await Promise.all([fetch(listUrl), fetch("/api/shopping-list/catalog")])
      if (r1.ok) { const d = await r1.json(); applyServerItems(r1, d) }
      if (r2.ok) {
        const d = await r2.json()
        if (Array.isArray(d) && d.length > 0) {
          setCatalog(d)
          try { localStorage.setItem(SHOPPING_CATALOG_CACHE_KEY, JSON.stringify(d)) } catch {}
        }
      }
    } catch {} finally {
      setLoading(false)
      setIsRefreshing(false)
    }
  }, [applyServerItems])

  useEffect(() => { refresh(false) }, [refresh])

  // Se a aba permanecer aberta na virada do dia (00:00 BRT), limpa os comprados expirados e sincroniza
  const lastActiveDayRef = useRef(getTodayBrazilDateStr())
  useEffect(() => {
    const checkDayRollover = () => {
      const currentDay = getTodayBrazilDateStr()
      if (currentDay !== lastActiveDayRef.current) {
        lastActiveDayRef.current = currentDay
        setItems(prev => {
          const filtered = prev.filter(it => !isCompletedShoppingItemExpired(it, currentDay))
          if (filtered.length !== prev.length) {
            saveCachedShoppingItems(filtered)
            return filtered
          }
          return prev
        })
        refresh(true)
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkDayRollover()
    }
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("focus", checkDayRollover)
    const timer = window.setInterval(checkDayRollover, 60000)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("focus", checkDayRollover)
      window.clearInterval(timer)
    }
  }, [refresh])

  // ── Suggestions (autocomplete) ─────────────────────────────────────────────

  const suggestions = useMemo(() => {
    const q = normalizeText(newTitle)
    if (!q || q.length < 1) return []
    return catalog.filter(e => normalizeText(e.name).includes(q)).slice(0, 8)
  }, [newTitle, catalog])

  // ── Create ─────────────────────────────────────────────────────────────────

  const handleCreate = async (overrideTitle?: string) => {
    const itemTitle = (overrideTitle ?? newTitle).trim()
    if (!itemTitle) return

    const savedQty = (overrideTitle ? "" : newQuantity).trim()
    const createKey = getPendingItemKey(itemTitle, savedQty, "")

    // Proteção contra duplo clique / envio concorrente do mesmo item
    if (inFlightCreateKeys.current.has(createKey)) return

    // Evita duplicar um item que já está pendente na lista com mesmo nome e quantidade
    const existingPending = items.find(
      it => !it.completed && getPendingItemKey(it.title, it.quantity, it.notes) === createKey
    )
    if (existingPending) {
      setNewTitle("")
      setSuggestionIdx(-1)
      setShowSuggestions(false)
      setNewQuantity("")
      setShowQtyField(false)
      toast({ title: `"${existingPending.title}" já está na lista` })
      return
    }

    inFlightCreateKeys.current.add(createKey)

    setNewTitle("")
    setSuggestionIdx(-1)
    setShowSuggestions(false)
    inputRef.current?.focus()

    const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const optimistic: ShoppingItem = {
      id: tempId, title: itemTitle, quantity: savedQty || undefined,
      categories: ["Geral"], completed: false, sortOrder: -999,
      createdBy: { id: user?.id || 1, name: user?.username || "Colaborador", role: user?.role || "camareira" },
      createdAt: new Date().toISOString(), completedBy: null, completedAt: null,
    }
    setItems(prev => dedupeShoppingItems([optimistic, ...prev]))
    setNewQuantity("")
    setShowQtyField(false)

    try {
      const res = await fetch("/api/shopping-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: itemTitle, quantity: savedQty || undefined }),
      })
      if (res.ok) {
        const saved: ShoppingItem = await res.json()
        if (canceledTempIds.current.has(tempId)) {
          canceledTempIds.current.delete(tempId)
          setItems(prev => prev.filter(it => it.id !== tempId && it.id !== saved.id))
          fetch(`/api/shopping-list/${saved.id}`, { method: "DELETE", keepalive: true }).catch(() => {})
          return
        }
        setItems(prev => {
          const withoutDup = prev.filter(it => it.id !== saved.id)
          const replaced = withoutDup.some(it => it.id === tempId)
            ? withoutDup.map(it => it.id === tempId ? saved : it)
            : [saved, ...withoutDup]
          const next = dedupeShoppingItems(replaced)
          saveCachedShoppingItems(next)
          return next
        })
        fetchCatalog()
      } else {
        canceledTempIds.current.delete(tempId)
        setItems(prev => prev.filter(it => it.id !== tempId))
      }
    } catch {
      canceledTempIds.current.delete(tempId)
      setItems(prev => prev.filter(it => it.id !== tempId))
    } finally {
      inFlightCreateKeys.current.delete(createKey)
    }
  }

  // ── Toggle (marcar/desmarcar) ──────────────────────────────────────────────

  const handleToggle = async (item: ShoppingItem) => {
    const next = !item.completed
    if (next) {
      // Comprado: move para o fim
      setItems(prev => [...prev.filter(i => i.id !== item.id), { ...item, completed: true, completedAt: new Date().toISOString(), completedBy: { id: user?.id || 1, name: user?.username || "Admin", role: user?.role || "admin" } }])
    } else {
      // Desmarcar: volta para o topo dos pendentes
      setItems(prev => [{ ...item, completed: false, completedAt: null, completedBy: null }, ...prev.filter(i => i.id !== item.id)])
    }
    try {
      const res = await fetch(`/api/shopping-list/${item.id}/toggle`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: next }),
      })
      if (res.ok) { const updated: ShoppingItem = await res.json(); setItems(prev => dedupeShoppingItems(prev.map(i => i.id === item.id ? updated : i))) }
      else refresh(true)
    } catch { refresh(true) }
  }

  // ── Edit ───────────────────────────────────────────────────────────────────

  const handleSaveEdit = async (id: string, fields: Partial<Pick<ShoppingItem, "title" | "quantity" | "notes">>) => {
    setEditingId(null)
    setItems(prev => prev.map(i => i.id === id ? { ...i, ...fields } : i))
    try {
      const res = await fetch(`/api/shopping-list/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      })
      if (res.ok) { const updated: ShoppingItem = await res.json(); setItems(prev => dedupeShoppingItems(prev.map(i => i.id === id ? updated : i))) }
      else refresh(true)
    } catch { refresh(true) }
  }

  // ── Delete imediato no servidor + Desfazer confiável ───────────────────────

  const handleDelete = async (item: ShoppingItem) => {
    const idStr = String(item.id)
    if (deletingIds.current.has(idStr)) return

    // Remove da UI e do cache local imediatamente (otimista)
    setItems(prev => {
      const next = prev.filter(i => String(i.id) !== idStr)
      saveCachedShoppingItems(next)
      return next
    })

    // Se o item ainda era otimista (POST em voo), marca para cancelar assim que salvar
    if (idStr.startsWith("temp_")) {
      canceledTempIds.current.add(idStr)
      return
    }

    deletingIds.current.add(idStr)
    let deleteSucceeded = false
    try {
      const res = await fetch(`/api/shopping-list/${encodeURIComponent(idStr)}`, {
        method: "DELETE",
        keepalive: true,
      })
      deleteSucceeded = res.ok
    } catch {
      deleteSucceeded = false
    } finally {
      deletingIds.current.delete(idStr)
    }

    if (!deleteSucceeded) {
      // Restaura o item na UI se o servidor não confirmou a remoção
      setItems(prev => {
        const next = dedupeShoppingItems([item, ...prev]).sort((a, b) => a.sortOrder - b.sortOrder)
        saveCachedShoppingItems(next)
        return next
      })
      toast({
        title: `Não foi possível remover "${item.title}"`,
        description: "Verifique a conexão e tente novamente.",
        variant: "destructive",
      })
      return
    }

    // Toast com botão Desfazer (recria no servidor de forma persistente se acionado)
    toast({
      title: `"${item.title}" removido`,
      description: "Toque em Desfazer se removeu por engano",
      duration: 5000,
      action: (
        <ToastAction
          altText="Desfazer remoção"
          onClick={async () => {
            try {
              const res = await fetch("/api/shopping-list", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  title: item.title,
                  quantity: item.quantity || undefined,
                  notes: item.notes || undefined,
                }),
              })
              if (res.ok) {
                const recreated: ShoppingItem = await res.json()
                setItems(prev => {
                  const next = dedupeShoppingItems([recreated, ...prev])
                  saveCachedShoppingItems(next)
                  return next
                })
              }
            } catch {}
          }}
        >
          Desfazer
        </ToastAction>
      ),
    })
  }

  // ── Drag-and-drop ──────────────────────────────────────────────────────────

  const handleDragStart = (e: React.DragEvent, id: string) => { dragItem.current = id; e.dataTransfer.effectAllowed = "move" }
  const handleDragOver = (e: React.DragEvent, id: string) => { e.preventDefault(); dragOver.current = id }
  const handleDrop = async (e: React.DragEvent, targetId: string) => {
    e.preventDefault()
    const sourceId = dragItem.current
    if (!sourceId || sourceId === targetId) return
    const pending = items.filter(i => !i.completed)
    const si = pending.findIndex(i => i.id === sourceId)
    const ti = pending.findIndex(i => i.id === targetId)
    if (si === -1 || ti === -1) return
    const reordered = [...pending]
    const [moved] = reordered.splice(si, 1)
    reordered.splice(ti, 0, moved)
    const withOrder = reordered.map((item, idx) => ({ ...item, sortOrder: idx * 10 }))
    setItems(prev => [...withOrder, ...prev.filter(i => i.completed)])
    dragItem.current = null; dragOver.current = null
    try {
      await fetch("/api/shopping-list/reorder", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: withOrder.map(i => ({ id: i.id, sortOrder: i.sortOrder })) }),
      })
    } catch {}
  }

  // ── Keyboard handler (IME-safe para teclados móveis / Safari) ──────────────

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault()
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.repeat) return
      if (showSuggestions && suggestions.length > 0 && suggestionIdx >= 0) {
        handleCreate(suggestions[suggestionIdx].name)
        return
      }
      handleCreate()
      return
    }
    if (showSuggestions && suggestions.length > 0) {
      if (e.key === "ArrowDown") { e.preventDefault(); setSuggestionIdx(p => Math.min(p + 1, suggestions.length - 1)); return }
      if (e.key === "ArrowUp") { e.preventDefault(); setSuggestionIdx(p => Math.max(p - 1, 0)); return }
      if (e.key === "Escape") { setShowSuggestions(false); return }
    }
  }

  // ── Computed ───────────────────────────────────────────────────────────────

  const pendingItems = useMemo(() => items.filter(i => !i.completed), [items])
  const completedItems = useMemo(
    () => items.filter(i => i.completed && !isCompletedShoppingItemExpired(i)),
    [items]
  )

  const availableCategories = useMemo(() => {
    const counts: Record<string, number> = {}
    pendingItems.forEach(item =>
      parseCategories(item)
        .filter(c => c !== "Alimentos")
        .forEach(cat => {
          counts[cat] = (counts[cat] || 0) + 1
        })
    )
    selectedCategories.forEach(cat => {
      if (!(cat in counts)) counts[cat] = 0
    })
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR"))
      .map(([name, count]) => ({ name, count }))
  }, [pendingItems, selectedCategories])

  const displayedItems = useMemo(() => {
    const base = activeTab === "pending" ? pendingItems : completedItems
    if (selectedCategories.length === 0) return base
    return base.filter(item => {
      const itemCats = parseCategories(item)
      return selectedCategories.some(cat => itemCats.includes(cat))
    })
  }, [activeTab, pendingItems, completedItems, selectedCategories])

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <Shell>
      <div className="w-full min-w-0 px-3 py-3 sm:px-4 space-y-4 max-w-2xl mx-auto pb-24 overflow-x-clip">

        {/* Header compacto */}
        <div className="flex items-center justify-between py-1">
          <div>
            <h1 className="text-xl font-black tracking-tight flex items-center gap-2">
              <ShoppingCart className="w-5 h-5 text-primary" />
              Lista de Compras
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              <span className="text-amber-600 font-bold">{pendingItems.length}</span> pendentes
              {completedItems.length > 0 && <> · <span className="text-emerald-600 font-bold">{completedItems.length}</span> comprados</>}
            </p>
          </div>
          <button
            onClick={() => refresh(true)}
            disabled={isRefreshing}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-all"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* ── Campo de adicionar (estilo Google Keep) ── */}
        <div className="relative">
          {/* Input row */}
          <div className="flex items-center gap-2 bg-muted/50 rounded-2xl px-3.5 py-2 border border-transparent focus-within:border-primary/40 focus-within:bg-background focus-within:ring-2 focus-within:ring-primary/20 transition-all shadow-xs">
            <input
              ref={inputRef}
              value={newTitle}
              onChange={e => { setNewTitle(e.target.value); setShowSuggestions(true); setSuggestionIdx(-1) }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              onKeyDown={handleKeyDown}
              placeholder="Adicionar item..."
              className="flex-1 min-w-0 bg-transparent text-sm font-medium text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
            />
            {newTitle && (
              <button onClick={() => { setNewTitle(""); setShowSuggestions(false); inputRef.current?.focus() }}
                className="text-muted-foreground hover:text-foreground transition-colors shrink-0">
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => setShowQtyField(v => !v)}
              className={`p-1.5 rounded-xl transition-colors shrink-0 ${showQtyField || newQuantity ? "text-primary bg-primary/10" : "text-muted-foreground hover:text-foreground"}`}
              title="Quantidade"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
            <button
              onClick={() => handleCreate()}
              disabled={!newTitle.trim()}
              className="w-8 h-8 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0 transition-all disabled:opacity-30 disabled:pointer-events-none active:scale-90 hover:bg-primary/90"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
            </button>
          </div>

          {/* Campo de quantidade expandível */}
          {showQtyField && (
            <div className="mt-2 px-1">
              <Input
                value={newQuantity}
                onChange={e => setNewQuantity(e.target.value)}
                placeholder="Quantidade (ex: 2 litros, 1 caixa...)"
                className="h-8 text-xs rounded-xl bg-muted/40 border-border/60"
              />
            </div>
          )}

          {/* Dropdown de autocomplete — FORA do contexto overflow */}
          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-popover border border-border rounded-2xl shadow-2xl overflow-hidden max-h-56 overflow-y-auto">
              <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground border-b border-border/40">
                Sugestões
              </div>
              {suggestions.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onMouseDown={e => { e.preventDefault(); handleCreate(s.name) }}
                  className={`w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-2.5 transition-colors ${idx === suggestionIdx ? "bg-primary text-primary-foreground" : "hover:bg-muted text-foreground"}`}
                >
                  <Sparkles className={`w-3.5 h-3.5 shrink-0 ${idx === suggestionIdx ? "text-primary-foreground/70" : "text-amber-500"}`} />
                  <span className="flex-1">{s.name}</span>
                  {s.useCount > 1 && (
                    <span className={`text-[10px] ${idx === suggestionIdx ? "text-primary-foreground/60" : "text-muted-foreground"}`}>
                      {s.useCount}×
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Atalhos rápidos — itens comuns */}
        {catalog.length > 0 && (
          <div className="w-full overflow-x-auto no-scrollbar -mt-1">
            <div className="flex items-center gap-1.5 pb-0.5 min-w-0">
              <span className="text-[11px] font-semibold text-muted-foreground shrink-0">Comuns:</span>
              {catalog.slice(0, 16).map(item => (
                <button
                  key={item.id}
                  onClick={() => handleCreate(item.name)}
                  className="shrink-0 px-2.5 py-1 rounded-full text-xs font-medium bg-muted/60 hover:bg-primary/10 hover:text-primary border border-border/60 transition-all"
                >
                  + {item.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Tabs Pendentes / Comprados */}
        <div className="flex gap-1 p-1 bg-muted/60 rounded-xl border border-border/40">
          {(["pending", "completed"] as const).map(tab => (
            <button
              key={tab}
              type="button"
              onClick={() => { setActiveTab(tab); setSelectedCategories([]) }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === tab ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab === "pending" ? `Pendentes (${pendingItems.length})` : `Comprados (${completedItems.length})`}
            </button>
          ))}
        </div>

        {/* Filtros de categoria — linha horizontal compacta (seleção múltipla) */}
        {activeTab === "pending" && availableCategories.length > 0 && (
          <div className="space-y-1.5 -mt-1">
            <div
              role="group"
              aria-label="Filtrar por categorias"
              className="w-full overflow-x-auto no-scrollbar"
            >
              <div className="flex items-center gap-1.5 py-0.5 px-0.5">
                <button
                  type="button"
                  aria-pressed={selectedCategories.length === 0}
                  onClick={() => setSelectedCategories([])}
                  className={`shrink-0 min-h-6 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all inline-flex items-center gap-1 ${
                    selectedCategories.length === 0
                      ? "bg-foreground text-background border-foreground"
                      : "bg-muted/40 border-border/60 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Todos
                </button>
                {availableCategories.map(({ name, count }) => {
                  const isSelected = selectedCategories.includes(name)
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => toggleCategoryFilter(name)}
                      className={`shrink-0 min-h-6 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all inline-flex items-center gap-1 ${
                        isSelected
                          ? getCategoryColor(name) + " ring-1 ring-current"
                          : "bg-muted/40 border-border/60 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3 shrink-0 stroke-[2.5]" aria-hidden="true" />}
                      <span>{name}</span>
                      <span className="opacity-60">({count})</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {selectedCategories.length > 0 && (
              <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
                <span className="truncate">
                  {selectedCategories.length === 1
                    ? `1 filtro ativo · ${displayedItems.length} ${displayedItems.length === 1 ? "item" : "itens"}`
                    : `${selectedCategories.length} filtros ativos · ${displayedItems.length} ${displayedItems.length === 1 ? "item" : "itens"}`}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className="shrink-0 min-h-6 px-1.5 inline-flex items-center gap-1 font-semibold text-primary hover:underline rounded-md"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  Limpar filtros
                </button>
              </div>
            )}
          </div>
        )}

        {/* Lista de itens */}
        {loading ? (
          <div className="py-12 text-center text-sm text-muted-foreground animate-pulse">Carregando lista...</div>
        ) : displayedItems.length === 0 ? (
          <div className="py-14 flex flex-col items-center gap-3 text-center">
            <div className="w-12 h-12 rounded-2xl bg-muted flex items-center justify-center">
              <ShoppingCart className="w-6 h-6 text-muted-foreground/40" aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold text-foreground">
              {selectedCategories.length === 1
                ? `Nenhum item em "${selectedCategories[0]}"`
                : selectedCategories.length > 1
                ? `Nenhum item nas categorias selecionadas (${selectedCategories.join(", ")})`
                : activeTab === "pending"
                ? "Lista vazia! Adicione itens acima."
                : "Nenhum item comprado hoje."}
            </p>
            {activeTab === "completed" && selectedCategories.length === 0 && (
              <p className="text-xs text-muted-foreground max-w-xs -mt-1.5">
                Itens marcados como comprados expiram automaticamente no dia seguinte.
              </p>
            )}
            {selectedCategories.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSelectedCategories([])}
                className="h-8 text-xs rounded-xl"
              >
                Limpar filtros
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {activeTab === "pending" && (
              <p className="text-[11px] text-muted-foreground px-1 -mb-0.5">
                Segure <GripVertical className="w-3 h-3 inline" /> e arraste para reordenar
              </p>
            )}
            {activeTab === "completed" && (
              <p className="text-[11px] text-muted-foreground px-1 -mb-0.5">
                Itens comprados expiram automaticamente no dia seguinte
              </p>
            )}
            {displayedItems.map(item => {
              const cats = parseCategories(item).filter(c => c !== "Alimentos")
              const isEditing = editingId === item.id
              const isDraggable = activeTab === "pending"

              return (
                <div
                  key={item.id}
                  draggable={isDraggable && !isEditing}
                  onDragStart={isDraggable ? e => handleDragStart(e, item.id) : undefined}
                  onDragOver={isDraggable ? e => handleDragOver(e, item.id) : undefined}
                  onDrop={isDraggable ? e => handleDrop(e, item.id) : undefined}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border transition-all group ${
                    item.completed
                      ? "bg-muted/30 border-border/30 opacity-70"
                      : "bg-card border-border/60 hover:border-border hover:shadow-xs"
                  }`}
                >
                  {/* Drag handle */}
                  {isDraggable && !isEditing && (
                    <GripVertical className="w-4 h-4 text-muted-foreground/25 group-hover:text-muted-foreground/60 cursor-grab active:cursor-grabbing shrink-0 transition-colors" />
                  )}

                  {/* Checkbox */}
                  <button
                    onClick={() => handleToggle(item)}
                    className={`w-5 h-5 rounded-md border-2 shrink-0 flex items-center justify-center transition-all active:scale-90 ${
                      item.completed
                        ? "bg-emerald-500 border-emerald-500 text-white"
                        : "border-muted-foreground/40 hover:border-primary"
                    }`}
                    title={item.completed ? "Reabrir (volta para pendentes)" : "Marcar como comprado"}
                  >
                    {item.completed && <Check className="w-3 h-3 stroke-[3]" />}
                  </button>

                  {/* Conteúdo */}
                  <div className="flex-1 min-w-0">
                    {isEditing ? (
                      <EditRow item={item} onSave={handleSaveEdit} onCancel={() => setEditingId(null)} />
                    ) : (
                      <>
                        <div className="flex flex-wrap items-baseline gap-1.5">
                          <span
                            className={`text-sm font-semibold leading-snug cursor-pointer ${
                              item.completed ? "line-through text-muted-foreground" : "text-foreground hover:text-primary"
                            }`}
                            onClick={() => !item.completed && setEditingId(item.id)}
                            title="Clique para editar"
                          >
                            {item.title}
                          </span>
                          {item.quantity && (
                            <span className="text-[10px] font-bold bg-muted text-muted-foreground px-1.5 py-0.5 rounded leading-none">
                              {item.quantity}
                            </span>
                          )}
                        </div>
                        {/* Tags de categoria — pequenas, abaixo do título */}
                        {!item.completed && cats.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {cats.slice(0, 3).map(cat => {
                              const isSelected = selectedCategories.includes(cat)
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => toggleCategoryFilter(cat)}
                                  className={`text-[9px] font-bold px-1.5 py-0 rounded border leading-[18px] transition-all inline-flex items-center gap-0.5 ${getCategoryColor(cat)} ${isSelected ? "ring-1 ring-current" : ""}`}
                                  title={isSelected ? `Remover filtro ${cat}` : `Adicionar filtro ${cat}`}
                                >
                                  {isSelected && <Check className="w-2.5 h-2.5 shrink-0 stroke-[3]" aria-hidden="true" />}
                                  {cat}
                                </button>
                              )
                            })}
                          </div>
                        )}
                        {item.completed && item.completedBy && (
                          <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                            {item.completedBy.name}
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  {/* Ações — sempre visíveis */}
                  {!isEditing && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      {!item.completed && (
                        <button
                          onClick={() => setEditingId(item.id)}
                          className="w-7 h-7 flex items-center justify-center text-muted-foreground/40 hover:text-primary rounded-lg transition-colors"
                          title="Editar"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(item)}
                        className="w-8 h-8 flex items-center justify-center text-muted-foreground/40 hover:text-destructive active:text-destructive rounded-lg transition-colors"
                        title="Remover (pode desfazer)"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center gap-2 py-2">
          <span className="relative flex h-1.5 w-1.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
          </span>
          <span className="text-[11px] text-muted-foreground">Sincronização em tempo real</span>
        </div>

      </div>
    </Shell>
  )
}
