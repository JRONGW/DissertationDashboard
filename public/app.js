const SOURCE_ORDER = ['rflowmid', 'rfhigh', 'gsr', 'eeg'];
const dashboard = document.getElementById('dashboard');
const rangeSelect = document.getElementById('rangeSelect');
const aggregateSelect = document.getElementById('aggregateSelect');
const refreshSelect = document.getElementById('refreshSelect');
const refreshButton = document.getElementById('refreshButton');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const lastUpdated = document.getElementById('lastUpdated');
let timer = null;
let loading = false;

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function formatNumber(v) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e6) return v.toExponential(2);
  if (a >= 1000) return v.toFixed(1);
  if (a >= 10) return v.toFixed(2);
  return v.toFixed(3);
}

function fieldGroup(source, field) {
  if (!['rflowmid', 'rfhigh'].includes(source)) return 'signal';
  const f = field.toLowerCase();
  if (f.includes('frequency') || f.includes('freq') || f.includes('mhz') || f.includes('ghz')) return 'frequency';
  if (f.includes('power') || f.includes('noise') || f.includes('snr') || f.includes('rssi') || f.includes('db')) return 'power';
  return 'other';
}

function lineColor(source, field) {
  const group = fieldGroup(source, field);
  if (group === 'frequency') return cssVar('--line-frequency');
  if (group === 'power') return cssVar('--line-power');
  if (group === 'other') return cssVar('--line-other');
  if (source === 'gsr') return cssVar('--gsr-accent');
  if (source === 'eeg') return cssVar('--eeg-accent');
  return cssVar('--line-signal');
}

function drawLineChart(canvas, points, source, field) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, rect.width);
  const height = 165;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const pad = { l: 48, r: 12, t: 12, b: 26 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  ctx.clearRect(0, 0, width, height);

  if (!points || points.length < 2) {
    ctx.fillStyle = cssVar('--muted');
    ctx.font = '14px "EB Garamond", Garamond, Georgia, serif';
    ctx.fillText('Not enough data', pad.l, 40);
    return;
  }

  const xs = points.map(p => new Date(p.time).getTime());
  const ys = points.map(p => Number(p.value)).filter(Number.isFinite);
  let xmin = Math.min(...xs), xmax = Math.max(...xs);
  let ymin = Math.min(...ys), ymax = Math.max(...ys);

  if (ymin === ymax) {
    const delta = Math.abs(ymin || 1) * 0.02 || 1;
    ymin -= delta; ymax += delta;
  } else {
    const padY = (ymax - ymin) * 0.08;
    ymin -= padY; ymax += padY;
  }

  ctx.strokeStyle = cssVar('--grid');
  ctx.lineWidth = 1;
  ctx.fillStyle = cssVar('--muted');
  ctx.font = '12px "EB Garamond", Garamond, Georgia, serif';

  for (let i = 0; i <= 4; i++) {
    const y = pad.t + (h * i / 4);
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(width - pad.r, y);
    ctx.stroke();
    const val = ymax - (ymax - ymin) * i / 4;
    ctx.fillText(formatNumber(val), 4, y + 4);
  }

  const start = new Date(xmin);
  const end = new Date(xmax);
  const startText = start.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
  const endText = end.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
  ctx.fillText(startText, pad.l, height - 6);
  const tw = ctx.measureText(endText).width;
  ctx.fillText(endText, width - pad.r - tw, height - 6);

  ctx.strokeStyle = lineColor(source, field);
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  let started = false;
  for (const p of points) {
    const xms = new Date(p.time).getTime();
    const yv = Number(p.value);
    if (!Number.isFinite(xms) || !Number.isFinite(yv)) continue;
    const x = pad.l + ((xms - xmin) / Math.max(1, xmax - xmin)) * w;
    const y = pad.t + (1 - (yv - ymin) / (ymax - ymin)) * h;
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
}

function categoryShell(sourceKey, data) {
  const section = document.createElement('section');
  section.className = `category source-${sourceKey}`;
  section.innerHTML = `
    <div class="category-head">
      <div class="category-title">
        <h2>${data.label}</h2>
        <span class="meta">${data.numericFields.length} numeric fields</span>
      </div>
      <div class="meta">${data.bucket} / ${data.measurement}</div>
    </div>
    <div class="fields"></div>`;
  const fields = section.querySelector('.fields');

  if (!data.numericFields.length) {
    fields.innerHTML = '<div class="empty">No numeric data in this time range.</div>';
    return section;
  }

  const ordered = [...data.numericFields].sort((a, b) => {
    const rank = g => ({ frequency: 0, power: 1, other: 2, signal: 0 }[g]);
    return rank(fieldGroup(sourceKey, a)) - rank(fieldGroup(sourceKey, b)) || a.localeCompare(b);
  });

  for (const field of ordered) {
    const pts = data.series[field] || [];
    const last = pts.length ? pts[pts.length - 1].value : NaN;
    const card = document.createElement('div');
    card.className = 'chart-card';
    card.innerHTML = `
      <div class="chart-head">
        <div class="chart-title">${field}</div>
        <div class="chart-stat">latest ${formatNumber(Number(last))}</div>
      </div>
      <canvas></canvas>`;
    fields.appendChild(card);
    requestAnimationFrame(() => drawLineChart(card.querySelector('canvas'), pts, sourceKey, field));
  }
  return section;
}

async function loadSource(sourceKey) {
  const range = rangeSelect.value;
  const aggregate = aggregateSelect.value;
  const response = await fetch(`/api/data/${sourceKey}?range=${encodeURIComponent(range)}&aggregate=${encodeURIComponent(aggregate)}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

async function refreshAll() {
  if (loading) return;
  loading = true;
  statusDot.className = 'status-dot';
  statusText.textContent = 'Updating…';

  try {
    const results = await Promise.all(SOURCE_ORDER.map(async key => [key, await loadSource(key)]));
    dashboard.innerHTML = '';
    for (const [key, data] of results) dashboard.appendChild(categoryShell(key, data));
    statusDot.className = 'status-dot good';
    statusText.textContent = 'Live';
    lastUpdated.textContent = `Last updated ${new Date().toLocaleString()}`;
  } catch (err) {
    console.error(err);
    statusDot.className = 'status-dot bad';
    statusText.textContent = 'Query error';
    dashboard.innerHTML = `<section class="category"><div class="error">${err.message}</div></section>`;
  } finally {
    loading = false;
  }
}

function restartTimer() {
  if (timer) clearInterval(timer);
  timer = setInterval(refreshAll, Number(refreshSelect.value));
}

refreshButton.addEventListener('click', refreshAll);
rangeSelect.addEventListener('change', refreshAll);
aggregateSelect.addEventListener('change', refreshAll);
refreshSelect.addEventListener('change', restartTimer);
window.addEventListener('resize', () => refreshAll());

refreshAll();
restartTimer();
