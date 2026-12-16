# TradeJack AI (V2)

A full-stack personal finance platform: MERN core plus a **Python FastAPI microservice** for **expense / savings forecasts**, **goal on-time probabilities**, **risk flags**, and **ML-assisted recommendations**. Node calls the AI over HTTP, persists snapshots in MongoDB, and the React dashboard visualizes predictions.

**▶ Live demo:** https://vivekgitninja.github.io/TradeJack/ — runs the analytics, forecast and insight engines in your browser on 464 sample transactions (Holt trend engine; the Python service runs ARIMA). Data stays in localStorage.

### 🌟 New in V2
- **ARIMA Forecasting:** Upgraded from linear regression to `statsmodels` ARIMA for highly accurate time-series financial forecasting.
- **Dark Glassmorphism UI:** A stunning, premium dark mode featuring frosted glass cards and radial gradients.
- **Bulk CSV Importer:** Quickly import months or years of transactions at once directly from the React dashboard.
- **One-Click AI Start:** Added `run.bat` on Windows to instantly boot the Python microservice.

## Tech stack

- **Frontend:** React 18 (hooks), React Router, Vite, Axios, Recharts
- **Backend:** Node.js 18+ (global `fetch`), Express.js, modular services
- **Database:** MongoDB with Mongoose (stores `AIReport` snapshots)
- **AI service:** Python 3.10+, FastAPI, pandas, **scikit-learn**, **statsmodels (ARIMA)** for robust time-series forecasting.
- **Auth:** JWT; passwords hashed with **bcryptjs**

## Project structure

```
TradeJack/
├── ai-service/             # FastAPI + sklearn (/predict, /health)
├── client/                 # React (Vite) app
│   ├── src/
│   │   ├── api/            # Axios instance
│   │   ├── components/     # Layout, dashboard/*, ui/*
│   │   ├── context/        # Auth (token + user)
│   │   ├── utils/          # format helpers
│   │   └── pages/          # Login, Register, Dashboard, Goals, TransactionForm
│   └── vite.config.js      # Dev proxy → API :5000
├── server/
│   └── src/
│       ├── config/         # DB connection
│       ├── controllers/
│       ├── middleware/     # JWT protect, errors
│       ├── models/
│       ├── services/       # analytics, goals, insights, AI client & reports
│       ├── routes/
│       ├── utils/
│       ├── app.js
│       └── server.js
├── postman/
│   └── TradeJack-MVP.postman_collection.json
└── README.md
```

## Prerequisites

- **Node.js 18+** (uses native `fetch` to call the AI service)
- **Python 3.10+** and `pip` (for `ai-service`)
- MongoDB locally **or** [Atlas](https://www.mongodb.com/cloud/atlas)

## Setup

### 1. MongoDB

Ensure a database is reachable and note the connection URI (for example `mongodb://127.0.0.1:27017/tradejack`).

### 2. Backend

```bash
cd server
```

Copy the environment file (Unix: `cp .env.example .env` — Windows PowerShell: `Copy-Item .env.example .env`).

Edit `.env`:

- `MONGODB_URI` — your MongoDB URI
- `JWT_SECRET` — a long random string (required)
- `PORT` — default `5000`
- `CLIENT_URL` — default `http://localhost:5173` (CORS)
- `AI_SERVICE_URL` — base URL of the Python service, e.g. `http://127.0.0.1:8000` (required for **Run AI analysis**)
- `AI_SERVICE_TIMEOUT_MS` — optional, default `30000`

Install and run:

```bash
npm install
npm run dev
```

The API is served at `http://localhost:5000` with routes under `/api`.

### 3. AI microservice (FastAPI)

In a separate terminal (from the repo root):

```bash
cd ai-service
python -m venv .venv
```

Activate the venv (Windows PowerShell: `.\.venv\Scripts\Activate.ps1` — macOS/Linux: `source .venv/bin/activate`), then:

```bash
pip install -r requirements.txt
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

> **Windows Users:** You can skip typing this out by simply double-clicking the `run.bat` script located inside the `ai-service` folder!

Health check: `GET http://127.0.0.1:8000/health`.  
Ensure `AI_SERVICE_URL` in `server/.env` matches this host/port.

### 4. Frontend

In a second terminal:

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173`. The Vite dev server proxies `/api` to the backend.

Optional: copy `client/.env.example` to `client/.env`. Set `VITE_API_URL` only if you are not using the dev proxy (for example when the API runs on another host).

### 5. Production build (client)

```bash
cd client
npm run build
```

Serve the `client/dist` folder with any static host and point `VITE_API_URL` (at build time) to your deployed API, or configure your host to proxy `/api` to the Express server.

## API overview

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/health` | No | Health check |
| POST | `/api/auth/register` | No | Register `{ name?, email, password }` |
| POST | `/api/auth/login` | No | Login `{ email, password }` |
| GET | `/api/auth/me` | Yes | Current user |
| GET | `/api/transactions` | Yes | List user transactions |
| GET | `/api/transactions/summary` | Yes | Totals + monthly aggregates |
| POST | `/api/transactions` | Yes | Create transaction |
| POST | `/api/transactions/bulk` | Yes | Upload multiple transactions via CSV |
| GET | `/api/transactions/:id` | Yes | Get one |
| PUT | `/api/transactions/:id` | Yes | Update |
| DELETE | `/api/transactions/:id` | Yes | Delete |
| GET | `/api/analytics/dashboard` | Yes | Category breakdown (90d), monthly/weekly trends, savings ratio |
| GET | `/api/goals` | Yes | List goals (includes progress %, pace, est. completion) |
| POST | `/api/goals` | Yes | Create goal `{ title, targetAmount, deadline, currentAmount?, notes? }` |
| GET | `/api/goals/:id` | Yes | Get one goal (enriched) |
| PUT | `/api/goals/:id` | Yes | Update goal |
| DELETE | `/api/goals/:id` | Yes | Delete goal |
| GET | `/api/insights` | Yes | List stored insights (`?refresh=true` recomputes rule-based insights) |
| POST | `/api/insights/refresh` | Yes | Regenerate rule-based insights |
| PATCH | `/api/insights/:id/read` | Yes | Mark insight read `{ read?: boolean }` (default `true`) |
| GET | `/api/ai/latest` | Yes | Latest stored AI snapshot (`report` may be `null`) |
| POST | `/api/ai/refresh` | Yes | Recompute via Python service and save a new `AIReport` |

**Transaction body:** `type` (`income` | `expense`), `amount` (number ≥ 0), `category` (string), `date` (ISO date string), `description` (string, optional).

**Authorization header:** `Authorization: Bearer <token>`

## Postman

Import `postman/TradeJack-MVP.postman_collection.json`. Run **Auth — Register** or **Auth — Login**, copy `token` from the response into the collection variable `token`, then call protected transaction routes. For **Get one**, **Update**, and **Delete**, replace `:id` in the URL with a real transaction `_id` from the list response.

## UI

- **Dashboard:** Features a premium Dark Glassmorphism aesthetic. Contains stats, **AI assistant** (ARIMA forecasts chart, goal probabilities, risks, ML-assisted cards), savings-rate panel, monthly bars, category pie, weekly/monthly trends, rule-based insights, goal snapshot, and a **CSV Bulk Import** tool.
- **Goals:** create/edit/delete goals with progress bars and pace notes
- **Add Transaction:** create form; **Edit** opens the same form via `/transactions/:id/edit`
- **Auth:** `/login`, `/register` with minimal layout

## Scripts

| Location | Command | Purpose |
|----------|---------|---------|
| `server` | `npm run dev` | API with nodemon |
| `server` | `npm start` | API without watch |
| `client` | `npm run dev` | Vite dev server |
| `client` | `npm run build` | Production bundle |

## License

MIT (or your choice — not included by default).
