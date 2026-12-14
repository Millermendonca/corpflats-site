import { useState, useEffect, useRef } from "react"
import { Shell } from "@/components/layout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { 
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter 
} from "@/components/ui/dialog"
import { 
  Package, Search, PlusCircle, CheckCircle2, Clock, MapPin, User, 
  Phone, MessageSquare, Trash2, Camera, ExternalLink, RefreshCw, 
  AlertCircle, Sparkles, Check, Filter, Image as ImageIcon, Eye, PackageOpen, Pencil
} from "lucide-react"
import { format, parseISO } from "date-fns"
import { ptBR } from "date-fns/locale"
import { useGetMe } from "@workspace/api-client-react"
import { useToast } from "@/hooks/use-toast"
import { bindZapiClickOrHoldWaWeb } from "@/hooks/use-quick-messages"

interface LostItem {
  id: number
  flatId?: number | null
  flatNumber: string
  description: string
  locationInRoom?: string
  photoUrl?: string | null
  status: "guardado" | "devolvido" | "descartado"
  foundBy: string
  maidPhone?: string
  maidId?: number
  lastGuestName?: string
  lastGuestPhone?: string
  lastGuestEmail?: string
  lastCheckoutDate?: string
  notes?: string
  returnedTo?: string
  returnedAt?: string
  returnedBy?: string
  guestNotified?: boolean
  guestNotifiedAt?: string
  guestNotificationStatus?: string
  notifiedPhone?: string
  createdAt: string
  updatedAt: string
}

export default function LostAndFoundPage() {
  const { data: user } = useGetMe()
  const { toast } = useToast()
  const isAdmin = user?.role === "admin" || user?.role === "dev"
  const [items, setItems] = useState<LostItem[]>([])
  const [loading, setLoading] = useState(true)
  const [filterStatus, setFilterStatus] = useState<string>("all")
  const [searchQuery, setSearchQuery] = useState("")

  // Modal Novo Item
  const [newModalOpen, setNewModalOpen] = useState(false)
  const [flatNumberInput, setFlatNumberInput] = useState("")
  const [descriptionInput, setDescriptionInput] = useState("")
  const [locationInput, setLocationInput] = useState("")
  const [notesInput, setNotesInput] = useState("")
  const [photoBase64, setPhotoBase64] = useState<string | null>(null)
  const [selectedCleanerId, setSelectedCleanerId] = useState<string>("")
  const [foundByInput, setFoundByInput] = useState<string>("")
  const [maidPhoneInput, setMaidPhoneInput] = useState<string>("")
  const [cleaners, setCleaners] = useState<any[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [notifyingItemId, setNotifyingItemId] = useState<number | null>(null)
  const [editGuestNotifyCheckbox, setEditGuestNotifyCheckbox] = useState(true)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Modal Foto Ampliada (Zoom)
  const [selectedPhotoModal, setSelectedPhotoModal] = useState<string | null>(null)

  // Upload Direto / Alteração de Foto nos Cards
  const [uploadingPhotoId, setUploadingPhotoId] = useState<number | null>(null)
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({})
  const [targetCardItem, setTargetCardItem] = useState<LostItem | null>(null)
  const cardFileInputRef = useRef<HTMLInputElement>(null)

  // Modal Dar Baixa / Devolução
  const [returnModalOpen, setReturnModalOpen] = useState(false)
  const [selectedItemForReturn, setSelectedItemForReturn] = useState<LostItem | null>(null)
  const [returnedToInput, setReturnedToInput] = useState("")
  const [returnNotesInput, setReturnNotesInput] = useState("")
  const [submittingReturn, setSubmittingReturn] = useState(false)

  // Modal Editar Hóspede Associado
  const [editGuestModalOpen, setEditGuestModalOpen] = useState(false)
  const [selectedItemForGuestEdit, setSelectedItemForGuestEdit] = useState<LostItem | null>(null)
  const [editGuestNameInput, setEditGuestNameInput] = useState("")
  const [editGuestPhoneInput, setEditGuestPhoneInput] = useState("")
  const [submittingGuestEdit, setSubmittingGuestEdit] = useState(false)

  // Lista de Flats para o Select
  const [flats, setFlats] = useState<any[]>([])

  const loadData = async () => {
    setLoading(true)
    try {
      const [itemsRes, flatsRes, cleanersRes] = await Promise.all([
        fetch("/api/lost-and-found", { credentials: "include" }).then(r => r.json()).catch(() => []),
        fetch("/api/flats", { credentials: "include" }).then(r => r.json()).catch(() => []),
        fetch("/api/cleaners", { credentials: "include" }).then(r => r.json()).catch(() => [])
      ])
      if (Array.isArray(itemsRes)) setItems(itemsRes)
      if (Array.isArray(flatsRes)) setFlats(flatsRes)
      if (Array.isArray(cleanersRes)) setCleaners(cleanersRes)
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }

  const fetchItems = async () => {
    try {
      const res = await fetch("/api/lost-and-found", { credentials: "include" })
      const data = await res.json()
      if (Array.isArray(data)) setItems(data)
    } catch (e) {
      console.error(e)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const handleOpenNewModal = () => {
    setFlatNumberInput("")
    setDescriptionInput("")
    setLocationInput("")
    setNotesInput("")
    setPhotoBase64(null)
    if (user?.role === "camareira" || user?.role === "cleaner") {
      setSelectedCleanerId(String(user.id))
      setFoundByInput(user.name || user.username)
      setMaidPhoneInput(user.whatsapp || user.phone || "")
    } else {
      setSelectedCleanerId("")
      setFoundByInput("")
      setMaidPhoneInput("")
    }
    setNewModalOpen(true)
  }

  const handleSelectCleaner = (cleanerId: string) => {
    setSelectedCleanerId(cleanerId)
    const c = cleaners.find(x => String(x.id) === cleanerId)
    if (c) {
      setFoundByInput(c.name || c.username)
      setMaidPhoneInput(c.whatsapp || c.phone || "")
    }
  }

  const handleNotifyGuest = async (itemId: number, fallbackWaUrl?: string | null) => {
    setNotifyingItemId(itemId)
    try {
      const res = await fetch(`/api/lost-and-found/${itemId}/notify-guest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include"
      })
      const data = await res.json().catch(() => ({}))
      const isSimulated = Boolean(data.simulated || data.details?.simulated)
      const waTarget = data.whatsappUrl || data.details?.whatsappUrl || fallbackWaUrl

      if (res.ok && data.success && !isSimulated) {
        toast({
          title: "✓ Notificação enviada via Z-API!",
          description: "Mensagem entregue diretamente no WhatsApp do hóspede."
        })
        fetchItems()
      } else if (waTarget) {
        toast({
          title: "↪ Redirecionado para WhatsApp Web (Redundância)",
          description: isSimulated
            ? "Z-API desconectada/em modo simulação — abrindo WhatsApp Web automaticamente."
            : "Z-API indisponível — abrindo WhatsApp Web automaticamente para envio."
        })
        window.open(waTarget, "_blank")
        fetchItems()
      } else {
        toast({
          variant: "destructive",
          title: "Não foi possível enviar",
          description: data.error || data.details?.reason || "Verifique se o hóspede possui telefone válido cadastrado."
        })
        fetchItems()
      }
    } catch (err: any) {
      if (fallbackWaUrl) {
        toast({
          title: "↪ Redirecionado para WhatsApp Web (Redundância)",
          description: "Sem comunicação com a Z-API — abrindo WhatsApp Web automaticamente."
        })
        window.open(fallbackWaUrl, "_blank")
      } else {
        toast({
          variant: "destructive",
          title: "Erro ao disparar notificação",
          description: err.message
        })
      }
    } finally {
      setNotifyingItemId(null)
    }
  }

  const handleOpenEditGuest = (item: LostItem) => {
    setSelectedItemForGuestEdit(item)
    setEditGuestNameInput(item.lastGuestName || "")
    setEditGuestPhoneInput(item.lastGuestPhone || "")
    setEditGuestNotifyCheckbox(true)
    setEditGuestModalOpen(true)
  }

  const handleSaveEditGuest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedItemForGuestEdit) return
    setSubmittingGuestEdit(true)
    try {
      const res = await fetch(`/api/lost-and-found/${selectedItemForGuestEdit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lastGuestName: editGuestNameInput.trim(),
          lastGuestPhone: editGuestPhoneInput.trim(),
          notifyGuest: editGuestNotifyCheckbox
        }),
        credentials: "include"
      })
      if (res.ok) {
        setEditGuestModalOpen(false)
        fetchItems()
      }
    } catch (err) {
      console.error("Erro ao salvar hóspede associado:", err)
    } finally {
      setSubmittingGuestEdit(false)
    }
  }

  // Compressão Client-Side Reutilizável de Foto (Reduz de MBs para ~90KB nítido)
  const compressPhotoFile = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const img = new Image()
        img.onload = () => {
          const canvas = document.createElement("canvas")
          const ctx = canvas.getContext("2d")
          let w = img.width
          let h = img.height
          const maxDim = 1200
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w)
              w = maxDim
            } else {
              w = Math.round((w * maxDim) / h)
              h = maxDim
            }
          }

          canvas.width = w
          canvas.height = h
          ctx?.drawImage(img, 0, 0, w, h)
          const compressedBase64 = canvas.toDataURL("image/jpeg", 0.75)
          resolve(compressedBase64)
        }
        img.onerror = () => reject(new Error("Erro ao carregar imagem para compressão."))
        img.src = reader.result as string
      }
      reader.onerror = () => reject(new Error("Erro ao ler arquivo da foto."))
      reader.readAsDataURL(file)
    })
  }

  // Upload no Modal Novo Item
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const base64 = await compressPhotoFile(file)
      setPhotoBase64(base64)
    } catch (err) {
      console.error("Erro na compressão:", err)
    }
  }

  // Upload/Alteração Direta nos Cards da Lista
  const handleTriggerPhotoUpload = (item: LostItem) => {
    setTargetCardItem(item)
    if (cardFileInputRef.current) {
      cardFileInputRef.current.value = ""
      cardFileInputRef.current.click()
    }
  }

  const handleCardFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !targetCardItem) return

    const itemId = targetCardItem.id
    setUploadingPhotoId(itemId)
    try {
      const base64 = await compressPhotoFile(file)
      const res = await fetch(`/api/lost-and-found/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photoBase64: base64 }),
        credentials: "include"
      })

      if (res.ok) {
        const updated = await res.json()
        setItems(prev => prev.map(i => i.id === updated.id ? updated : i))
        setFailedImages(prev => {
          const next = { ...prev }
          delete next[itemId]
          return next
        })
        if (selectedPhotoModal) {
          setSelectedPhotoModal(updated.photoUrl || null)
        }
      } else {
        alert("Erro ao salvar foto no servidor. Tente novamente.")
      }
    } catch (err) {
      console.error("Erro no upload da foto do card:", err)
      alert("Falha ao processar foto.")
    } finally {
      setUploadingPhotoId(null)
      setTargetCardItem(null)
    }
  }

  const handleRemovePhoto = async (item: LostItem) => {
    if (!confirm(`Deseja remover a foto do item "${item.description}"?`)) return
    setUploadingPhotoId(item.id)
    try {
      const res = await fetch(`/api/lost-and-found/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photoBase64: null }),
        credentials: "include"
      })
      if (res.ok) {
        const updated = await res.json()
        setItems(prev => prev.map(i => i.id === updated.id ? updated : i))
        if (selectedPhotoModal) setSelectedPhotoModal(null)
      }
    } catch (err) {
      console.error("Erro ao remover foto:", err)
    } finally {
      setUploadingPhotoId(null)
    }
  }

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!descriptionInput.trim() || !flatNumberInput) return

    setSubmitting(true)
    try {
      const res = await fetch("/api/lost-and-found", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          flatNumber: flatNumberInput,
          description: descriptionInput.trim(),
          locationInRoom: locationInput.trim(),
          notes: notesInput.trim(),
          photoBase64,
          date: new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date()),
          maidId: selectedCleanerId ? Number(selectedCleanerId) : undefined,
          maidName: foundByInput.trim() || undefined,
          foundBy: foundByInput.trim() || undefined,
          maidPhone: maidPhoneInput.trim() || undefined
        }),
        credentials: "include"
      })

      if (res.ok) {
        setNewModalOpen(false)
        setFlatNumberInput("")
        setDescriptionInput("")
        setLocationInput("")
        setNotesInput("")
        setPhotoBase64(null)
        setSelectedCleanerId("")
        setFoundByInput("")
        setMaidPhoneInput("")
        fetchItems()
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedItemForReturn) return

    setSubmittingReturn(true)
    try {
      const res = await fetch(`/api/lost-and-found/${selectedItemForReturn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "devolvido",
          returnedTo: returnedToInput.trim() || selectedItemForReturn.lastGuestName || "Hóspede",
          notes: returnNotesInput ? `${selectedItemForReturn.notes || ''}\n[Devolução]: ${returnNotesInput.trim()}`.trim() : selectedItemForReturn.notes
        }),
        credentials: "include"
      })

      if (res.ok) {
        setReturnModalOpen(false)
        setSelectedItemForReturn(null)
        setReturnedToInput("")
        setReturnNotesInput("")
        fetchItems()
      }
    } finally {
      setSubmittingReturn(false)
    }
  }

  const handleUpdateStatus = async (item: LostItem, newStatus: "guardado" | "devolvido" | "descartado") => {
    if (newStatus === "devolvido") {
      setSelectedItemForReturn(item)
      setReturnedToInput(item.lastGuestName || "")
      setReturnNotesInput("")
      setReturnModalOpen(true)
      return
    }

    try {
      const res = await fetch(`/api/lost-and-found/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
        credentials: "include"
      })
      if (res.ok) {
        fetchItems()
      }
    } catch (e) {
      console.error(e)
    }
  }

  const handleDeleteItem = async (id: number) => {
    if (!isAdmin) return
    if (!confirm("Tem certeza que deseja excluir o registro deste item?")) return
    try {
      await fetch(`/api/lost-and-found/${id}`, { method: "DELETE", credentials: "include" })
      fetchItems()
    } catch (e) {
      console.error(e)
    }
  }

  // Filtragem
  const filteredItems = items.filter(item => {
    const matchesStatus = filterStatus === "all" || item.status === filterStatus
    if (!matchesStatus) return false

    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase()
    return (
      (item.description || "").toLowerCase().includes(q) ||
      String(item.flatNumber || "").toLowerCase().includes(q) ||
      (item.lastGuestName || "").toLowerCase().includes(q) ||
      (item.foundBy || "").toLowerCase().includes(q) ||
      (item.locationInRoom || "").toLowerCase().includes(q)
    )
  })

  // Estatísticas
  const totalCount = items.length
  const guardadosCount = items.filter(i => i.status === "guardado").length
  const devolvidosCount = items.filter(i => i.status === "devolvido").length
  const descartadosCount = items.filter(i => i.status === "descartado").length

  return (
    <Shell>
      <div className="w-full min-w-0 px-3 py-4 sm:p-6 space-y-5 sm:space-y-6 pb-20 max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card border border-border p-4 sm:p-5 rounded-3xl shadow-sm min-w-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0">
              <Package className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-black text-foreground flex flex-wrap items-center gap-2 leading-tight">
                <span>Achados & Perdidos (Lost & Found)</span>
                {guardadosCount > 0 && (
                  <Badge className="bg-amber-500 text-white text-[10px] animate-pulse">
                    {guardadosCount} em custódia
                  </Badge>
                )}
              </h1>
              <p className="text-xs text-muted-foreground">
                Controle completo de objetos esquecidos nos apartamentos, custódia e contato direto com hóspedes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              onClick={handleOpenNewModal}
              className="h-10 px-4 rounded-2xl text-xs font-bold gap-1.5 bg-primary text-primary-foreground shadow-sm"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Registrar Item Esquecido</span>
            </Button>
          </div>
        </div>

        {/* ── CARDS DE ESTATÍSTICAS ── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <Card 
            onClick={() => setFilterStatus("all")}
            className={`rounded-2xl border p-4 cursor-pointer transition-all ${
              filterStatus === 'all' ? 'border-primary bg-primary/5 shadow-xs' : 'border-border bg-card hover:border-border/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Total de Registros</span>
              <Package className="w-4 h-4 text-muted-foreground" />
            </div>
            <div className="text-2xl font-black text-foreground mt-1">{totalCount}</div>
          </Card>

          <Card 
            onClick={() => setFilterStatus("guardado")}
            className={`rounded-2xl border p-4 cursor-pointer transition-all ${
              filterStatus === 'guardado' ? 'border-amber-500 bg-amber-500/5 shadow-xs' : 'border-border bg-card hover:border-border/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider">Em Custódia</span>
              <Clock className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">{guardadosCount}</div>
          </Card>

          <Card 
            onClick={() => setFilterStatus("devolvido")}
            className={`rounded-2xl border p-4 cursor-pointer transition-all ${
              filterStatus === 'devolvido' ? 'border-emerald-600 bg-emerald-600/5 shadow-xs' : 'border-border bg-card hover:border-border/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">Devolvidos</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{devolvidosCount}</div>
          </Card>

          <Card 
            onClick={() => setFilterStatus("descartado")}
            className={`rounded-2xl border p-4 cursor-pointer transition-all ${
              filterStatus === 'descartado' ? 'border-slate-500 bg-slate-500/5 shadow-xs' : 'border-border bg-card hover:border-border/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Descartados / Doados</span>
              <Trash2 className="w-4 h-4 text-muted-foreground" />
            </div>
            <div className="text-2xl font-black text-muted-foreground mt-1">{descartadosCount}</div>
          </Card>
        </div>

        {/* ── BARRA DE BUSCA E FILTROS ── */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card border border-border p-3 rounded-2xl shadow-xs">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input 
              placeholder="Buscar por descrição do objeto, apartamento, hóspede ou camareira..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="pl-9 text-xs h-9.5 rounded-xl bg-background"
            />
          </div>

          <div className="flex items-center gap-2">
            <Select value={filterStatus} onValueChange={setFilterStatus}>
              <SelectTrigger className="w-40 h-9.5 text-xs rounded-xl">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os Status</SelectItem>
                <SelectItem value="guardado">📦 Guardados em Custódia</SelectItem>
                <SelectItem value="devolvido">✓ Devolvidos</SelectItem>
                <SelectItem value="descartado">🗑️ Descartados</SelectItem>
              </SelectContent>
            </Select>

            <Button
              variant="outline"
              size="sm"
              onClick={loadData}
              className="h-9.5 px-3 text-xs font-bold rounded-xl gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </Button>
          </div>
        </div>

        {/* ── GRID DE ITENS ACHADOS E PERDIDOS (CARDS ULTRA-RICOS) ── */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="rounded-3xl border border-border p-5 space-y-3 bg-card shadow-xs">
                <div className="flex justify-between items-center">
                  <Skeleton className="h-5 w-24 rounded-lg" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
                <Skeleton className="h-6 w-full rounded-lg" />
                <Skeleton className="h-4 w-3/4 rounded-lg" />
                <Skeleton className="h-20 w-full rounded-2xl" />
                <div className="flex gap-2 pt-2">
                  <Skeleton className="h-8 flex-1 rounded-xl" />
                  <Skeleton className="h-8 flex-1 rounded-xl" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <Card className="rounded-3xl border border-dashed border-border p-12 text-center">
            <PackageOpen className="w-12 h-12 mx-auto text-amber-500 opacity-40 mb-3" />
            <h3 className="font-black text-sm text-foreground">Nenhum item encontrado</h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
              Não há registros de objetos esquecidos para os filtros selecionados.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredItems.map(item => {
              const itemDate = item.createdAt ? format(parseISO(item.createdAt), "dd/MM/yy 'às' HH:mm", { locale: ptBR }) : "-"
              const cleanPhone = item.lastGuestPhone ? item.lastGuestPhone.replace(/\D/g, "") : ""
              const phoneWithDDI = cleanPhone.startsWith("55") ? cleanPhone : `55${cleanPhone}`
              const guestFirstName = item.lastGuestName ? item.lastGuestName.split(" ")[0] : "Hóspede"
              
              const maidContactText = item.maidPhone
                ? `\n\n👩‍💼 *Encontrado e guardado por:* ${item.foundBy || "Camareira"}\n📱 *WhatsApp da Camareira:* ${item.maidPhone}\nVocê pode conversar diretamente com ela pelo WhatsApp acima para combinar a retirada!`
                : `\n\n👩‍💼 *Encontrado por:* ${item.foundBy || "Camareira"}\n📦 O objeto está guardado com segurança na nossa governança.\nComo prefere combinar a retirada ou envio?`

              const whatsappMsg = `Olá, *${guestFirstName}*! Tudo bem?\nA equipe de governança do *CorpFlats Soho Residence* identificou que foi esquecido um(a) *${item.description}* no *Flat ${item.flatNumber}* após o seu check-out.${maidContactText}`
              const whatsappUrl = cleanPhone ? `https://api.whatsapp.com/send?phone=${phoneWithDDI}&text=${encodeURIComponent(whatsappMsg)}` : null

              return (
                <Card key={item.id} className="rounded-3xl border border-border shadow-xs flex flex-col justify-between overflow-hidden hover:border-border/80 transition-all bg-card">
                  <div>
                    {/* Imagem do Item com Efeito Hover de Zoom, Badge de Apartamento e Ações de Foto */}
                    <div className="relative border-b border-border overflow-hidden">
                      {uploadingPhotoId === item.id ? (
                        <div className="h-44 bg-muted/40 flex flex-col items-center justify-center gap-2">
                          <RefreshCw className="w-6 h-6 text-primary animate-spin" />
                          <span className="text-xs font-bold text-muted-foreground">Salvando foto com segurança...</span>
                        </div>
                      ) : item.photoUrl && !failedImages[item.id] ? (
                        <div 
                          className="relative h-44 bg-slate-950/10 dark:bg-slate-950 flex items-center justify-center cursor-pointer group overflow-hidden"
                          onClick={() => setSelectedPhotoModal(item.photoUrl || null)}
                        >
                          <img 
                            src={item.photoUrl} 
                            alt={item.description} 
                            onError={() => setFailedImages(prev => ({ ...prev, [item.id]: true }))}
                            className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300" 
                          />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold gap-2">
                            <span className="inline-flex items-center gap-1 bg-black/60 px-2.5 py-1 rounded-lg backdrop-blur-xs">
                              <Eye className="w-3.5 h-3.5" />
                              <span>Ampliar</span>
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTriggerPhotoUpload(item);
                              }}
                              className="inline-flex items-center gap-1 bg-primary/90 hover:bg-primary text-white px-2.5 py-1 rounded-lg backdrop-blur-xs transition-colors"
                              title="Substituir foto"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>Trocar</span>
                            </button>
                          </div>
                          <div className="absolute top-3 left-3">
                            <Badge className="bg-slate-900/85 text-white backdrop-blur-xs font-black text-xs shadow-sm">
                              Flat {item.flatNumber}
                            </Badge>
                          </div>
                          <div className="absolute top-3 right-3 opacity-90 group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTriggerPhotoUpload(item);
                              }}
                              className="p-1.5 rounded-lg bg-black/60 hover:bg-black text-white text-[10px] font-bold backdrop-blur-xs flex items-center gap-1 shadow-sm transition-all"
                              title="Alterar ou atualizar foto"
                            >
                              <Camera className="w-3 h-3" />
                              <span className="hidden sm:inline">Alterar</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="h-40 bg-amber-500/5 dark:bg-amber-950/20 flex flex-col items-center justify-center p-3 relative">
                          {failedImages[item.id] ? (
                            <>
                              <AlertCircle className="w-7 h-7 text-amber-500/80 mb-1" />
                              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                Foto não carregada ou inexistente
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleTriggerPhotoUpload(item)}
                                className="mt-2 h-7 px-3 text-[11px] font-bold rounded-xl gap-1.5 border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/10 shadow-2xs"
                              >
                                <Camera className="w-3.5 h-3.5" />
                                <span>Reanexar Foto</span>
                              </Button>
                            </>
                          ) : (
                            <>
                              <PackageOpen className="w-7 h-7 text-amber-500 opacity-60 mb-1" />
                              <span className="text-[11px] font-semibold text-muted-foreground">
                                Sem foto anexada
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleTriggerPhotoUpload(item)}
                                className="mt-2 h-7 px-3 text-[11px] font-bold rounded-xl gap-1.5 border-dashed border-primary/40 text-primary hover:bg-primary/5 shadow-2xs"
                              >
                                <Camera className="w-3.5 h-3.5" />
                                <span>Anexar Foto</span>
                              </Button>
                            </>
                          )}
                          <div className="absolute top-3 left-3">
                            <Badge className="bg-slate-900 text-white font-black text-xs">
                              Flat {item.flatNumber}
                            </Badge>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-4 space-y-3">
                      {/* Status Badge e Data */}
                      <div className="flex items-center justify-between">
                        {item.status === "guardado" && (
                          <Badge className="bg-amber-500/10 text-amber-700 dark:text-amber-300 font-bold text-[10px] border border-amber-500/30">
                            📦 Em Custódia
                          </Badge>
                        )}
                        {item.status === "devolvido" && (
                          <Badge className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-[10px] border border-emerald-500/30">
                            ✓ Devolvido
                          </Badge>
                        )}
                        {item.status === "descartado" && (
                          <Badge className="bg-muted text-muted-foreground font-bold text-[10px]">
                            🗑️ Descartado / Doado
                          </Badge>
                        )}
                        <span className="text-[10px] text-muted-foreground font-mono">{itemDate}</span>
                      </div>

                      {/* Descrição e Local */}
                      <div>
                        <h3 className="font-black text-sm text-foreground leading-tight">
                          {item.description}
                        </h3>
                        {item.locationInRoom && (
                          <p className="text-[11px] text-muted-foreground mt-1 flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-primary shrink-0" />
                            <span>Local: <strong className="text-foreground">{item.locationInRoom}</strong></span>
                          </p>
                        )}
                        {item.foundBy && (
                          <p className="text-[10px] text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1">
                            <span>Encontrado por: <strong className="text-foreground">{item.foundBy}</strong></span>
                            {item.maidPhone && (
                              <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">({item.maidPhone})</span>
                            )}
                          </p>
                        )}
                      </div>

                      {/* Dados do Hóspede Anterior & Botão WhatsApp */}
                      <div className="p-3 rounded-2xl bg-muted/40 border border-border space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                            <User className="w-3 h-3" /> Hóspede Associado
                          </span>
                          <button
                            type="button"
                            onClick={() => handleOpenEditGuest(item)}
                            className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-background/80 transition-colors"
                            title="Editar hóspede associado"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="font-bold text-foreground">
                          {item.lastGuestName || "Hóspede Anterior"}
                        </div>
                        {item.lastGuestPhone && (
                          <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                            <Phone className="w-3 h-3 text-muted-foreground" />
                            <span className="font-mono">{item.lastGuestPhone}</span>
                          </div>
                        )}

                        {/* Status de Notificação do Hóspede */}
                        {item.guestNotified ? (
                          <div className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-xl">
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span>Hóspede notificado no WhatsApp</span>
                          </div>
                        ) : item.lastGuestPhone ? (
                          <div className="flex items-center justify-between gap-1 text-[10px] font-medium text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-xl">
                            <span>Envio automático pendente</span>
                            <button
                              type="button"
                              {...bindZapiClickOrHoldWaWeb({
                                toast,
                                onClickZapi: () => handleNotifyGuest(item.id, whatsappUrl),
                                getWaUrl: () => whatsappUrl
                              })}
                              disabled={notifyingItemId === item.id}
                              title="Clique: enviar via Z-API | Segure 2s: abrir no WhatsApp Web"
                              className="font-bold underline hover:text-amber-900 dark:hover:text-amber-200 cursor-pointer"
                            >
                              {notifyingItemId === item.id ? "Enviando..." : "Disparar agora"}
                            </button>
                          </div>
                        ) : (
                          <div className="text-[10px] text-muted-foreground italic px-1">
                            Sem WhatsApp cadastrado para este hóspede
                          </div>
                        )}

                        {item.status === "guardado" && (
                          <div className="flex flex-col sm:flex-row gap-1.5 pt-1">
                            {item.lastGuestPhone && (
                              <button
                                type="button"
                                {...bindZapiClickOrHoldWaWeb({
                                  toast,
                                                                  onClickZapi: () => handleNotifyGuest(item.id, whatsappUrl),
                                  getWaUrl: () => whatsappUrl
                                })}
                                disabled={notifyingItemId === item.id}
                                className="inline-flex items-center justify-center gap-1.5 flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-2 px-3 rounded-xl transition-all shadow-xs"
                                title="Clique: enviar via Z-API | Segure 2s: abrir no WhatsApp Web"
                              >
                                {notifyingItemId === item.id ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <MessageSquare className="w-3.5 h-3.5" />
                                )}
                                <span>{notifyingItemId === item.id ? "Enviando..." : (item.guestNotified ? "Reenviar WhatsApp (Z-API)" : "Avisar Hóspede (Z-API)")}</span>
                              </button>
                            )}
                            {whatsappUrl && (
                              <a
                                href={whatsappUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center justify-center gap-1 bg-muted hover:bg-muted/80 text-foreground font-bold text-xs py-2 px-2.5 rounded-xl border border-border transition-all"
                                title="Abrir diretamente no WhatsApp Web"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Web</span>
                              </a>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Observações de devolução */}
                      {item.returnedTo && (
                        <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-800 dark:text-emerald-300">
                          <strong>Entregue a:</strong> {item.returnedTo}
                        </div>
                      )}
                      {item.notes && (
                        <div className="text-[11px] text-muted-foreground bg-muted/20 p-2 rounded-xl border border-border">
                          {item.notes}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Rodapé de Ações */}
                  <div className="p-3 bg-muted/20 border-t border-border flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {item.status !== "devolvido" && (
                        <Button
                          size="sm"
                          onClick={() => handleUpdateStatus(item, "devolvido")}
                          className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Dar Baixa</span>
                        </Button>
                      )}

                      {item.status === "devolvido" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleUpdateStatus(item, "guardado")}
                          className="h-8 px-2 text-[11px] font-bold rounded-xl"
                        >
                          Reabrir Custódia
                        </Button>
                      )}

                      {item.status === "guardado" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleUpdateStatus(item, "descartado")}
                          className="h-8 px-2 text-[11px] font-bold text-muted-foreground rounded-xl"
                        >
                          Descartar
                        </Button>
                      )}
                    </div>

                    {isAdmin && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDeleteItem(item.id)}
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive rounded-xl"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </Card>
              )
            })}
          </div>
        )}

        {/* ── MODAL: REGISTRAR NOVO ITEM ── */}
        <Dialog open={newModalOpen} onOpenChange={setNewModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
                <Package className="w-5 h-5 text-amber-500" />
                <span>Registrar Item Esquecido no Quarto</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Cadastre o objeto encontrado pela equipe de governança para controle de custódia
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreateItem} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Número do Flat *</Label>
                <Select value={flatNumberInput} onValueChange={setFlatNumberInput} required>
                  <SelectTrigger className="h-10 text-xs rounded-xl">
                    <SelectValue placeholder="Selecione o apartamento" />
                  </SelectTrigger>
                  <SelectContent>
                    {flats.map(f => (
                      <SelectItem key={f.id} value={String(f.number)}>Flat {f.number}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Descrição do Objeto *</Label>
                <Input 
                  placeholder="Ex: Carregador de iPhone branco, Relógio prata, Casaco preto..."
                  value={descriptionInput}
                  onChange={e => setDescriptionInput(e.target.value)}
                  required
                  className="h-10 text-xs rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Local no Quarto (Opcional)</Label>
                <Input 
                  placeholder="Ex: Em cima da mesa de cabeceira, dentro do armário..."
                  value={locationInput}
                  onChange={e => setLocationInput(e.target.value)}
                  className="h-10 text-xs rounded-xl"
                />
              </div>

              {/* Seleção da Camareira que Encontrou */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Camareira Responsável / Quem Encontrou</Label>
                {cleaners.length > 0 && (
                  <Select value={selectedCleanerId} onValueChange={handleSelectCleaner}>
                    <SelectTrigger className="h-10 text-xs rounded-xl">
                      <SelectValue placeholder="Selecione na lista de camareiras cadastradas" />
                    </SelectTrigger>
                    <SelectContent>
                      {cleaners.map(c => (
                        <SelectItem key={c.id} value={String(c.id)}>
                          {c.name || c.username} {c.whatsapp || c.phone ? `(${c.whatsapp || c.phone})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Nome da Camareira *</Label>
                  <Input 
                    placeholder="Ex: Cris, Grazi..."
                    value={foundByInput}
                    onChange={e => setFoundByInput(e.target.value)}
                    required
                    className="h-10 text-xs rounded-xl"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">WhatsApp da Camareira *</Label>
                  <Input 
                    placeholder="Ex: 22988486446 ou (22) 98848-6446"
                    value={maidPhoneInput}
                    onChange={e => setMaidPhoneInput(e.target.value)}
                    required
                    className="h-10 text-xs rounded-xl"
                  />
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/40 text-[11px] text-emerald-800 dark:text-emerald-300 flex items-start gap-2.5">
                <MessageSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                <div>
                  <p className="font-bold">Notificação Automática no WhatsApp</p>
                  <p className="text-[10px] text-emerald-700 dark:text-emerald-400 mt-0.5 leading-relaxed">
                    O hóspede que fez checkout deste flat receberá automaticamente uma mensagem no WhatsApp com a foto/descrição do item e o contato direto desta camareira para combinar a devolução.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Foto do Objeto</Label>
                <input 
                  type="file" 
                  accept="image/*" 
                  ref={fileInputRef} 
                  onChange={handlePhotoUpload} 
                  className="hidden" 
                />
                
                {photoBase64 ? (
                  <div className="relative h-32 rounded-2xl overflow-hidden border border-border group">
                    <img src={photoBase64} alt="Preview" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPhotoBase64(null)}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-black/70 text-white hover:bg-black"
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full h-16 rounded-2xl border-dashed border-2 flex flex-col items-center justify-center gap-1 text-xs"
                  >
                    <Camera className="w-5 h-5 text-muted-foreground" />
                    <span>Tirar Foto ou Anexar Imagem</span>
                  </Button>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Observações Adicionais</Label>
                <Textarea 
                  placeholder="Anotações internas sobre o estado do item..."
                  value={notesInput}
                  onChange={e => setNotesInput(e.target.value)}
                  rows={2}
                  className="text-xs rounded-xl"
                />
              </div>

              <DialogFooter className="gap-2 pt-2 border-t border-border">
                <Button type="button" variant="outline" onClick={() => setNewModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">
                  Cancelar
                </Button>
                <Button type="submit" disabled={submitting} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {submitting ? "Salvando..." : "Salvar Registro"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── MODAL: DAR BAIXA / DEVOLUÇÃO ── */}
        <Dialog open={returnModalOpen} onOpenChange={setReturnModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>Registrar Devolução do Item</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Confirme quem recebeu o objeto e adicione observações de entrega
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleConfirmReturn} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Entregue para quem? *</Label>
                <Input 
                  placeholder="Nome do hóspede, portaria ou transportadora..."
                  value={returnedToInput}
                  onChange={e => setReturnedToInput(e.target.value)}
                  required
                  className="h-10 text-xs rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Observações da Entrega</Label>
                <Textarea 
                  placeholder="Ex: Retirado presencialmente na portaria / Enviado via Sedex código..."
                  value={returnNotesInput}
                  onChange={e => setReturnNotesInput(e.target.value)}
                  rows={2}
                  className="text-xs rounded-xl"
                />
              </div>

              <DialogFooter className="gap-2 pt-2 border-t border-border">
                <Button type="button" variant="outline" onClick={() => setReturnModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">
                  Cancelar
                </Button>
                <Button type="submit" disabled={submittingReturn} className="rounded-xl h-9 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white">
                  {submittingReturn ? "Gravando..." : "Confirmar Devolução"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── MODAL: FOTO AMPLIADA (ZOOM) ── */}
        <Dialog open={Boolean(selectedPhotoModal)} onOpenChange={(open) => { if (!open) setSelectedPhotoModal(null); }}>
          <DialogContent className="max-w-2xl bg-black/95 text-white border-0 rounded-3xl p-4 flex flex-col items-center">
            {selectedPhotoModal && (
              <img 
                src={selectedPhotoModal} 
                alt="Foto do Item Esquecido" 
                className="max-h-[75vh] w-auto object-contain rounded-2xl shadow-2xl" 
              />
            )}
            <div className="flex items-center gap-2 mt-3 flex-wrap justify-center">
              {(() => {
                const curItem = items.find(i => i.photoUrl === selectedPhotoModal);
                return curItem ? (
                  <>
                    <Button 
                      size="sm" 
                      onClick={() => handleTriggerPhotoUpload(curItem)} 
                      className="text-xs font-bold rounded-xl bg-primary text-primary-foreground gap-1.5 h-8.5"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Substituir Foto</span>
                    </Button>
                    <Button 
                      size="sm" 
                      variant="destructive"
                      onClick={() => handleRemovePhoto(curItem)} 
                      className="text-xs font-bold rounded-xl gap-1.5 h-8.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remover Foto</span>
                    </Button>
                  </>
                ) : null;
              })()}
              <Button 
                size="sm" 
                variant="outline" 
                onClick={() => setSelectedPhotoModal(null)} 
                className="text-xs font-bold rounded-xl border-white/20 text-white hover:bg-white/10 h-8.5"
              >
                Fechar Visualização
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Input Oculto para Upload/Substituição de Foto em Qualquer Card */}
        <input 
          type="file" 
          ref={cardFileInputRef} 
          onChange={handleCardFileSelected} 
          accept="image/*" 
          className="hidden" 
        />

        {/* ── MODAL: EDITAR HÓSPEDE ASSOCIADO ── */}
        <Dialog open={editGuestModalOpen} onOpenChange={setEditGuestModalOpen}>
          <DialogContent className="sm:max-w-md rounded-3xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <User className="w-5 h-5 text-primary" />
                <span>Editar Hóspede Associado</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Atualize o hóspede ou WhatsApp associado a este item esquecido no Flat {selectedItemForGuestEdit?.flatNumber}.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSaveEditGuest} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Nome do Hóspede</Label>
                <Input 
                  value={editGuestNameInput} 
                  onChange={e => setEditGuestNameInput(e.target.value)} 
                  placeholder="Nome do hóspede..." 
                  required 
                  className="rounded-xl text-xs h-9.5"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Telefone / WhatsApp</Label>
                <Input 
                  value={editGuestPhoneInput} 
                  onChange={e => setEditGuestPhoneInput(e.target.value)} 
                  placeholder="Ex: 22999998888 ou (22) 99999-8888" 
                  className="rounded-xl text-xs h-9.5"
                />
              </div>

              <div className="flex items-center space-x-2 pt-1 bg-muted/40 p-2.5 rounded-xl border border-border">
                <input 
                  type="checkbox" 
                  id="editGuestNotifyCheckbox"
                  checked={editGuestNotifyCheckbox}
                  onChange={e => setEditGuestNotifyCheckbox(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-primary focus:ring-primary accent-primary cursor-pointer"
                />
                <label 
                  htmlFor="editGuestNotifyCheckbox"
                  className="text-xs font-medium text-foreground cursor-pointer leading-tight"
                >
                  Disparar notificação no WhatsApp com contato da camareira ao salvar
                </label>
              </div>
              <DialogFooter className="gap-2 sm:gap-0 pt-2">
                <Button type="button" variant="outline" onClick={() => setEditGuestModalOpen(false)} className="rounded-xl h-9 text-xs">
                  Cancelar
                </Button>
                <Button type="submit" disabled={submittingGuestEdit} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {submittingGuestEdit ? "Salvando..." : "Salvar Alterações"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </Shell>
  )
}
