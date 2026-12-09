# Government Digital Twin Architecture

## Purpose

The service gives a department a small, reproducible way to compare aggregate daily demand with service capacity. It exposes separate baseline service, operational incident, and scenario records so an incident can be resolved without rewriting the assumptions captured by earlier scenarios.

## Components and data flow

`src/server.mjs` owns the HTTP boundary, validation, domain calculations, and JSON persistence. The service record stores a name and non-negative `dailyDemand` and `dailyCapacity`. Active incidents contribute signed `demandDelta` and `capacityDelta` values for exactly one service. A saved scenario applies its own signed adjustment list on top of the current baseline and active incidents; saving a scenario does not alter either.

For each service, demand and capacity are independently clamped at zero after summing active incident and scenario deltas. Utilization is demand divided by capacity; when demand is positive and capacity is zero it is `null` to indicate undefined/infinite utilization. Backlog is `max(0, demand - capacity)`. Status is `overloaded`, `at-capacity`, or `within-capacity`.

The API serializes writes within a process and persists a complete JSON snapshot with a temporary file and atomic rename. `ECO_DATA_DIR` can isolate deployments and tests. The file store is suitable for a local single-instance service, not multi-process production writes.

## API boundary

| Route | Behavior |
| --- | --- |
| `GET /health` | Liveness response |
| `GET /services`, `POST /services` | List/add validated service baselines |
| `GET /incidents`, `POST /incidents` | List/add incident deltas tied to known services |
| `POST /incidents/:id/resolve` | Mark an active incident resolved |
| `GET /simulation` | Calculate the current operational snapshot |
| `GET /scenarios`, `POST /scenarios` | List/save scenario adjustments and results |

Malformed input and domain violations return JSON `400`; unknown routes return `404`; duplicate identifiers are rejected.

## Extension points

A later production adapter could replace the JSON store with a transactional database, attach source timestamps and confidence intervals to forecasts, and add authentication and role-based approvals. Keep resident-level and sensitive information out of this aggregate service.
