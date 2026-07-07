# On Par Kitchen Queue

Guest-facing live kitchen board for On Par Entertainment. Polls GoTab for active food orders and shows them on **`/board`** (ready, in progress, scheduled, and completed today).

## Setup

```bash
npm install
cp .env.example .env
# Add LOCATION_UUID, GO_TAB_API_ACCESS_KEY, GO_TAB_API_ACCESS_SECRET
npm run dev
```

Open [http://localhost:3000/board](http://localhost:3000/board) on a TV or tablet.

## Environment

| Variable | Required | Notes |
|----------|----------|--------|
| `LOCATION_UUID` | Yes | GoTab location UUID |
| `GO_TAB_API_ACCESS_KEY` | Yes | API access id (or use `GOTAB_API_TOKEN`) |
| `GO_TAB_API_ACCESS_SECRET` | Yes | API secret |

## Deploy (Vercel)

1. Import this repo in [Vercel](https://vercel.com/new).
2. Add the GoTab env vars above.
3. Deploy. Use `/board` as the display URL.

## CLI

```bash
npm run discover:gotab-kitchen
```

Preview active GoTab kitchen orders in the terminal.

## Stack

- Next.js App Router
- GoTab GraphQL (`orders` query, read-only)
- Auto-refresh every 12 seconds on the board
