# Firefly III (Node.js + Firefly Copilot)

A modern personal finance manager built on **Node.js 22**, **Express**, **TypeScript**, and **EJS**, styled with the **Velvety Obsidian Mint** dark interface and equipped with **Firefly Copilot**—a multi-provider AI financial assistant with live voice, audio dictation, and full ledger tool execution.

---

## Features

- **Financial Overview Dashboard (`/`)**: Net cashflow, paid/unpaid subscriptions, left-to-spend progress ring & daily pacing, net worth, multi-account balance trend chart, budget utilization bars, piggy bank progress tiles, and per-account sub-ledgers.
- **Double-Entry Accounting**:
  - **Accounts (`/accounts`)**: Asset, Expense, Revenue, and Liability accounts with real-time computed balances.
  - **Transactions (`/transactions`)**: Full CRUD for Withdrawals, Deposits, and Transfers with search, date-range filtering, tags, reconciliation toggles, and bill auto-matching.
  - **Budgets (`/budgets`)**: Period spending limits with live burn-rate tracking.
  - **Categories (`/categories`)**: Color-coded spending & income classification.
  - **Piggy Banks (`/piggy-banks`)**: Goal savings linked to asset accounts with quick add/take controls.
  - **Subscriptions & Bills (`/bills`)**: Recurring obligations with keyword auto-matching and settled status.
- **Firefly Copilot (`⌘K` / floating orb)**:
  - **Multi-Provider AI Switcher** (top-right bar): Switch seamlessly between **Gemini** (Smart Routing, Gemini 3.1 Flash Lite, Gemini 4 Hydrogen), **OpenAI** (GPT-4.1, GPT-4.1 Mini), **Anthropic Claude** (Claude Sonnet 4.5, Claude Haiku 4.5), and **xAI Grok** (Grok 3, Grok 3 Mini) with shared conversation history and full Firefly III tool calling.
  - **Assistant Roles**: Bookkeeper, Budget Coach, Cashflow Planner, and Quick Entry.
  - **Live Two-Way Voice**: Real-time bidirectional voice conversations powered by **Gemini 3.8 Live** (`/ws/live`).
  - **Audio Dictation & Upload**: Record voice notes or upload audio clips transcribed via **Gemini 3.5 Transcribe** (`/api/v1/ai/transcribe`).
  - **Direct & Review Modes**: Execute ledger actions immediately or open and pre-fill forms on screen for review before saving.
- **REST API v1 (`/api/v1/*`)**: Summary, accounts, transactions, budgets, categories, piggy banks, bills, charts, and AI provider status endpoints.

---

## Quick Start

### 1. Configure `.env`

Create your local `.env` file from the template and add your API key(s):

```bash
make env
```

Edit `.env` and fill in at least `GEMINI_API_KEY` (plus any optional provider keys you want to use):

```dotenv
GEMINI_API_KEY=your_gemini_key
OPENAI_API_KEY=        # optional — enables GPT-4.1 / GPT-4.1 Mini
ANTHROPIC_API_KEY=     # optional — enables Claude Sonnet 4.5 / Haiku 4.5
XAI_API_KEY=           # optional — enables Grok 3 / Grok 3 Mini
```

> **Security Note:** `.env` is excluded from both Git (`.gitignore`) and Docker image builds (`.dockerignore`). Secrets are only loaded into the server process at runtime and are never exposed to the browser.

---

### 2. Run Locally (Fast, No Container)

Requires **Node.js 22+**.

```bash
make install
make local
```

Open **http://localhost:3000** in your browser.

To run the compiled production build locally in the background:

```bash
make local-start   # builds dist/ and starts in background
make local-logs    # follow logs
make local-stop    # stop background server
```

---

### 3. Run in Docker

Requires **Docker**. Secrets are injected at container runtime via `--env-file .env` and are never baked into the image.

```bash
make docker-build   # build the multi-stage Node 22 Alpine image
make docker-start   # start detached container on port 3000 (or PORT from .env)
make docker-logs    # stream live container logs
make docker-stop    # stop and remove the container
```

Want to run in the foreground with Ctrl+C auto-cleanup?

```bash
make docker-run
```

---

## Makefile Command Reference

| Command | Description |
| --- | --- |
| `make help` | Show all available commands |
| `make env` | Create `.env` from `.env.example` (never overwrites an existing `.env`) |
| `make install` | Install Node.js dependencies |
| `make local` / `make dev` | Run locally with hot reload (`tsx watch`), loading `.env` automatically |
| `make local-start` | Compile TypeScript and start locally in the background |
| `make local-stop` | Stop the local background server |
| `make local-logs` | Tail local background server logs |
| `make build` | Compile TypeScript to `dist/` |
| `make lint` | Run TypeScript type-checking (`tsc --noEmit`) |
| `make docker-build` | Build the Docker image (`firefly-iii-copilot:latest`) |
| `make docker-run` | Run Docker container in foreground using `.env` |
| `make docker-start` / `make start` | Build (if needed) and start detached Docker container using `.env` |
| `make docker-stop` / `make stop` | Stop and remove the Docker container |
| `make docker-restart` | Stop and start the Docker container |
| `make docker-logs` | Stream Docker container logs |
| `make docker-status` | Show Docker container status |
| `make docker-clean` | Remove Docker container and image |
| `make clean` | Clean `dist/`, local PID, and log files |

---

## Environment Variables

All configuration lives in `.env` (see [`.env.example`](./.env.example)):

| Variable | Default | Required | Description |
| --- | --- | --- | --- |
| `PORT` | `3000` | No | HTTP server port (used by both local and Docker targets) |
| `HOST` | `0.0.0.0` | No | Bind host interface |
| `APP_NAME` | `Firefly III` | No | Application display title |
| `APP_ENV` | `development` | No | Environment label |
| `DEFAULT_CURRENCY` | `USD` | No | ISO currency code |
| `DEFAULT_CURRENCY_SYMBOL` | `$` | No | Currency display symbol |
| `TZ` | `UTC` | No | Timezone |
| `GEMINI_API_KEY` | — | Yes (for Gemini) | Powers Gemini chat, Live Voice (`gemini-3.8-live`), and Dictation (`gemini-3.5-transcribe`) |
| `OPENAI_API_KEY` | — | Optional | Enables OpenAI GPT-4.1 and GPT-4.1 Mini in the AI switcher |
| `ANTHROPIC_API_KEY` | — | Optional | Enables Claude Sonnet 4.5 and Claude Haiku 4.5 in the AI switcher |
| `XAI_API_KEY` | — | Optional | Enables xAI Grok 3 and Grok 3 Mini in the AI switcher |

---

## Project Structure

```text
.
├── Dockerfile            # Multi-stage Node 22 Alpine production image
├── Makefile              # Local (no-container) & Docker lifecycle commands
├── .env.example          # Environment & secret template
├── src/
│   ├── env.ts            # Zero-dependency .env loader (runtime env wins)
│   ├── server.ts         # Express + WebSocket server entry point
│   ├── store.ts          # In-memory double-entry ledger & calculations
│   ├── routes/           # Web pages, REST API v1, and AI endpoints
│   └── ai/               # Agent engine, multi-provider adapters, Live Voice & Transcribe
├── views/                # EJS templates (Velvety Obsidian Mint UI)
└── public/               # CSS design system & client scripts (charts, copilot, live audio)
```
