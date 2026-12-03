/**
 * artifacts/api-server/google-maps-platform-service.mjs
 *
 * Hub unificado server-side da Google Maps Platform para a CorpFlats (Edifício Soho Residence):
 * 1. Places API (New) Nearby Search — Guia do entorno com horários reais de funcionamento
 *    Doc: https://developers.google.com/maps/documentation/places/web-service/nearby-search?utm_campaign=gmp_git_agentskills_v1
 * 2. Routes API (v2:computeRoutes) — Tempo real com trânsito e distância até o flat/garagem
 *    Doc: https://developers.google.com/maps/documentation/routes/compute_route_directions?utm_campaign=gmp_git_agentskills_v1
 * 3. Weather API (currentConditions + forecast/days) — Clima ao vivo em Campos dos Goytacazes (Portal & TV)
 *    Doc: https://developers.google.com/maps/documentation/weather/overview?utm_campaign=gmp_git_agentskills_v1
 * 4. Maps Static API — Proxy server-side de mini-mapa para e-mails transacionais (sem expor API key no HTML)
 *    Doc: https://developers.google.com/maps/documentation/maps-static/overview?utm_campaign=gmp_git_agentskills_v1
 * 5. Maps Embed API — Configuração segura de chave pública restrita por HTTP referrer (uso gratuito ilimitado)
 *    Doc: https://developers.google.com/maps/documentation/embed/get-started?utm_campaign=gmp_git_agentskills_v1
 *
 * Conformidade com os Termos de Serviço do Google Maps Platform:
 * - Todas as chamadas REST (Places, Routes, Weather, Static) ocorrem server-side com
 *   cabeçalho/parâmetro de atribuição `gmp_git_agentskills_v1` e `X-Goog-FieldMask` mínimo.
 * - Caches estritamente voláteis em memória com TTL curto (15 min a 24h), sem persistência definitiva em banco.
 * - Nenhum conteúdo do Google Maps Platform é usado para treinar ou ajustar modelos de IA.
 */

import {
  DEFAULT_CORPFLATS_PLACE_ID,
  GOOGLE_MAPS_SOLUTION_ID,
  resolveGooglePlacesApiKey,
  resolveGooglePlaceId,
  getLiveGooglePlaceLocation
} from "./google-places-reviews-service.mjs";

export const HOTEL_OFFICIAL_ADDRESS =
  "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ, 28010-140";
export const HOTEL_OFFICIAL_NAME = "CorpFlats — Edifício Soho Residence Service";

// Coordenadas padrão já registradas em seo-prerender.mjs (substituídas dinamicamente pelas coordenadas ao vivo do Place Details)
const FALLBACK_HOTEL_COORDS = {
  latitude: -21.7584,
  longitude: -41.3262
};

const REQUEST_TIMEOUT_MS = 12000;
const NEARBY_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h em memória
const ROUTES_CACHE_TTL_MS = 15 * 60 * 1000; // 15 min em memória (trânsito ao vivo)
const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000; // 30 min em memória
const STATIC_MAP_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h em memória

const nearbyCache = new Map();
const routesCache = new Map();
let weatherCache = null;
const staticMapCache = new Map();

const NEARBY_CATEGORIES = {
  restaurants: {
    key: "restaurants",
    label: "Gastronomia & Cafés",
    includedTypes: ["restaurant", "cafe", "bakery"],
    radiusMeters: 900,
    maxResultCount: 8
  },
  health: {
    key: "health",
    label: "Hospitais & Farmácias",
    includedTypes: ["hospital", "pharmacy", "drugstore"],
    radiusMeters: 1200,
    maxResultCount: 8
  },
  essentials: {
    key: "essentials",
    label: "Mercados & Bancos",
    includedTypes: ["supermarket", "grocery_store", "convenience_store", "bank", "atm"],
    radiusMeters: 1000,
    maxResultCount: 8
  },
  leisure: {
    key: "leisure",
    label: "Lazer & Compras",
    includedTypes: ["park", "shopping_mall", "gym"],
    radiusMeters: 2500,
    maxResultCount: 6
  }
};

export const ROUTE_ORIGIN_PRESETS = {
  hospital_beda: {
    key: "hospital_beda",
    label: "Hospital Dr. Beda",
    address: "Hospital Geral Dr. Beda, Rua Conselheiro Otaviano, 129, Centro, Campos dos Goytacazes - RJ",
    defaultMode: "WALK"
  },
  rodoviaria: {
    key: "rodoviaria",
    label: "Rodoviária",
    address: "Rodoviária Roberto Silveira, Campos dos Goytacazes - RJ",
    defaultMode: "DRIVE"
  },
  aeroporto: {
    key: "aeroporto",
    label: "Aeroporto (CAW)",
    address: "Aeroporto Bartolomeu Lysandro, Campos dos Goytacazes - RJ",
    defaultMode: "DRIVE"
  },
  shopping: {
    key: "shopping",
    label: "Boulevard / BR-101",
    address: "Boulevard Shopping Campos, Campos dos Goytacazes - RJ",
    defaultMode: "DRIVE"
  },
  porto_acu: {
    key: "porto_acu",
    label: "Porto do Açu",
    address: "Porto do Açu, São João da Barra - RJ",
    defaultMode: "DRIVE"
  }
};

const WEATHER_CONDITION_PT = {
  CLEAR: "Céu limpo",
  MOSTLY_CLEAR: "Quase limpo",
  PARTLY_CLOUDY: "Parcialmente nublado",
  MOSTLY_CLOUDY: "Predominantemente nublado",
  CLOUDY: "Nublado",
  WINDY: "Ventando",
  WIND_AND_RAIN: "Vento e chuva",
  LIGHT_RAIN_SHOWERS: "Pancadas leves",
  CHANCE_OF_SHOWERS: "Possibilidade de chuva",
  SCATTERED_SHOWERS: "Chuvas isoladas",
  RAIN_SHOWERS: "Pancadas de chuva",
  HEAVY_RAIN_SHOWERS: "Pancadas fortes",
  LIGHT_TO_MODERATE_RAIN: "Chuva leve a moderada",
  MODERATE_TO_HEAVY_RAIN: "Chuva moderada a forte",
  RAIN: "Chuva",
  LIGHT_RAIN: "Chuva fraca",
  HEAVY_RAIN: "Chuva forte",
  THUNDERSTORM: "Tempestade",
  THUNDERSHOWER: "Chuva com trovoadas",
  LIGHT_THUNDERSTORM_RAIN: "Chuva leve com trovoadas",
  SCATTERED_THUNDERSTORMS: "Trovoadas isoladas",
  HEAVY_THUNDERSTORM: "Tempestade forte",
  FOG: "Neblina"
};

export function resolveGoogleMapsBrowserKey() {
  const key = String(process.env.GOOGLE_MAPS_BROWSER_KEY || "").trim();
  return key || null;
}

export function isGoogleMapsServerKeyConfigured() {
  return Boolean(resolveGooglePlacesApiKey());
}

export function resolveActiveHotelCoordinates() {
  const live = getLiveGooglePlaceLocation();
  if (live && Number.isFinite(live.latitude) && Number.isFinite(live.longitude)) {
    return live;
  }
  return FALLBACK_HOTEL_COORDS;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function formatMetersPt(meters) {
  const m = Math.max(0, Math.round(Number(meters) || 0));
  if (m < 1000) return `${m} m`;
  return `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

function formatDurationSecondsPt(totalSeconds) {
  const sec = Math.max(60, Math.round(Number(totalSeconds) || 0));
  const mins = Math.round(sec / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${h}h ${rem}min` : `${h}h`;
}

function parseDurationStringSeconds(durStr) {
  const m = String(durStr || "").match(/^(\d+(?:\.\d+)?)s$/i);
  return m ? Math.round(Number(m[1])) : null;
}

function getBrasiliaWeekdayIndex() {
  try {
    const brNow = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
    const jsDay = brNow.getDay(); // 0 = Sunday ... 6 = Saturday
    // Google weekdayDescriptions array starts on Monday (index 0 = Monday ... 6 = Sunday)
    return jsDay === 0 ? 6 : jsDay - 1;
  } catch {
    return 0;
  }
}

export function clearGoogleMapsPlatformCachesForTests() {
  nearbyCache.clear();
  routesCache.clear();
  weatherCache = null;
  staticMapCache.clear();
}

/**
 * 1. Configuração pública segura para o frontend (NUNCA expõe a chave server-side).
 */
export function getPublicGoogleMapsConfig(db = null) {
  const serverKeyConfigured = isGoogleMapsServerKeyConfigured();
  const browserKey = resolveGoogleMapsBrowserKey();
  const placeId = resolveGooglePlaceId(db);
  const coords = resolveActiveHotelCoordinates();
  const googleMapsUrl =
    db?.siteConfig?.branding?.googleMapsUrl ||
    db?.settings?.googleMapsUrl ||
    "https://share.google/LHu3541d5lhkdvbL2";

  return {
    placeId,
    hotelName: HOTEL_OFFICIAL_NAME,
    hotelAddress: HOTEL_OFFICIAL_ADDRESS,
    coordinates: coords,
    googleMapsUrl,
    googleMapsDirectionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(HOTEL_OFFICIAL_ADDRESS)}&destination_place_id=${encodeURIComponent(placeId)}`,
    wazeUrl: `https://waze.com/ul?q=${encodeURIComponent(HOTEL_OFFICIAL_ADDRESS)}&navigate=yes`,
    embedEnabled: Boolean(browserKey),
    embedKey: browserKey,
    staticMapPreviewUrl: serverKeyConfigured ? "/api/public/google-maps/static-map?size=640x320" : null,
    solutionId: GOOGLE_MAPS_SOLUTION_ID,
    presets: Object.values(ROUTE_ORIGIN_PRESETS).map((p) => ({
      key: p.key,
      label: p.label,
      defaultMode: p.defaultMode
    })),
    categories: Object.values(NEARBY_CATEGORIES).map((c) => ({
      key: c.key,
      label: c.label
    })),
    services: {
      placesNearby: serverKeyConfigured,
      routes: serverKeyConfigured,
      weather: serverKeyConfigured,
      staticMap: serverKeyConfigured,
      mapsEmbed: Boolean(browserKey)
    }
  };
}

/**
 * 2. Places API (New) — Nearby Search para Guia do Entorno com horários reais.
 */
export async function fetchNearbyPlacesForHotel({
  category = "restaurants",
  fetchImpl = globalThis.fetch
} = {}) {
  const cat = NEARBY_CATEGORIES[category] || NEARBY_CATEGORIES.restaurants;
  const apiKey = resolveGooglePlacesApiKey();
  const nowMs = Date.now();

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      category: cat.key,
      label: cat.label,
      places: []
    };
  }

  const cached = nearbyCache.get(cat.key);
  if (cached && cached.expiresAtMs > nowMs) {
    return {
      ok: true,
      configured: true,
      cached: true,
      category: cat.key,
      label: cat.label,
      fetchedAt: cached.fetchedAt,
      places: cached.places
    };
  }

  const center = resolveActiveHotelCoordinates();
  const fieldMask = [
    "places.id",
    "places.displayName",
    "places.primaryTypeDisplayName",
    "places.shortFormattedAddress",
    "places.location",
    "places.rating",
    "places.userRatingCount",
    "places.googleMapsUri",
    "places.currentOpeningHours.openNow",
    "places.currentOpeningHours.weekdayDescriptions"
  ].join(",");

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

  try {
    const response = await fetchImpl("https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-Maps-Solution-ID": GOOGLE_MAPS_SOLUTION_ID,
        "X-Goog-FieldMask": fieldMask
      },
      body: JSON.stringify({
        includedTypes: cat.includedTypes,
        maxResultCount: cat.maxResultCount,
        rankPreference: "DISTANCE",
        languageCode: "pt-BR",
        regionCode: "BR",
        locationRestriction: {
          circle: {
            center: {
              latitude: center.latitude,
              longitude: center.longitude
            },
            radius: cat.radiusMeters
          }
        }
      }),
      ...(controller ? { signal: controller.signal } : {})
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        ok: false,
        configured: true,
        category: cat.key,
        label: cat.label,
        error: `Places Nearby HTTP ${response.status}: ${errText.slice(0, 160)}`,
        places: []
      };
    }

    const data = await response.json();
    const rawPlaces = Array.isArray(data?.places) ? data.places : [];
    const todayIdx = getBrasiliaWeekdayIndex();

    const places = rawPlaces
      .filter((p) => p && p.id && p.id !== DEFAULT_CORPFLATS_PLACE_ID && p.displayName?.text)
      .map((p) => {
        const lat = Number(p.location?.latitude);
        const lng = Number(p.location?.longitude);
        const distMeters =
          Number.isFinite(lat) && Number.isFinite(lng)
            ? haversineMeters(center.latitude, center.longitude, lat, lng)
            : null;
        const walkMins = distMeters !== null ? Math.max(1, Math.round(distMeters / 75)) : null;
        const weekdayDescriptions = Array.isArray(p.currentOpeningHours?.weekdayDescriptions)
          ? p.currentOpeningHours.weekdayDescriptions
          : [];
        const todayHoursRaw = weekdayDescriptions[todayIdx] || null;
        const todayHours = todayHoursRaw ? String(todayHoursRaw).replace(/^[^:]+:\s*/, "").trim() : null;

        return {
          id: p.id,
          name: String(p.displayName.text).trim(),
          typeLabel: String(p.primaryTypeDisplayName?.text || cat.label).trim(),
          address: String(p.shortFormattedAddress || "").trim(),
          rating: Number.isFinite(Number(p.rating)) ? Math.round(Number(p.rating) * 10) / 10 : null,
          userRatingCount: Number.isFinite(Number(p.userRatingCount)) ? Math.round(Number(p.userRatingCount)) : null,
          openNow: typeof p.currentOpeningHours?.openNow === "boolean" ? p.currentOpeningHours.openNow : null,
          todayHours,
          distanceMeters: distMeters,
          distanceText: distMeters !== null ? formatMetersPt(distMeters) : null,
          walkMinutes: walkMins,
          googleMapsUri: String(p.googleMapsUri || "").trim() || null
        };
      });

    const fetchedAt = new Date().toISOString();
    nearbyCache.set(cat.key, {
      fetchedAt,
      expiresAtMs: nowMs + NEARBY_CACHE_TTL_MS,
      places
    });

    return {
      ok: true,
      configured: true,
      cached: false,
      category: cat.key,
      label: cat.label,
      fetchedAt,
      places
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      category: cat.key,
      label: cat.label,
      error: err?.message || String(err),
      places: []
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 3. Routes API (v2:computeRoutes) — Tempo real e distância até a garagem do Soho Residence.
 */
export async function computeRouteToHotel({
  db = null,
  preset = null,
  originLat = null,
  originLng = null,
  originAddress = null,
  travelMode = "DRIVE",
  fetchImpl = globalThis.fetch
} = {}) {
  const apiKey = resolveGooglePlacesApiKey();
  const placeId = resolveGooglePlaceId(db);
  const mode = String(travelMode || "DRIVE").toUpperCase() === "WALK" ? "WALK" : "DRIVE";

  let originWaypoint = null;
  let originLabel = "";
  let cacheKey = null;
  let directionsOriginParam = "";

  const latNum = originLat !== null && originLat !== "" ? Number(originLat) : NaN;
  const lngNum = originLng !== null && originLng !== "" ? Number(originLng) : NaN;

  if (Number.isFinite(latNum) && Number.isFinite(lngNum) && Math.abs(latNum) <= 90 && Math.abs(lngNum) <= 180) {
    originWaypoint = { location: { latLng: { latitude: latNum, longitude: lngNum } } };
    originLabel = "Sua localização atual";
    directionsOriginParam = `${latNum.toFixed(6)},${lngNum.toFixed(6)}`;
    // Cache por grid aproximado (~100m) por 15 min
    cacheKey = `geo:${latNum.toFixed(3)},${lngNum.toFixed(3)}:${mode}`;
  } else if (preset && ROUTE_ORIGIN_PRESETS[preset]) {
    const p = ROUTE_ORIGIN_PRESETS[preset];
    originWaypoint = { address: p.address };
    originLabel = p.label;
    directionsOriginParam = p.address;
    cacheKey = `preset:${p.key}:${mode}`;
  } else if (originAddress && String(originAddress).trim().length >= 3) {
    const cleanAddr = String(originAddress).trim().slice(0, 180);
    originWaypoint = { address: cleanAddr };
    originLabel = cleanAddr;
    directionsOriginParam = cleanAddr;
    cacheKey = `addr:${cleanAddr.toLowerCase()}:${mode}`;
  } else {
    const p = ROUTE_ORIGIN_PRESETS.rodoviaria;
    originWaypoint = { address: p.address };
    originLabel = p.label;
    directionsOriginParam = p.address;
    cacheKey = `preset:${p.key}:${mode}`;
  }

  const googleMapsDirectionsUrl = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(directionsOriginParam)}&destination=${encodeURIComponent(HOTEL_OFFICIAL_ADDRESS)}&destination_place_id=${encodeURIComponent(placeId)}&travelmode=${mode === "WALK" ? "walking" : "driving"}`;
  const wazeUrl = `https://waze.com/ul?q=${encodeURIComponent(HOTEL_OFFICIAL_ADDRESS)}&navigate=yes`;

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      originLabel,
      travelMode: mode,
      googleMapsDirectionsUrl,
      wazeUrl
    };
  }

  const nowMs = Date.now();
  const cached = cacheKey ? routesCache.get(cacheKey) : null;
  if (cached && cached.expiresAtMs > nowMs) {
    return {
      ...cached.data,
      cached: true
    };
  }

  const body = {
    origin: originWaypoint,
    destination: { placeId },
    travelMode: mode,
    languageCode: "pt-BR",
    units: "METRIC"
  };
  if (mode === "DRIVE") {
    body.routingPreference = "TRAFFIC_AWARE";
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

  try {
    const response = await fetchImpl("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-Maps-Solution-ID": GOOGLE_MAPS_SOLUTION_ID,
        "X-Goog-FieldMask": "routes.duration,routes.distanceMeters,routes.localizedValues"
      },
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {})
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        ok: false,
        configured: true,
        originLabel,
        travelMode: mode,
        error: `Routes API HTTP ${response.status}: ${errText.slice(0, 160)}`,
        googleMapsDirectionsUrl,
        wazeUrl
      };
    }

    const data = await response.json();
    const firstRoute = Array.isArray(data?.routes) ? data.routes[0] : null;
    if (!firstRoute) {
      return {
        ok: false,
        configured: true,
        originLabel,
        travelMode: mode,
        error: "Nenhuma rota encontrada para a origem informada.",
        googleMapsDirectionsUrl,
        wazeUrl
      };
    }

    const distanceMeters = Number(firstRoute.distanceMeters || 0);
    const durationSeconds = parseDurationStringSeconds(firstRoute.duration);
    const distanceText = firstRoute.localizedValues?.distance?.text || formatMetersPt(distanceMeters);
    const durationText =
      firstRoute.localizedValues?.duration?.text ||
      (durationSeconds !== null ? formatDurationSecondsPt(durationSeconds) : null);

    const resultData = {
      ok: true,
      configured: true,
      cached: false,
      originLabel,
      originAddressParam: directionsOriginParam,
      destinationName: HOTEL_OFFICIAL_NAME,
      destinationAddress: HOTEL_OFFICIAL_ADDRESS,
      travelMode: mode,
      trafficAware: mode === "DRIVE",
      distanceMeters,
      distanceText,
      durationSeconds,
      durationText,
      googleMapsDirectionsUrl,
      wazeUrl,
      fetchedAt: new Date().toISOString()
    };

    if (cacheKey) {
      routesCache.set(cacheKey, {
        expiresAtMs: nowMs + ROUTES_CACHE_TTL_MS,
        data: resultData
      });
    }

    return resultData;
  } catch (err) {
    return {
      ok: false,
      configured: true,
      originLabel,
      travelMode: mode,
      error: err?.message || String(err),
      googleMapsDirectionsUrl,
      wazeUrl
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 4. Weather API (currentConditions + forecast/days) — Clima ao vivo em Campos dos Goytacazes.
 */
export async function fetchHotelWeather({ fetchImpl = globalThis.fetch, forceRefresh = false } = {}) {
  const apiKey = resolveGooglePlacesApiKey();
  const nowMs = Date.now();

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      city: "Campos dos Goytacazes, RJ"
    };
  }

  if (!forceRefresh && weatherCache && weatherCache.expiresAtMs > nowMs) {
    return {
      ...weatherCache.data,
      cached: true
    };
  }

  const coords = resolveActiveHotelCoordinates();
  const curUrl = new URL("https://weather.googleapis.com/v1/currentConditions:lookup");
  curUrl.searchParams.set("key", apiKey);
  curUrl.searchParams.set("location.latitude", String(coords.latitude));
  curUrl.searchParams.set("location.longitude", String(coords.longitude));
  curUrl.searchParams.set("unitsSystem", "METRIC");
  curUrl.searchParams.set("languageCode", "pt-BR");

  const fcUrl = new URL("https://weather.googleapis.com/v1/forecast/days:lookup");
  fcUrl.searchParams.set("key", apiKey);
  fcUrl.searchParams.set("location.latitude", String(coords.latitude));
  fcUrl.searchParams.set("location.longitude", String(coords.longitude));
  fcUrl.searchParams.set("days", "3");
  fcUrl.searchParams.set("pageSize", "3");
  fcUrl.searchParams.set("unitsSystem", "METRIC");
  fcUrl.searchParams.set("languageCode", "pt-BR");

  const headers = {
    "X-Goog-Maps-Solution-ID": GOOGLE_MAPS_SOLUTION_ID
  };

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

  try {
    const [curRes, fcRes] = await Promise.all([
      fetchImpl(curUrl.toString(), {
        method: "GET",
        headers,
        ...(controller ? { signal: controller.signal } : {})
      }),
      fetchImpl(fcUrl.toString(), {
        method: "GET",
        headers,
        ...(controller ? { signal: controller.signal } : {})
      }).catch(() => null)
    ]);

    if (!curRes.ok) {
      const errText = await curRes.text().catch(() => "");
      return {
        ok: false,
        configured: true,
        city: "Campos dos Goytacazes, RJ",
        error: `Weather API HTTP ${curRes.status}: ${errText.slice(0, 160)}`
      };
    }

    const cur = await curRes.json();
    const fc = fcRes && fcRes.ok ? await fcRes.json().catch(() => null) : null;

    const condType = String(cur?.weatherCondition?.type || "CLEAR").toUpperCase();
    const condLabel =
      String(cur?.weatherCondition?.description?.text || "").trim() ||
      WEATHER_CONDITION_PT[condType] ||
      "Tempo firme";

    const dailyForecast = Array.isArray(fc?.forecastDays)
      ? fc.forecastDays.slice(0, 3).map((d) => {
          const dayCondType = String(d?.daytimeForecast?.weatherCondition?.type || "CLEAR").toUpperCase();
          const dayLabel =
            String(d?.daytimeForecast?.weatherCondition?.description?.text || "").trim() ||
            WEATHER_CONDITION_PT[dayCondType] ||
            "Tempo firme";
          const dd = d?.displayDate;
          const dateBr =
            dd?.day && dd?.month
              ? `${String(dd.day).padStart(2, "0")}/${String(dd.month).padStart(2, "0")}`
              : null;
          return {
            dateBr,
            conditionType: dayCondType,
            conditionLabel: dayLabel,
            maxTempC: Number.isFinite(Number(d?.maxTemperature?.degrees))
              ? Math.round(Number(d.maxTemperature.degrees))
              : null,
            minTempC: Number.isFinite(Number(d?.minTemperature?.degrees))
              ? Math.round(Number(d.minTemperature.degrees))
              : null,
            rainChancePct: Number.isFinite(Number(d?.daytimeForecast?.precipitation?.probability?.percent))
              ? Math.round(Number(d.daytimeForecast.precipitation.probability.percent))
              : 0
          };
        })
      : [];

    const resultData = {
      ok: true,
      configured: true,
      cached: false,
      city: "Campos dos Goytacazes, RJ",
      isDaytime: cur?.isDaytime !== false,
      conditionType: condType,
      conditionLabel: condLabel,
      temperatureC: Number.isFinite(Number(cur?.temperature?.degrees))
        ? Math.round(Number(cur.temperature.degrees))
        : null,
      feelsLikeC: Number.isFinite(Number(cur?.feelsLikeTemperature?.degrees))
        ? Math.round(Number(cur.feelsLikeTemperature.degrees))
        : null,
      humidityPct: Number.isFinite(Number(cur?.relativeHumidity)) ? Math.round(Number(cur.relativeHumidity)) : null,
      uvIndex: Number.isFinite(Number(cur?.uvIndex)) ? Math.round(Number(cur.uvIndex)) : null,
      rainChancePct: Number.isFinite(Number(cur?.precipitation?.probability?.percent))
        ? Math.round(Number(cur.precipitation.probability.percent))
        : 0,
      precipitationMm: Number.isFinite(Number(cur?.precipitation?.qpf?.quantity))
        ? Math.round(Number(cur.precipitation.qpf.quantity) * 10) / 10
        : null,
      thunderstormProbabilityPct: Number.isFinite(Number(cur?.thunderstormProbability))
        ? Math.round(Number(cur.thunderstormProbability))
        : null,
      windKmh: Number.isFinite(Number(cur?.wind?.speed?.value)) ? Math.round(Number(cur.wind.speed.value)) : null,
      windGustKmh: Number.isFinite(Number(cur?.wind?.gust?.value)) ? Math.round(Number(cur.wind.gust.value)) : null,
      maxTemp24hC: Number.isFinite(Number(cur?.currentConditionsHistory?.maxTemperature?.degrees))
        ? Math.round(Number(cur.currentConditionsHistory.maxTemperature.degrees))
        : null,
      minTemp24hC: Number.isFinite(Number(cur?.currentConditionsHistory?.minTemperature?.degrees))
        ? Math.round(Number(cur.currentConditionsHistory.minTemperature.degrees))
        : null,
      forecast: dailyForecast,
      fetchedAt: new Date().toISOString()
    };

    weatherCache = {
      expiresAtMs: nowMs + WEATHER_CACHE_TTL_MS,
      data: resultData
    };

    return resultData;
  } catch (err) {
    return {
      ok: false,
      configured: true,
      city: "Campos dos Goytacazes, RJ",
      error: err?.message || String(err)
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 5. Maps Static API — Proxy server-side de imagem PNG do mini-mapa (para e-mails e fallback).
 * Mantém a API key 100% protegida no servidor (nunca exposta no HTML dos e-mails).
 */
export async function fetchStaticHotelMapImage({
  size = "600x260",
  zoom = 16,
  fetchImpl = globalThis.fetch
} = {}) {
  const apiKey = resolveGooglePlacesApiKey();
  if (!apiKey) {
    return { ok: false, configured: false, status: 503 };
  }

  // Sanitiza dimensões permitidas
  const safeSize = /^(600x260|640x320|560x240|600x300)$/.test(String(size)) ? String(size) : "600x260";
  const safeZoom = Math.min(18, Math.max(13, Math.round(Number(zoom) || 16)));
  const cacheKey = `${safeSize}:${safeZoom}`;
  const nowMs = Date.now();

  const cached = staticMapCache.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return {
      ok: true,
      configured: true,
      cached: true,
      contentType: cached.contentType,
      buffer: cached.buffer
    };
  }

  const url = new URL("https://maps.googleapis.com/maps/api/staticmap");
  url.searchParams.set("center", HOTEL_OFFICIAL_ADDRESS);
  url.searchParams.set("zoom", String(safeZoom));
  url.searchParams.set("size", safeSize);
  url.searchParams.set("scale", "2");
  url.searchParams.set("maptype", "roadmap");
  url.searchParams.set("language", "pt-BR");
  url.searchParams.set("region", "BR");
  url.searchParams.set("markers", `color:0x0F3D4C|label:C|${HOTEL_OFFICIAL_ADDRESS}`);
  url.searchParams.set("key", apiKey);

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

  try {
    const response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        "X-Goog-Maps-Solution-ID": GOOGLE_MAPS_SOLUTION_ID
      },
      ...(controller ? { signal: controller.signal } : {})
    });
    if (!response.ok) {
      return { ok: false, configured: true, status: response.status };
    }
    const contentType = response.headers.get("content-type") || "image/png";
    const arrBuf = await response.arrayBuffer();
    const buffer = Buffer.from(arrBuf);
    staticMapCache.set(cacheKey, {
      expiresAtMs: nowMs + STATIC_MAP_CACHE_TTL_MS,
      contentType,
      buffer
    });
    return {
      ok: true,
      configured: true,
      cached: false,
      contentType,
      buffer
    };
  } catch (err) {
    return { ok: false, configured: true, status: 502, error: err?.message || String(err) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
