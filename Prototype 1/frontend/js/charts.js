/**
 * CivicLoop GovTech Accessible SVG Icon & Data Visualization Module.
 * Zero structural emojis; WCAG 2.2 AA contrast, pattern redundancy, and semantic ARIA labels.
 */

const ICON_PATHS = {
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  map: '<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  sparkles: '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>',
  truck: '<path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  chevron: '<polyline points="6 9 12 15 18 9"/>',
};

const DEFAULT_WAFFLE_PALETTE = [
  "#0F2942",
  "#0369A1",
  "#059669",
  "#B45309",
  "#DC2626",
];

function escChartHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatNumeric(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0";
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

/**
 * Return an accessible inline SVG stroke icon for CivicLoop UI components.
 * @param {string} name - Icon identifier.
 * @param {number} [size=18] - Pixel width & height.
 * @returns {string} HTML SVG markup string.
 */
export function svgIcon(name, size = 18) {
  const key = Object.prototype.hasOwnProperty.call(ICON_PATHS, name) ? name : "clipboard";
  const px = Math.max(12, Math.min(48, Math.round(Number(size) || 18)));
  return `<svg aria-hidden="true" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="cl-icon cl-icon-${key}" style="flex-shrink:0;">${ICON_PATHS[key]}</svg>`;
}

/**
 * Render an accessible compact SVG bullet chart with qualitative bands,
 * sovereign navy value bar, and a crisp 3px target threshold marker.
 */
export function renderBulletChartSvg({
  title = "Performance",
  value = 0,
  target = 80,
  max = 100,
  unit = "%",
  statusText = "",
} = {}) {
  const safeMax = Number(max) > 0 ? Number(max) : 100;
  const clampedVal = Math.max(0, Math.min(safeMax, Number(value) || 0));
  const clampedTarget = Math.max(0, Math.min(safeMax, Number(target) || 0));

  const trackX = 4;
  const trackY = 6;
  const trackW = 312;
  const trackH = 24;

  const badW = trackW * 0.5;
  const okW = trackW * 0.3;
  const goodW = trackW * 0.2;

  const valW = Math.max(0, (clampedVal / safeMax) * trackW);
  const rawTargetX = trackX + (clampedTarget / safeMax) * trackW;
  const targetRectX = Math.max(trackX, Math.min(trackX + trackW - 3, rawTargetX - 1.5));

  const safeTitle = escChartHtml(title);
  const safeUnit = escChartHtml(unit);
  const valStr = `${formatNumeric(clampedVal)}${safeUnit}`;
  const tgtStr = `${formatNumeric(clampedTarget)}${safeUnit}`;
  const halfStr = `${formatNumeric(safeMax / 2)}${safeUnit}`;
  const maxStr = `${formatNumeric(safeMax)}${safeUnit}`;
  const safeStatus = statusText ? escChartHtml(statusText) : "";
  const ariaLabel = `${safeTitle}: ${valStr} against target ${tgtStr}${safeStatus ? ` (${safeStatus})` : ""}`;

  return `
    <div class="bullet-chart-wrap">
      <div class="bullet-head">
        <span class="bullet-title">${safeTitle}</span>
        <span class="bullet-metric"><strong>${valStr}</strong> <span class="bullet-target">/ Target ${tgtStr}</span></span>
      </div>
      <svg class="bullet-svg" role="img" aria-label="${ariaLabel}" viewBox="0 0 320 46" width="100%" height="46">
        <title>${ariaLabel}</title>
        <rect x="${trackX}" y="${trackY}" width="${badW.toFixed(1)}" height="${trackH}" rx="3" fill="#CBD5E1" />
        <rect x="${(trackX + badW).toFixed(1)}" y="${trackY}" width="${okW.toFixed(1)}" height="${trackH}" fill="#E2E8F0" />
        <rect x="${(trackX + badW + okW).toFixed(1)}" y="${trackY}" width="${goodW.toFixed(1)}" height="${trackH}" rx="3" fill="#F1F5F9" />
        <rect x="${trackX}" y="${trackY}" width="${trackW}" height="${trackH}" rx="3" fill="none" stroke="#94A3B8" stroke-width="1" />
        ${valW > 0 ? `<rect x="${trackX}" y="${trackY + 6}" width="${valW.toFixed(1)}" height="12" rx="2" fill="#0F2942" />` : ""}
        <rect x="${targetRectX.toFixed(1)}" y="${trackY - 3}" width="3" height="${trackH + 6}" rx="1" fill="#020617" stroke="#FFFFFF" stroke-width="0.75" />
        <text x="${trackX}" y="43" fill="#475569" font-size="9.5" font-weight="600" font-family="var(--font-mono, monospace)">0${safeUnit}</text>
        <text x="${(trackX + trackW / 2).toFixed(1)}" y="43" text-anchor="middle" fill="#475569" font-size="9.5" font-weight="600" font-family="var(--font-mono, monospace)">${halfStr}</text>
        <text x="${trackX + trackW}" y="43" text-anchor="end" fill="#475569" font-size="9.5" font-weight="600" font-family="var(--font-mono, monospace)">${maxStr}</text>
      </svg>
      ${safeStatus ? `<div class="bullet-status">${safeStatus}</div>` : ""}
    </div>
  `;
}

function allocateCells100(normalizedItems) {
  const exact = normalizedItems.map((item) => Math.max(0, Number(item.pct) || 0));
  const floors = exact.map((val) => Math.floor(val));
  let remainder = 100 - floors.reduce((sum, n) => sum + n, 0);
  const order = exact
    .map((val, idx) => ({ idx, frac: val - floors[idx] }))
    .sort((a, b) => b.frac - a.frac);
  let ptr = 0;
  while (remainder > 0 && order.length > 0) {
    floors[order[ptr % order.length].idx] += 1;
    remainder -= 1;
    ptr += 1;
  }
  return floors;
}

function sanitizeColor(color, fallback) {
  const raw = String(color || "").trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(raw) || /^(rgb|hsl)a?\([0-9.,%\s+-]+\)$/.test(raw)) {
    return raw;
  }
  return fallback;
}

/**
 * Render an accessible 10x10 CSS grid waffle chart with redundant color + pattern/border
 * markers and an HTML percentage legend.
 */
export function renderWaffleChartSvg({ title = "Distribution", segments = [] } = {}) {
  const safeTitle = escChartHtml(title);
  const rawList = Array.isArray(segments) ? segments : [];

  const parsed = rawList.map((seg, idx) => {
    const rawVal = Math.max(0, Number(seg?.pct ?? seg?.value ?? seg?.count ?? 0) || 0);
    return {
      label: String(seg?.label || `Segment ${idx + 1}`),
      rawVal,
      count: seg?.count != null ? Number(seg.count) : seg?.value != null ? Number(seg.value) : null,
      color: sanitizeColor(seg?.color, DEFAULT_WAFFLE_PALETTE[idx % DEFAULT_WAFFLE_PALETTE.length]),
      patternIdx: idx % 5,
    };
  });

  const totalRaw = parsed.reduce((acc, item) => acc + item.rawVal, 0);
  let normalized = [];

  if (parsed.length === 1 && parsed[0].rawVal > 0 && parsed[0].rawVal < 100 && rawList[0]?.pct !== undefined) {
    const firstPct = parsed[0].rawVal;
    normalized = [
      { ...parsed[0], pct: firstPct },
      { label: "Remaining", rawVal: 100 - firstPct, pct: 100 - firstPct, count: null, color: "#CBD5E1", patternIdx: 4 },
    ];
  } else if (totalRaw > 0) {
    normalized = parsed.map((item) => ({
      ...item,
      pct: (item.rawVal / totalRaw) * 100,
    }));
  }

  if (!normalized.length) {
    const emptyCells = Array.from({ length: 100 }, () => '<span class="waffle-cell waffle-cell-empty"></span>').join("");
    return `
      <div class="waffle-wrap">
        <div class="waffle-title">${safeTitle}</div>
        <div class="waffle-body">
          <div class="waffle-grid" role="img" aria-label="${safeTitle}: No data available">${emptyCells}</div>
          <div class="waffle-empty-note">No breakdown records available yet.</div>
        </div>
      </div>
    `;
  }

  const cellCounts = allocateCells100(normalized);
  const cellsHtml = cellCounts
    .map((cellsForSeg, idx) => {
      const seg = normalized[idx];
      const pctLabel = Math.round(seg.pct);
      const cellTitle = `${escChartHtml(seg.label)}: ${pctLabel}%`;
      return Array.from(
        { length: cellsForSeg },
        () =>
          `<span class="waffle-cell waffle-pattern-${seg.patternIdx}" style="--waffle-color:${seg.color};" title="${cellTitle}"></span>`
      ).join("");
    })
    .join("");

  const legendHtml = normalized
    .map((seg, idx) => {
      const pctDisplay = cellCounts[idx];
      const countText = Number.isFinite(seg.count) ? ` <span class="waffle-count">(${seg.count})</span>` : "";
      return `
        <li class="waffle-legend-item">
          <span class="waffle-swatch waffle-pattern-${seg.patternIdx}" style="--waffle-color:${seg.color};" aria-hidden="true"></span>
          <span class="waffle-legend-label">${escChartHtml(seg.label)}${countText}</span>
          <strong class="waffle-legend-pct">${pctDisplay}%</strong>
        </li>
      `;
    })
    .join("");

  const ariaSummary = normalized
    .map((seg, idx) => `${escChartHtml(seg.label)} ${cellCounts[idx]}%`)
    .join(", ");

  return `
    <div class="waffle-wrap">
      <div class="waffle-title">${safeTitle}</div>
      <div class="waffle-body">
        <div class="waffle-grid" role="img" aria-label="${safeTitle}: ${ariaSummary}">${cellsHtml}</div>
        <ul class="waffle-legend">${legendHtml}</ul>
      </div>
    </div>
  `;
}

/**
 * Render a crisp semicircle SVG arc gauge with a centered numeric percentage readout.
 */
export function renderSlaGaugeSvg({ pct = 0, label = "SLA Health", sublabel = "" } = {}) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const rounded = Math.round(clamped);
  const safeLabel = escChartHtml(label);
  const safeSublabel = sublabel ? escChartHtml(sublabel) : "";

  let arcColor = "#DC2626";
  if (clamped >= 80) {
    arcColor = "#059669";
  } else if (clamped >= 55) {
    arcColor = "#0369A1";
  } else if (clamped >= 35) {
    arcColor = "#B45309";
  }

  const ariaLabel = `${safeLabel}: ${rounded}%${safeSublabel ? ` - ${safeSublabel}` : ""}`;
  const arcPath = "M 24 98 A 76 76 0 0 1 176 98";

  return `
    <div class="gauge-wrap">
      <svg class="gauge-svg" role="img" aria-label="${ariaLabel}" viewBox="0 0 200 118" width="180" height="106">
        <title>${ariaLabel}</title>
        <path d="${arcPath}" fill="none" stroke="#E2E8F0" stroke-width="16" stroke-linecap="round" />
        ${
          clamped > 0
            ? `<path d="${arcPath}" pathLength="100" fill="none" stroke="${arcColor}" stroke-width="16" stroke-linecap="round" stroke-dasharray="${clamped.toFixed(2)} 100" />`
            : ""
        }
        <text x="100" y="84" text-anchor="middle" fill="#0F2942" font-size="28" font-weight="800" font-family="var(--font-mono, monospace)">${rounded}%</text>
        <text x="24" y="114" text-anchor="middle" fill="#475569" font-size="10" font-weight="600" font-family="var(--font-mono, monospace)">0%</text>
        <text x="176" y="114" text-anchor="middle" fill="#475569" font-size="10" font-weight="600" font-family="var(--font-mono, monospace)">100%</text>
      </svg>
      <div class="gauge-caption">
        <div class="gauge-label">${safeLabel}</div>
        ${safeSublabel ? `<div class="gauge-sublabel">${safeSublabel}</div>` : ""}
      </div>
    </div>
  `;
}
