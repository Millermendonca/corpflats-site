import { useState, useEffect } from "react"
import { useLocation } from "wouter"
import { 
  useGetSettings, 
  useUpdateSettings, 
  useSyncReservations,
  useGetMe,
  getGetSettingsQueryKey
} from "@workspace/api-client-react"
import { useQueryClient, useQuery } from "@tanstack/react-query"
import { Shell } from "@/components/layout"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { 
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription 
} from "@/components/ui/dialog"
import { 
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue 
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { 
  RefreshCw, Check, Users, Key, ShieldCheck, UserPlus, AlertCircle, Cloud, 
  HardDrive, Zap, Sparkles, Database, Lock, Trash2, Edit2, Edit3, CreditCard,
  Smartphone, ChevronRight, Mail, Send, Phone, Building2, CheckCircle2, AlertTriangle, ExternalLink, RotateCcw
} from "lucide-react"
import { cn } from "@/lib/utils"

import { AccessDenied } from "@/components/access-denied"

export default function SystemSettings() {
  const [, setLocation] = useLocation()
  const { data: user, isLoading: loadingUser } = useGetMe()
  const queryClient = useQueryClient()
  const { data: settings } = useGetSettings()

  const [saved, setSaved] = useState(false)
  const [newShareUrl, setNewShareUrl] = useState("")

  // SERPRO FNRH Provider & Health Status
  const [togglingProvider, setTogglingProvider] = useState(false)
  const { data: serproStatus, isLoading: loadingSerpro, isFetching: fetchingSerpro, refetch: refetchSerpro } = useQuery({
    queryKey: ["/api/fnrh-serpro/status"],
    queryFn: async () => {
      const res = await fetch("/api/fnrh-serpro/status")
      if (!res.ok) {
        try {
          return await res.json()
        } catch {
          return { ok: false, status: "internal_error", error: "Falha de comunicação" }
        }
      }
      return res.json()
    },
    refetchInterval: 30000,
    staleTime: 10000
  })

  const currentCheckinProvider = (settings as any)?.checkinProvider || "proprio"
  const isGovActive = currentCheckinProvider === "gov_fnrh"

  const handleToggleCheckinProvider = async (nextIsGov: boolean) => {
    const nextProvider = nextIsGov ? "gov_fnrh" : "proprio"
    setTogglingProvider(true)
    try {
      await updateSettings.mutateAsync({
        data: {
          checkinProvider: nextProvider,
          validateConnection: true
        } as any
      })
      queryClient.invalidateQueries({ queryKey: getGetSettingsQueryKey() })
      queryClient.invalidateQueries({ queryKey: ["/api/pms/reservations"] })
      queryClient.invalidateQueries({ queryKey: ["/api/fnrh-serpro/status"] })
    } catch (err: any) {
      console.error("Erro ao alterar provedor de check-in:", err)
      alert(`Erro ao alterar provedor: ${err.message || 'Erro desconhecido'}`)
    } finally {
      setTogglingProvider(false)
    }
  }

  const updateSettings = useUpdateSettings({
    mutation: {
      onSuccess: () => {
        setSaved(true)
        setNewShareUrl("")
        setTimeout(() => setSaved(false), 2000)
        queryClient.invalidateQueries({ queryKey: getGetSettingsQueryKey() })
      }
    }
  })

  const sync = useSyncReservations({
    mutation: {
      onSuccess: (data) => {
        alert(`Sincronização concluída! ${data.message || ''}`)
        queryClient.invalidateQueries({ queryKey: getGetSettingsQueryKey() })
      },
      onError: (err: any) => {
        alert(`Erro ao sincronizar: ${err.message || 'Erro desconhecido'}`)
      }
    }
  })

  // Users Management states
  const [usersList, setUsersList] = useState<any[]>([])
  const [loadingUsers, setLoadingUsers] = useState(true)
  const [newUserModalOpen, setNewUserModalOpen] = useState(false)
  const [newUsername, setNewUsername] = useState("")
  const [newName, setNewName] = useState("")
  const [newWhatsapp, setNewWhatsapp] = useState("")
  const [newPixKey, setNewPixKey] = useState("")
  const [newUserPassword, setNewUserPassword] = useState("")
  const [newUserRole, setNewUserRole] = useState("camareira")
  const [userError, setUserError] = useState("")

  const [editUserModalOpen, setEditUserModalOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<any | null>(null)
  const [editName, setEditName] = useState("")
  const [editWhatsapp, setEditWhatsapp] = useState("")
  const [editPixKey, setEditPixKey] = useState("")
  const [editRole, setEditRole] = useState("camareira")

  const [resetPwModalOpen, setResetPwModalOpen] = useState(false)
  const [targetUser, setTargetUser] = useState<any | null>(null)
  const [adminNewPassword, setAdminNewPassword] = useState("")
  const [resetPwError, setResetPwError] = useState("")
  const [resetPwSuccess, setResetPwSuccess] = useState("")
  const [savingUser, setSavingUser] = useState(false)

  // Storage & Cloudflare R2 states
  const [storageData, setStorageData] = useState<any | null>(null)
  const [storageModalOpen, setStorageModalOpen] = useState(false)
  const [r2AccountId, setR2AccountId] = useState("")
  const [r2AccessKeyId, setR2AccessKeyId] = useState("")
  const [r2SecretAccessKey, setR2SecretAccessKey] = useState("")
  const [r2BucketName, setR2BucketName] = useState("corpflats-docs")
  const [r2PublicUrl, setR2PublicUrl] = useState("")
  const [savingStorage, setSavingStorage] = useState(false)
  const [storageSuccess, setStorageSuccess] = useState("")

  // LGPD Cleanup states
  const [cleanupModalOpen, setCleanupModalOpen] = useState(false)
  const [retentionDays, setRetentionDays] = useState("60")
  const [cleaningDocs, setCleaningDocs] = useState(false)
  const [cleanupResult, setCleanupResult] = useState<string | null>(null)

  // Microsoft Graph API states
  const [msGraphConfig, setMsGraphConfig] = useState<any | null>(null)
  const [msGraphModalOpen, setMsGraphModalOpen] = useState(false)
  const [msTenantId, setMsTenantId] = useState("common")
  const [msClientId, setMsClientId] = useState("")
  const [msClientSecret, setMsClientSecret] = useState("")
  const [msFilePath, setMsFilePath] = useState("/Hotel/Documentos hóspedes/Planilha.xlsx")
  const [savingMsGraph, setSavingMsGraph] = useState(false)
  const [testingMsGraph, setTestingMsGraph] = useState(false)
  const [msGraphMessage, setMsGraphMessage] = useState<string | null>(null)

  // Banco Inter PIX states
  const [interConfig, setInterConfig] = useState<any | null>(null)
  const [testingInter, setTestingInter] = useState(false)
  const [interTestMsg, setInterTestMsg] = useState<string | null>(null)

  // Mercado Pago states
  const [mpConfig, setMpConfig] = useState<any | null>(null)
  const [mpAccessToken, setMpAccessToken] = useState("")
  const [mpPublicKey, setMpPublicKey] = useState("")
  const [mpWebhookSecret, setMpWebhookSecret] = useState("")
  const [mpClientId, setMpClientId] = useState("")
  const [mpClientSecret, setMpClientSecret] = useState("")
  const [mpSandbox, setMpSandbox] = useState(false)
  const [savingMp, setSavingMp] = useState(false)
  const [mpSuccessMsg, setMpSuccessMsg] = useState<string | null>(null)

  // Motor de Estornos Automáticos states
  const [autoRefundEnabled, setAutoRefundEnabled] = useState(true)
  const [autoRefundLimit, setAutoRefundLimit] = useState("2000")
  const [autoCancelNfseOnFullRefund, setAutoCancelNfseOnFullRefund] = useState(true)
  const [savingRefundCfg, setSavingRefundCfg] = useState(false)
  const [refundCfgMsg, setRefundCfgMsg] = useState<string | null>(null)

  // Zoho SMTP states
  const [smtpHost, setSmtpHost] = useState("smtp.zoho.com")
  const [smtpPort, setSmtpPort] = useState("465")
  const [smtpUser, setSmtpUser] = useState("")
  const [smtpPass, setSmtpPass] = useState("")
  const [smtpFromName, setSmtpFromName] = useState("CorpFlats")
  const [smtpFromEmail, setSmtpFromEmail] = useState("")
  const [smtpConfigured, setSmtpConfigured] = useState(false)
  const [smtpHasPass, setSmtpHasPass] = useState(false)
  const [smtpModalOpen, setSmtpModalOpen] = useState(false)
  const [savingSmtp, setSavingSmtp] = useState(false)
  const [testingSmtp, setTestingSmtp] = useState(false)
  const [smtpTestEmail, setSmtpTestEmail] = useState("")
  const [smtpStatusMsg, setSmtpStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)

  // Z-API WhatsApp states
  const [zapiStatus, setZapiStatus] = useState<any>(null)
  const [zapiConfig, setZapiConfig] = useState<any>(null)

  // Gemini AI states
  const [geminiModalOpen, setGeminiModalOpen] = useState(false)
  const [geminiApiKey, setGeminiApiKey] = useState("")
  const [geminiApiKeyMasked, setGeminiApiKeyMasked] = useState("")
  const [geminiModel, setGeminiModel] = useState("gemini-3.8-flash")
  const [geminiConfigured, setGeminiConfigured] = useState(false)
  const [savingGemini, setSavingGemini] = useState(false)
  const [testingGemini, setTestingGemini] = useState(false)
  const [geminiMsg, setGeminiMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)

  // SERPRO FNRH Digital states
  const [serproModalOpen, setSerproModalOpen] = useState(false)
  const [serproUser, setSerproUser] = useState("")
  const [serproPassword, setSerproPassword] = useState("")
  const [serproCpfSolicitante, setSerproCpfSolicitante] = useState("12585736792")
  const [serproEnv, setSerproEnv] = useState<"homologacao" | "producao">("homologacao")
  const [serproHasPassword, setSerproHasPassword] = useState(false)
  const [savingSerpro, setSavingSerpro] = useState(false)
  const [serproStatusMsg, setSerproStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const fetchUsers = async () => {
    try {
      const res = await fetch("/api/admin/users")
      if (res.ok) {
        const data = await res.json()
        setUsersList(data)
      }
    } finally {
      setLoadingUsers(false)
    }
  }

  const fetchZapiInfo = async () => {
    try {
      const [resConf, resStat] = await Promise.all([
        fetch("/api/whatsapp/config"),
        fetch("/api/whatsapp/status")
      ])
      if (resConf.ok) setZapiConfig(await resConf.json())
      if (resStat.ok) setZapiStatus(await resStat.json())
    } catch {}
  }

  const fetchStorageConfig = async () => {
    try {
      const res = await fetch("/api/storage/config")
      if (res.ok) {
        const data = await res.json()
        setStorageData(data)
        if (data.r2) {
          setR2AccountId(data.r2.accountId || "")
          setR2BucketName(data.r2.bucketName || "corpflats-docs")
          setR2PublicUrl(data.r2.publicUrl || "")
        }
      }
    } catch {}
  }

  const fetchMsGraphConfig = async () => {
    try {
      const res = await fetch("/api/integrations/microsoft-graph/config")
      if (res.ok) {
        const data = await res.json()
        setMsGraphConfig(data)
        if (data.tenantId) setMsTenantId(data.tenantId)
        if (data.filePath) setMsFilePath(data.filePath)
      }
    } catch {}
  }

  const fetchInterConfig = async () => {
    try {
      const res = await fetch("/api/integrations/inter/config")
      if (res.ok) {
        const data = await res.json()
        setInterConfig(data)
      }
    } catch {}
  }

  const fetchMpConfig = async () => {
    try {
      const res = await fetch("/api/integrations/mercadopago/config")
      if (res.ok) {
        const data = await res.json()
        setMpConfig(data)
        if (data.accessToken) setMpAccessToken(data.accessToken)
        if (data.publicKey) setMpPublicKey(data.publicKey)
        if (data.clientId) setMpClientId(data.clientId)
        if (data.sandbox !== undefined) setMpSandbox(data.sandbox)
      }
    } catch {}
  }

  const fetchEmailConfig = async () => {
    try {
      const res = await fetch("/api/settings/email")
      if (res.ok) {
        const data = await res.json()
        if (data.host) {
          setSmtpHost(data.host === "smtppro.zoho.com" ? "smtp.zoho.com" : data.host)
        }
        if (data.port) setSmtpPort(String(data.port))
        if (data.user) setSmtpUser(data.user)
        if (data.fromName) setSmtpFromName(data.fromName)
        if (data.fromEmail) setSmtpFromEmail(data.fromEmail)
        setSmtpConfigured(!!data.isConfigured)
        setSmtpHasPass(!!data.hasPass)
        if (data.fromEmail && !smtpTestEmail) setSmtpTestEmail(data.fromEmail)
      }
    } catch {}
  }

  const fetchGeminiConfig = async () => {
    try {
      const res = await fetch("/api/settings/gemini")
      if (res.ok) {
        const data = await res.json()
        setGeminiConfigured(!!data.configured)
        if (data.keyMasked) setGeminiApiKeyMasked(data.keyMasked)
        if (data.model) setGeminiModel(data.model)
      }
    } catch {}
  }

  useEffect(() => {
    fetchUsers()
    fetchStorageConfig()
    fetchMsGraphConfig()
    fetchInterConfig()
    fetchMpConfig()
    fetchZapiInfo()
    fetchEmailConfig()
    fetchGeminiConfig()
  }, [])

  useEffect(() => {
    if (settings?.serproConfig) {
      if (settings.serproConfig.user) setSerproUser(settings.serproConfig.user)
      if (settings.serproConfig.cpfSolicitante) setSerproCpfSolicitante(settings.serproConfig.cpfSolicitante)
      if (settings.serproConfig.env) setSerproEnv(settings.serproConfig.env as "homologacao" | "producao")
      if (settings.serproConfig.hasPassword) setSerproHasPassword(true)
    }
    const rCfg = (settings as any)?.refundConfig
    if (rCfg) {
      if (rCfg.autoRefundEnabled !== undefined) setAutoRefundEnabled(Boolean(rCfg.autoRefundEnabled))
      if (rCfg.autoRefundLimit !== undefined) setAutoRefundLimit(String(rCfg.autoRefundLimit))
      if (rCfg.autoCancelNfseOnFullRefund !== undefined) setAutoCancelNfseOnFullRefund(Boolean(rCfg.autoCancelNfseOnFullRefund))
    }
  }, [settings])

  const handleSaveRefundConfig = async () => {
    setSavingRefundCfg(true)
    setRefundCfgMsg(null)
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          refundConfig: {
            autoRefundEnabled,
            autoRefundLimit: Math.max(0, Number(String(autoRefundLimit).replace(",", ".")) || 0),
            autoCancelNfseOnFullRefund
          }
        })
      })
      if (res.ok) {
        setRefundCfgMsg("Regras do motor de estornos salvas com sucesso!")
        queryClient.invalidateQueries({ queryKey: getGetSettingsQueryKey() })
      } else {
        const d = await res.json().catch(() => ({}))
        setRefundCfgMsg(d.error || "Erro ao salvar regras de estorno.")
      }
    } catch {
      setRefundCfgMsg("Erro de conexão ao salvar.")
    } finally {
      setSavingRefundCfg(false)
    }
  }

  if (loadingUser) return null
  if (user?.role !== "dev") return <Shell><AccessDenied /></Shell>

  // Handlers de Ações Técnicas
  const handleSaveSerpro = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingSerpro(true)
    setSerproStatusMsg(null)
    try {
      const payload: any = {
        serproConfig: {
          user: serproUser.trim(),
          cpfSolicitante: serproCpfSolicitante.replace(/\D/g, ""),
          env: serproEnv
        }
      }
      if (serproPassword.trim()) {
        payload.serproConfig.password = serproPassword.trim()
      }
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })
      if (res.ok) {
        setSerproStatusMsg({ type: "success", text: "Credenciais SERPRO FNRH salvas com sucesso!" })
        queryClient.invalidateQueries({ queryKey: getGetSettingsQueryKey() })
        refetchSerpro()
        setTimeout(() => {
          setSerproModalOpen(false)
          setSerproPassword("")
          setSerproStatusMsg(null)
        }, 1500)
      } else {
        const d = await res.json().catch(() => ({}))
        setSerproStatusMsg({ type: "error", text: d.error || "Erro ao salvar credenciais SERPRO." })
      }
    } catch {
      setSerproStatusMsg({ type: "error", text: "Erro de conexão ao salvar." })
    } finally {
      setSavingSerpro(false)
    }
  }

  const handleSaveStorage = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingStorage(true)
    setStorageSuccess("")
    try {
      const res = await fetch("/api/storage/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "r2",
          r2: {
            accountId: r2AccountId,
            accessKeyId: r2AccessKeyId,
            secretAccessKey: r2SecretAccessKey,
            bucketName: r2BucketName,
            publicUrl: r2PublicUrl
          }
        })
      })
      if (res.ok) {
        setStorageSuccess("Configurações do Cloudflare R2 salvas com sucesso!")
        fetchStorageConfig()
        setTimeout(() => setStorageModalOpen(false), 1500)
      }
    } finally {
      setSavingStorage(false)
    }
  }

  const handleSaveMsGraph = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingMsGraph(true)
    try {
      const res = await fetch("/api/integrations/microsoft-graph/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: msTenantId,
          clientId: msClientId,
          clientSecret: msClientSecret,
          filePath: msFilePath
        })
      })
      if (res.ok) {
        alert("Configurações do Microsoft Graph salvas com sucesso!")
        setMsGraphModalOpen(false)
        fetchMsGraphConfig()
      }
    } finally {
      setSavingMsGraph(false)
    }
  }

  const handleTestMsGraph = async () => {
    setTestingMsGraph(true)
    setMsGraphMessage(null)
    try {
      const res = await fetch("/api/integrations/microsoft-graph/test", { method: "POST" })
      const data = await res.json()
      setMsGraphMessage(data.message || (data.success ? "Conexão estabelecida com sucesso!" : "Falha ao conectar."))
    } catch (e: any) {
      setMsGraphMessage("Erro ao testar conexão: " + e.message)
    } finally {
      setTestingMsGraph(false)
    }
  }

  const handleSaveMp = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingMp(true)
    try {
      const payload: Record<string, any> = {
        publicKey: mpPublicKey,
        clientId: mpClientId,
        clientSecret: mpClientSecret,
        sandbox: mpSandbox
      }
      if (mpAccessToken.trim()) payload.accessToken = mpAccessToken.trim()
      if (mpWebhookSecret.trim()) payload.webhookSecret = mpWebhookSecret.trim()
      const res = await fetch("/api/integrations/mercadopago/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })
      if (res.ok) {
        setMpAccessToken("")
        setMpWebhookSecret("")
        setMpSuccessMsg("Credenciais do Mercado Pago salvas com sucesso!")
        setTimeout(() => setMpSuccessMsg(null), 4000)
        fetchMpConfig()
      }
    } finally {
      setSavingMp(false)
    }
  }

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingSmtp(true)
    setSmtpStatusMsg(null)
    try {
      const res = await fetch("/api/settings/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: smtpHost.trim(),
          port: Number(smtpPort) || 465,
          user: smtpUser.trim(),
          pass: smtpPass || undefined,
          fromName: smtpFromName.trim(),
          fromEmail: smtpFromEmail.trim()
        })
      })
      if (res.ok) {
        setSmtpStatusMsg({ type: "success", text: "Configurações de SMTP salvas com sucesso!" })
        fetchEmailConfig()
        setTimeout(() => setSmtpModalOpen(false), 1500)
      } else {
        const d = await res.json()
        setSmtpStatusMsg({ type: "error", text: d.error || "Erro ao salvar configurações." })
      }
    } catch (err: any) {
      setSmtpStatusMsg({ type: "error", text: err.message })
    } finally {
      setSavingSmtp(false)
    }
  }

  const handleTestSmtp = async () => {
    if (!smtpTestEmail.trim()) {
      alert("Por favor, informe um e-mail de destino para o teste.")
      return
    }
    setTestingSmtp(true)
    setSmtpStatusMsg(null)
    try {
      const res = await fetch("/api/settings/email/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          testEmail: smtpTestEmail.trim(),
          toEmail: smtpTestEmail.trim(),
          host: smtpHost.trim(),
          port: Number(smtpPort) || 465,
          user: smtpUser.trim(),
          pass: smtpPass || undefined,
          fromName: smtpFromName.trim(),
          fromEmail: smtpFromEmail.trim()
        })
      })
      const d = await res.json()
      if (d.success) {
        setSmtpStatusMsg({ type: "success", text: d.message || "E-mail de teste enviado com sucesso!" })
        fetchEmailConfig()
      } else {
        setSmtpStatusMsg({ type: "error", text: d.error || "Falha no envio de teste." })
      }
    } catch (err: any) {
      setSmtpStatusMsg({ type: "error", text: err.message })
    } finally {
      setTestingSmtp(false)
    }
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    setUserError("")
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          username: newUsername, 
          name: newName || newUsername,
          password: newUserPassword, 
          role: newUserRole,
          whatsapp: newWhatsapp,
          pixKey: newPixKey
        })
      })
      const data = await res.json()
      if (res.ok) {
        setNewUserModalOpen(false)
        setNewUsername("")
        setNewName("")
        setNewWhatsapp("")
        setNewPixKey("")
        setNewUserPassword("")
        fetchUsers()
      } else {
        setUserError(data.error || "Erro ao criar usuário.")
      }
    } catch {
      setUserError("Erro na requisição.")
    }
  }

  const handleOpenEditUser = (u: any) => {
    setEditingUser(u)
    setEditName(u.name || u.username)
    setEditWhatsapp(u.whatsapp || u.phone || "")
    setEditPixKey(u.pixKey || "")
    setEditRole(u.role || "camareira")
    setEditUserModalOpen(true)
  }

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingUser) return
    try {
      setSavingUser(true)
      const res = await fetch(`/api/admin/users/${editingUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          role: editRole,
          whatsapp: editWhatsapp.trim(),
          phone: editWhatsapp.trim(),
          pixKey: editPixKey.trim()
        })
      })
      if (res.ok) {
        setEditUserModalOpen(false)
        fetchUsers()
      } else {
        const d = await res.json()
        alert(d.error || "Erro ao atualizar usuário.")
      }
    } catch {
      alert("Erro ao conectar com o servidor.")
    } finally {
      setSavingUser(false)
    }
  }

  const handleDeleteUser = async (id: number) => {
    if (!confirm("Tem certeza que deseja excluir este usuário?")) return
    try {
      await fetch(`/api/admin/users/${id}`, { method: "DELETE" })
      fetchUsers()
    } catch {
      alert("Erro ao excluir usuário.")
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!targetUser || !adminNewPassword) return
    setResetPwError("")
    setResetPwSuccess("")
    setSavingUser(true)

    try {
      const res = await fetch(`/api/admin/users/${targetUser.id}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: adminNewPassword })
      })
      if (res.ok) {
        setResetPwSuccess(`Senha de ${targetUser.name || targetUser.username} alterada com sucesso!`)
        setTimeout(() => {
          setResetPwModalOpen(false)
          setAdminNewPassword("")
          setTargetUser(null)
        }, 1500)
      } else {
        const d = await res.json()
        setResetPwError(d.error || "Erro ao redefinir senha.")
      }
    } finally {
      setSavingUser(false)
    }
  }

  return (
    <Shell>
      <div className="w-full min-w-0 px-3 py-4 sm:p-6 space-y-5 sm:space-y-6 pb-20 max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-card border border-border p-4 sm:p-5 rounded-3xl shadow-sm min-w-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Database className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-black text-foreground leading-tight">Integrações Técnicas & Nuvem</h1>
              <p className="text-xs text-muted-foreground">APIs de sincronização, nuvem de fotos, gateways de pagamento e usuários</p>
            </div>
          </div>
        </div>

        {/* ── HERO CARD: PROVEDOR GLOBAL DE CHECK-IN & FNRH DIGITAL ── */}
        <Card className="rounded-3xl border-2 border-emerald-500/20 bg-gradient-to-br from-card via-card to-emerald-500/5 shadow-md overflow-hidden">
          <CardHeader className="p-6 border-b border-border/60 pb-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <CardTitle className="text-base sm:text-lg font-black text-foreground">
                    Provedor Global de Check-in & FNRH Digital
                  </CardTitle>
                  <span className="text-xs text-muted-foreground font-semibold">
                    (Ministério do Turismo / SERPRO v2.4.2)
                  </span>
                </div>
                <CardDescription className="text-xs text-muted-foreground max-w-3xl leading-relaxed">
                  Defina o fluxo oficial de recepção dos hóspedes. A alternância atualiza dinamicamente as mensagens de WhatsApp, e-mails e botões do sistema sem necessidade de reinicialização.
                </CardDescription>
              </div>

              {/* Status Badges Header */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Active Mode Badge */}
                {isGovActive ? (
                  <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-1.5 px-3.5 gap-1.5 shadow-xs">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>✓ Check-in Gov.br (FNRH) Ativo</span>
                  </Badge>
                ) : (
                  <Badge className="bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs py-1.5 px-3.5 gap-1.5 shadow-xs">
                    <Building2 className="w-3.5 h-3.5" />
                    <span>✓ Check-in Próprio (CorpFlats) Ativo</span>
                  </Badge>
                )}

                {/* Connection Health Badge */}
                {loadingSerpro ? (
                  <Badge variant="outline" className="text-xs py-1.5 px-3 gap-1.5 bg-muted/50 text-muted-foreground border-border">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>Consultando SERPRO...</span>
                  </Badge>
                ) : serproStatus?.ok ? (
                  <Badge variant="outline" className="text-xs py-1.5 px-3 gap-1.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Operacional ({serproStatus.latencyMs || 0}ms • {serproStatus.env || "homologacao"})</span>
                  </Badge>
                ) : (serproStatus?.status === "unreachable" || serproStatus?.error?.includes("ETIMEDOUT") || serproStatus?.error?.includes("timeout")) ? (
                  <Badge variant="outline" className="text-xs py-1.5 px-3 gap-1.5 bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/40 font-bold animate-pulse">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                    <span>Em Contingência (Fallback Automático Ativo)</span>
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-xs py-1.5 px-3 gap-1.5 bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/40 font-bold">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                    <span>Instável ({serproStatus?.message || serproStatus?.error || "Atenção"})</span>
                  </Badge>
                )}

                {/* Refresh Health Button */}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => refetchSerpro()}
                  disabled={fetchingSerpro}
                  className="h-8 w-8 p-0 rounded-xl hover:bg-muted"
                  title="Testar Conexão SERPRO"
                >
                  <RefreshCw className={cn("w-3.5 h-3.5 text-muted-foreground", fetchingSerpro && "animate-spin text-primary")} />
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 space-y-6">
            {/* Toggle Switch Bar */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4 p-3.5 sm:p-4 rounded-2xl bg-muted/40 border border-border/60">
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                <span 
                  className={cn("text-xs sm:text-sm font-bold transition-colors cursor-pointer select-none", !isGovActive ? "text-sky-600 dark:text-sky-400" : "text-muted-foreground hover:text-foreground")}
                  onClick={() => !togglingProvider && handleToggleCheckinProvider(false)}
                >
                  Check-in Próprio (CorpFlats)
                </span>
                <Switch
                  checked={isGovActive}
                  disabled={togglingProvider || updateSettings.isPending}
                  onCheckedChange={handleToggleCheckinProvider}
                  className="data-[state=checked]:bg-emerald-600"
                  aria-label="Alternar Provedor de Check-in"
                />
                <span 
                  className={cn("text-xs sm:text-sm font-bold transition-colors cursor-pointer select-none", isGovActive ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground hover:text-foreground")}
                  onClick={() => !togglingProvider && handleToggleCheckinProvider(true)}
                >
                  Check-in Gov.br (FNRH Digital - Ministério do Turismo)
                </span>
              </div>

              {togglingProvider && (
                <div className="flex items-center gap-2 text-xs font-semibold text-primary animate-pulse">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Salvando alteração em tempo real...</span>
                </div>
              )}
            </div>

            {/* Two Selectable Provider Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Opção 1: Check-in Próprio */}
              <div
                className={cn(
                  "relative p-5 rounded-2xl border-2 transition-all flex flex-col justify-between space-y-3",
                  !isGovActive
                    ? "border-sky-500 bg-sky-50/40 dark:bg-sky-950/20 shadow-xs"
                    : "border-border/70 bg-card/60 opacity-85"
                )}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className={cn("w-8 h-8 rounded-xl flex items-center justify-center font-bold", !isGovActive ? "bg-sky-600 text-white" : "bg-muted text-muted-foreground")}>
                        <Building2 className="w-4 h-4" />
                      </div>
                      <h4 className="text-sm font-black text-foreground">Check-in Próprio (CorpFlats)</h4>
                    </div>
                    {!isGovActive ? (
                      <Badge className="bg-sky-600 text-white font-bold text-[10px]">Ativo no Sistema</Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">Inativo</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Experiência personalizada e integrada: formulário com fotos de RG/CNH dos hóspedes, assinatura touch na tela, validação de integridade SHA-256 e gravação de dossiê em PDF no Cloudflare R2.
                  </p>
                </div>

                <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-300 pt-2 border-t border-sky-200/40 dark:border-sky-800/40 flex flex-wrap items-center justify-between gap-2">
                  <span>Fluxo completo: /pre-checkin/:codigo</span>
                  {!isGovActive ? (
                    <span className="font-bold">✓ Selecionado</span>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={togglingProvider}
                      onClick={() => handleToggleCheckinProvider(false)}
                      className="h-7 text-[11px] font-bold rounded-xl border-sky-300 text-sky-700 hover:bg-sky-50"
                    >
                      Ativar Check-in Próprio
                    </Button>
                  )}
                </div>
              </div>

              {/* Opção 2: Check-in Gov.br FNRH */}
              <div
                className={cn(
                  "relative p-5 rounded-2xl border-2 transition-all flex flex-col justify-between space-y-3",
                  isGovActive
                    ? "border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20 shadow-xs"
                    : "border-border/70 bg-card/60 opacity-85"
                )}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className={cn("w-8 h-8 rounded-xl flex items-center justify-center font-bold", isGovActive ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground")}>
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <h4 className="text-sm font-black text-foreground">Check-in Gov.br (FNRH Digital Oficial)</h4>
                    </div>
                    {isGovActive ? (
                      <Badge className="bg-emerald-600 text-white font-bold text-[10px]">Ativo no Sistema</Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">Inativo</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Fluxo híbrido (Triagem Rápida Soho/Garagem + FNRH Digital SERPRO v2.4.2): coleta dados operacionais da portaria e garagem (placa/modelo/cor e foto do documento) e redireciona para assinatura oficial Gov.br, com contingência automática.
                  </p>
                </div>

                <div className="pt-2 border-t border-emerald-200/40 dark:border-emerald-800/40 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                    <span>Triagem Soho + fnrh.turismo.gov.br</span>
                    {isGovActive && <span className="font-bold">✓ Selecionado</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    {!isGovActive && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={togglingProvider}
                        onClick={() => handleToggleCheckinProvider(true)}
                        className="h-7 text-[11px] font-bold rounded-xl border-emerald-400 text-emerald-700 hover:bg-emerald-50"
                      >
                        Ativar Gov.br
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSerproStatusMsg(null);
                        setSerproModalOpen(true);
                      }}
                      className="h-7 text-[11px] font-bold gap-1.5 rounded-xl border-emerald-300 dark:border-emerald-700 bg-white/90 dark:bg-emerald-950/70 hover:bg-emerald-50 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 shadow-xs"
                    >
                      <Key className="w-3 h-3 text-emerald-600" />
                      <span>Configurar Credenciais FNRH</span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── SEÇÃO 1: NUVEM E SINCRONIZAÇÃO ── */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-4 gap-5">
          {/* Cloudflare R2 */}
          <Card className="rounded-3xl border border-border shadow-sm flex flex-col justify-between">
            <div>
              <CardHeader className="p-5 border-b border-border pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
                    <Cloud className="w-4 h-4 text-orange-500" />
                    <span>Armazenamento Cloudflare R2</span>
                  </CardTitle>
                  <Badge variant={storageData?.r2?.accountId ? "default" : "outline"} className="text-[10px]">
                    {storageData?.r2?.accountId ? "✓ Configurado" : "Pendente"}
                  </Badge>
                </div>
                <CardDescription className="text-xs">Armazenamento em nuvem para fotos de vistorias, avarias e documentos</CardDescription>
              </CardHeader>

              <CardContent className="p-5 space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Provedor Ativo:</span>
                  <span className="font-bold text-foreground font-mono">{storageData?.provider || "Local / R2"}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Bucket Name:</span>
                  <span className="font-mono">{storageData?.r2?.bucketName || "corpflats-docs"}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-muted-foreground">Account ID:</span>
                  <span className="font-mono">{storageData?.r2?.accountId ? `${storageData.r2.accountId.substring(0, 8)}...` : "Não definido"}</span>
                </div>
              </CardContent>
            </div>

            <div className="p-4 border-t border-border bg-muted/20 rounded-b-3xl">
              <Button 
                onClick={() => setStorageModalOpen(true)}
                className="w-full text-xs font-bold rounded-xl h-9.5 bg-primary text-primary-foreground gap-1.5"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Configurar Cloudflare R2</span>
              </Button>
            </div>
          </Card>

          {/* Microsoft Graph API */}
          <Card className="rounded-3xl border border-border shadow-sm flex flex-col justify-between">
            <div>
              <CardHeader className="p-5 border-b border-border pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
                    <Database className="w-4 h-4 text-blue-500" />
                    <span>Sincronização Microsoft Graph API</span>
                  </CardTitle>
                  <Badge variant={msGraphConfig?.clientId ? "default" : "outline"} className="text-[10px]">
                    {msGraphConfig?.clientId ? "✓ Integrado" : "Pendente"}
                  </Badge>
                </div>
                <CardDescription className="text-xs">Conexão direta com a planilha Excel oficial no OneDrive</CardDescription>
              </CardHeader>

              <CardContent className="p-5 space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Caminho da Planilha:</span>
                  <span className="font-mono text-[11px] truncate max-w-[200px]">{msGraphConfig?.filePath || "/Hotel/Planilha.xlsx"}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Client ID:</span>
                  <span className="font-mono">{msGraphConfig?.clientId ? `${msGraphConfig.clientId.substring(0, 8)}...` : "Não configurado"}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-muted-foreground">Status do Token:</span>
                  <span className="font-bold text-emerald-600">Ativo</span>
                </div>
              </CardContent>
            </div>

            <div className="p-4 border-t border-border bg-muted/20 rounded-b-3xl flex gap-2">
              <Button 
                onClick={handleTestMsGraph}
                disabled={testingMsGraph}
                variant="outline"
                className="flex-1 text-xs font-bold rounded-xl h-9.5 gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testingMsGraph ? 'animate-spin' : ''}`} />
                <span>Testar Conexão</span>
              </Button>
              <Button 
                onClick={() => setMsGraphModalOpen(true)}
                className="flex-1 text-xs font-bold rounded-xl h-9.5 bg-primary text-primary-foreground gap-1.5"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Configurar API</span>
              </Button>
            </div>
          </Card>

          {/* Conexão Z-API (WhatsApp) */}
          <Card className="rounded-3xl border border-border shadow-sm flex flex-col justify-between">
            <div>
              <CardHeader className="p-5 border-b border-border pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-emerald-600" />
                    <span>Conexão Z-API (WhatsApp)</span>
                  </CardTitle>
                  <Badge variant={zapiStatus?.connected ? "default" : "outline"} className={`text-[10px] ${zapiStatus?.connected ? "bg-emerald-600 text-white" : ""}`}>
                    {zapiStatus?.connected ? "✓ Conectado" : zapiConfig?.instanceId ? "QR Pendente" : "Pendente"}
                  </Badge>
                </div>
                <CardDescription className="text-xs">Instância Z-API, status do WhatsApp, QR Code e credenciais</CardDescription>
              </CardHeader>

              <CardContent className="p-5 space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Motor de Envio:</span>
                  <span className={`font-bold ${zapiConfig?.enabled ? "text-emerald-600" : "text-amber-600"}`}>
                    {zapiConfig?.enabled ? "Habilitado" : "Desabilitado"}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Aparelho Registrado:</span>
                  <span className="font-mono text-foreground font-semibold truncate max-w-[170px]">
                    {zapiStatus?.phone ? `+${zapiStatus.phone}` : "Aguardando conexão"}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-muted-foreground">Tipo de Conta:</span>
                  <span className="font-bold text-foreground">
                    {zapiStatus?.isBusiness ? "WhatsApp Business" : zapiStatus?.connected ? "Pessoal (Links)" : "—"}
                  </span>
                </div>
              </CardContent>
            </div>

            <div className="p-4 border-t border-border bg-muted/20 rounded-b-3xl">
              <Button 
                onClick={() => setLocation("/zapi-conexao")}
                className="w-full text-xs font-bold rounded-xl h-9.5 bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 shadow-xs"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Gerenciar Conexão Z-API</span>
                <ChevronRight className="w-3.5 h-3.5 ml-auto" />
              </Button>
            </div>
          </Card>

          {/* Serviço de E-mail (Zoho SMTP Transacional) */}
          <Card className="rounded-3xl border border-border shadow-sm flex flex-col justify-between">
            <div>
              <CardHeader className="p-5 border-b border-border pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
                    <Mail className="w-4 h-4 text-purple-500" />
                    <span>Serviço E-mail (Zoho SMTP)</span>
                  </CardTitle>
                  <Badge variant={smtpConfigured ? "default" : "outline"} className={`text-[10px] ${smtpConfigured ? "bg-purple-600 text-white" : ""}`}>
                    {smtpConfigured ? "✓ Ativo" : "Pendente"}
                  </Badge>
                </div>
                <CardDescription className="text-xs">Envio transacional para portaria e histórico de reservas</CardDescription>
              </CardHeader>

              <CardContent className="p-5 space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Servidor:</span>
                  <span className="font-mono text-[11px] truncate max-w-[170px]">{smtpHost}:{smtpPort}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/40">
                  <span className="text-muted-foreground">Remetente:</span>
                  <span className="font-mono text-[11px] truncate max-w-[170px]">{smtpFromEmail || "Não definido"}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-muted-foreground">Credenciais:</span>
                  <span className={`font-bold ${smtpHasPass ? "text-emerald-600" : "text-amber-600"}`}>
                    {smtpHasPass ? "Configuradas" : "Pendente"}
                  </span>
                </div>
              </CardContent>
            </div>

            <div className="p-4 border-t border-border bg-muted/20 rounded-b-3xl">
              <Button 
                onClick={() => setSmtpModalOpen(true)}
                className="w-full text-xs font-bold rounded-xl h-9.5 bg-primary text-primary-foreground gap-1.5"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Configurar SMTP & Teste</span>
              </Button>
            </div>
          </Card>
        </div>

        {/* ── SEÇÃO 1B: IA & ANÁLISE DE SENTIMENTO ── */}
        <Card className="rounded-3xl border border-purple-500/30 bg-purple-500/5 shadow-sm">
          <CardHeader className="p-5 border-b border-purple-500/20 pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-500" />
                <span>Google Gemini AI — Análise de Sentimento</span>
              </CardTitle>
              <Badge
                variant={geminiConfigured ? "default" : "outline"}
                className={`text-[10px] ${geminiConfigured ? "bg-purple-600 text-white border-purple-600" : "border-purple-400 text-purple-400"}`}
              >
                {geminiConfigured ? "✓ Configurado" : "Pendente"}
              </Badge>
            </div>
            <CardDescription className="text-xs mt-1">
              Chave de API usada para análise de sentimento de hóspedes, tom de voz no WhatsApp, geração de diagnósticos automáticos e filtro NPS pré-Google Review.
            </CardDescription>
          </CardHeader>

          <CardContent className="p-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-center">
              <div className="md:col-span-2 space-y-2 text-xs">
                <div className="flex justify-between py-1.5 border-b border-border/40">
                  <span className="text-muted-foreground">Chave de API:</span>
                  <span className="font-mono font-bold text-foreground">
                    {geminiConfigured ? (geminiApiKeyMasked || "••••••••••••••••••••••••••••••••") : "Não configurada"}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-border/40">
                  <span className="text-muted-foreground">Modelo utilizado:</span>
                  <span className="font-mono font-bold text-foreground">{geminiModel || "gemini-3.8-flash (auto)"}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-border/40">
                  <span className="text-muted-foreground">Modo atual:</span>
                  <span className={`font-bold ${geminiConfigured ? "text-purple-500" : "text-amber-500"}`}>
                    {geminiConfigured ? "IA Real (Gemini)" : "Heurístico Local"}
                  </span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-muted-foreground">Funcionalidades:</span>
                  <span className="font-bold text-foreground text-right max-w-[240px] leading-tight">
                    Sentimento WPP · Feedbacks · NPS · Manutenção IA
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <Button
                  onClick={() => { setGeminiMsg(null); setGeminiApiKey(""); setGeminiModalOpen(true) }}
                  className="w-full text-xs font-bold rounded-xl h-9 bg-purple-600 hover:bg-purple-700 text-white gap-1.5"
                >
                  <Key className="w-3.5 h-3.5" />
                  {geminiConfigured ? "Atualizar Chave" : "Configurar Chave"}
                </Button>
                <Button
                  onClick={async () => {
                    setTestingGemini(true)
                    setGeminiMsg(null)
                    try {
                      const res = await fetch("/api/settings/gemini/test", { method: "POST" })
                      const d = await res.json()
                      if (res.ok) {
                        setGeminiMsg({ type: "success", text: d.message || "Gemini respondeu com sucesso!" })
                        if (d.model) setGeminiModel(d.model)
                      } else {
                        setGeminiMsg({ type: "error", text: d.error || "Falha no teste" })
                      }
                    } catch {
                      setGeminiMsg({ type: "error", text: "Erro de conexão ao testar" })
                    } finally {
                      setTestingGemini(false)
                    }
                  }}
                  disabled={!geminiConfigured || testingGemini}
                  variant="outline"
                  className="w-full text-xs font-bold rounded-xl h-9 gap-1.5 border-purple-500/40 text-purple-400 hover:text-purple-300"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingGemini ? "animate-spin" : ""}`} />
                  Testar Conexão
                </Button>
                {geminiMsg && (
                  <p className={`text-[11px] text-center font-bold mt-1 ${geminiMsg.type === "success" ? "text-emerald-500" : "text-rose-500"}`}>
                    {geminiMsg.type === "success" ? "✓ " : "✗ "}{geminiMsg.text}
                  </p>
                )}
                {!geminiConfigured && (
                  <p className="text-[10px] text-center text-muted-foreground leading-tight mt-1">
                    Sem a chave, o sistema usa análise heurística local (menos precisa)
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── SEÇÃO 2: GATEWAYS DE PAGAMENTO ── */}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Banco Inter PIX */}
          <Card className="rounded-3xl border border-border shadow-sm flex flex-col justify-between">
            <CardHeader className="p-5 border-b border-border pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-500" />
                  <span>Banco Inter PIX (API Webhook)</span>
                </CardTitle>
                <Badge className="bg-emerald-600 text-white text-[10px]">Ativo</Badge>
              </div>
              <CardDescription className="text-xs">Geração de QR Code PIX com conciliação bancária instantânea</CardDescription>
            </CardHeader>

            <CardContent className="p-5 space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-border/40">
                <span className="text-muted-foreground">Chave PIX:</span>
                <span className="font-mono font-bold">{interConfig?.pixKey || "47.964.813/0001-65"}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-border/40">
                <span className="text-muted-foreground">Certificado mTLS:</span>
                <span className="font-bold text-emerald-600">Instalado e Válido</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted-foreground">Webhook de Notificação:</span>
                <span className="font-bold text-foreground">Conectado</span>
              </div>
            </CardContent>

            <div className="p-4 border-t border-border bg-muted/20 rounded-b-3xl">
              <Button 
                onClick={async () => {
                  setTestingInter(true)
                  try {
                    const res = await fetch("/api/integrations/inter/test-pix", { method: "POST" })
                    const d = await res.json()
                    alert(d.message || "Teste concluído com sucesso!")
                  } finally {
                    setTestingInter(false)
                  }
                }}
                disabled={testingInter}
                variant="outline"
                className="w-full text-xs font-bold rounded-xl h-9.5 gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testingInter ? 'animate-spin' : ''}`} />
                <span>Testar Comunicação Banco Inter</span>
              </Button>
            </div>
          </Card>

          {/* Mercado Pago */}
          <Card className="rounded-3xl border border-border shadow-sm flex flex-col justify-between">
            <CardHeader className="p-5 border-b border-border pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#0F3D4C] dark:text-[#E5C98B]" />
                  <span>Mercado Pago (Cartão & Links)</span>
                </CardTitle>
                <Badge
                  variant={mpConfig?.isConfigured || mpConfig?.hasToken || mpConfig?.accessToken ? "default" : "outline"}
                  className={mpConfig?.isConfigured || mpConfig?.hasToken || mpConfig?.accessToken ? "text-[10px] bg-emerald-600 text-white border-0" : "text-[10px]"}
                >
                  {mpConfig?.isConfigured || mpConfig?.hasToken || mpConfig?.accessToken ? "✓ Configurado" : "Pendente"}
                </Badge>
              </div>
              <CardDescription className="text-xs">Processamento de cartões de crédito, links de pagamento e validação de webhooks</CardDescription>
            </CardHeader>

            <CardContent className="p-5 space-y-3 text-xs">
              <div className="space-y-1.5">
                <Label className="text-[11px] font-bold">Access Token</Label>
                <Input 
                  type="password"
                  value={mpAccessToken}
                  onChange={e => setMpAccessToken(e.target.value)}
                  placeholder={mpConfig?.hasToken ? "•••••••• (Token salvo — deixe em branco para manter)" : "APP_USR-..."}
                  className="text-xs h-8.5 rounded-xl font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-[11px] font-bold">Public Key</Label>
                <Input 
                  value={mpPublicKey}
                  onChange={e => setMpPublicKey(e.target.value)}
                  placeholder="APP_USR-..."
                  className="text-xs h-8.5 rounded-xl font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-[11px] font-bold">Assinatura Secreta do Webhook (x-signature)</Label>
                  <Badge
                    variant="outline"
                    className={
                      mpConfig?.hasWebhookSecret
                        ? "text-[9.5px] border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "text-[9.5px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    }
                  >
                    {mpConfig?.hasWebhookSecret
                      ? (mpConfig?.hasWebhookSecretDb ? "✓ Salva no Painel" : "✓ Via Variável Env")
                      : "⚠️ Não configurada"}
                  </Badge>
                </div>
                <Input
                  type="password"
                  value={mpWebhookSecret}
                  onChange={e => setMpWebhookSecret(e.target.value)}
                  placeholder={mpConfig?.hasWebhookSecret ? "•••••••• (Chave salva — preencha apenas para atualizar)" : "Cole a assinatura secreta de Webhooks do Mercado Pago"}
                  className="text-xs h-8.5 rounded-xl font-mono"
                />
                <p className="text-[10px] text-muted-foreground leading-snug">
                  Obtida em Mercado Pago Developers → Suas integrações → Webhooks. Garante validação criptográfica instantânea das baixas por cartão.
                </p>
              </div>

              {mpSuccessMsg && (
                <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{mpSuccessMsg}</span>
                </div>
              )}
            </CardContent>

            <div className="p-4 border-t border-border bg-muted/20 rounded-b-3xl">
              <Button 
                onClick={handleSaveMp}
                disabled={savingMp}
                className="w-full text-xs font-bold rounded-xl h-9.5 bg-[#0F3D4C] hover:bg-[#091E26] text-white gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{savingMp ? "Salvando..." : "Salvar Credenciais Mercado Pago"}</span>
              </Button>
            </div>
          </Card>
        </div>

        {/* ── SEÇÃO 2.5: MOTOR DE ESTORNOS AUTOMÁTICOS (PIX INTER + MERCADO PAGO) ── */}
        <Card className="rounded-3xl border border-border shadow-sm">
          <CardHeader className="p-5 border-b border-border flex flex-wrap flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-black text-foreground flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-rose-600" />
                <span>Estornos Automáticos (PIX Banco Inter & Mercado Pago)</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Controla o teto de segurança para devoluções automáticas no Portal do Hóspede e o cancelamento automático de NFS-e.
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setLocation("/pagamentos?tab=refunds")}
              className="h-8 rounded-xl text-xs font-bold gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Abrir Fila de Estornos</span>
            </Button>
          </CardHeader>
          <CardContent className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-muted/30 border border-border">
                <div>
                  <div className="font-bold text-foreground">Estorno automático no Portal</div>
                  <div className="text-[11px] text-muted-foreground">Devolve via e2eId Inter ou MP na hora quando dentro do prazo de 24h</div>
                </div>
                <Switch checked={autoRefundEnabled} onCheckedChange={setAutoRefundEnabled} />
              </div>

              <div className="p-3.5 rounded-2xl bg-muted/30 border border-border space-y-1.5">
                <Label className="text-[11px] font-bold">Teto máximo automático (R$)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={autoRefundLimit}
                  onChange={e => setAutoRefundLimit(e.target.value)}
                  className="h-8.5 rounded-xl text-xs font-mono"
                />
                <div className="text-[10px] text-muted-foreground">
                  Acima desse valor, exige aprovação em 1 clique do gestor + alerta WhatsApp.
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-muted/30 border border-border">
                <div>
                  <div className="font-bold text-foreground">Cancelar NFS-e em estorno 100%</div>
                  <div className="text-[11px] text-muted-foreground">Transmite e101101 automaticamente na SEFIN Nacional em estornos integrais exclusivos</div>
                </div>
                <Switch checked={autoCancelNfseOnFullRefund} onCheckedChange={setAutoCancelNfseOnFullRefund} />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {refundCfgMsg ? (
                <span className="text-xs font-bold text-emerald-600">{refundCfgMsg}</span>
              ) : (
                <span className="text-[11px] text-muted-foreground">
                  Canais OTA (Booking/Airbnb), B2B e Boleto Faturado são sempre bloqueados de estorno automático.
                </span>
              )}
              <Button
                onClick={handleSaveRefundConfig}
                disabled={savingRefundCfg}
                className="h-9 px-4 rounded-xl text-xs font-bold gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{savingRefundCfg ? "Salvando..." : "Salvar Regras de Estorno"}</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* ── SEÇÃO 3: GESTÃO DE USUÁRIOS E EQUIPE ── */}
        <Card className="rounded-3xl border border-border shadow-sm">
          <CardHeader className="p-5 border-b border-border flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base font-black text-foreground flex items-center gap-2">
                <Users className="w-5 h-5 text-primary" />
                <span>Usuários da Equipe & Níveis de Acesso</span>
              </CardTitle>
              <CardDescription className="text-xs">Contas de acesso para camareiras, recepção e administradores</CardDescription>
            </div>

            <Button 
              size="sm"
              onClick={() => setNewUserModalOpen(true)}
              className="h-9 px-3 rounded-xl text-xs font-bold gap-1.5 bg-primary text-primary-foreground shadow-xs"
            >
              <UserPlus className="w-4 h-4" />
              <span>Novo Usuário</span>
            </Button>
          </CardHeader>

          <CardContent className="p-0">
            {loadingUsers ? (
              <div className="p-8 text-center text-xs text-muted-foreground">Carregando equipe...</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-muted/40 text-muted-foreground border-b border-border font-bold">
                    <tr>
                      <th className="p-3.5">Nome / Login</th>
                      <th className="p-3.5">Perfil</th>
                      <th className="p-3.5">WhatsApp</th>
                      <th className="p-3.5">Último Acesso</th>
                      <th className="p-3.5 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {usersList.map((u: any) => (
                      <tr key={u.id} className="hover:bg-muted/20 transition-colors">
                        <td className="p-3.5 font-bold text-foreground flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center text-[10px] font-black">
                            {(u.name || u.username).substring(0, 2).toUpperCase()}
                          </div>
                          <span>{u.name || u.username}</span>
                        </td>
                        <td className="p-3.5">
                          <Badge variant={u.role === "admin" ? "default" : "outline"} className="text-[10px]">
                            {u.role === "admin" ? "Administrador" : u.role === "recepcao" ? "Recepção" : "Camareira"}
                          </Badge>
                        </td>
                        <td className="p-3.5">
                          {u.whatsapp || u.phone ? (
                            <span className="font-mono text-emerald-600 font-bold flex items-center gap-1">
                              <Phone className="w-3 h-3" />
                              <span>{u.whatsapp || u.phone}</span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground italic text-[11px]">—</span>
                          )}
                        </td>
                        <td className="p-3.5 text-muted-foreground">
                          {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString("pt-BR") : "—"}
                        </td>
                        <td className="p-3.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button 
                              size="sm"
                              variant="ghost"
                              onClick={() => handleOpenEditUser(u)}
                              className="h-7 px-2 text-[11px] font-bold rounded-lg text-foreground hover:bg-muted"
                              title="Editar dados e WhatsApp"
                            >
                              <Edit3 className="w-3 h-3 mr-1" />
                              <span>Editar</span>
                            </Button>
                            <Button 
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setTargetUser(u)
                                setAdminNewPassword("")
                                setResetPwModalOpen(true)
                              }}
                              className="h-7 px-2 text-[11px] font-bold rounded-lg text-primary hover:bg-primary/10"
                            >
                              <Key className="w-3 h-3 mr-1" />
                              <span>Redefinir Senha</span>
                            </Button>
                            {u.role !== "admin" && u.role !== "dev" && (
                              <Button 
                                size="icon"
                                variant="ghost"
                                onClick={() => handleDeleteUser(u.id)}
                                className="h-7 w-7 text-rose-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Modal Cloudflare R2 */}
        <Dialog open={storageModalOpen} onOpenChange={setStorageModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Cloud className="w-5 h-5 text-orange-500" />
                Configurar Cloudflare R2
              </DialogTitle>
              <DialogDescription className="text-xs">Insira as credenciais do bucket S3 compatível da Cloudflare</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveStorage} className="space-y-3 pt-2">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Account ID</Label>
                <Input value={r2AccountId} onChange={e => setR2AccountId(e.target.value)} required className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Access Key ID</Label>
                <Input value={r2AccessKeyId} onChange={e => setR2AccessKeyId(e.target.value)} required className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Secret Access Key</Label>
                <Input type="password" value={r2SecretAccessKey} onChange={e => setR2SecretAccessKey(e.target.value)} required className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Bucket Name</Label>
                <Input value={r2BucketName} onChange={e => setR2BucketName(e.target.value)} required className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Public Domain / Custom URL (opcional)</Label>
                <Input value={r2PublicUrl} onChange={e => setR2PublicUrl(e.target.value)} className="text-xs rounded-xl h-9" />
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setStorageModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" disabled={savingStorage} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {savingStorage ? "Salvando..." : "Salvar R2"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal Microsoft Graph */}
        <Dialog open={msGraphModalOpen} onOpenChange={setMsGraphModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Database className="w-5 h-5 text-blue-500" />
                Configurar Microsoft Graph API
              </DialogTitle>
              <DialogDescription className="text-xs">Conexão Azure App Registration com o OneDrive da Empresa</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveMsGraph} className="space-y-3 pt-2">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Tenant ID</Label>
                <Input value={msTenantId} onChange={e => setMsTenantId(e.target.value)} required className="text-xs rounded-xl h-9 font-mono" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Client ID (App ID)</Label>
                <Input value={msClientId} onChange={e => setMsClientId(e.target.value)} required className="text-xs rounded-xl h-9 font-mono" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Client Secret</Label>
                <Input type="password" value={msClientSecret} onChange={e => setMsClientSecret(e.target.value)} required className="text-xs rounded-xl h-9 font-mono" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Caminho da Planilha no OneDrive</Label>
                <Input value={msFilePath} onChange={e => setMsFilePath(e.target.value)} required className="text-xs rounded-xl h-9 font-mono" />
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setMsGraphModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" disabled={savingMsGraph} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {savingMsGraph ? "Salvando..." : "Salvar Configuração"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal Novo Usuário */}
        <Dialog open={newUserModalOpen} onOpenChange={setNewUserModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-primary" />
                Cadastrar Novo Usuário
              </DialogTitle>
              <DialogDescription className="text-xs">Crie credenciais de acesso para um colaborador</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreateUser} className="space-y-3 pt-2">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Login do Usuário *</Label>
                <Input value={newUsername} onChange={e => setNewUsername(e.target.value)} required placeholder="ex: cris" className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nome de Exibição</Label>
                <Input value={newName} onChange={e => setNewName(e.target.value)} placeholder="ex: Cristiane Silva" className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">WhatsApp / Celular</Label>
                <Input value={newWhatsapp} onChange={e => setNewWhatsapp(e.target.value)} placeholder="ex: (22) 99850-5276" className="text-xs rounded-xl h-9 font-mono" />
                <p className="text-[10px] text-muted-foreground">Necessário para receber alertas de quarto e relatórios da governança.</p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Chave PIX (Opcional)</Label>
                <Input value={newPixKey} onChange={e => setNewPixKey(e.target.value)} placeholder="ex: CPF ou Celular" className="text-xs rounded-xl h-9 font-mono" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Senha Inicial *</Label>
                <Input type="password" value={newUserPassword} onChange={e => setNewUserPassword(e.target.value)} required className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Perfil de Acesso</Label>
                <Select value={newUserRole} onValueChange={setNewUserRole}>
                  <SelectTrigger className="h-9 text-xs rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="camareira">Camareira (Apenas Limpeza)</SelectItem>
                    <SelectItem value="recepcao">Recepção / Portaria</SelectItem>
                    <SelectItem value="admin">Administrador Geral</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {userError && (
                <p className="text-xs text-rose-500 font-medium">{userError}</p>
              )}

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setNewUserModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">Criar Usuário</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal Editar Usuário */}
        <Dialog open={editUserModalOpen} onOpenChange={setEditUserModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-primary" />
                Editar Usuário: {editingUser?.name || editingUser?.username}
              </DialogTitle>
              <DialogDescription className="text-xs">Atualize os dados cadastrais, WhatsApp e Chave PIX</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveEditUser} className="space-y-3 pt-2">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nome de Exibição</Label>
                <Input value={editName} onChange={e => setEditName(e.target.value)} required className="text-xs rounded-xl h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">WhatsApp / Celular</Label>
                <Input value={editWhatsapp} onChange={e => setEditWhatsapp(e.target.value)} placeholder="(22) 99850-5276" className="text-xs rounded-xl h-9 font-mono" />
                <p className="text-[10px] text-muted-foreground">Número para disparo de mensagens e relatórios automáticos.</p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Chave PIX</Label>
                <Input value={editPixKey} onChange={e => setEditPixKey(e.target.value)} placeholder="Chave PIX da colaboradora" className="text-xs rounded-xl h-9 font-mono" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Perfil de Acesso</Label>
                <Select value={editRole} onValueChange={setEditRole}>
                  <SelectTrigger className="h-9 text-xs rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="camareira">Camareira (Apenas Limpeza)</SelectItem>
                    <SelectItem value="recepcao">Recepção / Portaria</SelectItem>
                    <SelectItem value="admin">Administrador Geral</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setEditUserModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" disabled={savingUser} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {savingUser ? "Salvando..." : "Salvar Alterações"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal Redefinir Senha */}
        <Dialog open={resetPwModalOpen} onOpenChange={setResetPwModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Key className="w-5 h-5 text-primary" />
                Redefinir Senha de {targetUser?.name || targetUser?.username}
              </DialogTitle>
              <DialogDescription className="text-xs">Defina uma nova senha para este usuário</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleResetPassword} className="space-y-3 pt-2">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nova Senha</Label>
                <Input type="password" value={adminNewPassword} onChange={e => setAdminNewPassword(e.target.value)} required className="text-xs rounded-xl h-9" />
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setResetPwModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" disabled={savingUser} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {savingUser ? "Alterando..." : "Salvar Nova Senha"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modal Zoho SMTP */}
        <Dialog open={smtpModalOpen} onOpenChange={setSmtpModalOpen}>
          <DialogContent className="sm:max-w-lg bg-card border border-border rounded-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Mail className="w-5 h-5 text-purple-500" />
                Configurar Zoho Mail / SMTP Transacional
              </DialogTitle>
              <DialogDescription className="text-xs">
                Credenciais de envio de e-mails para a portaria/recepção e hóspedes via Zoho Mail
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveSmtp} className="space-y-3.5 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <Label className="text-xs font-bold">Servidor SMTP *</Label>
                  <Input 
                    value={smtpHost} 
                    onChange={e => setSmtpHost(e.target.value)} 
                    placeholder="smtp.zoho.com" 
                    required 
                    className="text-xs rounded-xl h-9 font-mono" 
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Padrão: <span className="font-mono font-semibold text-foreground">smtp.zoho.com</span> (o host antigo <em>smtppro.zoho.com</em> causa erro 554).
                  </p>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Porta *</Label>
                  <Input 
                    value={smtpPort} 
                    onChange={e => setSmtpPort(e.target.value)} 
                    placeholder="465" 
                    required 
                    className="text-xs rounded-xl h-9 font-mono" 
                  />
                  <p className="text-[10px] text-muted-foreground">
                    465 (SSL) ou 587 (TLS)
                  </p>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-bold">E-mail de Login Zoho (SMTP User) *</Label>
                <Input 
                  type="email"
                  value={smtpUser} 
                  onChange={e => {
                    const val = e.target.value;
                    setSmtpUser(val);
                    if (!smtpFromEmail || smtpFromEmail.includes("@gmail.com")) {
                      setSmtpFromEmail(val);
                    }
                  }} 
                  placeholder="ex: miller@corpflats.com.br" 
                  required 
                  className="text-xs rounded-xl h-9 font-mono" 
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-bold">
                  Senha de Aplicativo Zoho {smtpHasPass && "(Deixe vazio para manter a atual)"}
                </Label>
                <Input 
                  type="password" 
                  value={smtpPass} 
                  onChange={e => setSmtpPass(e.target.value)} 
                  placeholder={smtpHasPass ? "••••••••••••••••" : "Senha gerada no Zoho Segurança"} 
                  required={!smtpHasPass}
                  className="text-xs rounded-xl h-9 font-mono" 
                />
                <p className="text-[10px] text-muted-foreground">
                  Se a conta Zoho tiver 2FA, gere uma "Senha de Aplicativo" em <strong>accounts.zoho.com &gt; Segurança &gt; Senhas de Aplicativo</strong>.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Nome do Remetente</Label>
                  <Input 
                    value={smtpFromName} 
                    onChange={e => setSmtpFromName(e.target.value)} 
                    placeholder="CorpFlats" 
                    className="text-xs rounded-xl h-9" 
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">E-mail do Remetente</Label>
                  <Input 
                    type="email"
                    value={smtpFromEmail} 
                    onChange={e => setSmtpFromEmail(e.target.value)} 
                    placeholder="ex: miller@corpflats.com.br" 
                    className="text-xs rounded-xl h-9 font-mono" 
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Deve ser o seu e-mail Zoho ou alias do seu domínio corporativo.
                  </p>
                </div>
              </div>

              {smtpFromEmail.toLowerCase().includes("@gmail.com") && (
                <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-800 dark:text-amber-400 border border-amber-500/20 text-xs space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    Atenção com o e-mail de remetente
                  </div>
                  <div>
                    O Zoho Mail rejeita envios onde o remetente é <strong>@gmail.com</strong> utilizando credenciais do seu domínio corporativo. Altere o "E-mail do Remetente" para o mesmo do seu login Zoho (ex: <strong>{smtpUser || "miller@corpflats.com.br"}</strong>).
                  </div>
                </div>
              )}

              {/* Seção Teste */}
              <div className="p-3.5 rounded-2xl bg-muted/40 border border-border/80 space-y-2 mt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <Send className="w-3.5 h-3.5 text-primary" /> Teste de Conexão e Envio
                  </span>
                </div>
                <div className="flex gap-2">
                  <Input 
                    type="email"
                    value={smtpTestEmail}
                    onChange={e => setSmtpTestEmail(e.target.value)}
                    placeholder="E-mail de destino para teste..."
                    className="text-xs rounded-xl h-8.5 font-mono"
                  />
                  <Button 
                    type="button" 
                    variant="outline"
                    disabled={testingSmtp}
                    onClick={handleTestSmtp}
                    className="h-8.5 px-3 rounded-xl text-xs font-bold shrink-0 gap-1.5"
                  >
                    <RefreshCw className={`w-3 h-3 ${testingSmtp ? 'animate-spin' : ''}`} />
                    <span>{testingSmtp ? "Enviando..." : "Testar"}</span>
                  </Button>
                </div>
              </div>

              {smtpStatusMsg && (
                <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                  smtpStatusMsg.type === "success" 
                    ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20" 
                    : "bg-rose-500/10 text-rose-600 border border-rose-500/20"
                }`}>
                  {smtpStatusMsg.type === "success" ? <Check className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                  <span>{smtpStatusMsg.text}</span>
                </div>
              )}

              <DialogFooter className="gap-2 pt-3">
                <Button type="button" variant="outline" onClick={() => setSmtpModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">
                  Cancelar
                </Button>
                <Button type="submit" disabled={savingSmtp} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {savingSmtp ? "Salvando..." : "Salvar Configuração"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── Modal: Configurar Gemini API ── */}
        <Dialog open={geminiModalOpen} onOpenChange={setGeminiModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border-border">
            <form onSubmit={async (e) => {
              e.preventDefault()
              if (!geminiApiKey.trim()) return
              setSavingGemini(true)
              setGeminiMsg(null)
              try {
                const res = await fetch("/api/settings/gemini", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ apiKey: geminiApiKey.trim() })
                })
                const d = await res.json()
                if (res.ok) {
                  setGeminiMsg({ type: "success", text: "Chave Gemini salva com sucesso!" })
                  setGeminiConfigured(true)
                  await fetchGeminiConfig()
                  setTimeout(() => { setGeminiModalOpen(false); setGeminiApiKey("") }, 1500)
                } else {
                  setGeminiMsg({ type: "error", text: d.error || "Erro ao salvar a chave" })
                }
              } catch {
                setGeminiMsg({ type: "error", text: "Erro de conexão" })
              } finally {
                setSavingGemini(false)
              }
            }}>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-foreground">
                  <Sparkles className="w-4 h-4 text-purple-500" />
                  Configurar Google Gemini API
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  A chave é armazenada de forma segura no banco de dados do servidor e nunca fica exposta no frontend.
                </DialogDescription>
              </DialogHeader>

              <div className="py-4 space-y-4 text-xs">
                <div className="p-3 bg-purple-500/10 border border-purple-500/30 rounded-xl text-purple-300 text-[11px] leading-relaxed">
                  <p className="font-bold mb-1">Como obter sua chave Gemini:</p>
                  <ol className="space-y-0.5 list-decimal list-inside">
                    <li>Acesse <strong>aistudio.google.com/app/apikey</strong></li>
                    <li>Clique em <strong>"Create API key"</strong></li>
                    <li>Selecione um projeto Google Cloud</li>
                    <li>Copie e cole a chave abaixo</li>
                  </ol>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-foreground font-bold text-xs">Chave de API Gemini</Label>
                  <div className="relative">
                    <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                    <Input
                      type="password"
                      value={geminiApiKey}
                      onChange={e => setGeminiApiKey(e.target.value)}
                      placeholder="AIza..."
                      required
                      className="pl-8 font-mono text-xs bg-background border-border"
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Chave atual: {geminiConfigured ? (geminiApiKeyMasked || "••••••••••••••••••••••••••••••••") : "Nenhuma configurada"}
                  </p>
                </div>

                {geminiMsg && (
                  <div className={`p-2.5 rounded-xl flex items-center gap-2 text-[11px] font-bold ${
                    geminiMsg.type === "success"
                      ? "bg-emerald-500/10 border border-emerald-500/30 text-emerald-400"
                      : "bg-rose-500/10 border border-rose-500/30 text-rose-400"
                  }`}>
                    {geminiMsg.type === "success" ? <Check className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{geminiMsg.text}</span>
                  </div>
                )}
              </div>

              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setGeminiModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">
                  Cancelar
                </Button>
                <Button type="submit" disabled={savingGemini || !geminiApiKey.trim()} className="rounded-xl h-9 text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white">
                  {savingGemini ? "Salvando..." : "Salvar Chave"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── Modal: Configurar Credenciais SERPRO FNRH (Gov.br) ── */}
        <Dialog open={serproModalOpen} onOpenChange={setSerproModalOpen}>
          <DialogContent className="sm:max-w-lg bg-card border-border rounded-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-foreground font-black text-base">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <span>Credenciais da API SERPRO FNRH Digital (Gov.br)</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground leading-relaxed">
                Integração oficial com a API do Ministério do Turismo (v2.4.2) para geração automática de links de check-in autenticados no Gov.br.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveSerpro} className="space-y-4 pt-2">
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-[11px] text-emerald-800 dark:text-emerald-300 space-y-1.5 leading-relaxed">
                <p className="font-bold flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Autenticação HTTP Basic & Cadastur</span>
                </p>
                <p>
                  As credenciais fornecidas pelo SERPRO são enviadas nos cabeçalhos autenticados das requisições para cadastro de reservas e emissão do link oficial.
                </p>
              </div>

              {/* Ambiente */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Ambiente da API *</Label>
                <Select value={serproEnv} onValueChange={(val: "homologacao" | "producao") => setSerproEnv(val)}>
                  <SelectTrigger className="rounded-xl h-10 text-xs bg-background border-border">
                    <SelectValue placeholder="Selecione o ambiente" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    <SelectItem value="homologacao">Homologação (Ambiente de Testes / Sandbox)</SelectItem>
                    <SelectItem value="producao">Produção (Ambiente Oficial Ministério do Turismo)</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  {serproEnv === "producao" 
                    ? "Produção: fnrh.turismo.gov.br (Reservas reais enviadas ao Ministério do Turismo)" 
                    : "Homologação: hom.fnrh.turismo.gov.br (Permite testes sem valor legal)"}
                </p>
              </div>

              {/* Usuário da API */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Usuário da API SERPRO (SERPRO_USER) *</Label>
                <div className="relative">
                  <Key className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                  <Input 
                    type="text"
                    value={serproUser}
                    onChange={(e) => setSerproUser(e.target.value)}
                    placeholder="Ex: identificador ou usuário fornecido pelo SERPRO"
                    required
                    className="pl-9 text-xs rounded-xl h-10 bg-background border-border"
                  />
                </div>
              </div>

              {/* Senha / Chave API */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Senha / Chave API (SERPRO_PASSWORD) *</Label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                  <Input 
                    type="password"
                    value={serproPassword}
                    onChange={(e) => setSerproPassword(e.target.value)}
                    placeholder={serproHasPassword ? "•••••••• (Senha já salva - deixe em branco para manter)" : "Digite a senha ou chave da API"}
                    required={!serproHasPassword}
                    className="pl-9 text-xs rounded-xl h-10 bg-background border-border"
                  />
                </div>
                {serproHasPassword && !serproPassword && (
                  <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                    ✓ Uma senha/chave já está configurada e segura no servidor. Preencha apenas se desejar alterá-la.
                  </p>
                )}
              </div>

              {/* CPF do Solicitante */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">CPF do Solicitante Cadastur (SERPRO_CPF_SOLICITANTE) *</Label>
                <Input 
                  type="text"
                  value={serproCpfSolicitante}
                  onChange={(e) => setSerproCpfSolicitante(e.target.value)}
                  placeholder="Ex: 12585736792 (apenas números)"
                  required
                  className="text-xs rounded-xl h-10 bg-background border-border"
                />
                <p className="text-[10px] text-muted-foreground">
                  CPF cadastrado no Cadastur do estabelecimento responsável pela assinatura da requisição.
                </p>
              </div>

              {/* Mensagem de Feedback */}
              {serproStatusMsg && (
                <div className={`p-2.5 rounded-xl flex items-center gap-2 text-xs font-bold ${
                  serproStatusMsg.type === "success"
                    ? "bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                    : "bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400"
                }`}>
                  {serproStatusMsg.type === "success" ? <Check className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                  <span>{serproStatusMsg.text}</span>
                </div>
              )}

              <DialogFooter className="gap-2 pt-2">
                <Button 
                  type="button" 
                  variant="outline" 
                  onClick={() => setSerproModalOpen(false)} 
                  className="rounded-xl h-9 text-xs font-bold"
                >
                  Cancelar
                </Button>
                <Button 
                  type="submit" 
                  disabled={savingSerpro || (!serproUser.trim() && !serproHasPassword)} 
                  className="rounded-xl h-9 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {savingSerpro ? "Salvando..." : "Salvar Credenciais FNRH"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </Shell>
  )
}
