// Gatekeeper: a human approval inbox whose approvals materialize as
// Terminal 3 member-delegation grants (scoped, time-boxed, revocable).
//
// Prior work: the propose -> approve/reject -> execute -> audit inbox state
// machine is reused from our DecisionDeck approval-inbox work. Everything
// Terminal 3-specific here is new: approval = fanOutGrant rows written via
// updateMemberDelegation, revocation = removing those rows, and the agent
// calling through invoke() only inside the approved window/hosts/functions.
import { fanOutGrant, readOnlyScopes } from "@terminal3/t3n-sdk";

const STATUSES = ["pending", "approved", "rejected", "revoked", "expired"];

export class ApprovalGate {
  constructor({ now = () => Date.now() } = {}) {
    this.requests = new Map();
    this.audit = [];
    this.now = now;
  }

  propose({ id, agentDid, agentName, contractId, functions, hosts = [], scopes = [], ttlSecs, reason }) {
    if (!id || !agentDid || !contractId) throw new Error("id, agentDid and contractId are required");
    if (!Array.isArray(functions) || functions.length === 0) throw new Error("at least one function is required");
    if (!Number.isFinite(ttlSecs) || ttlSecs <= 0) throw new Error("ttlSecs must be a positive number");
    if (this.requests.has(id)) throw new Error(`duplicate request ${id}`);
    const req = {
      id, agentDid, agentName: agentName ?? agentDid, contractId,
      functions: [...functions], hosts: [...hosts], scopes: [...scopes],
      ttlSecs, reason: reason ?? "", status: "pending",
      createdAt: this.now(), decidedAt: null, grantRows: null, rejectReason: null,
    };
    this.requests.set(id, req);
    this.#log(id, "proposed");
    return req;
  }

  // Approval materializes as delegation grant rows: one row per function,
  // each carrying the host allowlist and the validity window (snake_case
  // wire shape, exactly as member-delegation-update expects).
  approve(id, nowSecs = Math.floor(this.now() / 1000)) {
    const req = this.#pending(id);
    const grants = fanOutGrant({
      grantee: req.agentDid,
      contract_id: req.contractId,
      scopes: readOnlyScopes(req.scopes),
      allowed_hosts: req.hosts,
      window: { valid_from_secs: nowSecs, valid_until_secs: nowSecs + req.ttlSecs },
    }, req.functions);
    req.status = "approved";
    req.decidedAt = this.now();
    req.grantRows = grants;
    req.expiresAtSecs = nowSecs + req.ttlSecs;
    this.#log(id, "approved", { grantRows: grants.length, expiresAtSecs: req.expiresAtSecs });
    return grants;
  }

  reject(id, why = "") {
    const req = this.#pending(id);
    req.status = "rejected";
    req.decidedAt = this.now();
    req.rejectReason = why;
    this.#log(id, "rejected", { why });
    return req;
  }

  // Revocation intent: drop every grant row for this grantee/contract.
  // The live adapter performs the read-merge-write against T3N; the mock
  // adapter applies the same merge locally so behaviour is identical.
  revoke(id) {
    const req = this.#get(id);
    if (req.status !== "approved") throw new Error(`${id} is ${req.status}, only approved requests can be revoked`);
    req.status = "revoked";
    req.decidedAt = this.now();
    this.#log(id, "revoked");
    return {
      grantee: req.agentDid,
      remove: (req.grantRows ?? []).map((g) => ({
        grantee: g.grantee, contract_id: g.contract_id, function: g.function,
      })),
      grants: [],
    };
  }

  // Lazily expire approved requests whose window has closed.
  sweepExpired(nowSecs = Math.floor(this.now() / 1000)) {
    const expired = [];
    for (const req of this.requests.values()) {
      if (req.status === "approved" && req.expiresAtSecs !== undefined && nowSecs >= req.expiresAtSecs) {
        req.status = "expired";
        this.#log(req.id, "expired");
        expired.push(req.id);
      }
    }
    return expired;
  }

  list(status) {
    this.sweepExpired();
    const all = [...this.requests.values()].sort((a, b) => b.createdAt - a.createdAt);
    return status ? all.filter((r) => r.status === status) : all;
  }

  counts() {
    this.sweepExpired();
    const c = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const r of this.requests.values()) c[r.status] += 1;
    return c;
  }

  #get(id) {
    const req = this.requests.get(id);
    if (!req) throw new Error(`unknown ${id}`);
    return req;
  }

  #pending(id) {
    const req = this.#get(id);
    if (req.status !== "pending") throw new Error(`${id} is ${req.status}, not pending`);
    return req;
  }

  #log(id, event, extra = {}) {
    this.audit.push({ id, event, at: this.now(), ...extra });
  }
}
