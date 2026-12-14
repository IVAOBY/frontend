export type FlightCategory = 'VFR' | 'MVFR' | 'IFR' | 'LIFR';
export type ConditionLevel = 'good' | 'marginal' | 'poor' | 'severe';

export type WeatherIconKey =
  | 'clear-day'
  | 'clear-night'
  | 'partly-cloudy-day'
  | 'partly-cloudy-night'
  | 'cloudy'
  | 'overcast-day'
  | 'overcast-night'
  | 'drizzle'
  | 'rain'
  | 'partly-cloudy-day-rain'
  | 'partly-cloudy-night-rain'
  | 'snow'
  | 'sleet'
  | 'partly-cloudy-day-snow'
  | 'partly-cloudy-night-snow'
  | 'hail'
  | 'thunderstorms-day'
  | 'thunderstorms-night'
  | 'thunderstorms-day-rain'
  | 'thunderstorms-night-rain'
  | 'fog-day'
  | 'fog-night'
  | 'mist'
  | 'haze-day'
  | 'haze-night'
  | 'not-available';

export interface CloudLayer {
  cover: 'FEW' | 'SCT' | 'BKN' | 'OVC' | 'VV';
  altitudeFt: number | null;
  type?: 'CB' | 'TCU';
}

export interface ParsedMetar {
  raw: string;
  windDirection: number | null;
  isVariableWind: boolean;
  isCalmWind: boolean;
  windSpeedMps: number | null;
  windGustMps: number | null;
  windVariableFrom: number | null;
  windVariableTo: number | null;
  visibilityMeters: number | null;
  visibilityLabel: string;
  visibilityLevel: ConditionLevel;
  cavok: boolean;
  clouds: CloudLayer[];
  ceilingFt: number | null;
  cloudsLabel: string;
  cloudsLevel: ConditionLevel;
  flightCategory: FlightCategory;
  temperatureC: number | null;
  dewPointC: number | null;
  qnhHpa: number | null;
  weatherPhenomena: string[];
  iconKey: WeatherIconKey;
}

const KT_TO_MPS = 0.514444;
const SM_TO_METERS = 1609.34;

function parseTempToken(token: string): number | null {
  if (!token || token.includes('/')) return null;
  if (token.startsWith('M')) {
    const val = Number.parseInt(token.slice(1), 10);
    return Number.isNaN(val) ? null : -val;
  }
  const val = Number.parseInt(token, 10);
  return Number.isNaN(val) ? null : val;
}

function toMps(value: number, unit: string): number {
  if (unit === 'KT') return Math.round(value * KT_TO_MPS);
  if (unit === 'KMH') return Math.round(value / 3.6);
  return value;
}

function formatVisibility(meters: number | null, cavok: boolean): string {
  if (cavok || (meters !== null && meters >= 9999)) return '10 km+';
  if (meters === null) return 'N/A';
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
  }
  return `${meters} m`;
}

function getVisibilityLevel(
  meters: number | null,
  cavok: boolean,
): ConditionLevel {
  if (cavok || meters === null) return 'good';
  if (meters > 8000) return 'good';
  if (meters >= 4800) return 'marginal';
  if (meters >= 1600) return 'poor';
  return 'severe';
}

function getCeilingLevel(ceilingFt: number | null): ConditionLevel {
  if (ceilingFt === null || ceilingFt > 3000) return 'good';
  if (ceilingFt >= 1000) return 'marginal';
  if (ceilingFt >= 500) return 'poor';
  return 'severe';
}

function getFlightCategory(
  visLevel: ConditionLevel,
  ceilLevel: ConditionLevel,
): FlightCategory {
  const rank: Record<ConditionLevel, number> = {
    good: 0,
    marginal: 1,
    poor: 2,
    severe: 3,
  };
  const worst = Math.max(rank[visLevel], rank[ceilLevel]);
  if (worst === 3) return 'LIFR';
  if (worst === 2) return 'IFR';
  if (worst === 1) return 'MVFR';
  return 'VFR';
}

function formatCloudsLabel(
  clouds: CloudLayer[],
  cavok: boolean,
  hasNoSignificantCloud: boolean,
): string {
  if (cavok || hasNoSignificantCloud || clouds.length === 0) return 'None';

  const ceilingWithAlt = clouds.find(
    (c) =>
      (c.cover === 'BKN' || c.cover === 'OVC' || c.cover === 'VV') &&
      c.altitudeFt !== null,
  );
  const ceiling =
    ceilingWithAlt ??
    clouds.find(
      (c) => c.cover === 'BKN' || c.cover === 'OVC' || c.cover === 'VV',
    );
  const target = ceiling ?? clouds[0];
  if (target.altitudeFt === null) return target.cover;
  return `${target.cover} ${target.altitudeFt} ft`;
}

function selectWeatherIcon(
  phenomena: string[],
  clouds: CloudLayer[],
  cavok: boolean,
  isDay: boolean,
): WeatherIconKey {
  const onStation = phenomena.filter((p) => !/^[-+]?VC/.test(p)).join(' ');
  const hasTS = onStation.includes('TS');
  const hasRain =
    onStation.includes('RA') ||
    onStation.includes('SH') ||
    onStation.includes('UP');
  const hasDrizzle = onStation.includes('DZ');
  const hasSnow = onStation.includes('SN') || onStation.includes('SG');
  const hasSleet =
    onStation.includes('RASN') ||
    onStation.includes('SNRA') ||
    onStation.includes('PL');
  const hasHail = onStation.includes('GR') || onStation.includes('GS');
  const hasFog = onStation.includes('FG');
  const hasMist = onStation.includes('BR');
  const hasHaze =
    onStation.includes('HZ') ||
    onStation.includes('FU') ||
    onStation.includes('DU');

  const isScatteredOnly =
    clouds.length > 0 &&
    !clouds.some(
      (c) => c.cover === 'BKN' || c.cover === 'OVC' || c.cover === 'VV',
    );

  if (hasTS) {
    if (hasRain || hasHail) {
      return isDay ? 'thunderstorms-day-rain' : 'thunderstorms-night-rain';
    }
    return isDay ? 'thunderstorms-day' : 'thunderstorms-night';
  }
  if (hasHail) return 'hail';
  if (hasSleet) return 'sleet';
  if (hasSnow) {
    if (isScatteredOnly) {
      return isDay ? 'partly-cloudy-day-snow' : 'partly-cloudy-night-snow';
    }
    return 'snow';
  }
  if (hasRain) {
    if (isScatteredOnly) {
      return isDay ? 'partly-cloudy-day-rain' : 'partly-cloudy-night-rain';
    }
    return 'rain';
  }
  if (hasDrizzle) return 'drizzle';
  if (hasFog) return isDay ? 'fog-day' : 'fog-night';
  if (hasMist) return 'mist';
  if (hasHaze) return isDay ? 'haze-day' : 'haze-night';

  if (cavok || clouds.length === 0) {
    return isDay ? 'clear-day' : 'clear-night';
  }

  const maxCover = clouds.reduce<'FEW' | 'SCT' | 'BKN' | 'OVC' | 'VV'>(
    (acc, c) => {
      const order = { FEW: 1, SCT: 2, BKN: 3, OVC: 4, VV: 5 };
      return order[c.cover] > order[acc] ? c.cover : acc;
    },
    'FEW',
  );

  if (maxCover === 'FEW' || maxCover === 'SCT') {
    return isDay ? 'partly-cloudy-day' : 'partly-cloudy-night';
  }
  if (maxCover === 'BKN') {
    return 'cloudy';
  }
  return isDay ? 'overcast-day' : 'overcast-night';
}

function normalizeWeatherReport(raw: string): string {
  return raw
    .slice(0, 512)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*=+$/, '')
    .trim();
}

export function isNilWeatherReport(raw?: string | null): boolean {
  if (!raw) return true;
  const cleaned = normalizeWeatherReport(raw);
  if (!cleaned) return true;

  const tokens = cleaned.toUpperCase().split(' ');
  for (const token of tokens) {
    if (
      token === 'RMK' ||
      token === 'TEMPO' ||
      token === 'BECMG' ||
      token === 'NOSIG'
    ) {
      break;
    }
    if (token === 'NIL') return true;
  }

  return false;
}

export function parseMetar(
  rawMetar: string,
  isDay: boolean,
): ParsedMetar | null {
  if (isNilWeatherReport(rawMetar)) return null;

  const cleaned = normalizeWeatherReport(rawMetar);
  const tokens = cleaned.split(' ');

  let windDirection: number | null = null;
  let isVariableWind = false;
  let isCalmWind = false;
  let windSpeedMps: number | null = null;
  let windGustMps: number | null = null;
  let windVariableFrom: number | null = null;
  let windVariableTo: number | null = null;

  let visibilityMeters: number | null = null;
  let cavok = false;
  let hasNoSignificantCloud = false;
  const clouds: CloudLayer[] = [];
  const weatherPhenomena: string[] = [];

  let temperatureC: number | null = null;
  let dewPointC: number | null = null;
  let qnhHpa: number | null = null;

  const windRegex = /^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(MPS|KT|KMH)$/;
  const windVarRegex = /^(\d{3})V(\d{3})$/;
  const visMetersRegex = /^(\d{4})(?:NDV)?$/;
  const visSmRegex = /^[PM]?(\d+)(?:\/(\d+))?SM$/;
  const cloudRegex = /^(FEW|SCT|BKN|OVC|VV)(\d{3}|\/\/\/)(CB|TCU)?$/;
  const tempRegex = /^(M?\d{2})\/(M?\d{2}|\/\/)$/;
  const qnhRegex = /^Q(\d{4})$/;
  const altimeterRegex = /^A(\d{4})$/;
  const wxRegex =
    /^[-+]?(?:VC)?(?:TS|(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)+)$/;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    // Stop before trend/remark sections so TEMPO/BECMG don't override current state
    if (
      token === 'RMK' ||
      token === 'TEMPO' ||
      token === 'BECMG' ||
      token === 'NOSIG'
    ) {
      break;
    }

    // Skip station ICAO, METAR/SPECI, timestamp
    if (
      token === 'METAR' ||
      token === 'SPECI' ||
      token === 'AUTO' ||
      token === 'COR' ||
      /^\d{6}Z$/.test(token) ||
      (i <= 1 && /^[A-Z0-9]{4}$/.test(token))
    ) {
      continue;
    }

    // Wind
    const windMatch = token.match(windRegex);
    if (windMatch) {
      const [, dir, spd, gust, unit] = windMatch;
      const parsedSpd = toMps(Number.parseInt(spd, 10), unit);
      windSpeedMps = parsedSpd;
      windGustMps = gust ? toMps(Number.parseInt(gust, 10), unit) : null;

      if (dir === 'VRB') {
        isVariableWind = true;
        windDirection = null;
      } else {
        const parsedDir = Number.parseInt(dir, 10);
        if (parsedDir === 0 && parsedSpd === 0) {
          isCalmWind = true;
          windDirection = null;
        } else {
          windDirection = parsedDir;
        }
      }
      continue;
    }

    // Variable wind direction sector (e.g. 180V240)
    const varMatch = token.match(windVarRegex);
    if (varMatch) {
      windVariableFrom = Number.parseInt(varMatch[1], 10);
      windVariableTo = Number.parseInt(varMatch[2], 10);
      continue;
    }

    // CAVOK
    if (token === 'CAVOK') {
      cavok = true;
      visibilityMeters = 9999;
      continue;
    }

    // RVR (skip so it's not treated as visibility)
    if (/^R\d{2}[LCR]?\//.test(token)) {
      continue;
    }

    // Visibility in meters
    const visM = token.match(visMetersRegex);
    if (visM && visibilityMeters === null) {
      visibilityMeters = Number.parseInt(visM[1], 10);
      continue;
    }

    // Visibility in SM
    const visSm = token.match(visSmRegex);
    if (visSm && visibilityMeters === null) {
      const whole =
        i > 0 && /^\d+$/.test(tokens[i - 1])
          ? Number.parseInt(tokens[i - 1], 10)
          : 0;
      const num = Number.parseInt(visSm[1], 10);
      const den = visSm[2] ? Number.parseInt(visSm[2], 10) : 1;
      if (den > 0) {
        const miles = visSm[2] ? whole + num / den : num;
        visibilityMeters = token.startsWith('P')
          ? 9999
          : Math.round(miles * SM_TO_METERS);
      }
      continue;
    }

    // Weather phenomena
    if (wxRegex.test(token)) {
      weatherPhenomena.push(token);
      continue;
    }

    // No significant clouds
    if (
      token === 'NSC' ||
      token === 'NCD' ||
      token === 'SKC' ||
      token === 'CLR'
    ) {
      hasNoSignificantCloud = true;
      continue;
    }

    // Cloud layers
    const cloudMatch = token.match(cloudRegex);
    if (cloudMatch) {
      const [, cover, heightStr, type] = cloudMatch;
      const altitudeFt =
        heightStr === '///' ? null : Number.parseInt(heightStr, 10) * 100;
      clouds.push({
        cover: cover as CloudLayer['cover'],
        altitudeFt,
        type: type as CloudLayer['type'],
      });
      continue;
    }

    // Temp / Dewpoint
    const tempMatch = token.match(tempRegex);
    if (tempMatch) {
      temperatureC = parseTempToken(tempMatch[1]);
      dewPointC = parseTempToken(tempMatch[2]);
      continue;
    }

    // QNH
    const qnhMatch = token.match(qnhRegex);
    if (qnhMatch) {
      qnhHpa = Number.parseInt(qnhMatch[1], 10);
      continue;
    }

    // Altimeter (inHg)
    const altMatch = token.match(altimeterRegex);
    if (altMatch) {
      qnhHpa = Math.round(Number.parseInt(altMatch[1], 10) * 0.01 * 33.8639);
      continue;
    }
  }

  const hasObservation =
    windSpeedMps !== null ||
    windDirection !== null ||
    isVariableWind ||
    isCalmWind ||
    visibilityMeters !== null ||
    cavok ||
    hasNoSignificantCloud ||
    clouds.length > 0 ||
    weatherPhenomena.length > 0 ||
    temperatureC !== null ||
    qnhHpa !== null;

  if (!hasObservation) return null;

  const ceilingLayer = clouds.find(
    (c) =>
      (c.cover === 'BKN' || c.cover === 'OVC' || c.cover === 'VV') &&
      c.altitudeFt !== null,
  );
  const ceilingFt = ceilingLayer?.altitudeFt ?? null;

  const visibilityLevel = getVisibilityLevel(visibilityMeters, cavok);
  const cloudsLevel = getCeilingLevel(ceilingFt);
  const flightCategory = getFlightCategory(visibilityLevel, cloudsLevel);

  return {
    raw: cleaned,
    windDirection,
    isVariableWind,
    isCalmWind,
    windSpeedMps,
    windGustMps,
    windVariableFrom,
    windVariableTo,
    visibilityMeters,
    visibilityLabel: formatVisibility(visibilityMeters, cavok),
    visibilityLevel,
    cavok,
    clouds,
    ceilingFt,
    cloudsLabel: formatCloudsLabel(clouds, cavok, hasNoSignificantCloud),
    cloudsLevel,
    flightCategory,
    temperatureC,
    dewPointC,
    qnhHpa,
    weatherPhenomena,
    iconKey: selectWeatherIcon(weatherPhenomena, clouds, cavok, isDay),
  };
}
