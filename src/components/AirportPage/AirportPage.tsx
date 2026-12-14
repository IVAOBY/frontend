import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  IconAirTrafficControl,
  IconCar,
  IconDownload,
  IconPlaneArrival,
  IconPlaneTilt,
  IconRadar,
  IconRadar2,
  IconShoppingBag,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';

import type { IvaoMetar, IvaoTAF } from '../../api/model';

import metaricon from '../../assets/icons/metar.svg';
import { useAirportById, useAirports } from '../../hooks/query/useAirports';
import i18n from '../../i18n/i18n';
import { isNilWeatherReport } from '../../utils/metarParser';
import { CustomButton } from '../Button';
import { BreadcrumbLayout, Centered } from '../Layout';
import { Loader } from '../Loader';
import { Notification } from '../Notification/Notification';
import { Tooltip } from '../Tooltip';
import { MetarWidget } from './MetarWidget';

const METAR_MAX_AGE_MS = 72 * 60 * 60 * 1000;

function isFreshMetar(metar?: IvaoMetar): boolean {
  if (!metar?.metar) return false;
  if (!metar.updatedAt) return true;
  const updatedMs = Date.parse(metar.updatedAt);
  if (Number.isNaN(updatedMs)) return true;
  return Date.now() - updatedMs <= METAR_MAX_AGE_MS;
}

function hasUsableMetarReport(
  metar?: IvaoMetar,
  checkFreshness = true,
): boolean {
  if (!metar?.metar || isNilWeatherReport(metar.metar)) return false;
  if (!checkFreshness) return true;
  return isFreshMetar(metar);
}

function hasUsableTafReport(taf?: IvaoTAF): boolean {
  return Boolean(taf?.taf && !isNilWeatherReport(taf.taf));
}

function distanceNm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 3440.065;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

const positionIcons = {
  ground: <IconCar size={41} />,
  tower: <IconAirTrafficControl size={41} />,
  radar: <IconRadar size={41} />,
  approach: <IconPlaneArrival size={41} />,
  control: <IconPlaneTilt size={41} />,
};

const positionColors = {
  ground: 'bg-yellow-500',
  tower: 'bg-semantic-red-500',
  radar: 'bg-ocean-600',
  approach: 'bg-atmos-700',
  control: 'bg-semantic-blue-500',
};

function decimalToDMS(decimalLat: number, decimalLon: number) {
  function convert(decimal: number) {
    const abs = Math.abs(decimal);
    const degrees = Math.floor(abs);
    const minutes = ((abs - degrees) * 60).toFixed(2);
    return `${degrees}° ${minutes}`;
  }

  const latCardinal = decimalLat >= 0 ? 'N' : 'S';
  const lonCardinal = decimalLon >= 0 ? 'E' : 'W';

  const latDMS = `${convert(decimalLat)} ${latCardinal}`;
  const lonDMS = `${convert(decimalLon)} ${lonCardinal}`;

  return `${latDMS} / ${lonDMS}`;
}

export function AirportPage() {
  const { t } = useTranslation();
  const { icao } = useParams();

  const [stationCursor, setStationCursor] = useState<{
    icao: string | undefined;
    index: number;
  }>({ icao, index: 0 });
  const stationIndex = stationCursor.icao === icao ? stationCursor.index : 0;

  const { data, error, isError, isLoading } = useAirportById(icao);

  const airport = useMemo(
    () =>
      data?.find((a) => a.icao.toUpperCase() === icao?.toUpperCase()) ??
      data?.[0],
    [data, icao],
  );

  // International (type 1) airports keep their own METAR even when older than 72h
  // (unless it is a NIL report); other airfields accept own METARs up to 72h old.
  const hasOwnMetar = Boolean(
    airport && hasUsableMetarReport(airport.metar, airport.airportTypeId !== 1),
  );
  const hasOwnTaf = Boolean(airport && hasUsableTafReport(airport.taf));
  const missingMetar = Boolean(airport && !hasOwnMetar);
  const missingTaf = Boolean(airport && !hasOwnTaf);
  const needsNearestWeather = missingMetar || missingTaf;

  const { data: allAirports, isLoading: isAllAirportsLoading } =
    useAirports(needsNearestWeather);

  const nearestCandidates = useMemo(() => {
    if (!needsNearestWeather || !airport || !allAirports?.length) {
      return [];
    }

    return allAirports
      .filter(
        (candidate) =>
          candidate.airportTypeId === 1 &&
          candidate.status &&
          candidate.icao !== airport.icao,
      )
      .map((candidate) => ({
        icao: candidate.icao,
        name: candidate.name,
        distanceNm: distanceNm(
          airport.latitude,
          airport.longitude,
          candidate.latitude,
          candidate.longitude,
        ),
      }))
      .sort((a, b) => a.distanceNm - b.distanceNm);
  }, [needsNearestWeather, airport, allAirports]);

  const nearestStation = nearestCandidates[stationIndex];

  const {
    data: nearestAirportData,
    isLoading: isNearestAirportLoading,
    isFetched: isNearestAirportFetched,
    isError: isNearestAirportError,
  } = useAirportById(nearestStation?.icao);

  const nearestAirport = useMemo(
    () =>
      nearestAirportData?.find(
        (a) => a.icao.toUpperCase() === nearestStation?.icao.toUpperCase(),
      ) ?? nearestAirportData?.[0],
    [nearestAirportData, nearestStation?.icao],
  );

  const hasUsableNearestMetar = hasUsableMetarReport(nearestAirport?.metar);
  const hasUsableNearestTaf = hasUsableTafReport(nearestAirport?.taf);
  // When METAR is missing, don't stop on a TAF-only station — keep searching for METAR.
  const foundNeededWeather = missingMetar
    ? hasUsableNearestMetar
    : hasUsableNearestTaf;

  const shouldTryNextStation = Boolean(
    needsNearestWeather &&
      nearestStation &&
      isNearestAirportFetched &&
      !isNearestAirportLoading &&
      !isNearestAirportError &&
      !foundNeededWeather &&
      stationIndex + 1 < nearestCandidates.length,
  );

  useEffect(() => {
    if (shouldTryNextStation) {
      setStationCursor({
        icao,
        index: stationIndex + 1,
      });
    }
  }, [shouldTryNextStation, icao, stationIndex]);

  const isLoadingNearest =
    needsNearestWeather &&
    (isAllAirportsLoading || isNearestAirportLoading || shouldTryNextStation);

  const openLink = useCallback(function (link: string | undefined) {
    if (link && /^https:\/\//.test(link)) {
      window.open(link, '_blank', 'noopener,noreferrer');
    }
  }, []);

  const nearestReady = Boolean(nearestStation && foundNeededWeather);
  const effectiveMetar = hasOwnMetar
    ? airport?.metar
    : nearestReady && hasUsableNearestMetar
      ? nearestAirport?.metar
      : undefined;
  const usingNearestMetar = Boolean(
    missingMetar && nearestReady && hasUsableNearestMetar && nearestStation,
  );
  const effectiveTaf = hasOwnTaf
    ? airport?.taf
    : nearestReady && hasUsableNearestTaf
      ? nearestAirport?.taf
      : undefined;
  const usingNearestTaf = Boolean(
    missingTaf && nearestReady && hasUsableNearestTaf && nearestStation,
  );

  return (
    <BreadcrumbLayout>
      {isError && error && (
        <Notification
          type="error"
          message={error.message}
          notificationId="airports-error-allairports"
        />
      )}
      {isLoading || isError ? (
        <Centered>
          <Loader />
        </Centered>
      ) : (
        airport && (
          <div>
            <div className="flex w-full flex-col md:flex-row md:gap-12">
              <div className="flex w-full flex-col gap-3 md:flex-row md:items-center md:gap-[40px]">
                <p className="text-3xl font-bold text-black md:text-5xl">
                  {airport.name}
                </p>
                <div className="flex flex-row items-center gap-3">
                  <div className="squircle-xl size-min justify-center bg-black px-4 py-2 text-center text-xl font-bold leading-4 text-white">
                    {airport.icao}
                  </div>
                  {airport.iata && (
                    <div className="squircle-xl size-min justify-center bg-[#D7D7DC] px-4 py-2 text-center text-xl font-bold leading-4 text-[#958F8F]">
                      {airport.iata}
                    </div>
                  )}
                </div>
                <div className="text-xl font-bold leading-4 text-[#958F8F] md:ml-auto md:text-end">
                  {decimalToDMS(airport.latitude, airport.longitude)} |{' '}
                  {airport.elevation} ft
                </div>
              </div>
            </div>
            {airport.airportTypeId === 1 && (
              <div className="mt-20 flex flex-col items-center gap-10 lg:flex-row">
                <img
                  className="w-full max-w-[750px] object-contain"
                  alt={airport.name}
                  src={`https://cdn.by.ivao.aero/images/airports/v/${encodeURIComponent(airport.icao)}.webp`}
                />
                <div className="grid w-full place-items-center py-2">
                  {airport.iata && (
                    <p className="pointer-events-none col-start-1 row-start-1 select-none pb-3 text-[120px] font-bold leading-none text-[#E7E7E7] opacity-50 lg:text-[175px] xl:text-[230px] 2xl:text-[295px]">
                      {airport.iata}
                    </p>
                  )}
                  <p className="relative z-10 col-start-1 row-start-1 text-center text-lg leading-[39px] tracking-tighter text-neutral-400 lg:text-2xl 2xl:text-4xl">
                    {airport.description}
                  </p>
                </div>
              </div>
            )}
            <div className="relative z-10 mt-16 flex flex-col gap-5 lg:flex-row lg:items-stretch">
              <div className="flex w-full flex-col gap-3 lg:max-w-[855px] lg:flex-1">
                <div className="flex flex-col gap-3 md:flex-row">
                  <div className="squircle-lg shadow-figma flex w-full items-stretch overflow-hidden bg-atmos-700 md:max-w-[250px]">
                    <div className="flex w-16 shrink-0 items-center justify-center py-2 text-2xl font-semibold text-white">
                      TA
                    </div>
                    <div className="flex w-full items-center justify-center bg-white px-4 py-3 text-center text-xl font-semibold text-black">
                      6000ft
                    </div>
                  </div>
                  <div className="squircle-lg shadow-figma flex w-full items-stretch overflow-hidden bg-atmos-700">
                    <div className="flex w-16 shrink-0 items-center justify-center py-2 text-2xl font-semibold text-white">
                      TL
                    </div>
                    <p className="flex w-full items-center justify-center bg-white px-4 py-3 text-center text-xl font-semibold text-neutral-400">
                      <span>
                        <span className="text-black">FL80</span>{' '}
                        {t('airports.current.tl.or')}{' '}
                        <span className="text-black">FL90</span> (
                        {t('airports.current.tl.qnh')})
                      </span>
                    </p>
                  </div>
                </div>
                <div className="squircle-lg shadow-figma flex min-h-[104px] shrink-0 items-stretch overflow-hidden bg-atmos-700">
                  <div className="flex w-16 shrink-0 items-center justify-center py-4">
                    <img
                      alt={airport.name}
                      src={metaricon}
                      className="size-11 object-contain"
                    />
                  </div>
                  <div
                    className={`flex w-full min-w-0 items-center bg-white px-4 text-xl font-semibold text-black ${usingNearestMetar ? 'py-9' : 'py-3'}`}
                  >
                    <div className="relative w-full min-w-0">
                      {usingNearestMetar && nearestStation && (
                        <span className="absolute bottom-full left-0 mb-1.5 max-w-full truncate rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium leading-4 text-neutral-500">
                          {t('airports.current.weather.nearest', {
                            icao: nearestStation.icao,
                            distance: nearestStation.distanceNm,
                          })}
                        </span>
                      )}
                      {effectiveMetar?.metar ? (
                        <>
                          <span className="text-atmos-700">METAR</span>{' '}
                          {effectiveMetar.metar}{' '}
                        </>
                      ) : isLoadingNearest ? (
                        <div className="h-5 w-3/4 animate-pulse rounded bg-neutral-200" />
                      ) : (
                        <p className="text-red-500">
                          {airport.metar?.message ??
                            t('airports.current.weather.unavailable')}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                <div className="squircle-lg shadow-figma flex min-h-[116px] shrink-0 grow basis-auto items-stretch overflow-hidden bg-atmos-700">
                  <div className="flex w-16 shrink-0 items-center justify-center py-6 text-white">
                    <IconRadar2 size={44} stroke={1.5} />
                  </div>
                  <div
                    className={`flex w-full min-w-0 items-center bg-white px-4 text-xl font-semibold text-black ${usingNearestTaf ? 'py-9' : 'py-3'}`}
                  >
                    <div className="relative w-full min-w-0">
                      {usingNearestTaf && nearestStation && (
                        <span className="absolute bottom-full left-0 mb-1.5 max-w-full truncate rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium leading-4 text-neutral-500">
                          {t('airports.current.weather.nearest', {
                            icao: nearestStation.icao,
                            distance: nearestStation.distanceNm,
                          })}
                        </span>
                      )}
                      {effectiveTaf?.taf ? (
                        <>
                          <span className="text-atmos-700">TAF</span>{' '}
                          {effectiveTaf.taf}{' '}
                        </>
                      ) : isLoadingNearest ? (
                        <div className="h-5 w-3/4 animate-pulse rounded bg-neutral-200" />
                      ) : (
                        <p className="text-red-500">
                          {airport.taf?.message ??
                            t('airports.current.weather.unavailable')}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <MetarWidget
                airport={airport}
                metar={effectiveMetar}
                usingNearest={usingNearestMetar}
                nearestStation={usingNearestMetar ? nearestStation : undefined}
                isLoadingNearest={missingMetar && isLoadingNearest}
              />
            </div>
            <div className="mt-5 flex flex-col gap-5 sm:flex-row">
              {airport.atcPositions?.length > 0 && (
                <div className="squircle-2xl shadow-figma flex flex-col gap-3 bg-white p-[19px]">
                  {airport.atcPositions
                    .filter(
                      (position) =>
                        !position.callsign.toLowerCase().includes('fm'),
                    )
                    .map((position) => {
                      const callsign = position.callsign.toLowerCase();
                      let positionType: string;
                      if (callsign.includes('gnd')) {
                        positionType = 'ground';
                      } else if (callsign.includes('twr')) {
                        positionType = 'tower';
                      } else if (callsign.includes('r_app')) {
                        positionType = 'radar';
                      } else if (callsign.includes('app')) {
                        positionType = 'approach';
                      } else if (
                        callsign.includes('ctr') ||
                        callsign.includes('fss')
                      ) {
                        positionType = 'control';
                      }
                      return { position, type: positionType };
                    })
                    .sort((a, b) => {
                      const typeOrder = {
                        ground: 0,
                        tower: 1,
                        radar: 2,
                        approach: 3,
                      };
                      return typeOrder[a.type] - typeOrder[b.type];
                    })
                    .map(({ position, type }) => (
                      <div
                        key={position.id}
                        className="flex w-[338px] flex-row items-center gap-3"
                      >
                        <div
                          className={`squircle-xl flex size-14 items-center justify-center ${positionColors[type]}`}
                        >
                          {positionIcons[type]}
                        </div>
                        <div>
                          <div className="text-2xl font-semibold text-black">
                            {position.name[i18n.language]}
                          </div>
                          <div className="text-[15px] font-semibold text-[#ABA7A7]">
                            {position.callsign}, {position.frequency}
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              )}
              {airport.runways?.length > 0 && (
                <div className="squircle-2xl shadow-figma bg-white p-4 sm:w-[573px]">
                  <h2 className="mb-4 text-3xl font-semibold uppercase text-black">
                    <span className="font-bold">
                      {t('airports.current.runways.rwy')}
                    </span>{' '}
                    {t('airports.current.runways.airport')}
                  </h2>
                  <ul>
                    {airport.runways.map((runway) => (
                      <li
                        key={runway.id}
                        className="mb-4 flex flex-row flex-wrap gap-1"
                      >
                        <div className="flex items-center gap-3">
                          <span className="squircle-xl flex h-10 w-[4.5rem] items-center justify-center border-2 border-black bg-red-500 text-xl font-bold text-white">
                            {runway.designation}
                          </span>
                          <span className="text-lg font-semibold text-black">
                            {runway.heading}&deg; / {runway.tora}m
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 pl-1 text-lg font-semibold">
                          {runway.ndb && (
                            <span>
                              <span className="text-black">/</span>{' '}
                              <span className="text-atmos-700">NDB</span>{' '}
                              <span className="text-black">{runway.ndb}</span>
                            </span>
                          )}
                          {runway.vor && (
                            <span>
                              <span className="text-black">/</span>{' '}
                              <span className="text-atmos-700">VOR</span>{' '}
                              <span className="text-black">{runway.vor}</span>
                            </span>
                          )}
                          {runway.vorDme && (
                            <span>
                              <span className="text-black">/</span>{' '}
                              <span className="text-atmos-700">VDME</span>{' '}
                              <span className="text-black">
                                {runway.vorDme}
                              </span>
                            </span>
                          )}
                          {runway.rnp && (
                            <span>
                              <span className="text-black">/</span>{' '}
                              <span className="text-atmos-700">RNP</span>
                            </span>
                          )}
                          {runway.gls && (
                            <span>
                              <span className="text-black">/</span>{' '}
                              <span className="text-atmos-700">GLS</span>{' '}
                              <span className="text-black">{runway.gls}</span>
                            </span>
                          )}
                          {runway.ils && (
                            <span>
                              <span className="text-black">/</span>{' '}
                              <span className="text-atmos-700">ILS</span>{' '}
                              <span className="text-[#777777]">
                                {runway.ilsCat && runway.ilsCat === '3'
                                  ? 'IIIA'
                                  : runway.ilsCat === '2'
                                    ? 'II'
                                    : ''}{' '}
                              </span>
                              <span className="text-black">{runway.ils}</span>
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {airport.sceneries?.length > 0 && (
                <div className="squircle-2xl shadow-figma bg-white p-4 sm:w-[565px]">
                  <h2 className="mb-4 text-3xl font-semibold uppercase text-black">
                    {t('airports.current.sceneries')}
                  </h2>
                  <ul>
                    {airport.sceneries.map((scenery) => (
                      <li
                        key={scenery.id}
                        className="mb-2 flex items-center justify-between"
                      >
                        <span className="uppercase text-neutral-400">
                          {scenery.simulator}
                        </span>
                        <div className="grow-1 mx-2 w-full">
                          <div className="border-t-2"></div>
                        </div>
                        <Tooltip content={scenery.title} position={'left'}>
                          {scenery.license === 'payware' ? (
                            <CustomButton
                              className="flex flex-row gap-1 text-lg"
                              onClick={() => openLink(scenery.link)}
                            >
                              <IconShoppingBag stroke={2} /> {t('Buy')}
                            </CustomButton>
                          ) : (
                            <CustomButton
                              className="flex flex-row gap-1 text-lg"
                              onClick={() => openLink(scenery.link)}
                            >
                              <IconDownload stroke={2} /> {t('Download')}
                            </CustomButton>
                          )}
                        </Tooltip>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )
      )}
    </BreadcrumbLayout>
  );
}
