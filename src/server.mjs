import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { withPlatform } from "./platform.mjs";

const port = Number(process.env.PORT ?? 4173);
const serviceName = "eco-government-digital-twin";

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 1_000_000) throw new Error("request body is too large");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("request body must be valid JSON");
  }
}

function requireText(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} is required`);
  return value.trim();
}

function requireNumber(value, field) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a non-negative number`);
  }
  return value;
}

function simulate(services, incidents, adjustments = []) {
  return services.map((service) => {
    const activeIncidents = incidents.filter((incident) => incident.serviceId === service.id && incident.status === "active");
    const scenarioAdjustments = adjustments.filter((adjustment) => adjustment.serviceId === service.id);
    const demandDelta = [...activeIncidents, ...scenarioAdjustments]
      .reduce((total, item) => total + (item.demandDelta ?? 0), 0);
    const capacityDelta = [...activeIncidents, ...scenarioAdjustments]
      .reduce((total, item) => total + (item.capacityDelta ?? 0), 0);
    const demand = Math.max(0, service.dailyDemand + demandDelta);
    const capacity = Math.max(0, service.dailyCapacity + capacityDelta);
    const utilization = capacity === 0 ? (demand === 0 ? 0 : null) : demand / capacity;
    return {
      serviceId: service.id,
      name: service.name,
      dailyDemand: demand,
      dailyCapacity: capacity,
      utilization,
      backlogPerDay: Math.max(0, demand - capacity),
      status: demand > capacity ? "overloaded" : demand === capacity && demand > 0 ? "at-capacity" : "within-capacity",
    };
  });
}

export function createApp({ dataDirectory = path.resolve(process.env.ECO_DATA_DIR ?? ".data") } = {}) {
  const dataFile = path.join(dataDirectory, "government-digital-twin.json");
  let statePromise;
  let writeQueue = Promise.resolve();

  async function getState() {
    if (!statePromise) {
      statePromise = (async () => {
        await mkdir(dataDirectory, { recursive: true });
        try {
          const state = JSON.parse(await readFile(dataFile, "utf8"));
          if (!Array.isArray(state.services) || !Array.isArray(state.incidents) || !Array.isArray(state.scenarios)) {
            throw new Error("stored state has an invalid shape");
          }
          return state;
        } catch (error) {
          if (error.code === "ENOENT") return { services: [], incidents: [], scenarios: [] };
          throw error;
        }
      })();
    }
    return statePromise;
  }

  function mutate(operation) {
    const pending = writeQueue.then(async () => {
      const state = await getState();
      const result = operation(state);
      await mkdir(dataDirectory, { recursive: true });
      const temporaryFile = `${dataFile}.${process.pid}.tmp`;
      await writeFile(temporaryFile, JSON.stringify(state, null, 2), "utf8");
      await rename(temporaryFile, dataFile);
      return result;
    });
    writeQueue = pending.catch(() => {});
    return pending;
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && url.pathname === "/health") {
        return send(response, 200, { status: "ok", service: serviceName });
      }
      if (request.method === "GET" && url.pathname === "/services") {
        return send(response, 200, { services: (await getState()).services });
      }
      if (request.method === "POST" && url.pathname === "/services") {
        const body = await readBody(request);
        const service = {
          id: requireText(body.id, "id"),
          name: requireText(body.name, "name"),
          dailyDemand: requireNumber(body.dailyDemand, "dailyDemand"),
          dailyCapacity: requireNumber(body.dailyCapacity, "dailyCapacity"),
        };
        const result = await mutate((state) => {
          if (state.services.some((item) => item.id === service.id)) throw new Error("service id already exists");
          state.services.push(service);
          return service;
        });
        return send(response, 201, result);
      }
      if (request.method === "GET" && url.pathname === "/incidents") {
        return send(response, 200, { incidents: (await getState()).incidents });
      }
      if (request.method === "POST" && url.pathname === "/incidents") {
        const body = await readBody(request);
        const incident = {
          id: requireText(body.id, "id"),
          serviceId: requireText(body.serviceId, "serviceId"),
          description: requireText(body.description, "description"),
          demandDelta: body.demandDelta === undefined ? 0 : body.demandDelta,
          capacityDelta: body.capacityDelta === undefined ? 0 : body.capacityDelta,
        };
        if (![incident.demandDelta, incident.capacityDelta].every((value) => typeof value === "number" && Number.isFinite(value))) {
          throw new Error("incident demandDelta and capacityDelta must be finite numbers");
        }
        incident.status = "active";
        incident.createdAt = new Date().toISOString();
        const result = await mutate((state) => {
          if (!state.services.some((item) => item.id === incident.serviceId)) throw new Error("service does not exist");
          if (state.incidents.some((item) => item.id === incident.id)) throw new Error("incident id already exists");
          state.incidents.push(incident);
          return incident;
        });
        return send(response, 201, result);
      }
      const incidentMatch = url.pathname.match(/^\/incidents\/([^/]+)\/resolve$/);
      if (request.method === "POST" && incidentMatch) {
        const result = await mutate((state) => {
          const incident = state.incidents.find((item) => item.id === decodeURIComponent(incidentMatch[1]));
          if (!incident) throw new Error("incident not found");
          if (incident.status !== "active") throw new Error("incident is already resolved");
          incident.status = "resolved";
          incident.resolvedAt = new Date().toISOString();
          return incident;
        });
        return send(response, 200, result);
      }
      if (request.method === "GET" && url.pathname === "/simulation") {
        const state = await getState();
        return send(response, 200, { results: simulate(state.services, state.incidents) });
      }
      if (request.method === "GET" && url.pathname === "/scenarios") {
        return send(response, 200, { scenarios: (await getState()).scenarios });
      }
      if (request.method === "POST" && url.pathname === "/scenarios") {
        const body = await readBody(request);
        const id = requireText(body.id, "id");
        if (!Array.isArray(body.adjustments)) throw new Error("adjustments must be an array");
        const result = await mutate((state) => {
          if (state.scenarios.some((scenario) => scenario.id === id)) throw new Error("scenario id already exists");
          const adjustments = body.adjustments.map((item) => {
            const adjustment = {
              serviceId: requireText(item.serviceId, "adjustment serviceId"),
              demandDelta: item.demandDelta ?? 0,
              capacityDelta: item.capacityDelta ?? 0,
            };
            if (![adjustment.demandDelta, adjustment.capacityDelta].every((value) => typeof value === "number" && Number.isFinite(value))) {
              throw new Error("scenario adjustments must use finite numeric deltas");
            }
            if (!state.services.some((service) => service.id === adjustment.serviceId)) throw new Error("scenario service does not exist");
            return adjustment;
          });
          const scenario = {
            id,
            name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : id,
            createdAt: new Date().toISOString(),
            adjustments,
            results: simulate(state.services, state.incidents, adjustments),
          };
          state.scenarios.push(scenario);
          return scenario;
        });
        return send(response, 201, result);
      }
      send(response, 404, { error: "not found" });
    } catch (error) {
      send(response, 400, { error: error instanceof Error ? error.message : "invalid request" });
    }
  });
  return withPlatform(server, serviceName);
}

if (process.argv[1] && import.meta.url === new URL(`file:${path.resolve(process.argv[1])}`).href) {
  createApp().listen(port, "127.0.0.1", () => console.log(`${serviceName} listening on http://127.0.0.1:${port}`));
}
