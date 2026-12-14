import type { AirportRunwaysEntity } from '../api/model';

export interface RunwayStrip {
  key: string;
  primaryLabel: string;
  reciprocalLabel: string;
  rotationDeg: number;
}

export function parseRunwayCode(designation: string): {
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

export function areReciprocal(
  a: AirportRunwaysEntity,
  b: AirportRunwaysEntity,
): boolean {
  const codeA = parseRunwayCode(a.designation);
  const codeB = parseRunwayCode(b.designation);
  if (codeA && codeB) {
    if (Math.abs(codeA.num - codeB.num) !== 18) return false;
    if (!codeA.side && !codeB.side) return true;
    if (codeA.side === 'C' && codeB.side === 'C') return true;
    return (
      (codeA.side === 'L' && codeB.side === 'R') ||
      (codeA.side === 'R' && codeB.side === 'L')
    );
  }

  const diff = Math.abs(((a.heading - b.heading + 540) % 360) - 180);
  return diff >= 160;
}

export function getEffectiveHeading(end: AirportRunwaysEntity): number {
  const code = parseRunwayCode(end.designation);
  if (code) {
    const approx = code.num * 10;
    const delta = Math.abs(((end.heading - approx + 540) % 360) - 180);
    // Fallback for malformed heading in mock/seed data (e.g. 23 instead of 230)
    if (delta > 45) return approx % 360;
  }
  return end.heading % 360;
}

export function groupRunwaysIntoStrips(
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

    // Orient paired strips with the lower-numbered end as primary; single-end
    // runways keep their actual heading so the label stays on the true threshold.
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

export function findActiveRunwayEnds(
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

export function toMagnetic(trueDeg: number, magneticDeg: number): number {
  return (trueDeg - magneticDeg + 360) % 360;
}

export function getArcPath(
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
