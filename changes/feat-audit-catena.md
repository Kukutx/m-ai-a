### Before you upgrade

- Migration 082 adds three columns to the audit log and a table with each organization's chain head. It changes no
  existing entry. The first entry an organization writes after the upgrade starts its chain, after reading its older
  entries once to count them and keep a digest of them; on a large audit log that first write takes a little longer.

### New

- The audit log shows any change to it. Each organization's entries form a chain in which every entry carries the hash
  of the entry before it. The new `audit-verify` command (`node dist/cli/auditVerify.js`, `--tenant`, `--json`) walks
  each chain and names the first entry that was changed, removed or added outside it, and exits 1 when one is broken.
  Older entries stay as they were: the chain starts from an anchor that counts them and keeps a digest of them. The
  retention job records each removal in the chain (`audit.purge`). Keep the newest hash it prints somewhere else.

### Changed

- A change and its audit entry are written in one transaction: a change
  that fails leaves no entry, and a change that is kept always has its entry. Playbooks, readiness confirmations and
  erasing a person's memories work this way.
- Showing a channel's generated values is refused when its audit entry cannot be written, as a conversation export
  already was.
- A request that only answers what a change would do (a dry run) writes no audit entry.

### Fixes

- The audit log no longer keeps the secret part of webhook addresses that carry it in their path (incoming-webhook
  addresses of chat and automation services, a bot's address): a webhook's address keeps only its scheme and host.
