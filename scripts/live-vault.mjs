// Full live T3N testnet proof: register the agent-vault-starter WASM contract,
// create its private vault map, store a fictional record, then run the
// Gatekeeper approval flow end to end — grant only `check`, agent invoke()
// succeeds with yes/no answers, `store` stays refused, revocation makes the
// next invoke() refused again. Follows the official walkthrough:
// https://docs.terminal3.io/developers/adk/get-started/walkthrough/register-contract
// https://docs.terminal3.io/developers/adk/get-started/walkthrough/invoke-contract
//
// Run (key from the self-serve claim page, test credits only):
//   WASM_PATH=../agent-vault-starter/target/wasm32-wasip2/release/agent_vault_starter.wasm \
//   T3N_API_KEY=... npm run live:vault
// The agent apiKey is held in memory only and never printed.
import { readFile } from "fs/promises";
import { ApprovalGate } from "../src/gate.mjs";
import { LiveAdapter } from "../src/t3-adapter.mjs";
import { TenantClient, getNodeUrl, getContractVersion, toBaseUnits, formatTokens } from "@terminal3/t3n-sdk";

const apiKey = process.env.T3N_API_KEY;
const wasmPath = process.env.WASM_PATH;
if (!apiKey || !wasmPath) {
  console.error("Set T3N_API_KEY and WASM_PATH (built agent-vault-starter .wasm) first.");
  process.exit(2);
}
const evidence = {};
const step = (name, data) => { evidence[name] = data; console.log(`STEP ${name}:`, JSON.stringify(data)); };
const errInfo = (err) => ({ status: err?.status ?? null, code: err?.code ?? null, message: String(err?.message ?? err).slice(0, 300) });

const adapter = new LiveAdapter({ apiKey, env: process.env.T3N_ENV ?? "testnet" });
const did = await adapter.connect();
step("authenticated", { did });

const tenant = new TenantClient({ t3n: adapter.client, baseUrl: getNodeUrl(), tenantDid: did });
await tenant.tenant.me();
step("tenant_me", { ok: true });

const balanceBefore = await adapter.client.getBalance();
step("balance_before", { available_base_units: balanceBefore.available, available: formatTokens(balanceBefore.available) });

const orgs = await adapter.client.myOrgs();
const orgDid = process.env.ORG_DID ?? (orgs[0]?.value ?? (await adapter.client.createOrganisation("Gatekeeper")).value);
const agent = await adapter.client.createAgent(orgDid, "gatekeeper-vault-agent");
const agentDid = agent.agentDid.value;
await adapter.client.fundAgent(agentDid, toBaseUnits(5));
step("agent", { orgDid, agentDid, funded_credits: 5 });

// Register the vault contract under the tenant (user) namespace: z:<tid>:vault.
// If this tail already has a version, bump the patch and register again so we
// always receive a fresh numeric contract_id for the map ACL.
const tenantId = did.replace("did:t3n:", "");
const contractName = `z:${tenantId}:vault`;
const wasm = await readFile(wasmPath);
let version = process.env.CONTRACT_VERSION ?? "0.1.0";
let contractId = null;
for (let attempt = 0; attempt < 8 && contractId === null; attempt++) {
  try {
    const result = await tenant.contracts.register({ tail: "vault", version, wasm });
    contractId = result.contract_id;
    step("register", { contract_name: result.name ?? contractName, version, contract_id: contractId, wasm_bytes: wasm.length });
  } catch (err) {
    const msg = String(err?.message ?? err);
    const m = msg.match(/current version\s*([0-9]+\.[0-9]+\.[0-9]+)/i) ?? msg.match(/already registered/i);
    if (!m) throw err;
    const cur = m[1] ?? version;
    const [a, b, c] = cur.split(".").map(Number);
    version = `${a}.${b}.${c + 1}`;
    console.log(`register: tail already at ${cur}, retrying as ${version}`);
  }
}
if (contractId === null) throw new Error("could not register vault contract after version bumps");

const acl = { writers: { only: [contractId] }, readers: { only: [contractId] } };
try {
  await tenant.maps.create({ tail: "vault", visibility: "private", ...acl });
  step("map", { name: contractName, created: true, readers_writers: [contractId] });
} catch (err) {
  if (!/already.?exists/i.test(String(err?.message ?? err))) throw err;
  await tenant.maps.update("vault", acl);
  step("map", { name: contractName, created: false, acl_updated_to: [contractId] });
}

const contractVersion = await getContractVersion(getNodeUrl(), contractName).catch(() => version);
step("contract_version", { registered: version, resolved: contractVersion });

// Store a fictional record as the customer (self call, no grant needed).
const customer = {
  full_name: "Alex Example", date_of_birth: "1990-04-12", nationality: "GB",
  residential_address: { line1: "1 Sample Street", city: "London", postcode: "EC1A 1AA", country: "GB" },
  email: "alex@example.com", phone: "+44 7700 900123",
  national_id: { type: "passport", number: "000000000", issuing_country: "GB", expires_on: "2031-04-11" },
  kyc: { status: "verified", verified_on: "2025-01-20" },
  account: { iban: "GB82WEST12345698765432", sort_code: "12-34-56", account_number: "98765432",
    type: "current", currency: "GBP", opened_on: "2019-06-03", balance_cents: 452300 },
  employment: { status: "employed", employer: "Example Ltd", monthly_net_income_cents: 385000 },
  tax_residency: "GB",
};
const stored = await adapter.client.executeAndDecode({
  contract_id: contractName, contract_version: contractVersion, function_name: "store", input: customer,
});
step("store", stored);

const rules = { rules: { min_age: 18, residency_in: ["GB", "IE"], kyc_verified: true,
  id_not_expired: true, min_monthly_income_cents: 300000, account_open_min_months: 12 } };
const agentCall = (fn, input) => adapter.agentInvoke({
  agentApiKey: agent.apiKey, contractId: contractName, contractVersion, function: fn, input, piiDid: did,
});

// Boundary 1: before any approval the agent is refused.
try { step("invoke_before_grant", { unexpected_success: await agentCall("check", rules) }); }
catch (err) { step("invoke_before_grant_refused", errInfo(err)); }

// Gatekeeper approval: exactly one function, no hosts, no profile scopes, 1 hour.
const gate = new ApprovalGate();
gate.propose({ id: "vault-1", agentDid, agentName: "Gatekeeper vault agent", contractId: contractName,
  functions: ["check"], hosts: [], scopes: [], ttlSecs: 3600,
  reason: "Verify member eligibility (yes/no only) for one hour." });
const grants = gate.approve("vault-1");
await adapter.applyGrants(grants);
const policy = await adapter.getPolicy();
const rows = (policy?.grants ?? []).filter((g) => g.grantee === agentDid && g.contract_id === contractName);
step("grant", { rows_written: grants.length, rows_read_back: rows });

// The delegated call: yes/no answers, billed to the agent.
const checkResult = await agentCall("check", rules);
step("invoke_check", checkResult);

// Boundary 2: `store` was never granted.
try { step("invoke_store", { unexpected_success: await agentCall("store", customer) }); }
catch (err) { step("invoke_store_refused", errInfo(err)); }

// Revoke, read back, and prove the next call is refused.
await adapter.removeGrants(gate.revoke("vault-1").remove);
const policyAfter = await adapter.getPolicy();
const rowsAfter = (policyAfter?.grants ?? []).filter((g) => g.grantee === agentDid && g.contract_id === contractName);
step("revoke", { rows_remaining_for_agent: rowsAfter.length });
try { step("invoke_after_revoke", { unexpected_success: await agentCall("check", rules) }); }
catch (err) { step("invoke_after_revoke_refused", errInfo(err)); }

const balanceAfter = await adapter.client.getBalance();
const usage = await adapter.client.getUsage({ limit: 20 }).catch(() => null);
step("balance_after", { available_base_units: balanceAfter.available, available: formatTokens(balanceAfter.available),
  spent_base_units: balanceBefore.available - balanceAfter.available,
  spent: formatTokens(balanceBefore.available - balanceAfter.available) });
if (usage) step("usage_recent", usage.entries.map((e) => ({ kind: e.kind, direction: e.direction,
  amount: formatTokens(e.amount), reason: e.reason ?? null })));

console.log("EVIDENCE_JSON", JSON.stringify(evidence));
const ok = evidence.invoke_check && evidence.invoke_before_grant_refused && evidence.invoke_store_refused
  && evidence.invoke_after_revoke_refused && evidence.revoke?.rows_remaining_for_agent === 0;
console.log(ok ? "LIVE_VAULT_OK" : "LIVE_VAULT_INCOMPLETE");
process.exit(ok ? 0 : 1);
