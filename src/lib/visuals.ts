import { COPY } from './i18n';
import { escapeHtml } from './text';
import type { Lang, Tournament } from './types';

export interface MapOrigin {
  lat: number;
  lng: number;
  label: string;
}

export interface ProjectedPoint {
  x: number;
  y: number;
}

// Cosine-corrected wide bounding box framing Bizkaia, Gipuzkoa, Araba, Nafarroa & Cantabrian coast
const MAP_BOUNDS = {
  minLat: 42.56,
  maxLat: 43.52,
  minLng: -3.62,
  maxLng: -0.96,
  width: 560,
  height: 196,
  padX: 10,
  padY: 10,
} as const;

const COS_LAT = Math.cos((43.05 * Math.PI) / 180);
const KM_PER_DEG_LAT = 111.132;

export function projectGeoPoint(lat: number, lng: number): ProjectedPoint {
  const geoW = (MAP_BOUNDS.maxLng - MAP_BOUNDS.minLng) * COS_LAT;
  const geoH = MAP_BOUNDS.maxLat - MAP_BOUNDS.minLat;
  const drawW = MAP_BOUNDS.width - MAP_BOUNDS.padX * 2;
  const drawH = MAP_BOUNDS.height - MAP_BOUNDS.padY * 2;
  const scale = Math.min(drawW / geoW, drawH / geoH);
  const usedW = geoW * scale;
  const usedH = geoH * scale;
  const offsetX = MAP_BOUNDS.padX + (drawW - usedW) / 2;
  const offsetY = MAP_BOUNDS.padY + (drawH - usedH) / 2;

  const x = offsetX + (lng - MAP_BOUNDS.minLng) * COS_LAT * scale;
  const y = offsetY + (MAP_BOUNDS.maxLat - lat) * scale;
  return {
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
  };
}

export function kmToSvgRadius(km: number): number {
  const geoW = (MAP_BOUNDS.maxLng - MAP_BOUNDS.minLng) * COS_LAT;
  const geoH = MAP_BOUNDS.maxLat - MAP_BOUNDS.minLat;
  const drawW = MAP_BOUNDS.width - MAP_BOUNDS.padX * 2;
  const drawH = MAP_BOUNDS.height - MAP_BOUNDS.padY * 2;
  const scale = Math.min(drawW / geoW, drawH / geoH);
  // Road distance ~1.25x straight-line distance; display straight-line equivalent radius
  const straightLineDeg = km / 1.25 / KM_PER_DEG_LAT;
  return Math.round(straightLineDeg * scale * 10) / 10;
}

// Verified Cantabrian coast waypoints (west to east, Bay of Biscay north of line)
const COAST_COORDS: ReadonlyArray<[number, number]> = [
  [43.47, -3.72],
  [43.45, -3.52],
  [43.43, -3.38],
  [43.38, -3.22],
  [43.35, -3.11],
  [43.35, -3.02],
  [43.38, -2.99],
  [43.43, -2.85],
  [43.44, -2.72],
  [43.38, -2.62],
  [43.36, -2.50],
  [43.32, -2.42],
  [43.30, -2.35],
  [43.30, -2.25],
  [43.30, -2.17],
  [43.32, -2.02],
  [43.33, -1.92],
  [43.39, -1.79],
  [43.38, -1.75],
  [43.43, -1.64],
  [43.49, -1.55],
  [43.55, -1.48],
];

// Quiet internal reference lines separating Bizkaia / Gipuzkoa / Araba / Nafarroa (approximate schematic hairlines)
const BORDER_LINES: ReadonlyArray<ReadonlyArray<[number, number]>> = [
  // Bizkaia – Gipuzkoa
  [
    [43.32, -2.42],
    [43.18, -2.49],
    [43.09, -2.56],
    [43.03, -2.59],
  ],
  // Bizkaia / Gipuzkoa – Araba
  [
    [43.15, -3.12],
    [43.08, -2.93],
    [43.03, -2.59],
    [42.96, -2.45],
    [42.90, -2.28],
  ],
  // Gipuzkoa / Araba – Nafarroa
  [
    [43.38, -1.79],
    [43.22, -1.87],
    [43.05, -2.03],
    [42.90, -2.28],
    [42.72, -2.34],
    [42.56, -2.42],
  ],
];

const CAPITAL_REFS: ReadonlyArray<{
  lat: number;
  lng: number;
  eu: string;
  es: string;
  dx: number;
  dy: number;
  anchor: 'start' | 'middle' | 'end';
}> = [
  { lat: 43.263, lng: -2.935, eu: 'Bilbo', es: 'Bilbao', dx: -8, dy: 14, anchor: 'end' },
  { lat: 43.3224, lng: -1.9839, eu: 'Donostia', es: 'Donostia', dx: 0, dy: -10, anchor: 'middle' },
  { lat: 42.8506, lng: -2.6615, eu: 'Gasteiz', es: 'Vitoria-Gasteiz', dx: 0, dy: 16, anchor: 'middle' },
  { lat: 42.8157, lng: -1.6522, eu: 'Iruña', es: 'Pamplona', dx: 8, dy: 14, anchor: 'start' },
];

export interface TownCluster {
  town: string;
  province: string;
  lat: number;
  lng: number;
  tournaments: Tournament[];
  hasFide: boolean;
}

export function clusterTournamentsByTown(tournaments: readonly Tournament[]): TownCluster[] {
  const byKey = new Map<string, TownCluster>();
  for (const t of tournaments) {
    if (typeof t.lat !== 'number' || typeof t.lng !== 'number') continue;
    const key = `${t.town.trim().toLowerCase()}|${t.province.trim().toLowerCase()}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.tournaments.push(t);
      if (t.elo_rated === true) existing.hasFide = true;
    } else {
      byKey.set(key, {
        town: t.town,
        province: t.province,
        lat: t.lat,
        lng: t.lng,
        tournaments: [t],
        hasFide: t.elo_rated === true,
      });
    }
  }
  return Array.from(byKey.values()).sort(
    (a, b) => a.tournaments.length - b.tournaments.length || a.town.localeCompare(b.town),
  );
}

function buildPolylinePoints(coords: ReadonlyArray<[number, number]>): string {
  return coords
    .map(([lat, lng]) => {
      const p = projectGeoPoint(lat, lng);
      return `${p.x},${p.y}`;
    })
    .join(' ');
}

export function renderTerritoryMapSvg(
  tournaments: readonly Tournament[],
  opts: {
    lang: Lang;
    origin?: MapOrigin | null;
    maxKm?: number | null;
  },
): string {
  const { lang, origin = null, maxKm = null } = opts;
  const coastPts = COAST_COORDS.map(([lat, lng]) => projectGeoPoint(lat, lng));
  const firstCoast = coastPts[0];
  const lastCoast = coastPts[coastPts.length - 1];

  const landPath = [
    `M 0,${MAP_BOUNDS.height}`,
    `L 0,${firstCoast.y}`,
    ...coastPts.map((p) => `L ${p.x},${p.y}`),
    `L ${MAP_BOUNDS.width},${lastCoast.y}`,
    `L ${MAP_BOUNDS.width},${MAP_BOUNDS.height}`,
    'Z',
  ].join(' ');

  const coastLine = coastPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x},${p.y}`).join(' ');
  const bordersSvg = BORDER_LINES.map(
    (line) => `<polyline class="vis-map-border" points="${buildPolylinePoints(line)}" />`,
  ).join('');

  const seaLabelPt = projectGeoPoint(43.47, -2.38);
  const seaLabel = lang === 'es' ? 'Mar Cantábrico' : 'Kantauri itsasoa';

  let originSvg = '';
  if (origin) {
    const op = projectGeoPoint(origin.lat, origin.lng);
    const radiusCircle =
      maxKm && maxKm > 0
        ? `<circle class="vis-map-radius" cx="${op.x}" cy="${op.y}" r="${kmToSvgRadius(maxKm)}" />`
        : '';
    originSvg = `
      <g class="vis-map-origin" aria-hidden="true">
        ${radiusCircle}
        <circle class="vis-map-origin-ring" cx="${op.x}" cy="${op.y}" r="5.5" />
        <circle class="vis-map-origin-core" cx="${op.x}" cy="${op.y}" r="2" />
      </g>
    `;
  }

  const capitalsSvg = CAPITAL_REFS.map((cap) => {
    const p = projectGeoPoint(cap.lat, cap.lng);
    const label = lang === 'es' ? cap.es : cap.eu;
    return `<text class="vis-map-capital" x="${(p.x + cap.dx).toFixed(1)}" y="${(p.y + cap.dy).toFixed(1)}" text-anchor="${cap.anchor}">${escapeHtml(label)}</text>`;
  }).join('');

  const clusters = clusterTournamentsByTown(tournaments);
  const markersSvg = clusters
    .map((cluster) => {
      const p = projectGeoPoint(cluster.lat, cluster.lng);
      const count = cluster.tournaments.length;
      const r = count === 1 ? 4.4 : count <= 3 ? 6.2 : 7.8;
      const toneClass = cluster.hasFide ? 'is-fide' : 'is-std';
      const titleText =
        count === 1
          ? `${cluster.tournaments[0].title} (${cluster.town}, ${cluster.tournaments[0].date_start})`
          : `${cluster.town} (${cluster.province}): ${count}`;

      const countText =
        count > 1
          ? `<text class="vis-map-dot-count" x="${p.x}" y="${(p.y + 3.1).toFixed(1)}" text-anchor="middle">${count}</text>`
          : '';

      if (count === 1) {
        const slug = cluster.tournaments[0].slug;
        return `
          <a class="vis-map-dot-link ${toneClass}" href="/t/${encodeURIComponent(slug)}" aria-label="${escapeHtml(titleText)}">
            <title>${escapeHtml(titleText)}</title>
            <circle class="vis-map-dot" cx="${p.x}" cy="${p.y}" r="${r}" />
          </a>
        `;
      }

      return `
        <g class="vis-map-dot-group ${toneClass}" role="button" tabindex="0" data-visual-town="${escapeHtml(cluster.town)}" aria-label="${escapeHtml(titleText)}">
          <title>${escapeHtml(titleText)}</title>
          <circle class="vis-map-dot" cx="${p.x}" cy="${p.y}" r="${r}" />
          ${countText}
        </g>
      `;
    })
    .join('');

  const ariaLabel =
    lang === 'es'
      ? `Mapa de torneos en Euskal Herria y alrededores (${tournaments.length})`
      : `Euskal Herriko eta inguruko txapelketen mapa (${tournaments.length})`;

  return `
    <svg class="vis-map-svg" viewBox="0 0 ${MAP_BOUNDS.width} ${MAP_BOUNDS.height}" role="img" aria-label="${escapeHtml(ariaLabel)}">
      <defs>
        <clipPath id="vis-map-clip">
          <rect x="0" y="0" width="${MAP_BOUNDS.width}" height="${MAP_BOUNDS.height}" rx="6" />
        </clipPath>
      </defs>
      <g clip-path="url(#vis-map-clip)">
        <rect class="vis-map-sea" x="0" y="0" width="${MAP_BOUNDS.width}" height="${MAP_BOUNDS.height}" />
        <path class="vis-map-land" d="${landPath}" />
        ${bordersSvg}
        <path class="vis-map-coast" d="${coastLine}" />
        <text class="vis-map-sea-label" x="${seaLabelPt.x}" y="${seaLabelPt.y}" text-anchor="middle">${escapeHtml(seaLabel)}</text>
        ${originSvg}
        ${capitalsSvg}
        ${markersSvg}
      </g>
    </svg>
  `;
}

export interface MonthCadenceBucket {
  ym: string;
  label: string;
  total: number;
  fide: number;
}

export function buildMonthCadence(
  tournaments: readonly Tournament[],
  lang: Lang,
  maxMonths = 7,
): MonthCadenceBucket[] {
  const c = COPY[lang];
  const map = new Map<string, { total: number; fide: number }>();
  for (const t of tournaments) {
    const ym = t.date_start.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    const entry = map.get(ym) || { total: 0, fide: 0 };
    entry.total += 1;
    if (t.elo_rated === true) entry.fide += 1;
    map.set(ym, entry);
  }
  const sorted = Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(0, maxMonths);

  return sorted.map(([ym, counts]) => {
    const monthIdx = Number(ym.slice(5, 7)) - 1;
    const raw = c.monthsShort[monthIdx] || ym.slice(5, 7);
    const label = raw.charAt(0).toUpperCase() + raw.slice(1);
    return {
      ym,
      label,
      total: counts.total,
      fide: counts.fide,
    };
  });
}

export function renderMonthlyCadenceSvg(
  tournaments: readonly Tournament[],
  lang: Lang,
): string {
  const buckets = buildMonthCadence(tournaments, lang);
  if (buckets.length === 0) return '';

  const width = 320;
  const height = 132;
  const topPad = 24;
  const bottomPad = 24;
  const chartH = height - topPad - bottomPad;
  const maxVal = Math.max(1, ...buckets.map((b) => b.total));
  const slotW = width / buckets.length;
  const barW = Math.min(28, Math.max(14, Math.floor(slotW * 0.56)));

  const bars = buckets
    .map((b, idx) => {
      const cx = slotW * idx + slotW / 2;
      const x = cx - barW / 2;
      const totalH = Math.max(4, Math.round((b.total / maxVal) * chartH));
      const y = topPad + (chartH - totalH);
      const fideH = b.fide > 0 ? Math.max(3, Math.round((b.fide / b.total) * totalH)) : 0;
      const fideY = topPad + chartH - fideH;
      const barTitle =
        b.fide > 0
          ? `${b.label}: ${b.total} (${b.fide} FIDE)`
          : `${b.label}: ${b.total}`;

      return `
        <g class="vis-bar-col" role="button" tabindex="0" data-visual-month="${escapeHtml(b.ym)}" aria-label="${escapeHtml(barTitle)}">
          <title>${escapeHtml(barTitle)}</title>
          <rect class="vis-bar-hit" x="${(slotW * idx).toFixed(1)}" y="0" width="${slotW.toFixed(1)}" height="${height}" />
          <rect class="vis-bar-base" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${totalH}" rx="2" />
          ${
            fideH > 0
              ? `<rect class="vis-bar-fide" x="${x.toFixed(1)}" y="${fideY.toFixed(1)}" width="${barW}" height="${fideH}" rx="2" />`
              : ''
          }
          <text class="vis-bar-val" x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle">${b.total}</text>
          <text class="vis-bar-lbl" x="${cx.toFixed(1)}" y="${height - 5}" text-anchor="middle">${escapeHtml(b.label)}</text>
        </g>
      `;
    })
    .join('');

  const ariaLabel =
    lang === 'es' ? 'Torneos por mes' : 'Txapelketak hilabeteka';

  return `
    <svg class="vis-cadence-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(ariaLabel)}">
      <line class="vis-baseline" x1="0" y1="${topPad + chartH}" x2="${width}" y2="${topPad + chartH}" />
      ${bars}
    </svg>
  `;
}

export interface TerritoryShareItem {
  slug: string;
  label: string;
  count: number;
}

export function buildTerritoryShares(
  tournaments: readonly Tournament[],
  lang: Lang,
): TerritoryShareItem[] {
  const specs = [
    { slug: 'gipuzkoa', match: 'gipuzkoa', eu: 'Gipuzkoa', es: 'Gipuzkoa' },
    { slug: 'bizkaia', match: 'bizkaia', eu: 'Bizkaia', es: 'Bizkaia' },
    { slug: 'araba', match: 'araba', eu: 'Araba', es: 'Álava' },
    { slug: 'nafarroa', match: 'nafarroa', eu: 'Nafarroa', es: 'Navarra' },
  ];
  const counts = new Map<string, number>();
  for (const t of tournaments) {
    const key = t.province.trim().toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return specs.map((s) => ({
    slug: s.slug,
    label: lang === 'es' ? s.es : s.eu,
    count: counts.get(s.match) || 0,
  }));
}

export function renderOverviewVisualHtml(
  tournaments: readonly Tournament[],
  opts: {
    lang: Lang;
    origin?: MapOrigin | null;
    maxKm?: number | null;
    tab?: 'upcoming' | 'past';
    includeExtended?: boolean;
  },
): string {
  const { lang, origin = null, maxKm = null, tab = 'upcoming', includeExtended = false } = opts;
  if (tournaments.length === 0) return '';

  const mapTournaments = includeExtended
    ? tournaments.filter((t) => t.scope !== 'extended')
    : tournaments;
  const mapMaxKm = includeExtended && maxKm && maxKm > 150 ? null : maxKm;

  const fideCount = mapTournaments.filter((t) => t.elo_rated === true).length;
  const nonFideCount = mapTournaments.length - fideCount;
  const mapSvg = renderTerritoryMapSvg(mapTournaments, { lang, origin, maxKm: mapMaxKm });
  const cadenceSvg = renderMonthlyCadenceSvg(tournaments, lang);
  const shares = buildTerritoryShares(mapTournaments, lang);

  const mapHeading =
    tab === 'past'
      ? lang === 'es'
        ? 'Distribución territorial'
        : 'Lurralde banaketa'
      : lang === 'es'
        ? 'Mapa de próximos torneos'
        : 'Datozen txapelketen mapa';

  const cadenceHeading =
    lang === 'es' ? 'Ritmo mensual' : 'Hileko erritmoa';

  const legendFide = `FIDE ELO (${fideCount})`;
  const legendNonFide =
    lang === 'es' ? `Sin ELO FIDE (${nonFideCount})` : `FIDE ELO gabe (${nonFideCount})`;
  const originLegend = origin
    ? maxKm
      ? `${origin.label} (≤ ${maxKm} km)`
      : origin.label
    : '';
  const scopeNote = includeExtended
    ? lang === 'es'
      ? 'Mapa limitado a Euskal Herria'
      : 'Euskal Herriko mapa bakarrik'
    : '';

  const territoryLinksHtml = shares
    .map(
      (item) => `
        <a class="vis-territory-item${item.count === 0 ? ' is-zero' : ''}" href="/${item.slug}">
          <span class="vis-territory-name">${escapeHtml(item.label)}</span>
          <span class="vis-territory-count">${item.count}</span>
        </a>
      `,
    )
    .join('');

  return `
    <div class="vis-overview-grid">
      <div class="vis-panel vis-panel-map">
        <div class="vis-panel-head">
          <span class="vis-panel-title">${escapeHtml(mapHeading)}</span>
          <span class="vis-legend">
            <span class="vis-legend-item"><span class="vis-swatch vis-swatch-fide" aria-hidden="true"></span>${escapeHtml(legendFide)}</span>
            <span class="vis-legend-item"><span class="vis-swatch vis-swatch-std" aria-hidden="true"></span>${escapeHtml(legendNonFide)}</span>
            ${originLegend ? `<span class="vis-legend-item"><span class="vis-swatch vis-swatch-origin" aria-hidden="true"></span>${escapeHtml(originLegend)}</span>` : ''}
          </span>
        </div>
        ${mapSvg}
        ${scopeNote ? `<span class="vis-map-scope-note">${escapeHtml(scopeNote)}</span>` : ''}
      </div>
      <div class="vis-panel vis-panel-cadence">
        <div class="vis-panel-head">
          <span class="vis-panel-title">${escapeHtml(cadenceHeading)}</span>
        </div>
        ${cadenceSvg}
        <nav class="vis-territory-strip" aria-label="${lang === 'es' ? 'Por territorio' : 'Lurraldeka'}">
          ${territoryLinksHtml}
        </nav>
      </div>
    </div>
  `;
}

export function renderEloRangeSvg(
  eloMin: number,
  eloMax: number,
  eloAvg: number | null,
  lang: Lang,
): string {
  if (!Number.isFinite(eloMin) || !Number.isFinite(eloMax) || eloMax <= eloMin) return '';
  const scaleMin = 1000;
  const scaleMax = 2700;
  const width = 260;
  const height = 40;
  const padX = 12;
  const trackW = width - padX * 2;
  const toX = (elo: number) => {
    const clamped = Math.max(scaleMin, Math.min(scaleMax, elo));
    return padX + ((clamped - scaleMin) / (scaleMax - scaleMin)) * trackW;
  };
  const xMin = toX(eloMin);
  const xMax = toX(eloMax);
  const xAvg = eloAvg !== null ? toX(eloAvg) : null;
  const avgLabel = eloAvg !== null ? (lang === 'es' ? `Media ${eloAvg}` : `Batez best. ${eloAvg}`) : '';

  const minLabelGap = 36;
  const labelEdgeMin = padX + 12;
  const labelEdgeMax = width - padX - 12;
  let minLblX = Math.max(labelEdgeMin, Math.min(labelEdgeMax, xMin));
  let maxLblX = Math.max(labelEdgeMin, Math.min(labelEdgeMax, xMax));
  if (maxLblX - minLblX < minLabelGap) {
    const mid = (xMin + xMax) / 2;
    minLblX = mid - minLabelGap / 2;
    maxLblX = mid + minLabelGap / 2;
    if (minLblX < labelEdgeMin) {
      minLblX = labelEdgeMin;
      maxLblX = labelEdgeMin + minLabelGap;
    } else if (maxLblX > labelEdgeMax) {
      maxLblX = labelEdgeMax;
      minLblX = labelEdgeMax - minLabelGap;
    }
  }
  const avgLblX = xAvg !== null ? Math.max(labelEdgeMin, Math.min(labelEdgeMax, xAvg)) : null;

  return `
    <svg class="vis-elo-track-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="ELO ${eloMin}–${eloMax}${avgLabel ? `, ${avgLabel}` : ''}">
      <line class="vis-elo-rail" x1="${padX}" y1="22" x2="${width - padX}" y2="22" />
      <line class="vis-elo-span" x1="${xMin.toFixed(1)}" y1="22" x2="${xMax.toFixed(1)}" y2="22" />
      <circle class="vis-elo-end" cx="${xMin.toFixed(1)}" cy="22" r="3.5" />
      <circle class="vis-elo-end" cx="${xMax.toFixed(1)}" cy="22" r="3.5" />
      ${
        xAvg !== null && avgLblX !== null
          ? `<circle class="vis-elo-avg" cx="${xAvg.toFixed(1)}" cy="22" r="4.5" />
             <text class="vis-elo-avg-lbl" x="${avgLblX.toFixed(1)}" y="11" text-anchor="middle">${eloAvg}</text>`
          : ''
      }
      <text class="vis-elo-end-lbl" x="${minLblX.toFixed(1)}" y="37" text-anchor="middle">${eloMin}</text>
      <text class="vis-elo-end-lbl" x="${maxLblX.toFixed(1)}" y="37" text-anchor="middle">${eloMax}</text>
    </svg>
  `;
}
