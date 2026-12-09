import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/server.mjs";

async function withServer(run) {
  const dataDirectory = path.join(process.cwd(), "test", `.test-data-${randomUUID()}`);
  const server = createApp({ dataDirectory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDirectory, { recursive: true, force: true });
  }
}

async function request(baseUrl, route, method = "GET", body) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("incident telemetry changes demand and usable capacity; scenarios remain auditable", async () => {
  await withServer(async (baseUrl) => {
    const service = await request(baseUrl, "/services", "POST", {
      id: "permits", name: "Building permits", dailyDemand: 80, dailyCapacity: 100,
    });
    assert.equal(service.status, 201);
    await request(baseUrl, "/incidents", "POST", {
      id: "staff-outage", serviceId: "permits", description: "Staffing system unavailable",
      demandDelta: 40, capacityDelta: -30,
    });

    const actual = await request(baseUrl, "/simulation");
    assert.deepEqual(actual.body.results[0], {
      serviceId: "permits", name: "Building permits", dailyDemand: 120, dailyCapacity: 70,
      utilization: 120 / 70, backlogPerDay: 50, status: "overloaded",
    });

    const scenario = await request(baseUrl, "/scenarios", "POST", {
      id: "surge-cover", name: "Temporary surge coverage",
      adjustments: [{ serviceId: "permits", demandDelta: 10, capacityDelta: 60 }],
    });
    assert.equal(scenario.status, 201);
    assert.equal(scenario.body.results[0].status, "at-capacity");
    assert.equal(scenario.body.results[0].backlogPerDay, 0);
    assert.equal((await request(baseUrl, "/scenarios")).body.scenarios[0].id, "surge-cover");

    await request(baseUrl, "/incidents/staff-outage/resolve", "POST");
    const recovered = await request(baseUrl, "/simulation");
    assert.equal(recovered.body.results[0].dailyDemand, 80);
    assert.equal(recovered.body.results[0].dailyCapacity, 100);
  });
});

test("invalid references, negative service figures, and duplicate identifiers are rejected", async () => {
  await withServer(async (baseUrl) => {
    assert.equal((await request(baseUrl, "/services", "POST", {
      id: "invalid", name: "Invalid", dailyDemand: -1, dailyCapacity: 5,
    })).status, 400);
    await request(baseUrl, "/services", "POST", {
      id: "records", name: "Records", dailyDemand: 10, dailyCapacity: 12,
    });
    assert.equal((await request(baseUrl, "/services", "POST", {
      id: "records", name: "Records duplicate", dailyDemand: 1, dailyCapacity: 1,
    })).status, 400);
    assert.equal((await request(baseUrl, "/incidents", "POST", {
      id: "orphan", serviceId: "missing", description: "No service",
    })).status, 400);
    assert.equal((await request(baseUrl, "/scenarios", "POST", {
      id: "orphan-scenario", adjustments: [{ serviceId: "missing", demandDelta: 1 }],
    })).status, 400);
  });
});

test("state survives a server restart using the configured data directory", async () => {
  const dataDirectory = path.join(process.cwd(), "test", `.test-data-${randomUUID()}`);
  await mkdir(dataDirectory, { recursive: true });
  const first = createApp({ dataDirectory });
  await new Promise((resolve) => first.listen(0, "127.0.0.1", resolve));
  const address = first.address();
  await request(`http://127.0.0.1:${address.port}`, "/services", "POST", {
    id: "identity", name: "Identity", dailyDemand: 3, dailyCapacity: 4,
  });
  await new Promise((resolve) => first.close(resolve));

  const second = createApp({ dataDirectory });
  await new Promise((resolve) => second.listen(0, "127.0.0.1", resolve));
  try {
    const restarted = await request(`http://127.0.0.1:${second.address().port}`, "/services");
    assert.equal(restarted.body.services[0].id, "identity");
  } finally {
    await new Promise((resolve) => second.close(resolve));
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
