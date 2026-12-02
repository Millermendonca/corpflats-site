import React, { useEffect, useMemo, useState } from "react";
import {
  MapPin,
  Navigation,
  ExternalLink,
  Car,
  Footprints,
  LocateFixed,
  Clock,
  Star,
  Sparkles,
  Sun,
  Moon,
  Cloud,
  CloudRain,
  CloudLightning,
  CloudSun,
  Droplets,
  Wind,
  Utensils,
  Stethoscope,
  ShoppingBag,
  Trees,
  Flag,
  Compass
} from "lucide-react";

export interface GoogleReviewSummaryData {
  text: string;
  languageCode?: string;
  disclosureText?: string;
  reviewsUri?: string | null;
  flagContentUri?: string | null;
}

interface GoogleMapsPublicConfig {
  placeId: string;
  hotelName: string;
  hotelAddress: string;
  coordinates: { latitude: number; longitude: number };
  googleMapsUrl: string;
  googleMapsDirectionsUrl: string;
  wazeUrl: string;
  embedEnabled: boolean;
  embedKey: string | null;
  staticMapPreviewUrl: string | null;
  solutionId: string;
  services: {
    placesNearby: boolean;
    routes: boolean;
    weather: boolean;
    staticMap: boolean;
    mapsEmbed: boolean;
  };
}

interface NearbyPlaceItem {
  id: string;
  name: string;
  typeLabel: string;
  address: string;
  rating: number | null;
  userRatingCount: number | null;
  openNow: boolean | null;
  todayHours: string | null;
  distanceMeters: number | null;
  distanceText: string | null;
  walkMinutes: number | null;
  googleMapsUri: string | null;
}

interface RouteEstimateData {
  ok: boolean;
  configured: boolean;
  originLabel: string;
  originAddressParam?: string;
  travelMode: "DRIVE" | "WALK";
  trafficAware?: boolean;
  distanceText?: string;
  durationText?: string;
  googleMapsDirectionsUrl: string;
  wazeUrl: string;
  error?: string;
}

export interface HotelWeatherData {
  ok: boolean;
  configured: boolean;
  city: string;
  isDaytime?: boolean;
  conditionType?: string;
  conditionLabel?: string;
  temperatureC?: number | null;
  feelsLikeC?: number | null;
  humidityPct?: number | null;
  uvIndex?: number | null;
  rainChancePct?: number;
  windKmh?: number | null;
  maxTemp24hC?: number | null;
  minTemp24hC?: number | null;
  forecast?: Array<{
    dateBr: string | null;
    conditionType: string;
    conditionLabel: string;
    maxTempC: number | null;
    minTempC: number | null;
    rainChancePct: number;
  }>;
}

const NEARBY_TABS = [
  { key: "restaurants", label: "Gastronomia", icon: Utensils },
  { key: "health", label: "Hospitais & Farmácias", icon: Stethoscope },
  { key: "essentials", label: "Mercados & Bancos", icon: ShoppingBag },
  { key: "leisure", label: "Lazer & Compras", icon: Trees }
] as const;

const ROUTE_PRESET_BUTTONS = [
  { key: "hospital_beda", label: "Hospital Dr. Beda", defaultMode: "WALK" as const },
  { key: "rodoviaria", label: "Rodoviária", defaultMode: "DRIVE" as const },
  { key: "aeroporto", label: "Aeroporto (CAW)", defaultMode: "DRIVE" as const },
  { key: "shopping", label: "Boulevard / BR-101", defaultMode: "DRIVE" as const },
  { key: "porto_acu", label: "Porto do Açu", defaultMode: "DRIVE" as const }
];

function renderWeatherIcon(conditionType?: string, isDaytime = true, className = "w-5 h-5") {
  const t = String(conditionType || "CLEAR").toUpperCase();
  if (t.includes("THUNDER")) return <CloudLightning className={className} />;
  if (t.includes("RAIN") || t.includes("SHOWER")) return <CloudRain className={className} />;
  if (t.includes("PARTLY") || t.includes("MOSTLY_CLEAR")) {
    return isDaytime ? <CloudSun className={className} /> : <Cloud className={className} />;
  }
  if (t.includes("CLOUD") || t.includes("FOG")) return <Cloud className={className} />;
  return isDaytime ? <Sun className={className} /> : <Moon className={className} />;
}

/**
 * 1. Resumo Oficial das Avaliações do Google (Places API New — reviewSummary)
 * Estética Hotel Boutique Executivo CorpFlats (#FAF7F2 / #E7E0D5 / #091E26 / #C5A059)
 * com todas as atribuições obrigatórias da Google Maps Platform.
 */
export function CorpFlatsReviewSummaryCard({
  summary
}: {
  summary?: GoogleReviewSummaryData | null;
}) {
  if (!summary?.text) return null;

  return (
    <div className="rounded-[22px] border border-[#C5A059]/45 bg-[#FAF7F2] p-4 sm:p-5 shadow-sm shadow-[#091E26]/5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#EFEAE2]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
              Síntese Oficial Google
            </span>
            <h3 className="text-xs sm:text-sm font-extrabold text-[#091E26]">
              O que os hóspedes mais destacam
            </h3>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#E7E0D5] text-[10.5px] font-bold text-[#5B6673]">
          <Sparkles className="w-3 h-3 text-[#C5A059]" />
          <span>{summary.disclosureText || "Resumido com o Gemini"}</span>
        </span>
      </div>

      <p className="text-xs sm:text-[13.5px] text-[#1E293B] leading-relaxed font-normal">
        {summary.text}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
        {summary.reviewsUri ? (
          <a
            href={summary.reviewsUri}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 font-bold text-[#0F3D4C] hover:text-[#091E26] transition-colors"
          >
            <span>Ler avaliações no Google Maps</span>
            <ExternalLink className="w-3 h-3 text-[#C5A059]" />
          </a>
        ) : (
          <span />
        )}

        {summary.flagContentUri && (
          <a
            href={summary.flagContentUri}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[#5B6673] hover:text-[#091E26] transition-colors"
          >
            <Flag className="w-3 h-3" />
            <span>Sinalizar resumo</span>
          </a>
        )}
      </div>
    </div>
  );
}

/**
 * 2. Widget de Clima Ao Vivo de Campos dos Goytacazes (Google Maps Platform Weather API)
 * Variantes:
 * - "portal": Card Hotel Boutique Executivo no Portal do Hóspede (/minha-reserva)
 * - "tv": Pílula translúcida integrada à barra superior da CorpFlats TV (/tv)
 */
export function CorpFlatsWeatherWidget({
  variant = "portal"
}: {
  variant?: "portal" | "tv";
}) {
  const [weather, setWeather] = useState<HotelWeatherData | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/public/google-maps/weather")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.ok && data?.temperatureC !== null && data?.temperatureC !== undefined) {
          setWeather(data);
        }
      })
      .catch(() => {});

    // Atualiza suavemente a cada 30 minutos (ideal para a TV ficar ligada o dia todo)
    const timer = setInterval(() => {
      fetch("/api/public/google-maps/weather")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data?.ok && data?.temperatureC !== null && data?.temperatureC !== undefined) {
            setWeather(data);
          }
        })
        .catch(() => {});
    }, 30 * 60 * 1000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (!weather || !weather.ok || weather.temperatureC === null || weather.temperatureC === undefined) {
    return null;
  }

  if (variant === "tv") {
    return (
      <div
        className="flex items-center gap-2.5 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl px-3.5 py-1.5 shadow-2xs"
        title={`Clima ao vivo em ${weather.city}`}
      >
        <div className="w-8 h-8 rounded-xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 flex items-center justify-center shrink-0">
          {renderWeatherIcon(weather.conditionType, weather.isDaytime, "w-4 h-4")}
        </div>
        <div className="leading-tight">
          <div className="flex items-baseline gap-1.5">
            <span className="text-base font-extrabold text-[#091E26] font-mono">
              {weather.temperatureC}°C
            </span>
            {weather.rainChancePct !== undefined && weather.rainChancePct >= 20 && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#0F3D4C]">
                <Droplets className="w-2.5 h-2.5 text-[#C5A059]" />
                {weather.rainChancePct}%
              </span>
            )}
          </div>
          <p className="text-[10.5px] font-bold text-[#8C6D32] truncate max-w-[140px]">
            {weather.conditionLabel}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-5 shadow-sm shadow-[#091E26]/5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 flex items-center justify-center shrink-0 shadow-xs">
            {renderWeatherIcon(weather.conditionType, weather.isDaytime, "w-5 h-5")}
          </div>
          <div className="min-w-0">
            <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
              Clima Agora • Campos dos Goytacazes
            </span>
            <div className="flex items-baseline gap-2 flex-wrap">
              <strong className="text-2xl font-extrabold text-[#091E26] font-mono tracking-tight">
                {weather.temperatureC}°C
              </strong>
              <span className="text-xs font-bold text-[#0F3D4C]">{weather.conditionLabel}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-[#5B6673]">
          {weather.feelsLikeC !== null && weather.feelsLikeC !== undefined && (
            <span className="px-2.5 py-1 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5]">
              Sensação {weather.feelsLikeC}°C
            </span>
          )}
          {weather.rainChancePct !== undefined && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5]">
              <Droplets className="w-3 h-3 text-[#C5A059]" />
              <span>Chuva {weather.rainChancePct}%</span>
            </span>
          )}
          {weather.windKmh !== null && weather.windKmh !== undefined && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5]">
              <Wind className="w-3 h-3 text-[#0F3D4C]" />
              <span>{weather.windKmh} km/h</span>
            </span>
          )}
        </div>
      </div>

      {Array.isArray(weather.forecast) && weather.forecast.length > 0 && (
        <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-[#EFEAE2]">
          {weather.forecast.map((day, i) => (
            <div
              key={i}
              className="p-2.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] flex flex-col gap-1"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10.5px] font-extrabold text-[#091E26]">
                  {i === 0 ? "Hoje" : i === 1 ? "Amanhã" : day.dateBr || `Dia ${i + 1}`}
                </span>
                <span className="text-[#0F3D4C]">
                  {renderWeatherIcon(day.conditionType, true, "w-3.5 h-3.5")}
                </span>
              </div>
              <div className="flex items-baseline gap-1 font-mono text-xs font-extrabold text-[#0F3D4C]">
                <span>{day.maxTempC !== null ? `${day.maxTempC}°` : "--"}</span>
                <span className="text-[10.5px] font-semibold text-[#5B6673]">
                  / {day.minTempC !== null ? `${day.minTempC}°` : "--"}
                </span>
              </div>
              <span className="text-[10px] text-[#5B6673] truncate">{day.conditionLabel}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 3. Explorador de Localização, Mapa Interativo, Rotas com Trânsito e Guia do Entorno
 * Estética Hotel Boutique Executivo CorpFlats (gêmea ao Café da Manhã e Frigobar).
 */
export function CorpFlatsLocationExplorer({
  variant = "site",
  googleMapsUrlFallback = "https://share.google/LHu3541d5lhkdvbL2",
  hotelAddressFallback = "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ"
}: {
  variant?: "site" | "portal";
  googleMapsUrlFallback?: string;
  hotelAddressFallback?: string;
}) {
  const [mapsCfg, setMapsCfg] = useState<GoogleMapsPublicConfig | null>(null);
  const [activePanel, setActivePanel] = useState<"map" | "routes" | "nearby">(
    variant === "portal" ? "routes" : "nearby"
  );

  // Estado de Rotas (Routes API)
  const [selectedPreset, setSelectedPreset] = useState<string>("rodoviaria");
  const [travelMode, setTravelMode] = useState<"DRIVE" | "WALK">("DRIVE");
  const [geoOrigin, setGeoOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [routeData, setRouteData] = useState<RouteEstimateData | null>(null);
  const [loadingRoute, setLoadingRoute] = useState(false);

  // Estado do Guia do Entorno (Places API New — Nearby Search)
  const [nearbyCategory, setNearbyCategory] = useState<string>("restaurants");
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyPlaceItem[]>([]);
  const [nearbyConfigured, setNearbyConfigured] = useState<boolean>(false);
  const [loadingNearby, setLoadingNearby] = useState<boolean>(false);
  const [staticImgFailed, setStaticImgFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/public/google-maps/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setMapsCfg(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Carrega Nearby Places ao abrir aba ou mudar categoria (somente se backend tiver chave configurada)
  useEffect(() => {
    if (!mapsCfg?.services?.placesNearby) return;
    let active = true;
    setLoadingNearby(true);
    fetch(`/api/public/google-maps/nearby?category=${encodeURIComponent(nearbyCategory)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setNearbyConfigured(Boolean(data.configured));
        setNearbyPlaces(Array.isArray(data.places) ? data.places : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingNearby(false);
      });
    return () => {
      active = false;
    };
  }, [mapsCfg?.services?.placesNearby, nearbyCategory]);

  // Carrega rota ao vivo (Routes API) quando preset / GPS / modo muda
  useEffect(() => {
    if (!mapsCfg) return;
    let active = true;
    setLoadingRoute(true);
    const params = new URLSearchParams();
    params.set("mode", travelMode);
    if (geoOrigin) {
      params.set("originLat", String(geoOrigin.lat));
      params.set("originLng", String(geoOrigin.lng));
    } else {
      params.set("preset", selectedPreset);
    }

    fetch(`/api/public/google-maps/route?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setRouteData(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingRoute(false);
      });
    return () => {
      active = false;
    };
  }, [mapsCfg, selectedPreset, travelMode, geoOrigin]);

  const handleUseMyLocation = () => {
    setGpsError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsError("Geolocalização não disponível neste navegador.");
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoOrigin({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocatingGps(false);
      },
      () => {
        setGpsError("Permissão de localização não autorizada. Selecione um ponto de referência abaixo.");
        setLocatingGps(false);
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 }
    );
  };

  // URL oficial do Maps Embed API (quando GOOGLE_MAPS_BROWSER_KEY estiver configurada)
  const embedSrc = useMemo(() => {
    if (!mapsCfg?.embedEnabled || !mapsCfg?.embedKey) return null;
    const sol = mapsCfg.solutionId || "gmp_git_agentskills_v1";
    const key = encodeURIComponent(mapsCfg.embedKey);
    const placeId = encodeURIComponent(mapsCfg.placeId || "ChIJV6u4FRTVvQARAKQO7n-p-BA");

    if (activePanel === "routes" && (geoOrigin || routeData?.originAddressParam)) {
      const originParam = geoOrigin
        ? `${geoOrigin.lat.toFixed(6)},${geoOrigin.lng.toFixed(6)}`
        : routeData?.originAddressParam || "Rodoviária Roberto Silveira, Campos dos Goytacazes - RJ";
      const modeParam = travelMode === "WALK" ? "walking" : "driving";
      return `https://www.google.com/maps/embed/v1/directions?key=${key}&origin=${encodeURIComponent(originParam)}&destination=place_id:${placeId}&mode=${modeParam}&language=pt-BR&region=BR&solution_id=${sol}`;
    }

    if (activePanel === "nearby") {
      const queryByCat: Record<string, string> = {
        restaurants: "restaurantes e cafes perto de Rua Conselheiro Otaviano 209 Campos dos Goytacazes",
        health: "hospitais e farmacias perto de Rua Conselheiro Otaviano 209 Campos dos Goytacazes",
        essentials: "supermercados e bancos perto de Rua Conselheiro Otaviano 209 Campos dos Goytacazes",
        leisure: "parques e shoppings perto de Rua Conselheiro Otaviano 209 Campos dos Goytacazes"
      };
      const q = queryByCat[nearbyCategory] || queryByCat.restaurants;
      return `https://www.google.com/maps/embed/v1/search?key=${key}&q=${encodeURIComponent(q)}&zoom=16&language=pt-BR&region=BR&solution_id=${sol}`;
    }

    return `https://www.google.com/maps/embed/v1/place?key=${key}&q=place_id:${placeId}&zoom=16&language=pt-BR&region=BR&solution_id=${sol}`;
  }, [mapsCfg, activePanel, geoOrigin, routeData?.originAddressParam, travelMode, nearbyCategory]);

  const googleMapsLink = mapsCfg?.googleMapsUrl || googleMapsUrlFallback;
  const directionsLink =
    routeData?.googleMapsDirectionsUrl ||
    mapsCfg?.googleMapsDirectionsUrl ||
    googleMapsLink;
  const wazeLink =
    routeData?.wazeUrl ||
    mapsCfg?.wazeUrl ||
    `https://waze.com/ul?q=${encodeURIComponent(hotelAddressFallback)}&navigate=yes`;

  const hasLiveNearby = Boolean(mapsCfg?.services?.placesNearby);
  const hasLiveRoutes = Boolean(mapsCfg?.services?.routes);

  return (
    <div className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
      {/* Cabeçalho Boutique */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#EFEAE2]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/40 flex items-center justify-center shrink-0">
            <MapPin className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
              Localização &amp; Mobilidade • Edifício Soho
            </span>
            <h3 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight truncate">
              {variant === "portal" ? "Localização, Rotas & Guia do Entorno" : "Mapa Interativo, Rotas & Entorno"}
            </h3>
            <p className="text-xs text-[#5B6673] truncate">
              {mapsCfg?.hotelAddress || hotelAddressFallback}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-[11px] font-bold shrink-0">
          <Compass className="w-3.5 h-3.5 text-[#C5A059]" />
          <span>Centro • Portaria 24h</span>
        </span>
      </div>

      {/* Barra Segmentada Boutique (gêmea ao seletor do Café e Frigobar) */}
      <div className="grid grid-cols-3 gap-1.5 p-1.5 rounded-2xl bg-[#F4EFE7] border border-[#E7E0D5]">
        <button
          type="button"
          onClick={() => setActivePanel("nearby")}
          className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all min-h-[38px] flex items-center justify-center gap-1.5 ${
            activePanel === "nearby"
              ? "bg-[#091E26] text-[#E5C98B] shadow-xs"
              : "text-[#5B6673] hover:text-[#091E26] hover:bg-white/60"
          }`}
        >
          <Utensils className="w-3.5 h-3.5 shrink-0" />
          <span>Entorno</span>
        </button>
        <button
          type="button"
          onClick={() => setActivePanel("routes")}
          className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all min-h-[38px] flex items-center justify-center gap-1.5 ${
            activePanel === "routes"
              ? "bg-[#091E26] text-[#E5C98B] shadow-xs"
              : "text-[#5B6673] hover:text-[#091E26] hover:bg-white/60"
          }`}
        >
          <Navigation className="w-3.5 h-3.5 shrink-0" />
          <span>Rotas &amp; Tempo</span>
        </button>
        <button
          type="button"
          onClick={() => setActivePanel("map")}
          className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all min-h-[38px] flex items-center justify-center gap-1.5 ${
            activePanel === "map"
              ? "bg-[#091E26] text-[#E5C98B] shadow-xs"
              : "text-[#5B6673] hover:text-[#091E26] hover:bg-white/60"
          }`}
        >
          <MapPin className="w-3.5 h-3.5 shrink-0" />
          <span>Ver no Mapa</span>
        </button>
      </div>

      {/* Área do Mapa Interativo (Maps Embed API ou Preview Estático Server-Side) */}
      {(embedSrc || (mapsCfg?.staticMapPreviewUrl && !staticImgFailed)) && (
        <div className="relative rounded-2xl overflow-hidden border border-[#E7E0D5] bg-[#FAF7F2]">
          {embedSrc ? (
            <iframe
              title="Mapa Interativo CorpFlats — Edifício Soho Residence Service"
              src={embedSrc}
              width="100%"
              height="300"
              loading="lazy"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="w-full h-[260px] sm:h-[310px] border-0 block"
            />
          ) : (
            <a
              href={googleMapsLink}
              target="_blank"
              rel="noreferrer"
              className="block relative group"
            >
              <img
                src={mapsCfg?.staticMapPreviewUrl || ""}
                alt="Mapa da localização da CorpFlats no Centro de Campos dos Goytacazes"
                loading="lazy"
                onError={() => setStaticImgFailed(true)}
                className="w-full h-[220px] sm:h-[260px] object-cover block transition-transform duration-300 group-hover:scale-[1.01]"
              />
              <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#091E26]/90 text-[#E5C98B] border border-[#C5A059]/50 text-[11px] font-bold backdrop-blur-sm shadow-md">
                <span>Abrir mapa interativo</span>
                <ExternalLink className="w-3 h-3" />
              </span>
            </a>
          )}
        </div>
      )}

      {/* PAINEL A: Rotas & Tempo Real até a Garagem (Routes API) */}
      {activePanel === "routes" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#0F3D4C]">
              Calcular trajeto até a garagem coberta
            </span>

            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4EFE7] border border-[#E7E0D5]">
              <button
                type="button"
                onClick={() => setTravelMode("DRIVE")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                  travelMode === "DRIVE"
                    ? "bg-[#0F3D4C] text-white shadow-2xs"
                    : "text-[#5B6673] hover:text-[#091E26]"
                }`}
              >
                <Car className="w-3 h-3" />
                <span>Carro</span>
              </button>
              <button
                type="button"
                onClick={() => setTravelMode("WALK")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                  travelMode === "WALK"
                    ? "bg-[#0F3D4C] text-white shadow-2xs"
                    : "text-[#5B6673] hover:text-[#091E26]"
                }`}
              >
                <Footprints className="w-3 h-3" />
                <span>A pé</span>
              </button>
            </div>
          </div>

          {/* Pílulas de Origem Rápida + GPS */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleUseMyLocation}
              disabled={locatingGps}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-bold border transition-all min-h-[34px] ${
                geoOrigin
                  ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                  : "bg-[#091E26] text-[#E5C98B] border-[#C5A059]/50 hover:brightness-110"
              }`}
            >
              <LocateFixed className={`w-3.5 h-3.5 ${locatingGps ? "animate-spin" : ""}`} />
              <span>{locatingGps ? "Localizando..." : "Minha localização"}</span>
            </button>

            {ROUTE_PRESET_BUTTONS.map((p) => {
              const isSelected = !geoOrigin && selectedPreset === p.key;
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => {
                    setGeoOrigin(null);
                    setGpsError(null);
                    setSelectedPreset(p.key);
                    setTravelMode(p.defaultMode);
                  }}
                  className={`px-3 py-1.5 rounded-full text-[11.5px] font-bold border transition-all min-h-[34px] ${
                    isSelected
                      ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                      : "bg-[#FAF7F2] text-[#1E293B] border-[#E7E0D5] hover:border-[#C5A059] hover:bg-white"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {gpsError && (
            <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              {gpsError}
            </p>
          )}

          {/* Card Resultado da Rota */}
          <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8C6D32] block">
                {routeData?.originLabel || "Trajeto selecionado"} → Soho Residence
              </span>
              {loadingRoute && hasLiveRoutes ? (
                <p className="text-xs font-bold text-[#5B6673] animate-pulse">
                  Calculando rota com trânsito em tempo real...
                </p>
              ) : routeData?.ok && routeData?.durationText ? (
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <strong className="text-xl sm:text-2xl font-extrabold text-[#091E26] font-mono">
                    {routeData.durationText}
                  </strong>
                  {routeData.distanceText && (
                    <span className="text-xs font-bold text-[#0F3D4C]">
                      ({routeData.distanceText})
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                    <Clock className="w-3 h-3" />
                    <span>{travelMode === "DRIVE" ? "Com trânsito ao vivo" : "Caminhando"}</span>
                  </span>
                </div>
              ) : (
                <p className="text-xs text-[#5B6673] leading-snug">
                  Toque em <strong>Traçar Rota no Google Maps</strong> ou <strong>Waze</strong> para navegação curva a curva até a portaria 24h e garagem coberta.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={directionsLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-bold text-xs shadow-sm transition-all min-h-[40px]"
              >
                <Navigation className="w-3.5 h-3.5 text-[#E5C98B]" />
                <span>Traçar Rota</span>
              </a>
              <a
                href={wazeLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5] hover:border-[#C5A059] font-bold text-xs transition-all min-h-[40px]"
              >
                <span>Waze</span>
                <ExternalLink className="w-3 h-3 text-[#C5A059]" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* PAINEL B: Guia do Entorno Ao Vivo (Places API New — Nearby Search) */}
      {activePanel === "nearby" && (
        <div className="space-y-3">
          {hasLiveNearby ? (
            <>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {NEARBY_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = nearbyCategory === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setNearbyCategory(tab.key)}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-bold border transition-all min-h-[34px] ${
                        isActive
                          ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-2xs"
                          : "bg-[#FAF7F2] text-[#1E293B] border-[#E7E0D5] hover:border-[#C5A059] hover:bg-white"
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${isActive ? "text-[#E5C98B]" : "text-[#8C6D32]"}`} />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {loadingNearby ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[0, 1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-[88px] rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] animate-pulse"
                    />
                  ))}
                </div>
              ) : nearbyConfigured && nearbyPlaces.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {nearbyPlaces.slice(0, 6).map((place) => (
                    <a
                      key={place.id}
                      href={place.googleMapsUri || googleMapsLink}
                      target="_blank"
                      rel="noreferrer"
                      className="group p-3.5 rounded-2xl border border-[#E7E0D5] bg-[#FAF7F2]/70 hover:bg-white hover:border-[#C5A059] transition-all flex flex-col justify-between gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-xs sm:text-[13px] font-extrabold text-[#091E26] group-hover:text-[#0F3D4C] truncate">
                            {place.name}
                          </h4>
                          <span className="text-[10.5px] text-[#5B6673] block truncate">
                            {place.typeLabel}
                            {place.distanceText ? ` • ${place.distanceText}` : ""}
                            {place.walkMinutes ? ` (~${place.walkMinutes} min a pé)` : ""}
                          </span>
                        </div>

                        {place.openNow !== null && (
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                              place.openNow
                                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                : "bg-rose-50 text-rose-800 border-rose-200"
                            }`}
                          >
                            {place.openNow ? "Aberto agora" : "Fechado"}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#5B6673]">
                        <span className="truncate">
                          {place.todayHours ? `Hoje: ${place.todayHours}` : place.address}
                        </span>
                        {place.rating !== null && (
                          <span className="inline-flex items-center gap-0.5 font-extrabold text-[#091E26] shrink-0">
                            <Star className="w-3 h-3 fill-[#C5A059] text-[#C5A059]" />
                            <span>{place.rating.toFixed(1).replace(".", ",")}</span>
                          </span>
                        )}
                      </div>
                    </a>
                  ))}
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] text-xs text-[#5B6673]">
                  Explore restaurantes, farmácias, hospitais e mercados ao redor do Soho Residence diretamente no Google Maps.
                </div>
              )}
            </>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8C6D32]">
                  Saúde • 80 m
                </span>
                <p className="text-xs font-extrabold text-[#091E26]">Hospital Geral Dr. Beda</p>
                <p className="text-[11px] text-[#5B6673]">Na mesma calçada, a 1 min a pé.</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8C6D32]">
                  Gastronomia &amp; Conveniência
                </span>
                <p className="text-xs font-extrabold text-[#091E26]">Restaurantes, Mercados &amp; Farmácias</p>
                <p className="text-[11px] text-[#5B6673]">Opções no próprio edifício e no quarteirão.</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8C6D32]">
                  Acesso Rápido
                </span>
                <p className="text-xs font-extrabold text-[#091E26]">Garagem Coberta Inclusa</p>
                <p className="text-[11px] text-[#5B6673]">Saída ágil para BR-101, Fórum e Porto do Açu.</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Rodapé de Ações Rápidas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
        <a
          href={googleMapsLink}
          target="_blank"
          rel="noreferrer"
          className="py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/45 font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all min-h-[42px]"
        >
          <MapPin className="w-4 h-4 text-[#E5C98B] shrink-0" />
          <span>Abrir no Google Maps</span>
          <ExternalLink className="w-3.5 h-3.5 opacity-80 shrink-0" />
        </a>

        <a
          href={wazeLink}
          target="_blank"
          rel="noreferrer"
          className="py-2.5 px-4 rounded-xl bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5] hover:border-[#C5A059] font-bold text-xs flex items-center justify-center gap-2 transition-all min-h-[42px]"
        >
          <Navigation className="w-4 h-4 text-[#C5A059] shrink-0" />
          <span>Navegar pelo Waze</span>
          <ExternalLink className="w-3.5 h-3.5 opacity-70 shrink-0" />
        </a>
      </div>
    </div>
  );
}
