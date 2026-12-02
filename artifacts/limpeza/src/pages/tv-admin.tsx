import React, { useState, useRef } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Shell } from "@/components/layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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

  // Upload de Música Ambiente
  const [trackTitle, setTrackTitle] = useState("");
  const [trackArtist, setTrackArtist] = useState("CorpFlats Lounge (Isento ECAD)");
  const [trackCategory, setTrackCategory] = useState("Bossa & Jazz");
  const [selectedAudioFile, setSelectedAudioFile] = useState<{ name: string; base64: string } | null>(null);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  // Edição local de Configurações e Wi-Fi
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
            ? "O MP3 será baixado automaticamente em cache local pelas 19 TV Boxes."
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
      <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
        {/* Header Executivo */}
        <div className="rounded-2xl bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] border border-[#C5A059]/40 p-6 text-white shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Badge className="bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/40 uppercase tracking-widest text-[11px]">
                Hospitality Smart TV • 19 Unidades
              </Badge>
              <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px]">
                {data?.onlineCount ?? 0} Online • {data?.pairedCount ?? 0}/{data?.totalFlats ?? 19} Pareadas
              </Badge>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
              <Tv className="w-7 h-7 text-[#C5A059]" />
              <span>Central CorpFlats TV & Música Ambiente</span>
            </h1>
            <p className="text-sm text-[#CBD5E1] max-w-2xl">
              Gerencie as 19 Android TV Boxes nos apartamentos, pareamento seguro por código, trilha sonora automática na chegada, Wi-Fi QR Code e canais corporativos.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              onClick={() => refetch()}
              className="bg-[#091E26]/80 border-[#C5A059]/40 text-[#E5C98B] hover:bg-[#091E26] hover:text-white rounded-xl"
            >
              <RefreshCw className="w-4 h-4 mr-1.5" />
              Atualizar
            </Button>
            <Button
              onClick={() => setLocation("/tv/313")}
              className="bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] hover:opacity-95 font-extrabold rounded-xl"
            >
              <ExternalLink className="w-4 h-4 mr-1.5" />
              Testar Tela da TV Ao Vivo
            </Button>
          </div>
        </div>

        <Tabs defaultValue="flats" className="space-y-5">
          <TabsList className="bg-card border border-border rounded-xl p-1 h-auto flex flex-wrap gap-1">
            <TabsTrigger value="flats" className="rounded-lg font-bold text-xs sm:text-sm">
              <Tv className="w-4 h-4 mr-1.5" />
              19 Flats & Pareamento
            </TabsTrigger>
            <TabsTrigger value="music" className="rounded-lg font-bold text-xs sm:text-sm">
              <Music className="w-4 h-4 mr-1.5" />
              Música Ambiente & MP3 ({playlist.length})
            </TabsTrigger>
            <TabsTrigger value="iptv" className="rounded-lg font-bold text-xs sm:text-sm">
              <Settings className="w-4 h-4 mr-1.5" />
              IPTV Corporativo & Wi-Fi QR
            </TabsTrigger>
          </TabsList>

          {/* ── ABA 1: 19 UNIDADES & PAREAMENTO ────────────────────────────── */}
          <TabsContent value="flats" className="space-y-6">
            {/* Card de Pareamento Rápido */}
            <Card className="rounded-2xl border-[#C5A059]/40">
              <CardHeader className="pb-3">
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <Link2 className="w-5 h-5 text-[#0F3D4C] dark:text-[#C5A059]" />
                  <span>Parear Nova Android TV Box (Código de 6 Dígitos)</span>
                </CardTitle>
                <CardDescription>
                  Ligue a TV Box no HDMI do quarto, abra <span className="font-mono">corpflats.com.br/tv</span> e digite abaixo o código exibido na tela da TV.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {pendingCodes.length > 0 && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex flex-wrap items-center gap-2 text-xs">
                    <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="font-semibold">TVs aguardando pareamento agora na rede:</span>
                    {pendingCodes.map((p: any) => (
                      <button
                        key={p.code}
                        type="button"
                        onClick={() => setPairCode(p.code)}
                        className="px-2.5 py-1 rounded-lg bg-[#091E26] text-[#E5C98B] font-mono font-bold border border-[#C5A059]/40"
                      >
                        Usar código {p.code}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <Label className="text-xs font-semibold">Apartamento (Flat)</Label>
                    <select
                      value={pairFlat}
                      onChange={(e) => setPairFlat(e.target.value)}
                      className="mt-1 w-full h-10 rounded-xl border border-border bg-background px-3 text-sm font-semibold"
                    >
                      {flats.map((f) => (
                        <option key={f.flatNumber} value={f.flatNumber}>
                          Flat {f.flatNumber} {f.paired ? "(Já pareado)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label className="text-xs font-semibold">Código de 6 Dígitos da TV</Label>
                    <Input
                      value={pairCode}
                      onChange={(e) => setPairCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="Ex: 482910"
                      className="mt-1 font-mono text-base tracking-widest rounded-xl"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold">Modelo / Identificação (Opcional)</Label>
                    <Input
                      value={pairDeviceName}
                      onChange={(e) => setPairDeviceName(e.target.value)}
                      placeholder="Ex: Xiaomi Box S 3ª Ger"
                      className="mt-1 rounded-xl"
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
                    className="h-10 bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold rounded-xl"
                  >
                    Vincular ao Flat {pairFlat}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Grade das 19 Unidades */}
            {isLoading ? (
              <p className="text-sm text-muted-foreground">Carregando status das 19 unidades...</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {flats.map((f) => (
                  <Card key={f.flatNumber} className="rounded-2xl border-border shadow-sm flex flex-col justify-between">
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-base font-extrabold flex items-center gap-2">
                          <span>Flat {f.flatNumber}</span>
                          {f.activeReservation?.isB2b && (
                            <Badge variant="outline" className="text-[10px] border-[#C5A059] text-[#0F3D4C] dark:text-[#E5C98B]">
                              B2B
                            </Badge>
                          )}
                        </CardTitle>
                        <div className="flex items-center gap-1.5">
                          {f.isOnline ? (
                            <Badge className="bg-emerald-600 text-white text-[10px]">TV Online</Badge>
                          ) : f.paired ? (
                            <Badge variant="secondary" className="text-[10px]">Pareada (Standby)</Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] text-muted-foreground">Não Pareada</Badge>
                          )}
                        </div>
                      </div>
                      <CardDescription className="text-xs">
                        {f.activeReservation ? (
                          <span className="font-medium text-foreground">
                            Hóspede: {f.activeReservation.guestName} ({f.activeReservation.code})
                          </span>
                        ) : (
                          <span>Sem hóspede em estadia hoje • {f.isFlatClean ? "Quarto Limpo" : "Em Preparação"}</span>
                        )}
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="space-y-3 pt-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>Wi-Fi: <strong className="text-foreground">{f.wifi?.ssid}</strong></span>
                        {f.isPlayingMusic && (
                          <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px]">
                            Tocando Ambiente
                          </Badge>
                        )}
                        {f.activeReservation?.dndActive && (
                          <Badge className="bg-red-600 text-white text-[10px]">
                            <BellOff className="w-3 h-3 mr-1" />
                            Não Perturbe
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setLocation(`/tv/${f.flatNumber}`)}
                          className="h-8 text-xs rounded-lg border-[#0F3D4C]/40"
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
                          className="h-8 text-xs rounded-lg"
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
                          className="h-8 text-xs rounded-lg"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                          Limpar Logins
                        </Button>
                        {f.paired && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => unpairMutation.mutate(f.flatNumber)}
                            className="h-8 text-xs text-destructive hover:text-destructive"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          {/* ── ABA 2: MÚSICA AMBIENTE & UPLOAD MP3 LOCAL ──────────────────── */}
          <TabsContent value="music" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card className="rounded-2xl">
                <CardHeader>
                  <CardTitle className="text-lg font-bold flex items-center gap-2">
                    <Volume2 className="w-5 h-5 text-[#0F3D4C] dark:text-[#C5A059]" />
                    <span>Gatilho Automático na Chegada do Hóspede</span>
                  </CardTitle>
                  <CardDescription>
                    A TV só desperta via HDMI-CEC e toca a playlist quando há check-in no dia, o horário liberado chegou e o quarto já está limpo pela governança.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between rounded-xl border border-border p-3.5">
                    <div>
                      <p className="font-bold text-sm">Música Ambiente Automática no Check-in</p>
                      <p className="text-xs text-muted-foreground">Desliga sozinha em standby se o hóspede demorar</p>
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
                          ? "bg-[#0F3D4C] text-white rounded-xl"
                          : "rounded-xl"
                      }
                    >
                      {settings.welcomeAmbienceEnabled !== false ? "Ativado" : "Desativado"}
                    </Button>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <Label className="text-xs font-semibold">Volume Inicial (%)</Label>
                      <Input
                        type="number"
                        min={5}
                        max={80}
                        defaultValue={settings.defaultVolume ?? 25}
                        onBlur={(e) => saveSettingsMutation.mutate({ defaultVolume: Number(e.target.value) || 25 })}
                        className="mt-1 rounded-xl"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Silêncio Após</Label>
                      <Input
                        type="time"
                        defaultValue={settings.quietHoursAfter || "21:30"}
                        onBlur={(e) => saveSettingsMutation.mutate({ quietHoursAfter: e.target.value })}
                        className="mt-1 rounded-xl"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Auto-Standby (min)</Label>
                      <Input
                        type="number"
                        min={30}
                        max={360}
                        defaultValue={settings.autoStandbyMinutes ?? 180}
                        onBlur={(e) =>
                          saveSettingsMutation.mutate({ autoStandbyMinutes: Number(e.target.value) || 180 })
                        }
                        className="mt-1 rounded-xl"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-2xl">
                <CardHeader>
                  <CardTitle className="text-lg font-bold flex items-center gap-2">
                    <Upload className="w-5 h-5 text-[#0F3D4C] dark:text-[#C5A059]" />
                    <span>Subir Arquivo MP3 para Cache Local nas 19 TVs</span>
                  </CardTitle>
                  <CardDescription>
                    Dê preferência a músicas instrumentais livres de direitos autorais (Royalty-Free) para isenção total de ECAD.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs font-semibold">Título da Faixa</Label>
                      <Input
                        value={trackTitle}
                        onChange={(e) => setTrackTitle(e.target.value)}
                        placeholder="Ex: Bossa Nova Recepção Suave"
                        className="mt-1 rounded-xl"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Artista / Estilo</Label>
                      <Input
                        value={trackArtist}
                        onChange={(e) => setTrackArtist(e.target.value)}
                        className="mt-1 rounded-xl"
                      />
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-semibold">Arquivo de Áudio (.mp3, .ogg, .wav até 18 MB)</Label>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".mp3,.ogg,.wav,.m4a,audio/*"
                      onChange={handleFilePick}
                      className="mt-1 block w-full text-xs text-muted-foreground file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#0F3D4C] file:text-white file:font-semibold"
                    />
                  </div>

                  <Button
                    disabled={uploadingTrack}
                    onClick={handleUploadTrack}
                    className="w-full bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold rounded-xl"
                  >
                    <Plus className="w-4 h-4 mr-1.5" />
                    {uploadingTrack ? "Enviando áudio..." : "Adicionar à Playlist das 19 TVs"}
                  </Button>
                </CardContent>
              </Card>
            </div>

            {/* Lista da Playlist Atual */}
            <Card className="rounded-2xl">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-bold">Faixas Cadastradas na Playlist Ambiente</CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-border">
                {playlist.map((track) => (
                  <div key={track.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-sm">{track.title}</p>
                        <Badge variant="outline" className="text-[10px]">
                          {track.audioUrl ? "MP3 Cache Offline" : "Instrumental Nativo"}
                        </Badge>
                        {track.active === false && (
                          <Badge variant="secondary" className="text-[10px]">Pausada</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">{track.artist}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {track.audioUrl && (
                        <audio controls src={track.audioUrl} className="h-8 w-44" preload="none" />
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleToggleTrack(track.id, track.active === false)}
                        className="h-8 text-xs rounded-lg"
                      >
                        {track.active === false ? "Ativar" : "Desativar"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDeleteTrack(track.id)}
                        className="h-8 text-xs text-destructive"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── ABA 3: IPTV CORPORATIVO (CLARO TV+ / ZAPPING) & WI-FI POR FLAT ── */}
          <TabsContent value="iptv" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card className="rounded-2xl">
                <CardHeader>
                  <CardTitle className="text-lg font-bold flex items-center gap-2">
                    <Radio className="w-5 h-5 text-[#0F3D4C] dark:text-[#C5A059]" />
                    <span>Operadora de Canais Fechados via Internet (IPTV B2B)</span>
                  </CardTitle>
                  <CardDescription>
                    Escolha qual aplicativo corporativo de TV por assinatura aparece em destaque como "TV Ao Vivo" na tela inicial das 19 unidades.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {IPTV_PRESETS.map((preset) => {
                    const isSelected = settings.iptvProvider?.packageName === preset.packageName;
                    return (
                      <div
                        key={preset.id}
                        className={`rounded-xl border p-4 flex items-center justify-between gap-3 ${
                          isSelected ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.05]" : "border-border"
                        }`}
                      >
                        <div>
                          <p className="font-bold text-sm flex items-center gap-2">
                            <span>{preset.name}</span>
                            {isSelected && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                          </p>
                          <p className="text-xs text-muted-foreground">{preset.subtitle}</p>
                          <p className="text-[11px] font-mono text-muted-foreground mt-0.5">{preset.packageName}</p>
                        </div>
                        <Button
                          size="sm"
                          onClick={() =>
                            saveSettingsMutation.mutate({
                              iptvProvider: { ...preset, enabled: true }
                            })
                          }
                          className="bg-[#0F3D4C] hover:bg-[#091E26] text-white rounded-xl"
                        >
                          {isSelected ? "Selecionado" : "Usar Este App"}
                        </Button>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>

              <Card className="rounded-2xl">
                <CardHeader>
                  <CardTitle className="text-lg font-bold flex items-center gap-2">
                    <Wifi className="w-5 h-5 text-[#0F3D4C] dark:text-[#C5A059]" />
                    <span>Rede Wi-Fi & Senha por Flat (QR Code da TV)</span>
                  </CardTitle>
                  <CardDescription>
                    Personalize o nome da rede (SSID) e a senha de cada flat para gerar o QR Code automático na TV.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label className="text-xs font-semibold">Selecionar Apartamento</Label>
                    <select
                      value={wifiDraftFlat}
                      onChange={(e) => {
                        const fn = e.target.value;
                        setWifiDraftFlat(fn);
                        const fObj = flats.find((x) => x.flatNumber === fn);
                        setWifiDraftSsid(fObj?.wifi?.ssid || "");
                        setWifiDraftPass(fObj?.wifi?.password || "");
                      }}
                      className="mt-1 w-full h-10 rounded-xl border border-border bg-background px-3 text-sm font-semibold"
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
                      <Label className="text-xs font-semibold">Nome do Wi-Fi (SSID)</Label>
                      <Input
                        value={wifiDraftSsid}
                        onChange={(e) => setWifiDraftSsid(e.target.value)}
                        placeholder={`CorpFlats Flat ${wifiDraftFlat}`}
                        className="mt-1 rounded-xl"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Senha do Wi-Fi</Label>
                      <Input
                        value={wifiDraftPass}
                        onChange={(e) => setWifiDraftPass(e.target.value)}
                        placeholder="Senha da rede"
                        className="mt-1 font-mono rounded-xl"
                      />
                    </div>
                  </div>

                  <Button
                    onClick={handleSaveFlatWifi}
                    className="w-full bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold rounded-xl"
                  >
                    Salvar Wi-Fi do Flat {wifiDraftFlat}
                  </Button>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </Shell>
  );
}
