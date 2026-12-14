import React, { useState, useRef } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Shell } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  Tv,
  Wifi,
  Music,
  Play,
  Trash2,
  Plus,
  RefreshCw,
  CheckCircle2,
  Link2,
  Unlink,
  ShieldCheck,
  ExternalLink,
  Volume2,
  Sparkles,
  Upload,
  Settings,
  BellOff,
  Radio
} from "lucide-react";

const IPTV_PRESETS = [
  {
    id: "claro_tv",
    name: "Claro tv+ Empresas",
    subtitle: "Canais Ao Vivo HD • Esportes, Notícias & Filmes",
    packageName: "br.com.claro.clarotv",
    webUrl: "https://www.clarotvmais.com.br"
  },
  {
    id: "zapping_b2b",
    name: "Zapping Brasil (B2B)",
    subtitle: "IPTV Nativo via Fibra/Wi-Fi sem Cabo",
    packageName: "com.zappingtv.androidtv",
    webUrl: "https://www.zapping.com.br"
  },
  {
    id: "sky_mais",
    name: "SKY+ Corporativo",
    subtitle: "Grade Ao Vivo Digital via Internet",
    packageName: "br.com.sky.skymais",
    webUrl: "https://www.skymais.com.br"
  }
];

export default function TvAdminPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pairFlat, setPairFlat] = useState("313");
  const [pairCode, setPairCode] = useState("");
  const [pairDeviceName, setPairDeviceName] = useState("");

  const [trackTitle, setTrackTitle] = useState("");
  const [trackArtist, setTrackArtist] = useState("CorpFlats Lounge (Isento ECAD)");
  const [trackCategory, setTrackCategory] = useState("Bossa & Jazz");
  const [selectedAudioFile, setSelectedAudioFile] = useState<{ name: string; base64: string } | null>(null);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  const [wifiDraftFlat, setWifiDraftFlat] = useState("313");
  const [wifiDraftSsid, setWifiDraftSsid] = useState("");
  const [wifiDraftPass, setWifiDraftPass] = useState("");

  const { data, isLoading, refetch } = useQuery<any>({
    queryKey: ["admin", "tv-overview"],
    refetchInterval: 12000,
    queryFn: async () => {
      const res = await fetch("/api/admin/tv/overview");
      if (!res.ok) throw new Error("Falha ao carregar painel de TVs.");
      return res.json();
    }
  });

  const pairMutation = useMutation({
    mutationFn: async (payload: { flatNumber: string; pairCode: string; deviceName?: string }) => {
      const res = await fetch("/api/admin/tv/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Falha no pareamento.");
      return json;
    },
    onSuccess: (resJson) => {
      toast({ title: "TV Pareada!", description: resJson.message });
      setPairCode("");
      queryClient.invalidateQueries({ queryKey: ["admin", "tv-overview"] });
    },
    onError: (err: any) => {
      toast({ title: "Erro ao parear", description: err.message, variant: "destructive" });
    }
  });

  const unpairMutation = useMutation({
    mutationFn: async (flatNumber: string) => {
      const res = await fetch(`/api/admin/tv/devices/${encodeURIComponent(flatNumber)}`, {
        method: "DELETE"
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Aparelho desvinculado" });
      queryClient.invalidateQueries({ queryKey: ["admin", "tv-overview"] });
    }
  });

  const commandMutation = useMutation({
    mutationFn: async (payload: { flatNumber: string; type: string }) => {
      const res = await fetch("/api/admin/tv/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Falha ao enviar comando.");
      return json;
    },
    onSuccess: (resJson) => {
      toast({ title: "Comando Enviado", description: resJson.message });
      queryClient.invalidateQueries({ queryKey: ["admin", "tv-overview"] });
    },
    onError: (err: any) => {
      toast({ title: "Erro", description: err.message, variant: "destructive" });
    }
  });

  const saveSettingsMutation = useMutation({
    mutationFn: async (nextSettings: Record<string, any>) => {
      const res = await fetch("/api/admin/tv/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextSettings)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Erro ao salvar.");
      return json;
    },
    onSuccess: () => {
      toast({ title: "Configurações salvas", description: "Aplicado imediatamente nas 19 unidades." });
      queryClient.invalidateQueries({ queryKey: ["admin", "tv-overview"] });
    }
  });

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 18 * 1024 * 1024) {
      toast({
        title: "Arquivo muito grande",
        description: "Envie arquivos MP3 de até 18 MB por faixa.",
        variant: "destructive"
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const resultStr = String(reader.result || "");
      setSelectedAudioFile({ name: file.name, base64: resultStr });
      if (!trackTitle.trim()) {
        setTrackTitle(file.name.replace(/\.(mp3|ogg|wav|m4a)$/i, "").replace(/[-_]+/g, " "));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUploadTrack = async () => {
    if (!trackTitle.trim()) {
      toast({ title: "Informe o nome da música", variant: "destructive" });
      return;
    }
    setUploadingTrack(true);
    try {
      const res = await fetch("/api/admin/tv/playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trackTitle.trim(),
          artist: trackArtist.trim(),
          category: trackCategory.trim(),
          fileName: selectedAudioFile?.name,
          audioBase64: selectedAudioFile?.base64 || null,
          synthPreset: "bossa"
        })
      });
      const json = await res.json();
      if (res.ok && json.success) {
        toast({
          title: "Faixa adicionada à Playlist!",
          description: selectedAudioFile
            ? "Salva na nuvem (R2) e baixada automaticamente em cache local pelas 19 TV Boxes."
            : "Faixa instrumental adicionada com sucesso."
        });
        setTrackTitle("");
        setSelectedAudioFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        queryClient.invalidateQueries({ queryKey: ["admin", "tv-overview"] });
      } else {
        toast({ title: "Erro no envio", description: json.error || "Falha ao salvar faixa.", variant: "destructive" });
      }
    } finally {
      setUploadingTrack(false);
    }
  };

  const handleToggleTrack = async (trackId: string, active: boolean) => {
    await fetch(`/api/admin/tv/playlist/${encodeURIComponent(trackId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active })
    });
    queryClient.invalidateQueries({ queryKey: ["admin", "tv-overview"] });
  };

  const handleDeleteTrack = async (trackId: string) => {
    await fetch(`/api/admin/tv/playlist/${encodeURIComponent(trackId)}`, {
      method: "DELETE"
    });
    toast({ title: "Faixa removida da playlist" });
    queryClient.invalidateQueries({ queryKey: ["admin", "tv-overview"] });
  };

  const handleSaveFlatWifi = () => {
    const curMap = { ...(data?.settings?.flatWifiMap || {}) };
    curMap[wifiDraftFlat] = {
      ssid: wifiDraftSsid.trim(),
      password: wifiDraftPass.trim()
    };
    saveSettingsMutation.mutate({ flatWifiMap: curMap });
  };

  const flats: any[] = data?.flats || [];
  const settings = data?.settings || {};
  const playlist: any[] = data?.playlist || [];
  const pendingCodes: any[] = data?.pendingPairCodes || [];

  return (
    <Shell>
      <div className="w-full min-w-0 min-h-[100dvh] bg-[#FAF7F2] dark:bg-background pb-12">
        {/* Hero Editorial Fotográfico Soho */}
        <div className="relative overflow-hidden px-4 sm:px-8 pt-8 pb-14">
          <img
            src="/photos/soho/01-quarto-bancada-1600w.webp"
            alt="Suíte Soho CorpFlats"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(9,30,38,0.46) 0%, rgba(9,30,38,0.72) 55%, rgba(9,30,38,0.92) 100%)"
            }}
          />

          <div className="relative z-10 max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-end justify-between gap-5 text-white">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#091E26]/65 border border-[#C5A059]/50 backdrop-blur-md text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#E5C98B]">
                  <Tv className="w-3.5 h-3.5 text-[#C5A059]" />
                  Hospitality Smart TV • 19 Unidades
                </span>
                <span className="inline-flex items-center px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 backdrop-blur-md text-[11px] font-bold text-emerald-200">
                  {data?.onlineCount ?? 0} Online • {data?.pairedCount ?? 0}/{data?.totalFlats ?? 19} Pareadas
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                Central CorpFlats TV & Música Ambiente
              </h1>
              <p className="text-sm text-white/85 max-w-2xl leading-relaxed">
                Gerencie as 19 Xiaomi TV Boxes S nos apartamentos, pareamento de 6 dígitos, trilha sonora automática na chegada, QR Code de Wi-Fi e canais corporativos.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="outline"
                onClick={() => refetch()}
                className="bg-white/10 backdrop-blur-md border-white/25 text-white hover:bg-white/20 rounded-xl font-bold"
              >
                <RefreshCw className="w-4 h-4 mr-1.5" />
                Atualizar
              </Button>
              <Button
                onClick={() => setLocation("/tv/313")}
                className="bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] hover:opacity-95 font-extrabold rounded-xl shadow-md"
              >
                <ExternalLink className="w-4 h-4 mr-1.5" />
                Abrir Tela Boutique da TV
              </Button>
            </div>
          </div>
        </div>

        {/* Conteúdo Principal Sobreposto */}
        <div className="max-w-7xl mx-auto px-4 sm:px-8 -mt-7 relative z-20 space-y-6">
          <Tabs defaultValue="flats" className="space-y-5">
            <TabsList className="bg-white dark:bg-card border border-[#E7E0D5] dark:border-border rounded-2xl p-1.5 h-auto flex flex-wrap gap-1.5 shadow-sm">
              <TabsTrigger
                value="flats"
                className="rounded-xl font-extrabold text-xs sm:text-sm data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white px-4 py-2"
              >
                <Tv className="w-4 h-4 mr-1.5" />
                19 Flats & Pareamento
              </TabsTrigger>
              <TabsTrigger
                value="music"
                className="rounded-xl font-extrabold text-xs sm:text-sm data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white px-4 py-2"
              >
                <Music className="w-4 h-4 mr-1.5" />
                Música Ambiente & MP3 ({playlist.length})
              </TabsTrigger>
              <TabsTrigger
                value="iptv"
                className="rounded-xl font-extrabold text-xs sm:text-sm data-[state=active]:bg-[#0F3D4C] data-[state=active]:text-white px-4 py-2"
              >
                <Settings className="w-4 h-4 mr-1.5" />
                IPTV Corporativo & Wi-Fi QR
              </TabsTrigger>
            </TabsList>

            {/* ── ABA 1: 19 UNIDADES & PAREAMENTO ────────────────────────────── */}
            <TabsContent value="flats" className="space-y-6">
              <div className="rounded-[22px] bg-white dark:bg-card border border-[#E7E0D5] dark:border-border shadow-[0_6px_24px_rgba(9,30,38,0.04)] p-6 space-y-4">
                <div className="flex items-start gap-3.5 border-b border-[#EFEAE2] dark:border-border pb-4">
                  <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center shrink-0">
                    <Link2 className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                      Instalação Plug & Play
                    </span>
                    <h2 className="text-lg font-extrabold text-[#091E26] dark:text-foreground">
                      Parear Nova Xiaomi TV Box S (Código de 6 Dígitos)
                    </h2>
                    <p className="text-xs text-[#5B6673] mt-0.5">
                      Ligue a caixinha no HDMI da TV, abra <span className="font-mono font-bold text-[#0F3D4C]">corpflats.com.br/tv</span> e digite abaixo o código exibido na tela.
                    </p>
                  </div>
                </div>

                {pendingCodes.length > 0 && (
                  <div className="rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/50 p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
                    <Sparkles className="w-4 h-4 text-[#8C6D32] shrink-0" />
                    <span className="font-bold text-[#091E26]">TVs aguardando pareamento agora na rede:</span>
                    {pendingCodes.map((p: any) => (
                      <button
                        key={p.code}
                        type="button"
                        onClick={() => setPairCode(p.code)}
                        className="px-3 py-1 rounded-lg bg-[#091E26] text-[#E5C98B] font-mono font-bold border border-[#C5A059]/50 hover:opacity-90"
                      >
                        Usar código {p.code}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <Label className="text-xs font-bold text-[#091E26] dark:text-foreground">Apartamento (Flat)</Label>
                    <select
                      value={pairFlat}
                      onChange={(e) => setPairFlat(e.target.value)}
                      className="mt-1 w-full h-10 rounded-xl border border-[#E7E0D5] bg-[#FAF7F2] px-3 text-sm font-bold text-[#091E26]"
                    >
                      {flats.map((f) => (
                        <option key={f.flatNumber} value={f.flatNumber}>
                          Flat {f.flatNumber} {f.paired ? "(Já pareado)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label className="text-xs font-bold text-[#091E26] dark:text-foreground">Código de 6 Dígitos</Label>
                    <Input
                      value={pairCode}
                      onChange={(e) => setPairCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="Ex: 482910"
                      className="mt-1 font-mono text-base tracking-widest rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-bold text-[#091E26] dark:text-foreground">Identificação (Opcional)</Label>
                    <Input
                      value={pairDeviceName}
                      onChange={(e) => setPairDeviceName(e.target.value)}
                      placeholder="Xiaomi Box S 3ª Ger"
                      className="mt-1 rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                    />
                  </div>
                  <Button
                    disabled={pairMutation.isPending || pairCode.length < 6}
                    onClick={() =>
                      pairMutation.mutate({
                        flatNumber: pairFlat,
                        pairCode,
                        deviceName: pairDeviceName || undefined
                      })
                    }
                    className="h-10 bg-[#0F3D4C] hover:bg-[#091E26] text-white font-extrabold rounded-xl"
                  >
                    Vincular ao Flat {pairFlat}
                  </Button>
                </div>
              </div>

              {isLoading ? (
                <p className="text-sm text-[#5B6673]">Carregando status das 19 unidades...</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {flats.map((f) => (
                    <div
                      key={f.flatNumber}
                      className="rounded-[22px] bg-white dark:bg-card border border-[#E7E0D5] dark:border-border shadow-[0_4px_18px_rgba(9,30,38,0.04)] p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-1 rounded-lg bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 font-extrabold text-xs">
                              Flat {f.flatNumber}
                            </span>
                            {f.activeReservation?.isB2b && (
                              <span className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#C5A059]/50 text-[#8C6D32] text-[10px] font-bold">
                                B2B
                              </span>
                            )}
                          </div>
                          {f.isOnline ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-[10.5px] font-bold">
                              TV Online
                            </span>
                          ) : f.paired ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5] text-[10.5px] font-bold">
                              Pareada (Standby)
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#5B6673] border border-[#E7E0D5] text-[10.5px] font-semibold">
                              Não Pareada
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-[#5B6673]">
                          {f.activeReservation ? (
                            <span className="font-bold text-[#091E26] dark:text-foreground">
                              {f.activeReservation.guestName} •{" "}
                              <span className="font-mono text-[#0F3D4C]">{f.activeReservation.code}</span>
                            </span>
                          ) : (
                            <span>
                              Disponível hoje • {f.isFlatClean ? "Quarto Limpo" : "Em Preparação"}
                            </span>
                          )}
                        </p>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5B6673]">
                          <span>
                            Wi-Fi: <strong className="text-[#091E26] dark:text-foreground">{f.wifi?.ssid}</strong>
                          </span>
                          {f.isPlayingMusic && (
                            <span className="px-2 py-0.5 rounded-full bg-[#091E26] text-[#E5C98B] text-[10px] font-bold">
                              Tocando Ambiente
                            </span>
                          )}
                          {f.activeReservation?.dndActive && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold">
                              <BellOff className="w-3 h-3" />
                              Não Perturbe
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#EFEAE2] dark:border-border">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setLocation(`/tv/${f.flatNumber}`)}
                          className="h-8 text-xs rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white text-[#0F3D4C] font-bold"
                        >
                          <ExternalLink className="w-3.5 h-3.5 mr-1" />
                          Abrir Tela
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            commandMutation.mutate({
                              flatNumber: f.flatNumber,
                              type: "WAKE_AND_PLAY_AMBIENCE"
                            })
                          }
                          className="h-8 text-xs rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white text-[#091E26] font-bold"
                        >
                          <Play className="w-3.5 h-3.5 mr-1 text-[#0F3D4C]" />
                          Boas-Vindas
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            commandMutation.mutate({
                              flatNumber: f.flatNumber,
                              type: "WIPE_STREAMING_SESSIONS"
                            })
                          }
                          className="h-8 text-xs rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white text-[#091E26] font-bold"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 mr-1 text-emerald-700" />
                          Limpar Logins
                        </Button>
                        {f.paired && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => unpairMutation.mutate(f.flatNumber)}
                            className="h-8 text-xs text-red-600 hover:text-red-700"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            {/* ── ABA 2: MÚSICA AMBIENTE & UPLOAD MP3 LOCAL ──────────────────── */}
            <TabsContent value="music" className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-[22px] bg-white dark:bg-card border border-[#E7E0D5] p-6 space-y-4 shadow-[0_4px_20px_rgba(9,30,38,0.04)]">
                  <div className="flex items-start gap-3 border-b border-[#EFEAE2] pb-3.5">
                    <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center shrink-0">
                      <Volume2 className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                        Automação HDMI-CEC
                      </span>
                      <h3 className="text-base font-extrabold text-[#091E26]">
                        Gatilho Automático na Chegada do Hóspede
                      </h3>
                      <p className="text-xs text-[#5B6673] mt-0.5">
                        A TV só desperta e toca a playlist quando há check-in no dia, o horário chegou e o quarto já está limpo.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] p-4">
                    <div>
                      <p className="font-extrabold text-sm text-[#091E26]">Música Ambiente Automática</p>
                      <p className="text-xs text-[#5B6673]">Desliga sozinha em standby se o hóspede demorar</p>
                    </div>
                    <Button
                      variant={settings.welcomeAmbienceEnabled !== false ? "default" : "outline"}
                      onClick={() =>
                        saveSettingsMutation.mutate({
                          welcomeAmbienceEnabled: settings.welcomeAmbienceEnabled === false
                        })
                      }
                      className={
                        settings.welcomeAmbienceEnabled !== false
                          ? "bg-[#0F3D4C] text-white rounded-xl font-bold"
                          : "rounded-xl"
                      }
                    >
                      {settings.welcomeAmbienceEnabled !== false ? "Ativado" : "Desativado"}
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <Label className="text-xs font-bold text-[#091E26]">Volume Inicial (%)</Label>
                      <Input
                        type="number"
                        min={5}
                        max={80}
                        defaultValue={settings.defaultVolume ?? 25}
                        onBlur={(e) => saveSettingsMutation.mutate({ defaultVolume: Number(e.target.value) || 25 })}
                        className="mt-1 rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-[#091E26]">Silêncio Após</Label>
                      <Input
                        type="time"
                        defaultValue={settings.quietHoursAfter || "21:30"}
                        onBlur={(e) => saveSettingsMutation.mutate({ quietHoursAfter: e.target.value })}
                        className="mt-1 rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-[#091E26]">Auto-Standby (min)</Label>
                      <Input
                        type="number"
                        min={30}
                        max={360}
                        defaultValue={settings.autoStandbyMinutes ?? 180}
                        onBlur={(e) =>
                          saveSettingsMutation.mutate({ autoStandbyMinutes: Number(e.target.value) || 180 })
                        }
                        className="mt-1 rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-[22px] bg-white dark:bg-card border border-[#E7E0D5] p-6 space-y-4 shadow-[0_4px_20px_rgba(9,30,38,0.04)]">
                  <div className="flex items-start gap-3 border-b border-[#EFEAE2] pb-3.5">
                    <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center shrink-0">
                      <Upload className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                        Nuvem R2 + Cache Offline 32 GB
                      </span>
                      <h3 className="text-base font-extrabold text-[#091E26]">
                        Subir Arquivo MP3 para as 19 TVs
                      </h3>
                      <p className="text-xs text-[#5B6673] mt-0.5">
                        Prefira faixas instrumentais Royalty-Free para isenção total de cobrança do ECAD.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs font-bold text-[#091E26]">Título da Faixa</Label>
                      <Input
                        value={trackTitle}
                        onChange={(e) => setTrackTitle(e.target.value)}
                        placeholder="Ex: Bossa Nova Recepção Suave"
                        className="mt-1 rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-[#091E26]">Artista / Estilo</Label>
                      <Input
                        value={trackArtist}
                        onChange={(e) => setTrackArtist(e.target.value)}
                        className="mt-1 rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                      />
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-bold text-[#091E26]">Arquivo de Áudio (.mp3, .ogg, .wav até 18 MB)</Label>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".mp3,.ogg,.wav,.m4a,audio/*"
                      onChange={handleFilePick}
                      className="mt-1 block w-full text-xs text-[#5B6673] file:mr-3 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:bg-[#0F3D4C] file:text-white file:font-bold"
                    />
                  </div>

                  <Button
                    disabled={uploadingTrack}
                    onClick={handleUploadTrack}
                    className="w-full bg-[#0F3D4C] hover:bg-[#091E26] text-white font-extrabold rounded-xl"
                  >
                    <Plus className="w-4 h-4 mr-1.5" />
                    {uploadingTrack ? "Enviando áudio..." : "Adicionar à Playlist das 19 TVs"}
                  </Button>
                </div>
              </div>

              <div className="rounded-[22px] bg-white dark:bg-card border border-[#E7E0D5] p-6 shadow-[0_4px_20px_rgba(9,30,38,0.04)]">
                <h3 className="text-base font-extrabold text-[#091E26] pb-3 border-b border-[#EFEAE2]">
                  Faixas Cadastradas na Playlist Ambiente
                </h3>
                <div className="divide-y divide-[#EFEAE2]">
                  {playlist.map((track) => (
                    <div key={track.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <p className="font-extrabold text-sm text-[#091E26]">{track.title}</p>
                          <span className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E7E0D5] text-[10px] font-bold text-[#0F3D4C]">
                            {track.audioUrl ? "MP3 Cache Offline" : "Instrumental Nativo"}
                          </span>
                          {track.active === false && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                              Pausada
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#5B6673]">{track.artist}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {track.audioUrl && (
                          <audio controls src={track.audioUrl} className="h-8 w-44" preload="none" />
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleToggleTrack(track.id, track.active === false)}
                          className="h-8 text-xs rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                        >
                          {track.active === false ? "Ativar" : "Desativar"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDeleteTrack(track.id)}
                          className="h-8 text-xs text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </TabsContent>

            {/* ── ABA 3: IPTV CORPORATIVO & WI-FI POR FLAT ───────────────────── */}
            <TabsContent value="iptv" className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-[22px] bg-white dark:bg-card border border-[#E7E0D5] p-6 space-y-4 shadow-[0_4px_20px_rgba(9,30,38,0.04)]">
                  <div className="flex items-start gap-3 border-b border-[#EFEAE2] pb-3.5">
                    <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center shrink-0">
                      <Radio className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                        Canais Fechados Sem Cabo
                      </span>
                      <h3 className="text-base font-extrabold text-[#091E26]">
                        Operadora de TV Corporativa (IPTV B2B)
                      </h3>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {IPTV_PRESETS.map((preset) => {
                      const isSelected = settings.iptvProvider?.packageName === preset.packageName;
                      return (
                        <div
                          key={preset.id}
                          className={`rounded-2xl border-[1.5px] p-4 flex items-center justify-between gap-3 ${
                            isSelected
                              ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.04]"
                              : "border-[#E7E0D5] bg-[#FAF7F2]"
                          }`}
                        >
                          <div>
                            <p className="font-extrabold text-sm text-[#091E26] flex items-center gap-2">
                              <span>{preset.name}</span>
                              {isSelected && <CheckCircle2 className="w-4 h-4 text-emerald-700" />}
                            </p>
                            <p className="text-xs text-[#5B6673]">{preset.subtitle}</p>
                            <p className="text-[11px] font-mono text-[#5B6673] mt-0.5">{preset.packageName}</p>
                          </div>
                          <Button
                            size="sm"
                            onClick={() =>
                              saveSettingsMutation.mutate({
                                iptvProvider: { ...preset, enabled: true }
                              })
                            }
                            className="bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold rounded-xl"
                          >
                            {isSelected ? "Selecionado" : "Usar Este App"}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-[22px] bg-white dark:bg-card border border-[#E7E0D5] p-6 space-y-4 shadow-[0_4px_20px_rgba(9,30,38,0.04)]">
                  <div className="flex items-start gap-3 border-b border-[#EFEAE2] pb-3.5">
                    <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/45 text-[#0F3D4C] flex items-center justify-center shrink-0">
                      <Wifi className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32] block">
                        QR Code Automático na TV
                      </span>
                      <h3 className="text-base font-extrabold text-[#091E26]">
                        Rede Wi-Fi & Senha por Apartamento
                      </h3>
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-bold text-[#091E26]">Selecionar Apartamento</Label>
                    <select
                      value={wifiDraftFlat}
                      onChange={(e) => {
                        const fn = e.target.value;
                        setWifiDraftFlat(fn);
                        const fObj = flats.find((x) => x.flatNumber === fn);
                        setWifiDraftSsid(fObj?.wifi?.ssid || "");
                        setWifiDraftPass(fObj?.wifi?.password || "");
                      }}
                      className="mt-1 w-full h-10 rounded-xl border border-[#E7E0D5] bg-[#FAF7F2] px-3 text-sm font-bold text-[#091E26]"
                    >
                      {flats.map((f) => (
                        <option key={f.flatNumber} value={f.flatNumber}>
                          Flat {f.flatNumber} — Atual: {f.wifi?.ssid}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs font-bold text-[#091E26]">Nome do Wi-Fi (SSID)</Label>
                      <Input
                        value={wifiDraftSsid}
                        onChange={(e) => setWifiDraftSsid(e.target.value)}
                        placeholder={`CorpFlats Flat ${wifiDraftFlat}`}
                        className="mt-1 rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-[#091E26]">Senha do Wi-Fi</Label>
                      <Input
                        value={wifiDraftPass}
                        onChange={(e) => setWifiDraftPass(e.target.value)}
                        placeholder="Senha da rede"
                        className="mt-1 font-mono rounded-xl border-[#E7E0D5] bg-[#FAF7F2]"
                      />
                    </div>
                  </div>

                  <Button
                    onClick={handleSaveFlatWifi}
                    className="w-full bg-[#0F3D4C] hover:bg-[#091E26] text-white font-extrabold rounded-xl"
                  >
                    Salvar Wi-Fi do Flat {wifiDraftFlat}
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </Shell>
  );
}
