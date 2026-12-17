# Mistakes and what to do instead

Lessons from past work on this repository, newest first. Read them before you start a change. An entry is removed once a rule (AGENTS.md, CONTRIBUTING.md), a test or a tool covers it.

## 2026-12-17: narrowing what privacy masking reads opened a bigger leak

- **What happened:** «Correct this answer» (#202) masks a visitor's details before a reply is saved as a public verified answer. To close a small risk (a person limited to some sites learning, by trying values, what was remembered about a signed-in user on another site), a fix made the masking read only the memories learned on the conversation's site. But the assistant reads every memory of the user in the organisation, on every site: a detail it repeated from another site's memory, from a memory without a conversation or from one of a deleted conversation was then saved unmasked (reproduced in review with invented data: `PUT /v1/admin/sources/{id}/answers` answered 200 with the raw phone and e-mail).
- **Do instead:** masking reads every source the assistant itself can use, whoever asks. Limit who sees things (permissions, which conversations a person can open), never what gets masked: masking more is always the safe side.
