# Outreach drafts (post manually; log real responses in BUILD_LOG.md)

Rules: no fake users, no bought engagement, no metric claims we cannot source.
Tag @terminal3io on X per the grant page. Quote feedback only with permission.

## Post 1 — X (build in public)

Agents keep asking for standing access to sensitive data. I built Gatekeeper:
the agent files a request (function + hosts + time window), a human approves in
an inbox, and that approval becomes a @terminal3io member-delegation grant — so
the network refuses anything outside the scope, not a prompt.

Demo + code: https://github.com/noivan0/terminal3-gatekeeper
Feedback wanted from anyone running agents on real user data: what would make
you trust an approval inbox with delegation?

## Post 2 — Terminal 3 Developer Telegram (@terminal3developer)

Hi all — building Gatekeeper for the Build+Scale grant: a human approval inbox
where approvals materialize as member-delegation grants (fanOutGrant rows via
updateMemberDelegation), agents call through invoke(), revocation removes rows.
Local demo enforces the same refusal codes; live walkthrough script is in the
repo. I'd value feedback on the grant UX: is function+host+window the right
unit for a human decision, or do you need scope-level toggles too?
Repo: https://github.com/noivan0/terminal3-gatekeeper

## Post 3 — Developer community (dev.to / Show HN style)

Title: Gatekeeper — human approval for AI agents, enforced by delegation grants

Body: The problem is standing access. Most agent frameworks give the agent a
key and hope the prompt holds. Gatekeeper makes the human decision the
enforcement point: approve a function, a host allowlist, and a time window;
that becomes a Terminal 3 member-delegation grant. Before approval the call is
refused (function_not_delegated), outside the host list egress is denied,
revocation is immediate, expiry is automatic. Includes a deliberately
over-broad request the UI flags before you decide. Code, tests (10/10), and a
live-testnet walkthrough script: https://github.com/noivan0/terminal3-gatekeeper. Honest status: live run is gated
on claiming a developer key (work-email sign-in); local mode enforces identical
rules and is labelled as such.

## Where to post (in order)

1. X — tag @terminal3io (Visibility criterion names this explicitly).
2. Terminal 3 Developer Telegram @terminal3developer (named on the grant page).
3. dev.to / agent-dev communities; Hacker News Show HN once the live testnet
   run is done (stronger with real DID evidence).
4. DoraHacks project page updates as traction evidence accumulates.

## Traction evidence to collect (real only)

- T3N credits consumed across unique DIDs (live run + any real users).
- Repo stars/issues/PRs as they naturally occur; feedback quotes with permission.
- Post impressions/engagement from the platforms themselves.
- Dashboard screenshot: inbox counts + audit trail + policy table.
