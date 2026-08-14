# InfluxDB EEG / RF / GSR Dashboard
<img width="3818" height="1946" alt="22dda7d9ccf5a8e398fd88e01d5cc673" src="https://github.com/user-attachments/assets/64bd153b-abf6-4287-b45e-22c3efc3947c" />

## Deployed
https://dissertation-dashboard-4measurements.onrender.com/


Four live categories:

- RF Low–Mid → `rfsignal / rtlsdr`
- RF High → `rfsignal / hackrf`
- GSR → `gsrsignal / gsr_signal`
- EEG → `eeg / mindwave`

## Security first

Do **not** put an InfluxDB API token in `public/app.js` or `index.html`. The browser exposes frontend source to every visitor.

Because a token was previously pasted into chat/source material, revoke/rotate that token in InfluxDB Cloud and use the new token in `.env`.

## Run

```bash
npm install
cp .env.example .env
```

Edit `.env` and add your new token, then:

```bash
npm start
```

Open:

```text
http://localhost:3000
```

## How it works

The Node backend queries each measurement without applying Flux `mean()` to the entire measurement. This is deliberate because your measurements may contain string fields; averaging them causes the InfluxDB `avg(Utf8)` error.

The server:

1. Reads raw `_time`, `_field`, `_value` records.
2. Keeps numeric values for plotting.
3. Ignores text fields for charting.
4. Aggregates numeric points in JavaScript according to the dashboard selector.
5. Returns JSON to the browser.

The frontend automatically creates one chart per numeric field. RF fields are ordered into frequency, power/noise/SNR, and other numeric fields so MHz-scale fields do not flatten dB-scale fields.
