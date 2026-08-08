import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { InfluxDB } from '@influxdata/influxdb-client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);

const INFLUX_URL = process.env.INFLUX_URL;
const INFLUX_TOKEN = process.env.INFLUX_TOKEN;
const INFLUX_ORG = process.env.INFLUX_ORG;

if (!INFLUX_URL || !INFLUX_TOKEN || !INFLUX_ORG) {
  console.error('Missing INFLUX_URL, INFLUX_TOKEN, or INFLUX_ORG in .env');
  process.exit(1);
}

const influx = new InfluxDB({ url: INFLUX_URL, token: INFLUX_TOKEN });
const queryApi = influx.getQueryApi(INFLUX_ORG);

const SOURCES = {
  rflowmid: { label: 'RF Low–Mid', bucket: 'rfsignal', measurement: 'rtlsdr' },
  rfhigh: { label: 'RF High', bucket: 'rfsignal', measurement: 'hackrf' },
  gsr: { label: 'GSR', bucket: 'gsrsignal', measurement: 'gsr_signal' },
  eeg: { label: 'EEG', bucket: 'eeg', measurement: 'mindwave' }
};

function safeDuration(value, fallback = '-30m') {
  const allowed = new Set(['-5m', '-10m', '-30m', '-1h', '-3h', '-6h', '-12h', '-24h', '-7d']);
  return allowed.has(value) ? value : fallback;
}

function parseAggregateMs(value) {
  const map = { raw: 0, '1s': 1000, '2s': 2000, '5s': 5000, '10s': 10000, '30s': 30000, '1m': 60000 };
  return map[value] ?? 5000;
}

function fluxString(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function collectRows(flux) {
  const rows = [];
  return new Promise((resolve, reject) => {
    queryApi.queryRows(flux, {
      next(row, tableMeta) {
        rows.push(tableMeta.toObject(row));
      },
      error(error) { reject(error); },
      complete() { resolve(rows); }
    });
  });
}

function aggregateNumericPoints(points, everyMs) {
  if (!everyMs) return points;
  const buckets = new Map();
  for (const p of points) {
    const t = new Date(p.time).getTime();
    if (!Number.isFinite(t) || !Number.isFinite(p.value)) continue;
    const key = Math.floor(t / everyMs) * everyMs;
    let entry = buckets.get(key);
    if (!entry) entry = { sum: 0, count: 0 };
    entry.sum += p.value;
    entry.count += 1;
    buckets.set(key, entry);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, v]) => ({ time: new Date(t).toISOString(), value: v.sum / v.count }));
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/config', (_req, res) => {
  res.json(Object.fromEntries(Object.entries(SOURCES).map(([key, s]) => [key, {
    label: s.label,
    bucket: s.bucket,
    measurement: s.measurement
  }])));
});

app.get('/api/fields/:source', async (req, res) => {
  const source = SOURCES[req.params.source];
  if (!source) return res.status(404).json({ error: 'Unknown source' });
  const range = safeDuration(req.query.range || '-30d', '-30d');

  const flux = `
    from(bucket: "${fluxString(source.bucket)}")
      |> range(start: ${range})
      |> filter(fn: (r) => r["_measurement"] == "${fluxString(source.measurement)}")
      |> keep(columns: ["_field"])
      |> distinct(column: "_field")
  `;

  try {
    const rows = await collectRows(flux);
    const fields = [...new Set(rows.map(r => r._value).filter(Boolean))].sort();
    res.json({ ...source, fields });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/data/:source', async (req, res) => {
  const source = SOURCES[req.params.source];
  if (!source) return res.status(404).json({ error: 'Unknown source' });

  const range = safeDuration(req.query.range || '-30m');
  const aggregate = String(req.query.aggregate || '5s');
  const aggregateMs = parseAggregateMs(aggregate);

  // Raw query is intentional: measurements can contain both numeric and string
  // fields, so applying Flux mean() to the whole measurement can fail on Utf8.
  const flux = `
    from(bucket: "${fluxString(source.bucket)}")
      |> range(start: ${range})
      |> filter(fn: (r) => r["_measurement"] == "${fluxString(source.measurement)}")
      |> keep(columns: ["_time", "_field", "_value"])
  `;

  try {
    const rows = await collectRows(flux);
    const byField = {};
    const nonNumericFields = new Set();

    for (const row of rows) {
      const field = row._field;
      if (!field) continue;
      const value = typeof row._value === 'number' ? row._value : Number(row._value);
      if (!Number.isFinite(value)) {
        nonNumericFields.add(field);
        continue;
      }
      if (!byField[field]) byField[field] = [];
      byField[field].push({ time: row._time, value });
    }

    for (const field of Object.keys(byField)) {
      byField[field].sort((a, b) => new Date(a.time) - new Date(b.time));
      byField[field] = aggregateNumericPoints(byField[field], aggregateMs);
    }

    const numericFields = Object.keys(byField).sort();
    res.json({
      source: req.params.source,
      label: source.label,
      bucket: source.bucket,
      measurement: source.measurement,
      range,
      aggregate,
      numericFields,
      nonNumericFields: [...nonNumericFields].sort(),
      series: byField,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`Dashboard running at http://localhost:${PORT}`);
});
