# DoraHacks build-description update (paste after the live vault run)

Replace the bracketed values with the `EVIDENCE_JSON` line from the successful
GitHub Actions run, then paste this paragraph into the build description at
https://dorahacks.io/build/55698 (browser edit is the main chat's step).

---

**Live testnet proof (updated):** Gatekeeper now runs the full Terminal 3
walkthrough end to end on T3N testnet, not just grant write/read-back. In
GitHub Actions run [RUN_URL], the agent-vault-starter WASM contract was built
(`wasm32-wasip2`) and registered as `z:<tid>:vault` (contract_id
[CONTRACT_ID], version [VERSION]); its private vault map was created with
readers/writers restricted to that contract_id; a fictional customer record
was stored via a self call; a newly created agent (DID [AGENT_DID], funded
5 test credits) was refused before approval (403), then a human approval in
Gatekeeper granted it exactly one function — `check`, no hosts, no profile
scopes, 1-hour window — written with `updateMemberDelegation` and read back
via `getMemberDelegation`. The agent's stateless `invoke()` then returned
yes/no answers only (`min_age`, `residency_in`, `kyc_verified`,
`id_not_expired`, `min_monthly_income_cents`, `account_open_min_months` —
all true for the fictional record, no values disclosed), billed to the
agent's own balance. Its ungranted `store` call was refused (403), the grant
was revoked and read back empty, and the next `check` invoke was refused
again (403). Owner balance moved from [BALANCE_BEFORE] to [BALANCE_AFTER]
test credits across the run ([SPENT] consumed, including the 5-credit agent
funding); full step-by-step output is in the run's `live-output` artifact
and summarised in BUILD_LOG.md. Inbox screenshot (counts, standing policy,
audit trail): docs/media/gatekeeper-inbox.png.

---

## Execution runbook (main chat — writes were denied in the preparation session)

Prepared locally in `~/workspace/hackathons/web3-expansion/terminal3-gatekeeper`:
`scripts/live-vault.mjs` (syntax + import checked, tests 10/10),
`.github/workflows/live.yml` (clones agent-vault-starter, builds
wasm32-wasip2, runs `npm run live:vault`), `package.json` (`live:vault`
script), `docs/media/gatekeeper-inbox.png` (real UI, visually verified).

1. Push the four files:
   `cd ~/workspace/hackathons/web3-expansion/terminal3-gatekeeper`
   for f in scripts/live-vault.mjs package.json .github/workflows/live.yml docs/media/gatekeeper-inbox.png docs/DORAHACKS_UPDATE.md; do
     python3 ~/workspace/custom-connectors/custom.github-direct/bin/gh_all.py noivan0/terminal3-gatekeeper put "$f" "$f" "[muse] live vault proof: register, grant check only, invoke, revoke"
   done
2. Dispatch workflow `live.yml` (workflow_dispatch, ref main) via GitHub
   Actions API with the same PAT surrogate, poll the run to completion.
   Expect `LIVE_VAULT_OK` and an `EVIDENCE_JSON` line in the log/artifact.
   On failure, read the STEP lines, fix, re-push, re-dispatch. The script
   auto-bumps the contract version if tail `vault` is already registered,
   and updates the map ACL if the map already exists.
3. Fill BUILD_LOG.md / SUBMISSION.md / README.md with the evidence (run URL,
   DIDs, contract_id, store/check answers, 403s, credit movement), remove
   the Traction placeholders (dashboard screenshot → gatekeeper-inbox.png;
   credits → measured movement; posts/feedback lines → delete, owner
   declined posting), push + read-back each file.
4. Paste the paragraph above (brackets filled) into the DoraHacks build
   description. No X/Telegram posting, no follows, no group joins.
