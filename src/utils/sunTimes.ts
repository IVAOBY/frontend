const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const ZENITH = 90.833; // Official sunrise/sunset zenith

function dayOfYearUtc(date: Date): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  const current = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  return Math.floor((current - start) / 86_400_000) + 1;
}

function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function calcSunEventUtcMinutes(
  date: Date,
  lat: number,
  lon: number,
  isSunrise: boolean,
): number | null {
  const n = dayOfYearUtc(date);
  const lngHour = lon / 15;
  const t = n + ((isSunrise ? 6 : 18) - lngHour) / 24;

  const m = 0.9856 * t - 3.289;
  const l = normalizeDeg(
    m +
      1.916 * Math.sin(m * DEG_TO_RAD) +
      0.02 * Math.sin(2 * m * DEG_TO_RAD) +
      282.634,
  );

  let ra = normalizeDeg(
    Math.atan(0.91764 * Math.tan(l * DEG_TO_RAD)) * RAD_TO_DEG,
  );
  const lQuadrant = Math.floor(l / 90) * 90;
  const raQuadrant = Math.floor(ra / 90) * 90;
  ra = (ra + (lQuadrant - raQuadrant)) / 15;

  const sinDec = 0.39782 * Math.sin(l * DEG_TO_RAD);
  const cosDec = Math.cos(Math.asin(sinDec));

  const cosH =
    (Math.cos(ZENITH * DEG_TO_RAD) - sinDec * Math.sin(lat * DEG_TO_RAD)) /
    (cosDec * Math.cos(lat * DEG_TO_RAD));

  if (cosH > 1 || cosH < -1) {
    return null;
  }

  const h =
    (isSunrise
      ? 360 - Math.acos(cosH) * RAD_TO_DEG
      : Math.acos(cosH) * RAD_TO_DEG) / 15;

  const localMeanTime = h + ra - 0.06571 * t - 6.622;
  const utcHours = (((localMeanTime - lngHour) % 24) + 24) % 24;

  return Math.round(utcHours * 60) % 1440;
}

function formatUtcMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60)
    .toString()
    .padStart(2, '0');
  const m = (totalMinutes % 60).toString().padStart(2, '0');
  return `${h}:${m}Z`;
}

export interface SunInfo {
  isDay: boolean;
  nextEvent: 'sunrise' | 'sunset';
  nextEventTimeUtc: string;
}

export function getSunInfo(
  lat: number,
  lon: number,
  now: Date = new Date(),
): SunInfo {
  const sunriseMin = calcSunEventUtcMinutes(now, lat, lon, true);
  const sunsetMin = calcSunEventUtcMinutes(now, lat, lon, false);

  if (sunriseMin === null || sunsetMin === null) {
    const utcHour = now.getUTCHours();
    const isDay = utcHour >= 6 && utcHour < 18;
    return {
      isDay,
      nextEvent: isDay ? 'sunset' : 'sunrise',
      nextEventTimeUtc: '--:--Z',
    };
  }

  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();

  if (sunriseMin < sunsetMin) {
    if (nowMin < sunriseMin) {
      return {
        isDay: false,
        nextEvent: 'sunrise',
        nextEventTimeUtc: formatUtcMinutes(sunriseMin),
      };
    }

    if (nowMin < sunsetMin) {
      return {
        isDay: true,
        nextEvent: 'sunset',
        nextEventTimeUtc: formatUtcMinutes(sunsetMin),
      };
    }
  } else {
    if (nowMin < sunsetMin || nowMin >= sunriseMin) {
      return {
        isDay: true,
        nextEvent: 'sunset',
        nextEventTimeUtc: formatUtcMinutes(sunsetMin),
      };
    }
    return {
      isDay: false,
      nextEvent: 'sunrise',
      nextEventTimeUtc: formatUtcMinutes(sunriseMin),
    };
  }

  const tomorrow = new Date(now.getTime() + 86_400_000);
  const tomorrowSunrise =
    calcSunEventUtcMinutes(tomorrow, lat, lon, true) ?? sunriseMin;

  return {
    isDay: false,
    nextEvent: 'sunrise',
    nextEventTimeUtc: formatUtcMinutes(tomorrowSunrise),
  };
}
