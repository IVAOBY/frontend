import { useEffect, useId, useMemo, useState } from 'react';

import { IconMoon, IconSun } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';

import type {
  AirportRunwaysEntity,
  AirportsEntity,
  IvaoMetar,
} from '../../api/model';
import type {
  ConditionLevel,
  FlightCategory,
  WeatherIconKey,
} from '../../utils/metarParser';

import compassArrowSvg from '../../assets/icons/metar/compass-arrow.svg';
import compassSvg from '../../assets/icons/metar/compass.svg';
import { parseMetar } from '../../utils/metarParser';
import { getSunInfo } from '../../utils/sunTimes';

const WEATHER_ICON_CDN_BASE = 'https://cdn.by.ivao.aero/images/weather';
const FALLBACK_WEATHER_ICON_SRC = `${WEATHER_ICON_CDN_BASE}/not-available.svg`;

function getWeatherIconSrc(key: WeatherIconKey): string {
  return `${WEATHER_ICON_CDN_BASE}/${key}.svg`;
}

const CATEGORY_COLORS: Record<FlightCategory, string> = {
  VFR: '#28a745',
  MVFR: '#0080f0',
  IFR: '#dc3545',
  LIFR: '#d63384',
};

const LEVEL_COLORS: Record<ConditionLevel, string> = {
  good: '#28a745',
  marginal: '#0080f0',
  poor: '#dc3545',
  severe: '#d63384',
};

const THRESHOLD_STRIPE_X = [140.37, 143.74, 147.11, 150.49, 153.86, 157.23];

interface RunwayStrip {
  key: string;
  primaryLabel: string;
  reciprocalLabel: string;
  rotationDeg: number;
}

function parseRunwayCode(designation: string): {
  num: number;
  side: string;
} | null {
  const match = designation.trim().match(/^(\d{2})([LCR]?)$/);
  if (!match) return null;
  return {
    num: Number.parseInt(match[1], 10),
    side: match[2],
  };
}

function areReciprocal(
  a: AirportRunwaysEntity,
  b: AirportRunwaysEntity,
): boolean {
  const codeA = parseRunwayCode(a.designation);
  const codeB = parseRunwayCode(b.designation);
  if (codeA && codeB && Math.abs(codeA.num - codeB.num) === 18) {
    if (!codeA.side && !codeB.side) return true;
    if (codeA.side === 'C' && codeB.side === 'C') return true;
    if (
      (codeA.side === 'L' && codeB.side === 'R') ||
      (codeA.side === 'R' && codeB.side === 'L')
    ) {
      return true;
    }
  }

  const diff = Math.abs(((a.heading - b.heading + 540) % 360) - 180);
  return diff <= 20;
}

function getEffectiveHeading(end: AirportRunwaysEntity): number {
  const code = parseRunwayCode(end.designation);
  if (code) {
    const approx = code.num * 10;
    const delta = Math.abs(((end.heading - approx + 540) % 360) - 180);
    // Fallback for malformed heading in mock/seed data (e.g. 23 instead of 230)
    if (delta > 45) return approx % 360;
  }
  return end.heading % 360;
}

function groupRunwaysIntoStrips(
  runways: AirportRunwaysEntity[] = [],
): RunwayStrip[] {
  const used = new Set<number>();
  const strips: RunwayStrip[] = [];

  for (let i = 0; i < runways.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    const first = runways[i];
    let partnerIdx = -1;

    for (let j = i + 1; j < runways.length; j++) {
      if (!used.has(j) && areReciprocal(first, runways[j])) {
        partnerIdx = j;
        break;
      }
    }

    const second = partnerIdx >= 0 ? runways[partnerIdx] : undefined;
    if (partnerIdx >= 0) used.add(partnerIdx);

    const hFirst = getEffectiveHeading(first);
    const hSecond = second ? getEffectiveHeading(second) : null;

    // Orient strip with the <= 180° end as primary so runway labels stay upright-friendly
    let primaryEnd = first;
    let reciprocalEnd = second;
    let rotationDeg = hFirst;

    if (second && hSecond !== null) {
      const codeFirst = parseRunwayCode(first.designation);
      const codeSecond = parseRunwayCode(second.designation);
      const preferSecond =
        codeFirst && codeSecond
          ? codeSecond.num < codeFirst.num
          : hSecond < hFirst;

      if (preferSecond) {
        primaryEnd = second;
        reciprocalEnd = first;
        rotationDeg = hSecond;
      }
    } else if (hFirst > 180) {
      rotationDeg = (hFirst - 180 + 360) % 360;
    }

    // Collapse parallel runways (same orientation within 10°) into a single centered strip
    const axis = rotationDeg % 180;
    const existingParallel = strips.find((s) => {
      const diff = Math.abs((s.rotationDeg % 180) - axis);
      return Math.min(diff, 180 - diff) <= 10;
    });

    if (existingParallel) {
      existingParallel.primaryLabel = existingParallel.primaryLabel.replace(
        /[LRC]$/,
        '',
      );
      existingParallel.reciprocalLabel =
        existingParallel.reciprocalLabel.replace(/[LRC]$/, '');
      continue;
    }

    strips.push({
      key: `${primaryEnd.id}-${reciprocalEnd?.id ?? 'single'}`,
      primaryLabel: primaryEnd.designation.trim(),
      reciprocalLabel: reciprocalEnd?.designation.trim() ?? '',
      rotationDeg,
    });
  }

  return strips;
}

function findActiveRunwayEnds(
  runways: AirportRunwaysEntity[] = [],
  windDirection: number | null,
): Set<string> {
  const active = new Set<string>();
  if (windDirection === null || runways.length === 0) return active;

  let bestScore = -Infinity;
  const scored = runways.map((rwy) => {
    const hdg = getEffectiveHeading(rwy);
    const score = Math.cos(((windDirection - hdg) * Math.PI) / 180);
    if (score > bestScore) bestScore = score;
    return { designation: rwy.designation.trim(), score };
  });

  if (bestScore <= 0.05) return active;

  for (const item of scored) {
    // Include parallel runways sharing the best headwind direction
    if (bestScore - item.score < 0.05) {
      active.add(item.designation);
    }
  }

  return active;
}

function toMagnetic(trueDeg: number, magneticDeg: number): number {
  return (trueDeg - magneticDeg + 360) % 360;
}

function getArcPath(
  cx: number,
  cy: number,
  r: number,
  fromDeg: number,
  toDeg: number,
): string {
  const span = (toDeg - fromDeg + 360) % 360;
  if (span === 0) return '';
  const startRad = ((fromDeg - 90) * Math.PI) / 180;
  const endRad = ((toDeg - 90) * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  const largeArc = span > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

interface RunwayLayerProps {
  strip: RunwayStrip;
}

function RunwayLayer({ strip }: RunwayLayerProps) {
  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{
        transform: `rotate(${strip.rotationDeg}deg)`,
      }}
    >
      <svg
        viewBox="0 0 300 300"
        aria-hidden="true"
        className="size-full select-none"
      >
        <rect
          x="139.5"
          y="50"
          width="21"
          height="200"
          rx="0.5"
          fill="#343434"
          stroke="#262626"
          strokeWidth="0.4"
        />
        {THRESHOLD_STRIPE_X.map((x) => (
          <rect
            key={`top-${x}`}
            x={x}
            y="51"
            width="2.46"
            height="12.46"
            rx="0.4"
            fill="#ffffff"
          />
        ))}
        {THRESHOLD_STRIPE_X.map((x) => (
          <rect
            key={`bot-${x}`}
            x={x}
            y="236.54"
            width="2.46"
            height="12.46"
            rx="0.4"
            fill="#ffffff"
          />
        ))}
        <line
          x1="150"
          y1="81"
          x2="150"
          y2="219"
          stroke="#ffffff"
          strokeWidth="1.5"
          strokeDasharray="9 3.9"
        />
        {strip.reciprocalLabel && (
          <text
            x="150"
            y="71.5"
            textAnchor="middle"
            dominantBaseline="central"
            transform="rotate(180 150 71.5)"
            fill="#ffffff"
            fontSize="11.2"
            fontWeight="600"
          >
            {strip.reciprocalLabel}
          </text>
        )}
        <text
          x="150"
          y="228.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="#ffffff"
          fontSize="11.2"
          fontWeight="600"
        >
          {strip.primaryLabel}
        </text>
      </svg>
    </div>
  );
}

export interface NearestStationInfo {
  icao: string;
  name: string;
  distanceNm: number;
}

interface MetarWidgetProps {
  airport: AirportsEntity;
  metarOverride?: IvaoMetar;
  nearestStation?: NearestStationInfo;
  isLoadingNearest?: boolean;
}

export function MetarWidget({
  airport,
  metarOverride,
  nearestStation,
  isLoadingNearest = false,
}: MetarWidgetProps) {
  const { t } = useTranslation();
  const windTooltipId = useId();

  const [minuteTick, setMinuteTick] = useState(() =>
    Math.floor(Date.now() / 60_000),
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      setMinuteTick(Math.floor(Date.now() / 60_000));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const sunInfo = useMemo(
    () =>
      getSunInfo(
        airport.latitude,
        airport.longitude,
        new Date(minuteTick * 60_000),
      ),
    [airport.latitude, airport.longitude, minuteTick],
  );

  const hasOwnMetar = Boolean(airport.metar?.metar);
  const rawMetar = airport.metar?.metar ?? metarOverride?.metar;
  const usingNearest =
    !hasOwnMetar && Boolean(metarOverride?.metar && nearestStation);

  const parsed = useMemo(() => {
    if (!rawMetar) return null;
    return parseMetar(rawMetar, sunInfo.isDay);
  }, [rawMetar, sunInfo.isDay]);

  const magneticVariation = airport.magnetic ?? 0;
  const windDirectionMag =
    parsed && parsed.windDirection !== null
      ? toMagnetic(parsed.windDirection, magneticVariation)
      : null;
  const displayWindDirMag =
    windDirectionMag !== null
      ? Math.round(windDirectionMag) % 360 || 360
      : null;
  const windVariableFromMag =
    parsed && parsed.windVariableFrom !== null
      ? toMagnetic(parsed.windVariableFrom, magneticVariation)
      : null;
  const windVariableToMag =
    parsed && parsed.windVariableTo !== null
      ? toMagnetic(parsed.windVariableTo, magneticVariation)
      : null;

  const strips = useMemo(
    () => groupRunwaysIntoStrips(airport.runways),
    [airport.runways],
  );

  const activeEnds = useMemo(
    () => findActiveRunwayEnds(airport.runways, windDirectionMag),
    [airport.runways, windDirectionMag],
  );

  const activeRunwayList = useMemo(() => Array.from(activeEnds), [activeEnds]);

  const weatherIconSrc = getWeatherIconSrc(
    parsed ? parsed.iconKey : 'not-available',
  );

  const hasMagneticTooltip = Boolean(
    parsed && !parsed.isCalmWind && displayWindDirMag !== null,
  );

  return (
    <div className="squircle-2xl shadow-figma flex w-full shrink-0 flex-col justify-between bg-atmos-700 p-5 text-white sm:p-6 lg:w-[500px] xl:w-[580px] 2xl:w-[650px]">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-lg font-medium tracking-tight text-white sm:text-xl">
            METAR{' '}
            {usingNearest && nearestStation
              ? nearestStation.name
              : airport.name}
          </h3>
          {usingNearest && nearestStation && (
            <p className="text-xs font-light text-white/75">
              {t('airports.current.weather.nearestDistance', {
                distance: nearestStation.distanceNm,
              })}
            </p>
          )}
        </div>
        {activeRunwayList.length > 0 && (
          <span className="shrink-0 rounded-full border border-white/25 bg-white/10 px-3 py-0.5 text-xs font-semibold tracking-wide text-white">
            Suggested RWY {activeRunwayList.join(' / ')}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col items-center justify-between gap-5 sm:flex-row sm:items-stretch">
        {/* Left column: weather summary */}
        <div className="flex w-full flex-col justify-between gap-3 sm:w-auto sm:min-w-[185px]">
          {parsed ? (
            <>
              <div className="flex items-center gap-2.5">
                <img
                  src={weatherIconSrc}
                  alt={parsed.flightCategory}
                  className="size-16 shrink-0 sm:size-[70px]"
                  onError={(e) => {
                    if (e.currentTarget.src !== FALLBACK_WEATHER_ICON_SRC) {
                      e.currentTarget.src = FALLBACK_WEATHER_ICON_SRC;
                    }
                  }}
                />
                <span className="text-3xl font-light sm:text-[34px]">
                  {parsed.temperatureC !== null
                    ? `${parsed.temperatureC} °C`
                    : '-- °C'}
                </span>
              </div>

              <div>
                <span
                  className="inline-block min-w-[74px] rounded-xl px-3.5 py-0.5 text-center text-base font-medium text-white"
                  style={{
                    backgroundColor: CATEGORY_COLORS[parsed.flightCategory],
                  }}
                >
                  {parsed.flightCategory}
                </span>
              </div>

              <div className="flex flex-col gap-1.5 text-base font-light">
                <div className="flex items-center gap-2">
                  <span
                    className="size-3 shrink-0 rounded-full"
                    style={{
                      backgroundColor: LEVEL_COLORS[parsed.visibilityLevel],
                    }}
                  />
                  <span className="truncate">{parsed.visibilityLabel}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="size-3 shrink-0 rounded-full"
                    style={{
                      backgroundColor: LEVEL_COLORS[parsed.cloudsLevel],
                    }}
                  />
                  <span className="truncate">{parsed.cloudsLabel}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-base font-light text-white/95">
                {sunInfo.nextEvent === 'sunset' ? (
                  <IconMoon
                    size={18}
                    stroke={1.75}
                    className="text-amber-300"
                  />
                ) : (
                  <IconSun size={18} stroke={1.75} className="text-amber-300" />
                )}
                <span>{sunInfo.nextEventTimeUtc}</span>
              </div>

              <div className="flex flex-col gap-0.5 text-base font-normal">
                <span>
                  {parsed.qnhHpa !== null ? `${parsed.qnhHpa} hPa` : '-- hPa'}
                </span>
                <span>
                  {parsed.dewPointC !== null
                    ? `${parsed.dewPointC} °C dp`
                    : '-- °C dp'}
                </span>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col justify-center gap-3 py-2">
              <div className="flex items-center gap-3">
                <img
                  src={weatherIconSrc}
                  alt={
                    isLoadingNearest
                      ? t('airports.current.weather.loading')
                      : t('airports.current.weather.metarUnavailable')
                  }
                  className="size-16 shrink-0"
                />
                <div>
                  <div className="text-lg font-medium text-white">
                    {isLoadingNearest
                      ? t('airports.current.weather.loading')
                      : t('airports.current.weather.metarUnavailable')}
                  </div>
                  <div className="text-sm font-light text-white/70">
                    {isLoadingNearest
                      ? t('airports.current.weather.loadingNearest')
                      : t('airports.current.weather.noReport')}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-base font-light text-white/90">
                {sunInfo.nextEvent === 'sunset' ? (
                  <IconMoon
                    size={18}
                    stroke={1.75}
                    className="text-amber-300"
                  />
                ) : (
                  <IconSun size={18} stroke={1.75} className="text-amber-300" />
                )}
                <span>{sunInfo.nextEventTimeUtc}</span>
              </div>
            </div>
          )}
        </div>

        {/* Right column: compass + runways + wind arrow + wind pill */}
        <div className="flex flex-1 flex-col items-center justify-center">
          <div className="relative aspect-square w-full max-w-[235px] sm:max-w-[250px]">
            <img
              src={compassSvg}
              alt="Wind compass"
              className="size-full select-none"
            />

            {/* Variable wind sector (e.g. 180V240) */}
            {windVariableFromMag !== null && windVariableToMag !== null && (
              <svg
                viewBox="0 0 300 300"
                className="pointer-events-none absolute inset-0 size-full"
              >
                <path
                  d={getArcPath(
                    150,
                    150,
                    132,
                    windVariableFromMag,
                    windVariableToMag,
                  )}
                  fill="#ffffff"
                  fillOpacity="0.14"
                />
              </svg>
            )}

            {/* Runway strips */}
            {strips.map((strip) => (
              <RunwayLayer key={strip.key} strip={strip} />
            ))}

            {/* Wind direction arrow */}
            {parsed && windDirectionMag !== null && !parsed.isCalmWind && (
              <img
                src={compassArrowSvg}
                alt={`Wind direction ${displayWindDirMag}°M`}
                className="pointer-events-none absolute inset-0 size-full select-none transition-transform duration-700 ease-out"
                style={{ transform: `rotate(${windDirectionMag}deg)` }}
              />
            )}
          </div>

          <button
            type="button"
            disabled={!hasMagneticTooltip}
            aria-describedby={hasMagneticTooltip ? windTooltipId : undefined}
            className={`group relative z-10 -mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/90 bg-atmos-700 px-3.5 py-0.5 text-sm text-white shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
              hasMagneticTooltip ? 'cursor-help' : 'cursor-default'
            }`}
          >
            {hasMagneticTooltip && (
              <span
                id={windTooltipId}
                role="tooltip"
                className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950/95 px-2.5 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
              >
                Magnetic
              </span>
            )}
            {parsed ? (
              parsed.isCalmWind ? (
                <span className="font-semibold">Calm</span>
              ) : (
                <>
                  {displayWindDirMag !== null ? (
                    <span className="font-light">
                      {displayWindDirMag.toString().padStart(3, '0')}&deg;
                    </span>
                  ) : parsed.isVariableWind ? (
                    <span className="font-light">VRB</span>
                  ) : null}
                  {parsed.windSpeedMps !== null && (
                    <span className="font-semibold">
                      {parsed.windGustMps !== null
                        ? `${parsed.windSpeedMps}-${parsed.windGustMps} m/s`
                        : `${parsed.windSpeedMps} m/s`}
                    </span>
                  )}
                  {parsed.windSpeedMps === null && (
                    <span className="font-light text-white/80">
                      {t('airports.current.weather.noWind')}
                    </span>
                  )}
                </>
              )
            ) : (
              <span className="font-light text-white/80">
                {t('airports.current.weather.noWind')}
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
