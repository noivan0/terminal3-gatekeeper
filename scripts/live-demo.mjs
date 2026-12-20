// Live T3N testnet walkthrough — run after claiming a key (self-serve, no approval):
//   1. Claim: https://docs.terminal3.io/developers/adk/get-started/prerequisites/request-test-tokens
//      (sign in with your work email; key + test credits are issued instantly, shown once)
//   2. T3N_API_KEY=<your key> npm run live
//
// What it does, in order, printing each step's real result:
//   authenticate (handshake + SIWE) -> read own DID -> create/reuse organisation
//   -> create agent (apiKey shown once, kept in memory only) -> fund agent 5 credits
//   -> Gatekeeper approve -> updateMemberDelegation(grant rows) -> getMemberDelegation read-back
//   -> agent invoke() attempt -> revoke (removeMemberDelegationGrants) -> read-back.
// The invoke target defaults to the demo vault contract id; point CONTRACT_ID /
// CONTRACT_VERSION / CONTRACT_FUNCTION at a contract you deployed (see the
// "Store, grant and check" walkthrough) for a successful delegated call. A 403
// InvokeError before approval / after revocation is the expected refusal.
import { ApprovalGate } from "../src/gate.mjs";
import { LiveAdapter } from "../src/t3-adapter.mjs";
import { toBaseUnits } from "@terminal3/t3n-sdk";

const apiKey = process.env.T3N_API_KEY;
if (!apiKey) {
  console.error("Set T3N_API_KEY first. Claim one self-serve (work-email sign-in, instant test credits):");
  console.error("https://docs.terminal3.io/developers/adk/get-started/prerequisites/request-test-tokens");
  process.exit(2);
}

const adapter = new LiveAdapter({ apiKey, env: process.env.T3N_ENV ?? "testnet" });
const did = await adapter.connect();
console.log("authenticated DID:", did);

const orgs = await adapter.client.myOrgs();
const orgDid = process.env.ORG_DID ?? (orgs[0]?.value ?? (await adapter.client.createOrganisation("Gatekeeper")).value);
console.log("organisation:", orgDid);

const agent = await adapter.client.createAgent(orgDid, "gatekeeper-demo-agent");
const agentDid = agent.agentDid.value;
console.log("agent DID:", agentDid, "(apiKey held in memory only)");
await adapter.client.fundAgent(agentDid, toBaseUnits(5));
console.log("agent funded: 5 credits");

const gate = new ApprovalGate();
gate.propose({
  id: "live-1", agentDid, agentName: "Gatekeeper demo agent",
  contractId: process.env.CONTRACT_ID ?? `z:${orgDid.replace("did:t3n:", "")}:vault`,
  functions: [process.env.CONTRACT_FUNCTION ?? "check"],
  hosts: [process.env.ALLOWED_HOST ?? "api.example.com"],
  scopes: ["profile/email"], ttlSecs: 3600,
  reason: "Live demo: one function, one host, one hour.",
});
const grants = gate.approve("live-1");
console.log("grant rows:", JSON.stringify(grants, null, 2));
await adapter.applyGrants(grants);
console.log("policy after approve:", JSON.stringify(await adapter.getPolicy(), null, 2));

try {
  const result = await adapter.agentInvoke({
    agentApiKey: agent.apiKey, contractId: gate.list()[0].contractId,
    contractVersion: process.env.CONTRACT_VERSION ?? "1.0.0",
    function: gate.list()[0].functions[0], piiDid: did,
  });
  console.log("agent invoke() result:", JSON.stringify(result));
} catch (err) {
  console.log(`agent invoke() refused (status ${err.status ?? "?"}): ${err.message}`);
  console.log("If the contract is not deployed yet this is expected — deploy the vault walkthrough contract and re-run with CONTRACT_ID set.");
}

await adapter.removeGrants(gate.revoke("live-1").remove);
console.log("policy after revoke:", JSON.stringify(await adapter.getPolicy(), null, 2));
console.log("done: approve -> grant -> invoke attempt -> revoke, all on T3N testnet.");
