import { useState, useEffect } from "react"
import { useLocation } from "wouter"
import { Shell } from "@/components/layout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { 
  Globe, Sparkles, Save, RotateCcw, ExternalLink, Image as ImageIcon,
  CheckCircle2, Plus, Trash2, Star, Eye, Layers, HelpCircle,
  MessageSquare, Coffee, Wifi, Wind, Car, Utensils, Tv, Dumbbell, Waves,
  MapPin, Phone, Mail, ShieldCheck, Award, Heart, ShieldAlert,
  BadgeDollarSign, Building2, Receipt, Coins, Search, TrendingUp, Copy, Check,
  RefreshCw, Cloud, Link2, Unlink, KeyRound, ChevronDown, ChevronUp
} from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import {
  PUBLIC_SEO_SLUGS,
  SEO_LANDING_PAGES,
  getLandingPageSpec,
  computeDynamicRatingSummary,
  DEFAULT_GBP_RATING_VALUE,
  DEFAULT_GBP_REVIEW_COUNT,
  GOOGLE_BUSINESS_PROFILE_UTM_URL,
  CHANNEX_GOOGLE_HOTELS_CUSTOM_URL,
  type LandingPageSlug,
} from "@/lib/seo-landing-pages"

const CURATED_AIRY_PHOTOS = [
  {
    title: "Cobertura com Jacuzzi Aquecida & Deck (Home Oficial)",
    url: "/photos/soho/hero-jacuzzi-cobertura.jpg"
  },
  {
    title: "Quarto Integrado & Bancada de Trabalho (LP Corporativo)",
    url: "/photos/soho/01-quarto-bancada.jpg"
  },
  {
    title: "Jacuzzi & Deck na Cobertura (LP Fim de Semana)",
    url: "/photos/soho/06-cobertura-jacuzzi.jpg"
  },
  {
    title: "Flat Soho Integrado (LP Centro de Campos)",
    url: "/photos/soho/02-flat-integrado.jpg"
  },
  {
    title: "Cozinha Equipada c/ Cooktop 2 Bocas (LP Estadia Longa)",
    url: "/photos/soho/04-cozinha-equipada.jpg"
  },
  {
    title: "Café da manhã servido na mesa do flat",
    url: "/photos/soho/cafe-mesa-quarto.jpg"
  },
  {
    title: "Terraço Panorâmico na Cobertura do Soho",
    url: "/photos/soho/07-terraco-panoramico.jpg"
  },
  {
    title: "Spa com Saunas Seca e a Vapor",
    url: "/photos/soho/08-spa-saunas.jpg"
  },
  {
    title: "Academia Climatizada do Soho Residence",
    url: "/photos/soho/09-academia.jpg"
  }
]

const SEO_PAGE_AUDIENCE_LABELS: Record<LandingPageSlug, { shortName: string; cycleBadge: string }> = {
  home: {
    shortName: "Home Oficial (/)",
    cycleBadge: "Hub Geral Híbrido",
  },
  "hospedagem-corporativa-campos": {
    shortName: "Corporativo & Açu",
    cycleBadge: "Dom–Qui • B2B & CNPJ",
  },
  "fim-de-semana-campos": {
    shortName: "Fim de Semana & Casais",
    cycleBadge: "Sex–Dom • Lazer & Pets",
  },
  "flat-centro-campos-rj": {
    shortName: "Centro & Ed. Soho",
    cycleBadge: "Saúde, Fórum & Ensino",
  },
  "estadia-longa-campos": {
    shortName: "Estadia Longa (7–30d)",
    cycleBadge: "Semanal & Mensal",
  },
}

export default function SiteEditor() {
  const [, setLocation] = useLocation()
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [config, setConfig] = useState<any>(null)
  const [activeTab, setActiveTab] = useState("hero")
  const [selectedSeoSlug, setSelectedSeoSlug] = useState<LandingPageSlug>("home")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [googleSyncStatus, setGoogleSyncStatus] = useState<any>(null)
  const [syncingGoogleReviews, setSyncingGoogleReviews] = useState(false)
  const [connectingGbp, setConnectingGbp] = useState(false)
  const [disconnectingGbp, setDisconnectingGbp] = useState(false)
  const [savingGbpConfig, setSavingGbpConfig] = useState(false)
  const [showGbpOAuthConfig, setShowGbpOAuthConfig] = useState(false)
  const [gbpClientIdInput, setGbpClientIdInput] = useState("")
  const [gbpClientSecretInput, setGbpClientSecretInput] = useState("")
  const [gbpAccountNameInput, setGbpAccountNameInput] = useState("")
  const [gbpLocationNameInput, setGbpLocationNameInput] = useState("")

  const handleCopySnippet = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 2200)
      toast({
        title: "Copiado para a área de transferência!",
        description: label,
      })
    } catch {
      toast({
        title: "Não foi possível copiar automaticamente",
        description: "Selecione o texto manualmente e pressione Ctrl+C.",
        variant: "destructive",
      })
    }
  }

  const updateSeoPageField = (slug: LandingPageSlug, field: string, value: any) => {
    setConfig((prev: any) => {
      const currentSeoPages = { ...(prev?.seoPages || {}) }
      const currentPage = { ...(currentSeoPages[slug] || {}) }
      currentPage[field] = value
      currentSeoPages[slug] = currentPage
      return { ...prev, seoPages: currentSeoPages }
    })
  }

  const resetSingleSeoPage = (slug: LandingPageSlug) => {
    const label = SEO_PAGE_AUDIENCE_LABELS[slug]?.shortName || slug
    if (!window.confirm(`Restaurar os textos, títulos, foto e FAQs padrão de SEO para "${label}"?`)) {
      return
    }
    setConfig((prev: any) => {
      const nextSeoPages = { ...(prev?.seoPages || {}) }
      delete nextSeoPages[slug]
      return { ...prev, seoPages: nextSeoPages }
    })
    toast({
      title: "Padrão SEO restaurado",
      description: `A página "${label}" voltou para a copy otimizada oficial. Clique em Salvar Alterações para publicar.`,
    })
  }

  useEffect(() => {
    fetchSiteContent()
    fetchGoogleReviewsSyncStatus()
  }, [])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!event?.data || typeof event.data !== "object") return
      if (event.data.type === "GOOGLE_GBP_CONNECTED") {
        setConnectingGbp(false)
        fetchGoogleReviewsSyncStatus()
        fetchSiteContent()
        toast({
          title: "Google Business Profile conectado!",
          description: "Conta vinculada com sucesso. Verificando ficha e sincronizando avaliações.",
        })
      } else if (event.data.type === "GOOGLE_GBP_ERROR") {
        setConnectingGbp(false)
        fetchGoogleReviewsSyncStatus()
        toast({
          title: "Falha na conexão Google Business Profile",
          description: event.data.error || "Não foi possível concluir a autorização OAuth2.",
          variant: "destructive",
        })
      }
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [])

  const fetchGoogleReviewsSyncStatus = async () => {
    try {
      const res = await fetch("/api/admin/google-reviews/sync-status")
      if (res.ok) {
        const data = await res.json()
        setGoogleSyncStatus(data)
        if (data?.gbp) {
          setGbpClientIdInput((prev) => prev || data.gbp.clientId || "")
          setGbpAccountNameInput((prev) => prev || data.gbp.accountName || "")
          setGbpLocationNameInput((prev) => prev || data.gbp.locationName || "")
        }
      }
    } catch (_) {
      // Silencioso caso sessão ainda esteja carregando
    }
  }

  const handleConnectGbpOAuth = async () => {
    try {
      setConnectingGbp(true)
      const qs = gbpClientIdInput.trim() ? `?clientId=${encodeURIComponent(gbpClientIdInput.trim())}` : ""
      const res = await fetch(`/api/admin/google-reviews/gbp/oauth-url${qs}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.authUrl) {
        setShowGbpOAuthConfig(true)
        toast({
          title: "Configuração OAuth2 necessária",
          description: data?.error || "Informe o Client ID e Client Secret do projeto CorpFlats no Google Cloud.",
          variant: "destructive",
        })
        setConnectingGbp(false)
        return
      }
      const w = 560
      const h = 680
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2))
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2))
      const popup = window.open(
        data.authUrl,
        "corpflats_gbp_oauth",
        `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`
      )
      if (!popup) {
        setConnectingGbp(false)
        toast({
          title: "Pop-up bloqueado pelo navegador",
          description: "Permita pop-ups para corpflats.com.br e clique novamente em Conectar.",
          variant: "destructive",
        })
        return
      }
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer)
          setConnectingGbp(false)
          fetchGoogleReviewsSyncStatus()
        }
      }, 900)
    } catch {
      setConnectingGbp(false)
      toast({
        title: "Erro de conexão",
        description: "Não foi possível iniciar o fluxo OAuth2 do Google Business Profile.",
        variant: "destructive",
      })
    }
  }

  const handleSaveGbpConfig = async (runDiscovery = false) => {
    try {
      setSavingGbpConfig(true)
      const res = await fetch("/api/admin/google-reviews/gbp/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: gbpClientIdInput.trim() || undefined,
          clientSecret: gbpClientSecretInput.trim() || undefined,
          accountName: gbpAccountNameInput.trim(),
          locationName: gbpLocationNameInput.trim(),
          discover: runDiscovery,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (data?.status) setGoogleSyncStatus(data.status)
      if (res.ok && data?.ok) {
        setGbpClientSecretInput("")
        if (runDiscovery && data.discovery && !data.discovery.ok) {
          toast({
            title: data.discovery.quotaPendingApproval
              ? "Aguardando liberação de cota pelo Google"
              : "Credenciais salvas, mas ficha não localizada",
            description: data.discovery.error || "Verifique a aprovação no formulário oficial da GBP API.",
            variant: "destructive",
          })
        } else {
          toast({
            title: "Configuração Google Business Profile salva!",
            description: runDiscovery && data.discovery?.locationTitle
              ? `Ficha localizada: ${data.discovery.locationTitle} (${data.discovery.accountName}/${data.discovery.locationName}).`
              : "Credenciais atualizadas com segurança.",
          })
        }
      } else {
        toast({
          title: "Erro ao salvar configuração",
          description: data?.error || "Verifique os dados informados.",
          variant: "destructive",
        })
      }
    } catch {
      toast({
        title: "Erro de conexão",
        description: "Não foi possível salvar a configuração OAuth2.",
        variant: "destructive",
      })
    } finally {
      setSavingGbpConfig(false)
    }
  }

  const handleDisconnectGbp = async () => {
    if (!window.confirm("Desconectar a conta Google Business Profile? O site continuará usando a Places API (New) como fallback.")) {
      return
    }
    try {
      setDisconnectingGbp(true)
      const res = await fetch("/api/admin/google-reviews/gbp/disconnect", { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (data?.status) setGoogleSyncStatus(data.status)
      toast({
        title: "Google Business Profile desconectado",
        description: "O fallback via Places API (New) continua disponível.",
      })
    } catch {
      toast({
        title: "Erro ao desconectar",
        description: "Tente novamente em instantes.",
        variant: "destructive",
      })
    } finally {
      setDisconnectingGbp(false)
    }
  }

  const handleSyncGoogleReviewsNow = async () => {
    try {
      setSyncingGoogleReviews(true)
      const res = await fetch("/api/admin/google-reviews/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ placeId: config?.gbpPlaceId || undefined }),
      })
      const data = await res.json().catch(() => ({}))
      if (data?.status) setGoogleSyncStatus(data.status)
      if (res.ok && data?.ok) {
        await fetchSiteContent()
        toast({
          title: data?.cached ? "Avaliações já atualizadas" : "Google sincronizado com sucesso!",
          description:
            data?.message ||
            `Nota ${Number(data.rating || ratingSummary.ratingValue).toFixed(1).replace(".", ",")} ★ com ${data.userRatingCount || ratingSummary.reviewCount} avaliações ao vivo.`,
        })
      } else {
        toast({
          title: data?.reason === "not_configured" ? "Chave de API ainda não configurada" : "Falha ao sincronizar Google",
          description:
            data?.error ||
            "Configure a variável GOOGLE_PLACES_API_KEY no Render para ativar a sincronização automática 24/7.",
          variant: "destructive",
        })
      }
    } catch {
      toast({
        title: "Erro de conexão",
        description: "Não foi possível consultar o servidor para sincronizar as avaliações do Google.",
        variant: "destructive",
      })
    } finally {
      setSyncingGoogleReviews(false)
    }
  }

  const fetchSiteContent = async () => {
    try {
      setLoading(true)
      const res = await fetch("/api/site-content")
      if (res.ok) {
        const data = await res.json()
        setConfig(data)
      }
    } catch (err) {
      console.error("Erro ao carregar conteúdo do site:", err)
      toast({
        title: "Erro ao carregar",
        description: "Não foi possível carregar as configurações do site.",
        variant: "destructive"
      })
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async () => {
    try {
      setSaving(true)
      const res = await fetch("/api/site-content", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config)
      })
      if (res.ok) {
        toast({
          title: "Site atualizado com sucesso! ✨",
          description: "Todas as alterações nos textos e fotos já estão visíveis no site público de reservas.",
        })
      } else {
        throw new Error("Falha ao salvar")
      }
    } catch (err) {
      console.error(err)
      toast({
        title: "Erro ao salvar",
        description: "Ocorreu um erro ao salvar as configurações.",
        variant: "destructive"
      })
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    if (!window.confirm("Deseja restaurar todas as fotos e textos para a estética padrão clean, moderna e arejada?")) {
      return
    }
    try {
      setSaving(true)
      const res = await fetch("/api/site-content/reset", { method: "POST" })
      if (res.ok) {
        const data = await res.json()
        setConfig(data.siteConfig)
        toast({
          title: "Estética Restaurada!",
          description: "O site foi resetado para os padrões modernos e arejados.",
        })
      }
    } catch (err) {
      console.error(err)
    } finally {
      setSaving(false)
    }
  }

  if (loading || !config) {
    return (
      <Shell>
        <div className="p-8 text-center text-slate-500">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium">Carregando editor do site...</p>
        </div>
      </Shell>
    )
  }

  const ratingSummary = computeDynamicRatingSummary(config)
  const activeSeoDefault = SEO_LANDING_PAGES[selectedSeoSlug]
  const activeSeoSpec = getLandingPageSpec(selectedSeoSlug, config)
  const activeSeoCustom = config?.seoPages?.[selectedSeoSlug] || {}
  const seoTitleLength = (activeSeoSpec.title || "").length
  const seoDescLength = (activeSeoSpec.metaDescription || "").length

  return (
    <Shell>
      <div className="w-full min-w-0 px-3 py-4 sm:p-8 max-w-6xl mx-auto space-y-5 sm:space-y-6 pb-28">
        {/* Header Superior com Ações Rápidas */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs min-w-0">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-[#0F3D4C]/10 text-[#0F3D4C] dark:text-[#E5C98B] flex items-center justify-center font-bold shrink-0">
                <Globe className="w-5 h-5" />
              </div>
              <h1 className="text-lg sm:text-2xl font-black text-slate-900 dark:text-slate-100 tracking-tight leading-tight">
                Editor & Personalizador do Site
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Edite todas as fotos, títulos, textos, Landing Pages de SEO, comodidades e depoimentos do site oficial.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocation("/funil-vendas")}
              className="text-xs font-bold gap-1.5 h-9 rounded-xl border-indigo-300 dark:border-indigo-700 bg-indigo-50/80 text-indigo-900 dark:text-indigo-200 hover:bg-indigo-100 shadow-2xs"
            >
              <TrendingUp className="w-3.5 h-3.5 text-indigo-600" />
              <span>🎯 Pixels, Google Ads & Search Console</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocation("/tarifas")}
              className="text-xs font-bold gap-1.5 h-9 rounded-xl border-amber-300 dark:border-amber-700 bg-amber-50/80 text-amber-900 dark:text-amber-200 hover:bg-amber-100 shadow-2xs"
            >
              <Coins className="w-3.5 h-3.5 text-amber-600" />
              <span>💰 Gestão de Tarifas & Taxas</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => window.open("/reservar?edit=true", "_blank")}
              className="text-xs font-bold gap-1.5 h-9 rounded-xl border-sky-300 dark:border-sky-700 bg-sky-50/70 text-sky-700 hover:bg-sky-100 shadow-2xs"
            >
              <Sparkles className="w-3.5 h-3.5 text-sky-600" />
              <span>✏️ Editor Visual na Página</span>
              <ExternalLink className="w-3 h-3 ml-0.5 opacity-60" />
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => window.open("/", "_blank")}
              className="text-xs font-bold gap-1.5 h-9 rounded-xl border-slate-300 dark:border-slate-700 hover:bg-slate-100"
            >
              <Eye className="w-3.5 h-3.5 text-slate-600" />
              <span>Ver Site Oficial</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleReset}
              disabled={saving}
              className="text-xs font-bold gap-1.5 h-9 rounded-xl border-slate-300 dark:border-slate-700 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-300 transition-colors"
              title="Restaurar padrão clean moderno"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar Padrão</span>
            </Button>

            <Button
              size="sm"
              onClick={handleSave}
              disabled={saving}
              className="bg-sky-600 hover:bg-sky-700 text-white font-black text-xs gap-1.5 h-9 px-4 rounded-xl shadow-md transition-all"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? "Salvando..." : "Salvar Alterações"}</span>
            </Button>
          </div>
        </div>

        {/* Abas de Configuração do Site */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full min-w-0 space-y-5 sm:space-y-6">
          <div className="w-full max-w-full overflow-x-auto no-scrollbar scroll-fade-x snap-x snap-proximity pb-1">
            <TabsList className="bg-slate-100 dark:bg-slate-800/80 p-1 rounded-2xl border border-slate-200 dark:border-slate-700 inline-flex flex-nowrap gap-1 h-auto w-max sm:min-w-0">
              <TabsTrigger value="hero" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Banner & Hero</span>
              </TabsTrigger>
              <TabsTrigger value="seo" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-indigo-700 dark:data-[state=active]:text-indigo-300 data-[state=active]:shadow-xs gap-1.5">
                <Search className="w-3.5 h-3.5 text-indigo-600" />
                <span>SEO & 5 Landing Pages</span>
              </TabsTrigger>
              <TabsTrigger value="branding" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <Globe className="w-3.5 h-3.5" />
                <span>Identidade & Contato</span>
              </TabsTrigger>
              <TabsTrigger value="amenities" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                <span>Comodidades</span>
              </TabsTrigger>
              <TabsTrigger value="gallery" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Galeria de Fotos</span>
              </TabsTrigger>
              <TabsTrigger value="testimonials" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <Star className="w-3.5 h-3.5" />
                <span>Avaliações</span>
              </TabsTrigger>
              <TabsTrigger value="about" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <Award className="w-3.5 h-3.5" />
                <span>Sobre o Flat</span>
              </TabsTrigger>
              <TabsTrigger value="faq" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Perguntas (FAQ)</span>
              </TabsTrigger>
              <TabsTrigger value="rates" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-emerald-700 dark:data-[state=active]:text-emerald-300 data-[state=active]:shadow-xs gap-1.5">
                <BadgeDollarSign className="w-3.5 h-3.5 text-emerald-600" />
                <span>Tarifas & Taxas</span>
              </TabsTrigger>
              <TabsTrigger value="pets" className="rounded-xl py-2 px-3.5 text-xs font-bold data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-700 dark:data-[state=active]:text-sky-300 data-[state=active]:shadow-xs gap-1.5">
                <Heart className="w-3.5 h-3.5 text-rose-500" />
                <span>Pets & Políticas</span>
              </TabsTrigger>
            </TabsList>
          </div>

          {/* 0. ABA SEO LOCAL, GOOGLE & 5 LANDING PAGES */}
          <TabsContent value="seo" className="space-y-6">
            {/* Banner de Integração com Tráfego Pago, GA4, Meta CAPI & Search Console */}
            <Card className="rounded-2xl border-indigo-200 dark:border-indigo-900/60 bg-gradient-to-r from-indigo-50/70 via-sky-50/50 to-white dark:from-indigo-950/30 dark:via-slate-900 dark:to-slate-900 shadow-xs">
              <CardContent className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Badge className="bg-indigo-600 text-white text-[10px] font-bold">
                      Integração Full-Funnel
                    </Badge>
                    <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                      Google Analytics 4 • Google Ads • Meta Pixel + CAPI • Search Console
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                    Configure seus IDs de rastreamento, token da API de Conversões (Meta CAPI no PIX/Cartão) e código de verificação do Google Search Console em um único painel com tutorial passo a passo de 5 minutos.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => window.open("/sitemap.xml", "_blank")}
                    className="text-xs font-bold h-9 rounded-xl border-slate-300 dark:border-slate-700 gap-1.5"
                  >
                    <Globe className="w-3.5 h-3.5 text-sky-600" />
                    <span>Ver Sitemap.xml</span>
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setLocation("/funil-vendas")}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black h-9 px-4 rounded-xl shadow-sm gap-1.5"
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>Configurar Pixels, GA4 & Search Console</span>
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Seletor + Editor das 5 Páginas Públicas de SEO */}
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-lg font-black flex items-center gap-2">
                      <Search className="w-5 h-5 text-indigo-600" />
                      Arquitetura das 5 Páginas Públicas (Home + 4 Landing Pages Conectadas ao Motor)
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Cada URL possui pré-renderização semântica para o Googlebot/IAs, Schema.org dedicado, datas pré-ajustadas no motor de reservas e textos personalizáveis.
                    </CardDescription>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => window.open(activeSeoSpec.path, "_blank")}
                      className="text-xs font-bold h-8 rounded-xl gap-1.5 border-sky-300 text-sky-800 dark:text-sky-300"
                    >
                      <Eye className="w-3.5 h-3.5 text-sky-600" />
                      <span>Abrir {activeSeoSpec.path}</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => resetSingleSeoPage(selectedSeoSlug)}
                      className="text-xs font-bold h-8 rounded-xl gap-1.5 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restaurar Padrão da Página</span>
                    </Button>
                  </div>
                </div>

                {/* Pílulas de Seleção das 5 URLs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
                  {PUBLIC_SEO_SLUGS.map((slug) => {
                    const specItem = SEO_LANDING_PAGES[slug]
                    const metaInfo = SEO_PAGE_AUDIENCE_LABELS[slug]
                    const isSelected = selectedSeoSlug === slug
                    const hasCustom = Boolean(config?.seoPages?.[slug] && Object.keys(config.seoPages[slug]).length > 0)
                    return (
                      <button
                        key={slug}
                        type="button"
                        onClick={() => setSelectedSeoSlug(slug)}
                        className={`text-left p-3 rounded-xl border transition-all space-y-1 ${
                          isSelected
                            ? "border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/40 ring-1 ring-indigo-500 shadow-2xs"
                            : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-indigo-300"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 truncate">
                            {metaInfo.cycleBadge}
                          </span>
                          {hasCustom && (
                            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="Personalizada pelo gestor" />
                          )}
                        </div>
                        <p className="text-xs font-black text-slate-900 dark:text-slate-100 truncate">
                          {metaInfo.shortName}
                        </p>
                        <p className="text-[10px] font-mono text-indigo-700 dark:text-indigo-300 truncate">
                          {specItem.path}
                        </p>
                      </button>
                    )
                  })}
                </div>
              </CardHeader>

              <CardContent className="space-y-6">
                {/* Simulador Ao Vivo do Resultado no Google (SERP Rich Snippet) */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      🔍 Pré-visualização no Google (Rich Snippet + Estrelas Sincronizadas)
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge
                        className={
                          seoTitleLength <= 60
                            ? "bg-emerald-100 text-emerald-800 text-[10px] font-bold"
                            : "bg-amber-100 text-amber-900 text-[10px] font-bold"
                        }
                      >
                        Title: {seoTitleLength}/60 chars
                      </Badge>
                      <Badge
                        className={
                          seoDescLength <= 155
                            ? "bg-emerald-100 text-emerald-800 text-[10px] font-bold"
                            : "bg-amber-100 text-amber-900 text-[10px] font-bold"
                        }
                      >
                        Description: {seoDescLength}/155 chars
                      </Badge>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-white dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 space-y-1 max-w-2xl shadow-2xs">
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <div className="w-5 h-5 rounded-full bg-[#0F3D4C] text-[#E5C98B] flex items-center justify-center text-[10px] font-black">
                        C
                      </div>
                      <div className="truncate">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 block leading-tight">
                          CorpFlats • Soho Residence
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {activeSeoSpec.canonicalUrl}
                        </span>
                      </div>
                    </div>
                    <h4 className="text-base sm:text-lg font-semibold text-[#1a0dab] dark:text-sky-400 leading-snug pt-0.5 hover:underline cursor-pointer" onClick={() => window.open(activeSeoSpec.path, "_blank")}>
                      {activeSeoSpec.title}
                    </h4>
                    <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                      <span className="text-amber-500 tracking-tight">★★★★★</span>
                      <span>
                        Avaliação: <strong>{ratingSummary.ratingValuePtBr}</strong> · {ratingSummary.reviewCount} avaliações · Faixa de menor preço oficial (-5% PIX)
                      </span>
                    </div>
                    <p className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                      {activeSeoSpec.metaDescription}
                    </p>
                  </div>

                  {/* Palavras-chave alvo mapeadas para esta URL */}
                  {activeSeoDefault.primaryKeywords && activeSeoDefault.primaryKeywords.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] font-bold text-slate-500 mr-1">
                        Palavras-chave alvo desta URL:
                      </span>
                      {activeSeoDefault.primaryKeywords.map((kw, i) => (
                        <span
                          key={`pkw-${i}`}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-100/80 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300"
                        >
                          {kw}
                        </span>
                      ))}
                      {(activeSeoDefault.secondaryKeywords || []).map((kw, i) => (
                        <span
                          key={`skw-${i}`}
                          className="text-[10px] px-2 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Campos de Meta Tags SEO (Title & Description) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold">Title Tag no Google (Ideal ≤ 60 caracteres)</Label>
                      <span className={`text-[10px] font-mono font-bold ${seoTitleLength <= 60 ? "text-emerald-600" : "text-amber-600"}`}>
                        {seoTitleLength}/60
                      </span>
                    </div>
                    <Input
                      value={activeSeoCustom.title ?? activeSeoSpec.title}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "title", e.target.value)}
                      placeholder={activeSeoDefault.title}
                      className="text-xs font-bold"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Faixa Superior de Oferta (Top Bar da Página)</Label>
                    <Input
                      value={activeSeoCustom.badgeTop ?? activeSeoSpec.badgeTop}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "badgeTop", e.target.value)}
                      placeholder={activeSeoDefault.badgeTop}
                      className="text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold">Meta Description no Google (Ideal ≤ 155 caracteres)</Label>
                    <span className={`text-[10px] font-mono font-bold ${seoDescLength <= 155 ? "text-emerald-600" : "text-amber-600"}`}>
                      {seoDescLength}/155
                    </span>
                  </div>
                  <Textarea
                    rows={2}
                    value={activeSeoCustom.metaDescription ?? activeSeoSpec.metaDescription}
                    onChange={e => updateSeoPageField(selectedSeoSlug, "metaDescription", e.target.value)}
                    placeholder={activeSeoDefault.metaDescription}
                    className="text-xs leading-relaxed"
                  />
                </div>

                {/* Títulos H1, Subtítulo Hero & Foto LCP da Landing Page */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Título Principal da Página (&lt;h1&gt;)</Label>
                    <Input
                      value={activeSeoCustom.h1 ?? activeSeoSpec.h1}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "h1", e.target.value)}
                      placeholder={activeSeoDefault.h1}
                      className="text-xs font-bold"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Destaque Curto Abaixo do H1</Label>
                    <Input
                      value={activeSeoCustom.highlightText ?? activeSeoSpec.highlightText}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "highlightText", e.target.value)}
                      placeholder={activeSeoDefault.highlightText}
                      className="text-xs text-sky-700 dark:text-sky-400 font-medium"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Parágrafo Descritivo da Hero</Label>
                  <Textarea
                    rows={2}
                    value={activeSeoCustom.subtitle ?? activeSeoSpec.subtitle}
                    onChange={e => updateSeoPageField(selectedSeoSlug, "subtitle", e.target.value)}
                    placeholder={activeSeoDefault.subtitle}
                    className="text-xs leading-relaxed"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Foto Principal LCP da Página (AVIF/WebP automático)</Label>
                    <Input
                      value={activeSeoCustom.heroImageUrl ?? activeSeoSpec.heroImageUrl}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "heroImageUrl", e.target.value)}
                      placeholder={activeSeoDefault.heroImageUrl}
                      className="text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Texto Alternativo SEO da Foto (alt)</Label>
                    <Input
                      value={activeSeoCustom.heroImageAlt ?? activeSeoSpec.heroImageAlt}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "heroImageAlt", e.target.value)}
                      placeholder={activeSeoDefault.heroImageAlt}
                      className="text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Texto do Botão CTA</Label>
                    <Input
                      value={activeSeoCustom.ctaButtonText ?? activeSeoSpec.ctaButtonText}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "ctaButtonText", e.target.value)}
                      placeholder={activeSeoDefault.ctaButtonText}
                      className="text-xs"
                    />
                  </div>
                </div>

                {/* Títulos H2 da Seção de Diferenciais + FAQs Específicas da LP */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Título da Seção Estratégica (&lt;h2&gt;)</Label>
                    <Input
                      value={activeSeoCustom.sectionHeading ?? activeSeoSpec.sectionHeading}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "sectionHeading", e.target.value)}
                      placeholder={activeSeoDefault.sectionHeading}
                      className="text-xs font-bold"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Subtítulo da Seção Estratégica</Label>
                    <Input
                      value={activeSeoCustom.sectionSubtitle ?? activeSeoSpec.sectionSubtitle}
                      onChange={e => updateSeoPageField(selectedSeoSlug, "sectionSubtitle", e.target.value)}
                      placeholder={activeSeoDefault.sectionSubtitle}
                      className="text-xs"
                    />
                  </div>
                </div>

                {/* FAQs Dedicadas da Página (Schema.org FAQPage) */}
                <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className="text-xs font-bold flex items-center gap-1.5">
                        <HelpCircle className="w-4 h-4 text-indigo-600" />
                        Perguntas Frequentes Específicas desta Página (FAQPage Schema.org)
                      </Label>
                      <span className="text-[11px] text-slate-500">
                        Exibidas na página {activeSeoSpec.path} e estruturadas em JSON-LD para Google e IAs (ChatGPT/Perplexity).
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const baseList = Array.isArray(activeSeoCustom.faqs)
                          ? [...activeSeoCustom.faqs]
                          : activeSeoSpec.faqs.map(item => ({ ...item }))
                        baseList.push({
                          q: "Nova pergunta frequente desta página?",
                          a: "Resposta objetiva e transparente...",
                        })
                        updateSeoPageField(selectedSeoSlug, "faqs", baseList)
                      }}
                      className="text-xs font-bold h-8 rounded-xl gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar FAQ na Página</span>
                    </Button>
                  </div>

                  <div className="space-y-3">
                    {activeSeoSpec.faqs.map((faqItem, idx) => (
                      <div
                        key={`${selectedSeoSlug}-faq-${idx}`}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 space-y-2 relative"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const baseList = Array.isArray(activeSeoCustom.faqs)
                              ? [...activeSeoCustom.faqs]
                              : activeSeoSpec.faqs.map(item => ({ ...item }))
                            const nextList = baseList.filter((_, i) => i !== idx)
                            updateSeoPageField(selectedSeoSlug, "faqs", nextList)
                          }}
                          title="Remover pergunta desta página"
                          className="absolute top-3 right-3 p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <div className="pr-8">
                          <Input
                            value={faqItem.q}
                            onChange={e => {
                              const baseList = Array.isArray(activeSeoCustom.faqs)
                                ? [...activeSeoCustom.faqs]
                                : activeSeoSpec.faqs.map(item => ({ ...item }))
                              baseList[idx] = { ...baseList[idx], q: e.target.value }
                              updateSeoPageField(selectedSeoSlug, "faqs", baseList)
                            }}
                            className="text-xs font-bold h-8 bg-white dark:bg-slate-900"
                          />
                        </div>
                        <Textarea
                          rows={2}
                          value={faqItem.a}
                          onChange={e => {
                            const baseList = Array.isArray(activeSeoCustom.faqs)
                              ? [...activeSeoCustom.faqs]
                              : activeSeoSpec.faqs.map(item => ({ ...item }))
                            baseList[idx] = { ...baseList[idx], a: e.target.value }
                            updateSeoPageField(selectedSeoSlug, "faqs", baseList)
                          }}
                          className="text-xs leading-relaxed bg-white dark:bg-slate-900"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Guia Prático: Google Meu Negócio + Links Gratuitos do Google Hotéis (via Channex R$ 0 Comissão) */}
            <Card className="rounded-2xl border-emerald-200 dark:border-emerald-900/50 shadow-xs">
              <CardHeader>
                <CardTitle className="text-base sm:text-lg font-black flex items-center gap-2 text-emerald-950 dark:text-emerald-200">
                  <MapPin className="w-5 h-5 text-emerald-600" />
                  Google Meu Negócio (5★) & Links Gratuitos do Google Hotéis (R$ 0 de Comissão via Channex)
                </CardTitle>
                <CardDescription className="text-xs">
                  Copie os links prontos abaixo para rastrear 100% das reservas vindas do Google Maps e exibir o selo azul &quot;Site Oficial&quot; abaixo do preço da Booking.com.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Bloco 1: Google Meu Negócio */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900 dark:text-slate-100">
                      1. Link Oficial p/ Perfil da Empresa no Google (Maps)
                    </span>
                    <Badge className="bg-sky-100 text-sky-800 text-[10px] font-bold">
                      UTM Orgânica
                    </Badge>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      readOnly
                      value={GOOGLE_BUSINESS_PROFILE_UTM_URL}
                      className="text-[11px] font-mono h-8 bg-white dark:bg-slate-950"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handleCopySnippet(
                          "gbp_url",
                          GOOGLE_BUSINESS_PROFILE_UTM_URL,
                          "Cole no campo Website do seu Perfil da Empresa no Google."
                        )
                      }
                      className="h-8 px-3 rounded-xl text-xs font-bold gap-1 shrink-0"
                    >
                      {copiedKey === "gbp_url" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>Copiar</span>
                    </Button>
                  </div>
                  <ul className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1 leading-relaxed list-disc pl-4">
                    <li><strong>Categoria Principal obrigatória:</strong> <code>Apart-hotel</code> (ou <code>Hotel</code>) — habilita a aba de Preços/Hotéis no Google Maps.</li>
                    <li><strong>Anti-fusão no nº 209:</strong> use na Linha 2 do endereço <code>Edifício Soho Residence Service — Recepção CorpFlats</code> e telefone exclusivo <code>(22) 99712-4021</code>.</li>
                    <li><strong>Atributos chave:</strong> Estacionamento coberto gratuito (Sim), Wi-Fi gratuito (Sim), Banheira quente/Jacuzzi (Sim), Aceita cães (Sim), Piscina (Não).</li>
                  </ul>
                </div>

                {/* Bloco 2: Google Hotel Free Booking Links via Channex */}
                <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-emerald-950 dark:text-emerald-200">
                      2. URL Custom Booking Engine p/ Google Hotel Search (Channex)
                    </span>
                    <Badge className="bg-emerald-600 text-white text-[10px] font-bold">
                      0% Comissão
                    </Badge>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      readOnly
                      value={CHANNEX_GOOGLE_HOTELS_CUSTOM_URL}
                      className="text-[11px] font-mono h-8 bg-white dark:bg-slate-950"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handleCopySnippet(
                          "channex_ghs",
                          CHANNEX_GOOGLE_HOTELS_CUSTOM_URL,
                          "Cole em Custom Booking Engine ao criar o canal Google Hotel Search na Channex."
                        )
                      }
                      className="h-8 px-3 rounded-xl text-xs font-bold gap-1 shrink-0 bg-white dark:bg-slate-900"
                    >
                      {copiedKey === "channex_ghs" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>Copiar</span>
                    </Button>
                  </div>
                  <ul className="text-[11px] text-slate-700 dark:text-slate-300 space-y-1 leading-relaxed list-disc pl-4">
                    <li>Em <strong>/caixa-entrada-ota → Conectar Canais → Google Hotel Search</strong>, escolha <code>Custom Booking Engine</code> e cole a URL acima: o site já abre com check-in, check-out e adultos preenchidos!</li>
                    <li><strong>Paridade 100% (Price Accuracy):</strong> mapeie no Google o plano <code>Com Café</code> (taxa extra de limpeza R$ 0,00) com markup <code>0%</code> no Google vs <code>+15%</code> nas OTAs.</li>
                  </ul>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 1. ABA BANNER & HERO */}
          <TabsContent value="hero" className="space-y-6">
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader>
                <CardTitle className="text-lg font-black flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-sky-600" />
                  Banner Principal (Hero - Topo do Site)
                </CardTitle>
                <CardDescription className="text-xs">
                  Esta é a primeira seção que os hóspedes visualizam ao acessar o seu site de reservas.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Título Principal do Site</Label>
                    <Input
                      value={config.hero?.title || ""}
                      onChange={e => setConfig({ ...config, hero: { ...config.hero, title: e.target.value } })}
                      placeholder="Ex: Sua Estadia dos Sonhos em Campos"
                      className="font-bold text-sm"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Texto de Destaque / Subtítulo</Label>
                    <Input
                      value={config.hero?.highlightText || ""}
                      onChange={e => setConfig({ ...config, hero: { ...config.hero, highlightText: e.target.value } })}
                      placeholder="Ex: Conforto, Luz Natural e Vista Mar"
                      className="font-medium text-sm text-sky-700 dark:text-sky-400"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold">Parágrafo Descritivo de Apresentação</Label>
                  <Textarea
                    rows={3}
                    value={config.hero?.description || ""}
                    onChange={e => setConfig({ ...config, hero: { ...config.hero, description: e.target.value } })}
                    placeholder="Descreva a experiência acolhedora, arejada e os diferenciais dos seus flats..."
                    className="text-xs leading-relaxed"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Texto do Botão de Busca</Label>
                    <Input
                      value={config.hero?.buttonText || ""}
                      onChange={e => setConfig({ ...config, hero: { ...config.hero, buttonText: e.target.value } })}
                      placeholder="Ex: Buscar Disponibilidade"
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Badge Flutuante de Avaliação</Label>
                    <Input
                      value={config.hero?.floatingBadgeText || ""}
                      onChange={e => setConfig({ ...config, hero: { ...config.hero, floatingBadgeText: e.target.value } })}
                      placeholder="Ex: 🏆 Avaliação 4.9/5 estrelas por mais de 1.200 hóspedes"
                      className="text-xs"
                    />
                  </div>
                </div>

                {/* Foto de Fundo do Banner */}
                <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4 text-sky-600" />
                      URL da Foto de Fundo do Banner (Alta Resolução)
                    </Label>
                    <span className="text-[11px] text-slate-400">Recomendado: 1920x1080px (iluminação natural)</span>
                  </div>

                  <Input
                    value={config.hero?.backgroundImage || ""}
                    onChange={e => setConfig({ ...config, hero: { ...config.hero, backgroundImage: e.target.value } })}
                    placeholder="https://..."
                    className="text-xs font-mono"
                  />

                  {/* Sugestões de Fotos Arejadas Prontas */}
                  <div className="space-y-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      💡 Sugestões de Fotos de Flats Arejados (Clique para aplicar):
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {CURATED_AIRY_PHOTOS.map((p, idx) => (
                        <div
                          key={idx}
                          onClick={() => setConfig({ ...config, hero: { ...config.hero, backgroundImage: p.url } })}
                          className={`group cursor-pointer p-2 rounded-xl border transition-all flex items-center gap-2.5 ${
                            config.hero?.backgroundImage === p.url 
                              ? "border-sky-500 bg-sky-50 dark:bg-sky-950/40 ring-1 ring-sky-500" 
                              : "border-slate-200 dark:border-slate-800 hover:border-sky-300 bg-white dark:bg-slate-900"
                          }`}
                        >
                          <img src={p.url} alt={p.title} className="w-12 h-10 object-cover rounded-lg shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold truncate text-slate-800 dark:text-slate-200">{p.title}</p>
                            <span className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold">Usar esta foto</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Pré-visualização do Banner */}
                  {config.hero?.backgroundImage && (
                    <div className="mt-4 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 relative h-48 sm:h-64 shadow-inner">
                      <img
                        src={config.hero.backgroundImage}
                        alt="Preview Banner"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/40 to-transparent flex flex-col justify-end p-6 text-white space-y-1">
                        <Badge className="bg-sky-500 text-white font-bold text-[10px] w-fit shadow-xs">
                          {config.branding?.badgeTop || "Destaque"}
                        </Badge>
                        <h3 className="text-xl sm:text-2xl font-black tracking-tight drop-shadow-md">
                          {config.hero.title}
                        </h3>
                        <p className="text-xs text-sky-200 font-semibold drop-shadow-sm">
                          {config.hero.highlightText}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 2. ABA IDENTIDADE & CONTATO */}
          <TabsContent value="branding" className="space-y-6">
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader>
                <CardTitle className="text-lg font-black flex items-center gap-2">
                  <Globe className="w-5 h-5 text-sky-600" />
                  Identidade Visual, Nome & Canais de Atendimento
                </CardTitle>
                <CardDescription className="text-xs">
                  Configure o nome do empreendimento, slogan, telefones de suporte e localização.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Nome do Empreendimento (Marca)</Label>
                    <Input
                      value={config.branding?.brandName || ""}
                      onChange={e => setConfig({ ...config, branding: { ...config.branding, brandName: e.target.value } })}
                      placeholder="Ex: CorpFlats"
                      className="font-bold text-sm"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Faixa / Badge de Oferta do Topo</Label>
                    <Input
                      value={config.branding?.badgeTop || ""}
                      onChange={e => setConfig({ ...config, branding: { ...config.branding, badgeTop: e.target.value } })}
                      placeholder="Ex: ⭐ 15% OFF na Reserva Direta | Sem Taxas Ocultas"
                      className="text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold">Slogan Curto / Tagline</Label>
                  <Input
                    value={config.branding?.tagline || ""}
                    onChange={e => setConfig({ ...config, branding: { ...config.branding, tagline: e.target.value } })}
                    placeholder="Ex: Flats modernos, arejados e confortáveis com vista panorâmica..."
                    className="text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-emerald-600" />
                      WhatsApp de Reservas
                    </Label>
                    <Input
                      value={config.branding?.whatsapp || ""}
                      onChange={e => setConfig({ ...config, branding: { ...config.branding, whatsapp: e.target.value } })}
                      placeholder="5522997124021"
                      className="text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-sky-600" />
                      Telefone Fixo / Central
                    </Label>
                    <Input
                      value={config.branding?.phone || ""}
                      onChange={e => setConfig({ ...config, branding: { ...config.branding, phone: e.target.value } })}
                      placeholder="(22) 99712-4021"
                      className="text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-indigo-600" />
                      E-mail de Contato
                    </Label>
                    <Input
                      value={config.branding?.email || ""}
                      onChange={e => setConfig({ ...config, branding: { ...config.branding, email: e.target.value } })}
                      placeholder="reservas@corpflats.com.br"
                      className="text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-rose-600" />
                      Endereço Completo
                    </Label>
                    <Input
                      value={config.branding?.address || ""}
                      onChange={e => setConfig({ ...config, branding: { ...config.branding, address: e.target.value } })}
                      placeholder="Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ"
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Link do Google Maps</Label>
                    <Input
                      value={config.branding?.googleMapsUrl || ""}
                      onChange={e => setConfig({ ...config, branding: { ...config.branding, googleMapsUrl: e.target.value } })}
                      placeholder="https://share.google/LHu3541d5lhkdvbL2"
                      className="text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Instagram (@usuario)</Label>
                    <Input
                      value={config.branding?.instagram || "@corpflats"}
                      onChange={e => {
                        const raw = e.target.value.trim()
                        const handle = raw.startsWith("http")
                          ? `@${raw.replace(/\/+$/, "").split("/").pop() || "corpflats"}`
                          : (raw.startsWith("@") || !raw ? raw : `@${raw}`)
                        const url = raw.startsWith("http")
                          ? raw
                          : `https://instagram.com/${handle.replace(/^@/, "") || "corpflats"}`
                        setConfig({
                          ...config,
                          branding: { ...config.branding, instagram: raw, instagramUrl: url }
                        })
                      }}
                      placeholder="@corpflats"
                      className="text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 mt-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-sky-600" />
                      <Label className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        Chave do Google Sign-In & One Tap (Google Client ID)
                      </Label>
                    </div>
                    <Badge className="bg-sky-100 text-sky-800 text-[10px] font-bold">
                      Login Social
                    </Badge>
                  </div>
                  <Input
                    value={config.authConfig?.googleClientId || ""}
                    onChange={e => {
                      const current = config.authConfig || {}
                      setConfig({ ...config, authConfig: { ...current, googleClientId: e.target.value } })
                    }}
                    placeholder="Ex: 231444843725-mndgdjij2nj29nd010oniqc8vu8vgqp2.apps.googleusercontent.com"
                    className="text-xs font-mono h-9 rounded-xl"
                  />
                  <p className="text-[10px] text-slate-500">
                    Insira seu Client ID do Google Cloud Console com o domínio autorizado https://corpflats.com.br para habilitar o popup de login rápido do Google para todos os visitantes.
                  </p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 3. ABA COMODIDADES */}
          <TabsContent value="amenities" className="space-y-6">
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg font-black flex items-center gap-2">
                    <Layers className="w-5 h-5 text-sky-600" />
                    Comodidades & Diferenciais do Flat
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Edite os cards de comodidades que aparecem em destaque na página pública de reservas.
                  </CardDescription>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const newAmenities = [...(config.amenities || [])]
                    newAmenities.push({
                      id: `amenity_${Date.now()}`,
                      icon: "Sparkles",
                      title: "Nova Comodidade",
                      description: "Descrição do diferencial oferecido...",
                      badge: "Diferencial"
                    })
                    setConfig({ ...config, amenities: newAmenities })
                  }}
                  className="text-xs font-bold gap-1.5 h-8 rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" /> Adicionar Comodidade
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(config.amenities || []).map((amenity: any, idx: number) => (
                    <div
                      key={amenity.id || idx}
                      className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 space-y-3 relative group"
                    >
                      <button
                        onClick={() => {
                          const updated = (config.amenities || []).filter((_: any, i: number) => i !== idx)
                          setConfig({ ...config, amenities: updated })
                        }}
                        title="Excluir comodidade"
                        className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2 space-y-1">
                          <Label className="text-[11px] font-bold">Título da Comodidade</Label>
                          <Input
                            value={amenity.title || ""}
                            onChange={e => {
                              const updated = [...config.amenities]
                              updated[idx].title = e.target.value
                              setConfig({ ...config, amenities: updated })
                            }}
                            placeholder="Ex: Jacuzzi Aquecida na Cobertura"
                            className="font-bold text-xs h-8"
                          />
                        </div>

                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold">Tag / Selo</Label>
                          <Input
                            value={amenity.badge || ""}
                            onChange={e => {
                              const updated = [...config.amenities]
                              updated[idx].badge = e.target.value
                              setConfig({ ...config, amenities: updated })
                            }}
                            placeholder="Ex: Incluso"
                            className="text-xs h-8"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Descrição</Label>
                        <Input
                          value={amenity.description || ""}
                          onChange={e => {
                            const updated = [...config.amenities]
                            updated[idx].description = e.target.value
                            setConfig({ ...config, amenities: updated })
                          }}
                          placeholder="Explique o diferencial..."
                          className="text-xs h-8"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 4. ABA GALERIA DE FOTOS */}
          <TabsContent value="gallery" className="space-y-6">
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg font-black flex items-center gap-2">
                    <ImageIcon className="w-5 h-5 text-sky-600" />
                    Galeria de Fotos dos Ambientes & Flats
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Adicione fotos iluminadas e arejadas dos quartos, sala, varanda, cozinha e lazer.
                  </CardDescription>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const newGallery = [...(config.gallery || [])]
                    newGallery.push({
                      id: Date.now(),
                      title: "Ambiente do Soho Residence",
                      category: "O Flat",
                      imageUrl: "/photos/soho/01-quarto-bancada.jpg"
                    })
                    setConfig({ ...config, gallery: newGallery })
                  }}
                  className="text-xs font-bold gap-1.5 h-8 rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" /> Adicionar Foto
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {(config.gallery || []).map((item: any, idx: number) => (
                    <div
                      key={item.id || idx}
                      className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-2.5 relative group"
                    >
                      <button
                        onClick={() => {
                          const updated = (config.gallery || []).filter((_: any, i: number) => i !== idx)
                          setConfig({ ...config, gallery: updated })
                        }}
                        title="Excluir foto"
                        className="absolute top-4 right-4 z-10 p-1.5 rounded-lg bg-black/60 text-white hover:bg-rose-600 transition-colors shadow-md"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      <div className="h-36 rounded-xl overflow-hidden relative bg-slate-100">
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          className="w-full h-full object-cover"
                        />
                        <Badge className="absolute bottom-2 left-2 bg-slate-900/80 text-white text-[10px]">
                          {item.category || "Geral"}
                        </Badge>
                      </div>

                      <div className="space-y-1.5">
                        <Input
                          value={item.title || ""}
                          onChange={e => {
                            const updated = [...config.gallery]
                            updated[idx].title = e.target.value
                            setConfig({ ...config, gallery: updated })
                          }}
                          placeholder="Título da foto..."
                          className="text-xs font-bold h-8"
                        />

                        <div className="grid grid-cols-2 gap-2">
                          <Input
                            value={item.category || ""}
                            onChange={e => {
                              const updated = [...config.gallery]
                              updated[idx].category = e.target.value
                              setConfig({ ...config, gallery: updated })
                            }}
                            placeholder="Categoria (ex: Varanda)"
                            className="text-xs h-7"
                          />
                          <Input
                            value={item.imageUrl || ""}
                            onChange={e => {
                              const updated = [...config.gallery]
                              updated[idx].imageUrl = e.target.value
                              setConfig({ ...config, gallery: updated })
                            }}
                            placeholder="URL da imagem..."
                            className="text-[11px] font-mono h-7"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 5. ABA DEPOIMENTOS / AVALIAÇÕES */}
          <TabsContent value="testimonials" className="space-y-6">
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg font-black flex items-center gap-2">
                    <Star className="w-5 h-5 text-amber-500 fill-amber-500" />
                    Depoimentos de Hóspedes Reais
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Edite as avaliações com nota 5 estrelas que geram credibilidade e autoridade para reservas diretas.
                  </CardDescription>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const newTestimonials = [...(config.testimonials || [])]
                    newTestimonials.push({
                      id: Date.now(),
                      name: "Nome do Hóspede",
                      city: "Cidade, UF",
                      rating: 5,
                      comment: "Depoimento real do hóspede...",
                      date: "2026",
                      avatar: ""
                    })
                    setConfig({ ...config, testimonials: newTestimonials })
                  }}
                  className="text-xs font-bold gap-1.5 h-8 rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" /> Adicionar Avaliação
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-4 rounded-2xl border border-[#C5A059]/40 bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white shadow-sm space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-[#E5C98B]">
                          <Cloud className="w-3.5 h-3.5 text-[#C5A059]" />
                          Automação 24/7 na Nuvem
                        </span>
                        {googleSyncStatus?.activeSource === "google_business_profile_api" ? (
                          <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[10px] font-bold hover:bg-emerald-500/20">
                            Ativo • Google Business Profile API (100%)
                          </Badge>
                        ) : googleSyncStatus?.configured && googleSyncStatus?.liveActive ? (
                          <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[10px] font-bold hover:bg-emerald-500/20">
                            Ativo • Google Places API (New)
                          </Badge>
                        ) : googleSyncStatus?.configured ? (
                          <Badge className="bg-amber-500/20 text-amber-200 border border-amber-400/40 text-[10px] font-bold hover:bg-amber-500/20">
                            Chave Configurada • Aguardando Sync
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-500/20 text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold hover:bg-amber-500/20">
                            Aguardando GOOGLE_PLACES_API_KEY no Render
                          </Badge>
                        )}
                      </div>
                      <h4 className="text-sm font-bold text-white">
                        Suíte Google Maps Platform CorpFlats (Avaliações, Mapa, Rotas, Clima &amp; E-mails)
                      </h4>
                      <p className="text-[11px] text-slate-300 leading-relaxed max-w-2xl">
                        Sincroniza avaliações e resumo IA a cada{" "}
                        <strong className="text-[#E5C98B]">{googleSyncStatus?.refreshIntervalHours || 24}h</strong>, além de alimentar mapa interativo, guia do entorno com horários reais, rotas com trânsito, clima ao vivo (Portal &amp; TV) e mini-mapa nos e-mails.
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {[
                          { label: "Business Profile API (100% Avaliações)", active: Boolean(googleSyncStatus?.gbp?.active) },
                          { label: "Places API (Avaliações + Resumo IA + Entorno)", active: Boolean(googleSyncStatus?.configured) },
                          { label: "Routes API (Trânsito)", active: Boolean(googleSyncStatus?.configured) },
                          { label: "Weather API (Portal & TV)", active: Boolean(googleSyncStatus?.configured) },
                          { label: "Maps Static API (E-mails)", active: Boolean(googleSyncStatus?.configured) },
                          { label: "Maps Embed API (Mapa Interativo)", active: Boolean(googleSyncStatus?.browserEmbedConfigured) }
                        ].map((mod) => (
                          <span
                            key={mod.label}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              mod.active
                                ? "bg-emerald-500/15 text-emerald-200 border-emerald-400/35"
                                : "bg-white/5 text-slate-300 border-white/15"
                            }`}
                          >
                            {mod.active ? "✓ " : "○ "}
                            {mod.label}
                          </span>
                        ))}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      disabled={syncingGoogleReviews}
                      onClick={handleSyncGoogleReviewsNow}
                      className="bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] font-extrabold text-xs h-9 px-4 rounded-xl gap-1.5 shrink-0 border border-[#E5C98B]/60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingGoogleReviews ? "animate-spin" : ""}`} />
                      {syncingGoogleReviews ? "Sincronizando..." : "Sincronizar Agora"}
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/10">
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase tracking-wider text-[#E5C98B]">
                        Google Place ID da CorpFlats
                      </Label>
                      <Input
                        value={config.gbpPlaceId || googleSyncStatus?.placeId || "ChIJV6u4FRTVvQARAKQO7n-p-BA"}
                        onChange={(e) => setConfig({ ...config, gbpPlaceId: e.target.value.trim() })}
                        placeholder="ChIJV6u4FRTVvQARAKQO7n-p-BA"
                        className="h-8 text-xs font-mono bg-[#091E26]/80 border-[#C5A059]/35 text-white placeholder:text-slate-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#E5C98B] block">
                        Última Consulta Automática
                      </span>
                      <p className="text-xs font-semibold text-white">
                        {googleSyncStatus?.lastSuccessAt
                          ? new Date(googleSyncStatus.lastSuccessAt).toLocaleString("pt-BR")
                          : (config.gbpLastSyncedAt
                              ? `${new Date(config.gbpLastSyncedAt).toLocaleDateString("pt-BR")} (base local)`
                              : "Ainda não executada")}
                      </p>
                      {googleSyncStatus?.liveData?.expiresAt && (
                        <span className="text-[10px] text-slate-300 block">
                          Próxima renovação: {new Date(googleSyncStatus.liveData.expiresAt).toLocaleString("pt-BR")}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#E5C98B] block">
                        Fonte em Exibição no Site
                      </span>
                      <p className="text-xs font-semibold text-white">
                        {googleSyncStatus?.activeSource === "google_business_profile_api"
                          ? `Business Profile API (${googleSyncStatus.liveData?.rating?.toFixed?.(1)?.replace(".", ",") ?? "4,9"} ★ • ${googleSyncStatus.liveData?.userRatingCount ?? ratingSummary.reviewCount} avaliações • ${googleSyncStatus.liveData?.reviewsReturned ?? 0} textos)`
                          : googleSyncStatus?.liveActive
                            ? `Places API ao vivo (${googleSyncStatus.liveData?.rating?.toFixed?.(1)?.replace(".", ",") ?? "4,9"} ★ • ${googleSyncStatus.liveData?.userRatingCount ?? ratingSummary.reviewCount} avaliações)`
                            : `Base curada do site (${ratingSummary.ratingValuePtBr} ★ • ${ratingSummary.reviewCount} avaliações)`}
                      </p>
                      {googleSyncStatus?.lastError && (
                        <span className="text-[10px] text-rose-300 block truncate" title={googleSyncStatus.lastError}>
                          Erro: {googleSyncStatus.lastError}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Painel Google Business Profile API (OAuth2 oficial do proprietário — 100% das avaliações) */}
                  <div className="p-3.5 rounded-xl bg-[#091E26]/85 border border-[#C5A059]/35 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#E5C98B] inline-flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-[#C5A059]" />
                            Google Business Profile API (100% das Avaliações)
                          </span>
                          {googleSyncStatus?.gbp?.active ? (
                            <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[10px] font-bold hover:bg-emerald-500/20">
                              Ativo • {googleSyncStatus.gbp.lastReviewsFetchedCount || 0} avaliações lidas
                            </Badge>
                          ) : googleSyncStatus?.gbp?.connected && googleSyncStatus?.gbp?.quotaPendingApproval ? (
                            <Badge className="bg-amber-500/20 text-amber-200 border border-amber-400/40 text-[10px] font-bold hover:bg-amber-500/20">
                              Conectado • Aguardando cota Google (0 QPM)
                            </Badge>
                          ) : googleSyncStatus?.gbp?.connected ? (
                            <Badge className="bg-emerald-500/15 text-emerald-200 border border-emerald-400/35 text-[10px] font-bold hover:bg-emerald-500/15">
                              OAuth2 Conectado ({googleSyncStatus.gbp.connectedEmail || "Conta Google"})
                            </Badge>
                          ) : (
                            <Badge className="bg-white/10 text-slate-200 border border-white/20 text-[10px] font-bold hover:bg-white/10">
                              Não conectado • Fallback Places API ativo
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-300 leading-relaxed">
                          Puxa <strong className="text-white">todas</strong> as avaliações paginadas (textos completos 5★ para a vitrine + alertas de notas abaixo de 5★) direto da ficha verificada da CorpFlats no servidor 24/7, sem navegador.
                          {googleSyncStatus?.gbp?.connectedEmail && (
                            <span className="block text-[10px] text-[#E5C98B] mt-0.5">
                              Conta vinculada: <strong>{googleSyncStatus.gbp.connectedEmail}</strong>
                              {googleSyncStatus.gbp.locationTitle ? ` • Ficha: ${googleSyncStatus.gbp.locationTitle}` : ""}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          disabled={connectingGbp}
                          onClick={handleConnectGbpOAuth}
                          className="bg-[#0F3D4C] hover:bg-[#144E61] text-white border border-[#C5A059]/60 font-bold text-xs h-8 px-3 rounded-xl gap-1.5"
                        >
                          <Link2 className="w-3.5 h-3.5 text-[#E5C98B]" />
                          {connectingGbp
                            ? "Conectando..."
                            : googleSyncStatus?.gbp?.connected
                              ? "Reconectar Google"
                              : "Conectar Google Business Profile"}
                        </Button>
                        {googleSyncStatus?.gbp?.connected && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={disconnectingGbp}
                            onClick={handleDisconnectGbp}
                            className="text-rose-200 hover:text-white hover:bg-rose-500/20 border border-rose-400/30 text-xs h-8 px-2.5 rounded-xl gap-1"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                            Desconectar
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setShowGbpOAuthConfig((v) => !v)}
                          className="text-slate-200 hover:text-white hover:bg-white/10 text-[11px] h-8 px-2.5 rounded-xl gap-1"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-[#C5A059]" />
                          OAuth
                          {showGbpOAuthConfig ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </Button>
                      </div>
                    </div>

                    {googleSyncStatus?.gbp?.lastError && (
                      <div className="p-2.5 rounded-lg bg-amber-950/45 border border-amber-400/35 text-[11px] text-amber-100 leading-relaxed space-y-1.5">
                        <p>{googleSyncStatus.gbp.lastError}</p>
                        {googleSyncStatus.gbp.quotaPendingApproval && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <a
                              href={googleSyncStatus.gbp.accessRequestUrl || "https://support.google.com/business/workflow/16726127"}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C5A059] text-[#091E26] font-extrabold text-[10px] hover:bg-[#E5C98B]"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Solicitar Liberação Oficial no Google
                            </a>
                            <button
                              type="button"
                              onClick={() => handleCopySnippet("gbp_proj_num", googleSyncStatus.gbp.projectNumberHint || "231444843725", "Número do Projeto Google Cloud")}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[#E5C98B] font-mono text-[10px]"
                            >
                              {copiedKey === "gbp_proj_num" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              Projeto: {googleSyncStatus.gbp.projectNumberHint || "231444843725"}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {showGbpOAuthConfig && (
                      <div className="pt-2.5 border-t border-white/10 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-300">
                          <span>
                            Callback autorizado no Google Cloud:{" "}
                            <code className="px-1.5 py-0.5 rounded bg-white/10 text-[#E5C98B] font-mono">
                              {`${typeof window !== "undefined" ? window.location.origin : "https://corpflats.com.br"}/api/admin/google-reviews/gbp/oauth-callback`}
                            </code>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopySnippet(
                                "gbp_callback",
                                `${typeof window !== "undefined" ? window.location.origin : "https://corpflats.com.br"}/api/admin/google-reviews/gbp/oauth-callback`,
                                "URI de Callback OAuth2 GBP"
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/15 text-[#E5C98B] font-semibold"
                          >
                            {copiedKey === "gbp_callback" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            Copiar URI
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-[#E5C98B]">
                              OAuth Client ID {googleSyncStatus?.gbp?.inheritedFromGoogleContacts ? "(herdado do Google Contatos)" : ""}
                            </Label>
                            <Input
                              value={gbpClientIdInput}
                              onChange={(e) => setGbpClientIdInput(e.target.value)}
                              placeholder="231444843725-....apps.googleusercontent.com"
                              className="h-8 text-xs font-mono bg-[#091E26] border-[#C5A059]/35 text-white"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-[#E5C98B]">
                              OAuth Client Secret {googleSyncStatus?.gbp?.hasClientSecret ? "(já salvo ✓)" : ""}
                            </Label>
                            <Input
                              type="password"
                              value={gbpClientSecretInput}
                              onChange={(e) => setGbpClientSecretInput(e.target.value)}
                              placeholder={googleSyncStatus?.gbp?.hasClientSecret ? "•••••••• (deixe em branco para manter)" : "GOCSPX-..."}
                              className="h-8 text-xs font-mono bg-[#091E26] border-[#C5A059]/35 text-white"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                              Account Name (opcional — autodescoberto)
                            </Label>
                            <Input
                              value={gbpAccountNameInput}
                              onChange={(e) => setGbpAccountNameInput(e.target.value)}
                              placeholder="accounts/123456789012345678901"
                              className="h-8 text-xs font-mono bg-[#091E26] border-white/20 text-white"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                              Location Name (opcional — autodescoberto)
                            </Label>
                            <Input
                              value={gbpLocationNameInput}
                              onChange={(e) => setGbpLocationNameInput(e.target.value)}
                              placeholder="locations/9876543210987654321"
                              className="h-8 text-xs font-mono bg-[#091E26] border-white/20 text-white"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <a
                            href={googleSyncStatus?.gbp?.accessRequestUrl || "https://support.google.com/business/workflow/16726127"}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-[#E5C98B] hover:underline font-semibold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Formulário de Aprovação GBP API (Projeto 231444843725)
                          </a>
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              disabled={savingGbpConfig}
                              onClick={() => handleSaveGbpConfig(false)}
                              className="bg-white/10 hover:bg-white/15 text-white text-xs h-8 px-3 rounded-xl"
                            >
                              Salvar Credenciais
                            </Button>
                            <Button
                              size="sm"
                              disabled={savingGbpConfig || !googleSyncStatus?.gbp?.connected}
                              onClick={() => handleSaveGbpConfig(true)}
                              className="bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26] font-extrabold text-xs h-8 px-3 rounded-xl"
                            >
                              {savingGbpConfig ? "Descobrindo..." : "Descobrir Ficha Agora"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {googleSyncStatus && (!googleSyncStatus.configured || !googleSyncStatus.browserEmbedConfigured) && (
                    <div className="p-3 rounded-xl bg-[#091E26]/75 border border-[#C5A059]/30 text-[11px] text-slate-200 leading-relaxed space-y-1">
                      <strong className="text-[#E5C98B] block">Como ativar 100% na nuvem no Render:</strong>
                      {!googleSyncStatus.configured && (
                        <p>
                          1. Cadastre <code className="px-1.5 py-0.5 rounded bg-white/10 text-[#E5C98B] font-mono">GOOGLE_PLACES_API_KEY</code> (chave server-side restrita às APIs: <em>Places API (New)</em>, <em>Routes API</em>, <em>Weather API</em> e <em>Maps Static API</em>).
                        </p>
                      )}
                      {!googleSyncStatus.browserEmbedConfigured && (
                        <p>
                          {googleSyncStatus.configured ? "1." : "2."} Cadastre <code className="px-1.5 py-0.5 rounded bg-white/10 text-[#E5C98B] font-mono">GOOGLE_MAPS_BROWSER_KEY</code> (chave pública restrita ao domínio <code className="text-[#E5C98B]">https://corpflats.com.br/*</code> e somente à <em>Maps Embed API</em> — uso gratuito ilimitado).
                        </p>
                      )}
                    </div>
                  )}

                  {Array.isArray(googleSyncStatus?.recentSubFiveAlerts) && googleSyncStatus.recentSubFiveAlerts.length > 0 && (
                    <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-400/40 text-[11px] text-rose-100 space-y-1">
                      <strong className="text-rose-200 block">
                        Atenção: avaliação recente abaixo de 5★ detectada no Google
                      </strong>
                      {googleSyncStatus.recentSubFiveAlerts.map((al: any, i: number) => (
                        <p key={i} className="text-rose-100/90">
                          • <strong>{al.name}</strong> ({al.rating}★{al.relativeTime ? ` — ${al.relativeTime}` : ""}): {al.comment || "Sem comentário escrito."}
                        </p>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-2xl border border-[#C5A059]/40 bg-[#F8FAFC] dark:bg-[#091E26]/50 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Nota Média Oficial no Google (1.0 a 5.0)
                    </Label>
                    <Input
                      type="number"
                      step="0.1"
                      min="1"
                      max="5"
                      value={config.gbpRatingValue ?? DEFAULT_GBP_RATING_VALUE}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          gbpRatingValue: Math.min(5, Math.max(1, Number(e.target.value) || DEFAULT_GBP_RATING_VALUE)),
                        })
                      }
                      className="h-9 text-xs font-bold bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Total de Avaliações no Google
                    </Label>
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      value={config.gbpReviewCount ?? DEFAULT_GBP_REVIEW_COUNT}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          gbpReviewCount: Math.max(1, Math.round(Number(e.target.value) || DEFAULT_GBP_REVIEW_COUNT)),
                        })
                      }
                      className="h-9 text-xs font-bold bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Exibido no site e no Schema.org do Google como{" "}
                    <strong className="text-slate-900 dark:text-slate-100">
                      {ratingSummary.ratingValuePtBr} ★ ({ratingSummary.reviewCount} avaliações)
                    </strong>
                    {config.gbpLastSyncedAt && (
                      <span className="block text-[10px] text-slate-500 mt-0.5">
                        Última sincronização Google:{" "}
                        {new Date(config.gbpLastSyncedAt).toLocaleDateString("pt-BR")}
                      </span>
                    )}
                  </div>
                </div>

                {(!config.testimonials || config.testimonials.length === 0) && (
                  <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 text-center space-y-1.5">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Nenhuma avaliação publicada no momento (seção oculta no site público)
                    </p>
                    <p className="text-[11px] text-slate-500 max-w-lg mx-auto">
                      Depoimentos genéricos foram removidos. Clique em &quot;Adicionar Avaliação&quot; acima para publicar avaliações reais de hóspedes do Google, Booking ou Airbnb.
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {(config.testimonials || []).map((t: any, idx: number) => (
                    <div
                      key={t.id || idx}
                      className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-3 relative group"
                    >
                      {t.source === "google_places_live" ? (
                        <Badge
                          variant="outline"
                          className="absolute top-3 right-3 text-[10px] font-bold bg-[#091E26] text-[#E5C98B] border-[#C5A059]/40"
                        >
                          Google ao vivo
                        </Badge>
                      ) : (
                        <button
                          onClick={() => {
                            const updated = (config.testimonials || []).filter((_: any, i: number) => i !== idx)
                            setConfig({ ...config, testimonials: updated })
                          }}
                          title="Excluir avaliação"
                          className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <div className="flex items-center gap-2.5">
                        {t.avatar ? (
                          <img
                            src={t.avatar}
                            alt={t.name}
                            className="w-10 h-10 rounded-full object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-[#0F3D4C] text-[#E5C98B] flex items-center justify-center font-bold text-xs shrink-0">
                            {(t.name || "H").trim().charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <Input
                            value={t.name || ""}
                            onChange={e => {
                              const updated = [...config.testimonials]
                              updated[idx].name = e.target.value
                              setConfig({ ...config, testimonials: updated })
                            }}
                            placeholder="Nome do hóspede..."
                            className="font-bold text-xs h-7"
                          />
                          <Input
                            value={t.city || ""}
                            onChange={e => {
                              const updated = [...config.testimonials]
                              updated[idx].city = e.target.value
                              setConfig({ ...config, testimonials: updated })
                            }}
                            placeholder="Cidade / Origem..."
                            className="text-[11px] h-6 text-slate-500"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Comentário do Hóspede</Label>
                        <Textarea
                          rows={3}
                          value={t.comment || ""}
                          onChange={e => {
                            const updated = [...config.testimonials]
                            updated[idx].comment = e.target.value
                            setConfig({ ...config, testimonials: updated })
                          }}
                          placeholder="Texto do elogio..."
                          className="text-xs leading-relaxed"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          value={t.date || ""}
                          onChange={e => {
                            const updated = [...config.testimonials]
                            updated[idx].date = e.target.value
                            setConfig({ ...config, testimonials: updated })
                          }}
                          placeholder="Data (ex: Fev 2026)"
                          className="text-[11px] h-7"
                        />
                        <Input
                          value={t.avatar || ""}
                          onChange={e => {
                            const updated = [...config.testimonials]
                            updated[idx].avatar = e.target.value
                            setConfig({ ...config, testimonials: updated })
                          }}
                          placeholder="URL Foto..."
                          className="text-[10px] font-mono h-7"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 6. ABA SOBRE NÓS & ESTATÍSTICAS */}
          <TabsContent value="about" className="space-y-6">
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader>
                <CardTitle className="text-lg font-black flex items-center gap-2">
                  <Award className="w-5 h-5 text-sky-600" />
                  Seção "Sobre a CorpFlats" & Métricas de Destaque
                </CardTitle>
                <CardDescription className="text-xs">
                  Apresente a história do flat boutique, padrão de atendimento e números de sucesso.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Título da Seção</Label>
                    <Input
                      value={config.about?.title || ""}
                      onChange={e => setConfig({ ...config, about: { ...config.about, title: e.target.value } })}
                      placeholder="Ex: Uma Nova Experiência em Hospedagem"
                      className="font-bold text-sm"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs font-bold">Subtítulo / Conceito</Label>
                    <Input
                      value={config.about?.subtitle || ""}
                      onChange={e => setConfig({ ...config, about: { ...config.about, subtitle: e.target.value } })}
                      placeholder="Ex: Conceito Flat Boutique com Liberdade e Serviços de Alto Padrão"
                      className="text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold">Texto de Apresentação</Label>
                  <Textarea
                    rows={4}
                    value={config.about?.description || ""}
                    onChange={e => setConfig({ ...config, about: { ...config.about, description: e.target.value } })}
                    placeholder="Conte como os flats unem conforto residencial com hospitalidade de excelência..."
                    className="text-xs leading-relaxed"
                  />
                </div>

                {/* Listas de Itens da Seção "O Flat" */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Quarto, Estar & Trabalho (1 item por linha)</Label>
                    <Textarea
                      rows={5}
                      value={(config.about?.roomItems || []).join("\n")}
                      onChange={e => {
                        const items = e.target.value.split("\n").map(s => s.replace(/^[•\-]\s*/, ""))
                        setConfig({ ...config, about: { ...config.about, roomItems: items } })
                      }}
                      placeholder="Cama Queen Casal (ou 2 camas de solteiro mediante solicitação até 12h)..."
                      className="text-xs leading-relaxed"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Cozinha & Apoio (1 item por linha)</Label>
                    <Textarea
                      rows={5}
                      value={(config.about?.kitchenItems || []).join("\n")}
                      onChange={e => {
                        const items = e.target.value.split("\n").map(s => s.replace(/^[•\-]\s*/, ""))
                        setConfig({ ...config, about: { ...config.about, kitchenItems: items } })
                      }}
                      placeholder="Cooktop 2 bocas, frigobar, cafeteira elétrica e sanduicheira..."
                      className="text-xs leading-relaxed"
                    />
                  </div>
                </div>

                {/* Métricas / Stats */}
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <Label className="text-xs font-bold">4 Métricas de Destaque</Label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {(config.about?.stats || []).map((st: any, idx: number) => (
                      <div key={idx} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-1 text-center">
                        <Input
                          value={st.value || ""}
                          onChange={e => {
                            const updated = [...config.about.stats]
                            updated[idx].value = e.target.value
                            setConfig({ ...config, about: { ...config.about, stats: updated } })
                          }}
                          placeholder="19+"
                          className="font-black text-center text-sm h-8 text-sky-600"
                        />
                        <Input
                          value={st.label || ""}
                          onChange={e => {
                            const updated = [...config.about.stats]
                            updated[idx].label = e.target.value
                            setConfig({ ...config, about: { ...config.about, stats: updated } })
                          }}
                          placeholder="Flats Exclusivos"
                          className="text-[11px] text-center h-7"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 7. ABA PERGUNTAS FREQUENTES (FAQ) */}
          <TabsContent value="faq" className="space-y-6">
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg font-black flex items-center gap-2">
                    <HelpCircle className="w-5 h-5 text-sky-600" />
                    Perguntas Frequentes (FAQ)
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Tire as principais dúvidas dos hóspedes sobre horários, café, estacionamento e pagamentos.
                  </CardDescription>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const newFaq = [...(config.faq || [])]
                    newFaq.push({
                      q: "Nova Pergunta Frequente?",
                      a: "Resposta detalhada e clara para o hóspede..."
                    })
                    setConfig({ ...config, faq: newFaq })
                  }}
                  className="text-xs font-bold gap-1.5 h-8 rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" /> Adicionar Pergunta
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {(config.faq || []).map((faqItem: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 space-y-2.5 relative group"
                  >
                    <button
                      onClick={() => {
                        const updated = (config.faq || []).filter((_: any, i: number) => i !== idx)
                        setConfig({ ...config, faq: updated })
                      }}
                      title="Excluir pergunta"
                      className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>

                    <div className="space-y-1 pr-8">
                      <Label className="text-[11px] font-bold">Pergunta #{idx + 1}</Label>
                      <Input
                        value={faqItem.q || ""}
                        onChange={e => {
                          const updated = [...config.faq]
                          updated[idx].q = e.target.value
                          setConfig({ ...config, faq: updated })
                        }}
                        placeholder="Ex: Como funciona o estacionamento?"
                        className="font-bold text-xs"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Resposta</Label>
                      <Textarea
                        rows={2}
                        value={faqItem.a || ""}
                        onChange={e => {
                          const updated = [...config.faq]
                          updated[idx].a = e.target.value
                          setConfig({ ...config, faq: updated })
                        }}
                        placeholder="Explique com gentileza..."
                        className="text-xs leading-relaxed"
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          {/* 7. ABA TARIFAS & TAXAS (Redirecionamento para a Tela Dedicada) */}
          <TabsContent value="rates" className="space-y-6">
            <Card className="rounded-3xl border-amber-200 dark:border-amber-900/60 shadow-xs bg-gradient-to-b from-amber-50/40 to-transparent p-8 text-center space-y-5">
              <div className="w-16 h-16 rounded-3xl bg-amber-500 text-white flex items-center justify-center font-bold mx-auto shadow-md">
                <Coins className="w-8 h-8" />
              </div>
              <div className="space-y-2 max-w-lg mx-auto">
                <h2 className="text-xl font-black text-slate-900 dark:text-slate-100">
                  Gestão Centralizada de Tarifas, Preços & Taxas
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Para suportar a futura integração com a planilha inteligente de precificação dinâmica automatizada, todas as tarifas (com/sem café, limpeza, pet, 3º hóspede e camas de solteiro) agora são gerenciadas em uma tela própria e dedicada.
                </p>
              </div>

              <div className="pt-2">
                <Button
                  onClick={() => setLocation("/tarifas")}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs h-11 px-6 rounded-2xl shadow-md transition-all gap-2"
                >
                  <Coins className="w-4 h-4" />
                  <span>Acessar Painel de Tarifas & Taxas</span>
                </Button>
              </div>
            </Card>
          </TabsContent>

          {/* 8. ABA PETS & POLÍTICAS DE CANCELAMENTO */}
          <TabsContent value="pets" className="space-y-6">
            {/* Configuração de Pets */}
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg font-black flex items-center gap-2">
                      <Heart className="w-5 h-5 text-rose-500" />
                      Módulo Pet Friendly (Hospedagem com Animais)
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Defina se a sua propriedade aceita animais, o valor da taxa de higienização e o regulamento da casa.
                    </CardDescription>
                  </div>
                  <Badge className={config?.petPolicy?.enabled ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold" : "bg-slate-100 text-slate-500 font-bold"}>
                    {config?.petPolicy?.enabled ? "✓ Pet Friendly Ativo" : "✕ Pets Desabilitados"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Aceitar Pets?</Label>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={config?.petPolicy?.enabled ? "default" : "outline"}
                        onClick={() => {
                          const current = config.petPolicy || { enabled: true, feeAmount: 40, feeType: "per_stay", maxPets: 2 }
                          setConfig({ ...config, petPolicy: { ...current, enabled: true } })
                        }}
                        className="flex-1 text-xs font-bold rounded-xl h-8"
                      >
                        Sim
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={!config?.petPolicy?.enabled ? "default" : "outline"}
                        onClick={() => {
                          const current = config.petPolicy || { enabled: false, feeAmount: 40, feeType: "per_stay", maxPets: 2 }
                          setConfig({ ...config, petPolicy: { ...current, enabled: false } })
                        }}
                        className="flex-1 text-xs font-bold rounded-xl h-8"
                      >
                        Não
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Taxa por Cachorro (R$)</Label>
                    <Input
                      type="number"
                      value={config?.petPolicy?.feeAmount ?? 40}
                      onChange={e => {
                        const current = config.petPolicy || { enabled: true, feeType: "per_stay", maxPets: 2 }
                        setConfig({ ...config, petPolicy: { ...current, feeAmount: Number(e.target.value) } })
                      }}
                      placeholder="40"
                      className="text-xs h-8 rounded-xl"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Máx. Cães por Flat</Label>
                    <Input
                      type="number"
                      min={1}
                      max={4}
                      value={config?.petPolicy?.maxPets ?? 2}
                      onChange={e => {
                        const current = config.petPolicy || { enabled: true, feeAmount: 40, feeType: "per_stay" }
                        setConfig({ ...config, petPolicy: { ...current, maxPets: Math.max(1, Number(e.target.value) || 2) } })
                      }}
                      placeholder="2"
                      className="text-xs h-8 rounded-xl"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Tipo da Cobrança</Label>
                    <select
                      value={config?.petPolicy?.feeType || "per_stay"}
                      onChange={e => {
                        const current = config.petPolicy || { enabled: true, feeAmount: 40, maxPets: 2 }
                        setConfig({ ...config, petPolicy: { ...current, feeType: e.target.value } })
                      }}
                      className="w-full h-8 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
                    >
                      <option value="per_stay">Por Estadia (Recomendado)</option>
                      <option value="per_night">Por Diária</option>
                    </select>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <Label className="text-xs font-bold text-amber-950 dark:text-amber-200">
                        Espécies e Porte Permitidos
                      </Label>
                      <span className="text-[11px] text-amber-800/80 dark:text-amber-400 block">
                        Apenas animais descritos abaixo são permitidos nas unidades.
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const defaultRule = `• Exclusivo para cachorros de pequeno porte (até 10 kg), máximo de 2 por flat. Outros animais não são permitidos.\n• Taxa de higienização de R$ 40 por cachorro por estadia.\n• Nas áreas comuns do Edifício Soho, transporte obrigatório no colo ou caixa/bolsa e uso exclusivo do elevador de serviço.\n• Proibido deixar o animal sozinho no flat por longos períodos.\n• O titular responde integralmente por eventuais danos a móveis, colchões, enxoval ou higienização extraordinária.`
                        const current = config.petPolicy || { enabled: true, feeAmount: 40, feeType: "per_stay", maxPets: 2 }
                        setConfig({
                          ...config,
                          petPolicy: {
                            ...current,
                            maxPets: 2,
                            feeAmount: 40,
                            feeType: "per_stay",
                            allowedSpecies: "Apenas cachorros de porte pequeno (até 10kg)",
                            rules: defaultRule
                          }
                        })
                      }}
                      className="text-[11px] h-7 px-2.5 rounded-lg border-amber-300 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 font-bold hover:bg-amber-100"
                    >
                      Restaurar Regulamento Oficial CorpFlats (Edifício Soho)
                    </Button>
                  </div>

                  <Input
                    value={config?.petPolicy?.allowedSpecies || "Apenas cachorros de porte pequeno (até 10kg)"}
                    onChange={e => {
                      const current = config.petPolicy || { enabled: true, feeAmount: 40, feeType: "per_stay", maxPets: 2 }
                      setConfig({ ...config, petPolicy: { ...current, allowedSpecies: e.target.value } })
                    }}
                    placeholder="Apenas cachorros de porte pequeno (até 10kg)"
                    className="text-xs h-8 rounded-xl bg-white dark:bg-slate-900"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold">Regulamento & Regras da Casa para Pets (Exibido no Checkout e no Portal)</Label>
                  <Textarea
                    rows={4}
                    value={config?.petPolicy?.rules || ""}
                    onChange={e => {
                      const current = config.petPolicy || { enabled: true, feeAmount: 40, feeType: "per_stay" }
                      setConfig({ ...config, petPolicy: { ...current, rules: e.target.value } })
                    }}
                    placeholder="Descreva o regulamento: proibição expressa de animais não autorizados, porte permitido, uso obrigatório de coleira..."
                    className="text-xs leading-relaxed rounded-xl font-mono"
                  />
                </div>
              </CardContent>
            </Card>

            {/* Configuração de Camas (1 Cama Queen vs 2 Camas de Solteiro) */}
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg font-black flex items-center gap-2">
                      <Layers className="w-5 h-5 text-sky-600" />
                      Configuração de Camas (1 Queen vs 2 Camas de Solteiro)
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Configure os valores de acréscimo para 2 camas solteiro, horário limite de pedido no dia e quais flats suportam esse layout.
                    </CardDescription>
                  </div>
                  <Badge className={config?.bedConfig?.allowTwinBeds !== false ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold" : "bg-slate-100 text-slate-500 font-bold"}>
                    {config?.bedConfig?.allowTwinBeds !== false ? "✓ 2 Camas Solteiro Ativo" : "✕ Apenas Cama Queen"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Permitir Escolha de 2 Camas Solteiro?</Label>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={config?.bedConfig?.allowTwinBeds !== false ? "default" : "outline"}
                        onClick={() => {
                          const current = config.bedConfig || { allowTwinBeds: true, twinFeeAmount: 30, twinFeeType: "per_stay", twinAllowedFlats: [113, 114, 115, 202, 905], twinSameDayCutoffTime: "12:00" }
                          setConfig({ ...config, bedConfig: { ...current, allowTwinBeds: true } })
                        }}
                        className="flex-1 text-xs font-bold rounded-xl h-8"
                      >
                        Sim
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={config?.bedConfig?.allowTwinBeds === false ? "default" : "outline"}
                        onClick={() => {
                          const current = config.bedConfig || { allowTwinBeds: false, twinFeeAmount: 30, twinFeeType: "per_stay", twinAllowedFlats: [113, 114, 115, 202, 905], twinSameDayCutoffTime: "12:00" }
                          setConfig({ ...config, bedConfig: { ...current, allowTwinBeds: false } })
                        }}
                        className="flex-1 text-xs font-bold rounded-xl h-8"
                      >
                        Não (Apenas Queen)
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Acréscimo para 2 Camas Solteiro (R$)</Label>
                    <Input
                      type="number"
                      value={config?.bedConfig?.twinFeeAmount ?? 30}
                      onChange={e => {
                        const current = config.bedConfig || { allowTwinBeds: true, twinFeeType: "per_stay", twinAllowedFlats: [113, 114, 115, 202, 905], twinSameDayCutoffTime: "12:00" }
                        setConfig({ ...config, bedConfig: { ...current, twinFeeAmount: Number(e.target.value) } })
                      }}
                      placeholder="30"
                      className="text-xs h-8 rounded-xl"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Tipo da Cobrança do Acréscimo</Label>
                    <select
                      value={config?.bedConfig?.twinFeeType || "per_stay"}
                      onChange={e => {
                        const current = config.bedConfig || { allowTwinBeds: true, twinFeeAmount: 30, twinAllowedFlats: [113, 114, 115, 202, 905], twinSameDayCutoffTime: "12:00" }
                        setConfig({ ...config, bedConfig: { ...current, twinFeeType: e.target.value } })
                      }}
                      className="w-full h-8 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
                    >
                      <option value="per_stay">Taxa Única por Estadia (Recomendado)</option>
                      <option value="per_night">Taxa por Diária</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Horário Limite no Dia do Check-in</Label>
                    <Input
                      type="time"
                      value={config?.bedConfig?.twinSameDayCutoffTime || "12:00"}
                      onChange={e => {
                        const current = config.bedConfig || { allowTwinBeds: true, twinFeeAmount: 30, twinFeeType: "per_stay", twinAllowedFlats: [113, 114, 115, 202, 905] }
                        setConfig({ ...config, bedConfig: { ...current, twinSameDayCutoffTime: e.target.value } })
                      }}
                      className="text-xs h-8 rounded-xl font-mono"
                    />
                    <p className="text-[10px] text-slate-500">
                      Após este horário, reservas para o mesmo dia não poderão solicitar 2 camas separadas.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Flats que Permitem 2 Camas de Solteiro (Separados por vírgula)</Label>
                    <Input
                      value={Array.isArray(config?.bedConfig?.twinAllowedFlats) ? config.bedConfig.twinAllowedFlats.join(", ") : "113, 114, 115, 202, 905"}
                      onChange={e => {
                        const flatsArray = e.target.value.split(",").map(s => s.trim()).filter(Boolean)
                        const current = config.bedConfig || { allowTwinBeds: true, twinFeeAmount: 30, twinFeeType: "per_stay", twinSameDayCutoffTime: "12:00" }
                        setConfig({ ...config, bedConfig: { ...current, twinAllowedFlats: flatsArray } })
                      }}
                      placeholder="Ex: 113, 114, 115, 202, 905"
                      className="text-xs h-8 rounded-xl font-mono"
                    />
                    <p className="text-[10px] text-slate-500">
                      O motor só alocará hóspedes com 2 camas de solteiro nestes apartamentos.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Lotação Máxima & 3º Hóspede (Sincronizado com Central de Tarifas) */}
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-lg font-black flex items-center gap-2">
                      <Layers className="w-5 h-5 text-sky-600" />
                      Lotação Máxima por Flat (2 Hóspedes Padrão vs 3º Hóspede)
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Por padrão o site permite selecionar até 2 hóspedes por flat. Ative abaixo quando desejar liberar o 3º hóspede com adicional de colchonete.
                    </CardDescription>
                  </div>
                  <Badge className={config?.extraBedConfig?.enabled ? "bg-emerald-100 text-emerald-800 font-bold" : "bg-slate-100 text-slate-600 font-bold"}>
                    {config?.extraBedConfig?.enabled ? "Até 3 Hóspedes Ativo" : "Padrão: Máx. 2 Hóspedes"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Permitir 3º Hóspede no Site?</Label>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={!config?.extraBedConfig?.enabled ? "default" : "outline"}
                        onClick={() => {
                          const current = config.extraBedConfig || { feeAmount: 60, feeType: "per_stay", cutoffHour: 12 }
                          setConfig({ ...config, extraBedConfig: { ...current, enabled: false, maxGuests: 2 } })
                        }}
                        className="flex-1 text-xs font-bold rounded-xl h-8"
                      >
                        Até 2 (Padrão)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={Boolean(config?.extraBedConfig?.enabled) ? "default" : "outline"}
                        onClick={() => {
                          const current = config.extraBedConfig || { feeAmount: 60, feeType: "per_stay", cutoffHour: 12 }
                          setConfig({ ...config, extraBedConfig: { ...current, enabled: true, maxGuests: 3 } })
                        }}
                        className="flex-1 text-xs font-bold rounded-xl h-8"
                      >
                        Liberar 3º Hósp.
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Adicional Colchonete 3º Hósp. (R$)</Label>
                    <Input
                      type="number"
                      value={config?.extraBedConfig?.feeAmount ?? 60}
                      onChange={e => {
                        const current = config.extraBedConfig || { enabled: false, feeType: "per_stay", cutoffHour: 12 }
                        setConfig({ ...config, extraBedConfig: { ...current, feeAmount: Number(e.target.value) } })
                      }}
                      className="text-xs h-8 rounded-xl"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Tipo da Cobrança</Label>
                    <select
                      value={config?.extraBedConfig?.feeType || "per_stay"}
                      onChange={e => {
                        const current = config.extraBedConfig || { enabled: false, feeAmount: 60, cutoffHour: 12 }
                        setConfig({ ...config, extraBedConfig: { ...current, feeType: e.target.value } })
                      }}
                      className="w-full h-8 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
                    >
                      <option value="per_stay">Taxa Única por Estadia</option>
                      <option value="per_night">Taxa por Diária</option>
                    </select>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Política Oficial de Cancelamento (24h antes das 14:00 do check-in) */}
            <Card className="rounded-2xl border-slate-200 dark:border-slate-800 shadow-xs">
              <CardHeader>
                <CardTitle className="text-lg font-black flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-sky-600" />
                  Política Oficial de Cancelamento (Unificada)
                </CardTitle>
                <CardDescription className="text-xs">
                  Regra oficial aplicada igualmente no site, funil de pagamento, portal Minha Reserva, contrato digital e IA do WhatsApp.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-4 rounded-2xl bg-sky-50/60 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                      <Badge className="bg-emerald-100 text-emerald-800 text-[10px] font-bold">Até 24h antes das 14:00 do Check-in</Badge>
                      <h5 className="font-bold text-slate-900 dark:text-slate-100">✓ Cancelamento Gratuito (100% de Reembolso)</h5>
                      <p className="text-[11px] text-slate-500">
                        Cancelamentos solicitados até 24 horas antes das 14:00 do dia do check-in recebem reembolso integral de 100%.
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                      <Badge className="bg-rose-100 text-rose-800 text-[10px] font-bold">Menos de 24h para o Check-in ou No-Show</Badge>
                      <h5 className="font-bold text-slate-900 dark:text-slate-100">🔒 Cobrança de 100% (Sem Reembolso)</h5>
                      <p className="text-[11px] text-slate-500">
                        Faltando menos de 24 horas para as 14:00 do dia do check-in (ou em caso de não comparecimento), é cobrado 100% da reserva.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 pt-2">
                    <Label className="text-xs font-bold">Texto Resumo da Política (Exibido nas Regras)</Label>
                    <Input
                      value={config?.cancellationPolicy?.rules || "Cancelamento gratuito com 100% de reembolso até 24 horas antes das 14:00 do dia do check-in. Faltando menos de 24h para o check-in, é cobrado 100% (sem reembolso)."}
                      onChange={e => {
                        const current = config.cancellationPolicy || { type: "free_24h_before_checkin", freeCancellationHours: 24, checkinHour: 14, noShowPenaltyPercent: 100 }
                        setConfig({ ...config, cancellationPolicy: { ...current, type: "free_24h_before_checkin", rules: e.target.value } })
                      }}
                      className="text-xs bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Barra Flutuante de Salvamento Fixo no Rodapé */}
        <div className="fixed bottom-4 right-4 sm:right-8 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open(activeTab === "seo" ? activeSeoSpec.path : "/", "_blank")}
            className="text-xs font-bold gap-1.5 h-9 rounded-xl"
          >
            <Eye className="w-3.5 h-3.5 text-sky-600" />
            <span>{activeTab === "seo" ? `Ver ${activeSeoSpec.path}` : "Ver Site Oficial"}</span>
          </Button>

          <Button
            size="sm"
            onClick={handleSave}
            disabled={saving}
            className="bg-sky-600 hover:bg-sky-700 text-white font-black text-xs gap-1.5 h-9 px-5 rounded-xl shadow-md"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? "Gravando..." : "Salvar Alterações"}</span>
          </Button>
        </div>
      </div>
    </Shell>
  )
}
