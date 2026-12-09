# ECO Government Digital Twin

A dependency-free Node.js service-demand and capacity twin for public services. Model daily workloads, apply active incident impacts, and save "what-if" scenarios to compare projected demand, capacity utilization, and daily backlog.

## Run locally

Requires Node.js 20 or later.

```powershell
npm ci
npm run lint
npm test
npm run build
npm start
```

The API listens on `127.0.0.1:4173` by default. Set `PORT` to change the port and `ECO_DATA_DIR` to choose the JSON persistence directory.

## API

- `GET /health` — liveness and service identity.
- `GET /services`, `POST /services` — list or add `{ "id", "name", "dailyDemand", "dailyCapacity" }`.
- `GET /incidents`, `POST /incidents` — list or register `{ "id", "serviceId", "description", "demandDelta", "capacityDelta" }`; deltas may be negative.
- `POST /incidents/:id/resolve` — stop applying an active incident.
- `GET /simulation` — current effective demand, capacity, utilization, backlog, and load status by service.
- `GET /scenarios`, `POST /scenarios` — save projected adjustments and their computed results without changing the baseline.

Example:

```powershell
curl.exe -H "Content-Type: application/json" -d "{\"id\":\"permits\",\"name\":\"Building permits\",\"dailyDemand\":80,\"dailyCapacity\":100}" http://127.0.0.1:4173/services
curl.exe -H "Content-Type: application/json" -d "{\"id\":\"staffing\",\"serviceId\":\"permits\",\"description\":\"Staff availability reduced\",\"demandDelta\":15,\"capacityDelta\":-25}" http://127.0.0.1:4173/incidents
curl.exe http://127.0.0.1:4173/simulation
```

## Design and operational limits

See [Architecture](docs/architecture.md) for calculation rules, persistence, and endpoint contracts. This lightweight planning tool uses explicitly supplied aggregate values; it does not ingest resident records, make eligibility decisions, or replace operational forecasting and incident command systems.

## Documentation site

The project guide is published from `docs/` through the repository's Pages workflow.
