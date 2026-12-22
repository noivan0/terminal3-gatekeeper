// Gatekeeper inbox server. Zero dependencies (node:http).
//   npm start            -> mock mode (no key needed), http://localhost:4173
//   T3N_API_KEY=... npm start -> live testnet mode via @terminal3/t3n-sdk
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ApprovalGate } from "./gate.mjs";
import { adapterFromEnv } from "./t3-adapter.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export function createGatekeeper({ adapter = adapterFromEnv(), seed = true } = {}) {
  const gate = new ApprovalGate();
  if (seed) seedDemo(gate);
  return { gate, adapter };
}

function seedDemo(gate) {
  gate.propose({
    id: "req-email-check", agentName: "Inbox Triage Agent", agentDid: "did:t3n:agent-inbox-triage",
    contractId: "z:demo:vault", functions: ["check"], hosts: ["api.mail.example.com"],
    scopes: ["profile/email"], ttlSecs: 3600,
    reason: "Verify the member email matches before sending the weekly summary. Yes/no answer only — the address itself never leaves the enclave.",
  });
  gate.propose({
    id: "req-kyc-status", agentName: "Onboarding Agent", agentDid: "did:t3n:agent-onboarding",
    contractId: "z:demo:vault", functions: ["check", "status"], hosts: ["kyc.provider.example.com"],
    scopes: ["identity/kyc-status"], ttlSecs: 86400,
    reason: "Check whether KYC is complete so onboarding can proceed. Asks for status only, not documents.",
  });
  gate.propose({
    id: "req-broad-export", agentName: "Analytics Agent", agentDid: "did:t3n:agent-analytics",
    contractId: "z:demo:vault", functions: ["export"], hosts: ["*.example.com"],
    scopes: ["profile/*"], ttlSecs: 2592000,
    reason: "Export full profile for analytics. (This is the kind of request Gatekeeper exists to refuse: wildcard host, wildcard scope, 30-day window.)",
  });
}

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

export function handler({ gate, adapter }) {
  return async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (req.method === "GET" && url.pathname === "/") {
        const html = await readFile(join(here, "..", "public", "index.html"), "utf8");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(html);
      }
      if (req.method === "GET" && url.pathname === "/api/state") {
        return json(res, 200, {
          mode: adapter.mode, counts: gate.counts(),
          requests: gate.list(), audit: gate.audit.slice(-30).reverse(),
          policy: await adapter.getPolicy().catch(() => []),
        });
      }
      const m = url.pathname.match(/^\/api\/requests\/([\w-]+)\/(approve|reject|revoke|invoke)$/);
      if (req.method === "POST" && m) {
        const [, id, action] = m;
        const body = await readBody(req);
        if (action === "approve") {
          const grants = gate.approve(id);
          const written = await adapter.applyGrants(grants, id);
          return json(res, 200, { ok: true, grants, written });
        }
        if (action === "reject") return json(res, 200, { ok: true, request: gate.reject(id, body.why ?? "") });
        if (action === "revoke") {
          const intent = gate.revoke(id);
          const removed = await adapter.removeGrants(intent.remove, id);
          return json(res, 200, { ok: true, removed });
        }
        if (action === "invoke") {
          const r = gate.list().find((x) => x.id === id);
          if (!r) throw new Error(`unknown ${id}`);
          const result = await adapter.agentInvoke({
            agentDid: r.agentDid, agentApiKey: process.env.AGENT_API_KEY,
            contractId: r.contractId, function: body.function ?? r.functions[0],
            host: body.host ?? r.hosts[0],
          });
          gate.audit.push({ id, event: "agent-invoked", at: Date.now() });
          return json(res, 200, { ok: true, result });
        }
      }
      if (req.method === "POST" && url.pathname === "/api/requests") {
        const body = await readBody(req);
        return json(res, 201, { ok: true, request: gate.propose(body) });
      }
      return json(res, 404, { ok: false, error: "not found" });
    } catch (err) {
      return json(res, 400, { ok: false, error: err.message, code: err.code ?? null });
    }
  };
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); } });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  const app = createGatekeeper();
  createServer(handler(app)).listen(port, () => {
    console.log(`Gatekeeper inbox (${app.adapter.mode} mode) at http://localhost:${port}`);
    if (app.adapter.mode === "mock") console.log("No T3N_API_KEY set — delegation policy is enforced locally with the same rules. See README to go live.");
  });
}
