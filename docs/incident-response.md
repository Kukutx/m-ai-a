# Incident response

What whoever runs an installation does when something goes wrong with its
security: detect, assess, contain, notify, recover, and write the report.
It is generic: the installation may be run by a public administration, by a
supplier for its customers, or by a company for itself.

This is not legal advice. The clocks below are the ones the cited rules
set; the contract with each customer may set shorter ones, and then the
contract applies. Italian notice templates, ready to fill in:
[Modelli di notifica degli incidenti](guide/it/modelli-notifica-incidenti.md).

Contents: [Before an incident](#before-an-incident) · [1. Detect](#1-detect) ·
[2. Assess](#2-assess) · [3. Contain](#3-contain) · [4. Notify](#4-notify) ·
[5. Recover](#5-recover) · [6. After-action report](#6-after-action-report) ·
[Sources](#sources)

## Before an incident

Prepare these once, and check them at every exercise:

- **Roles.** An incident lead, a technical contact and a deputy for each.
  A cloud service qualified by ACN for Italian public administrations must
  name a technical contact and at least one deputy to deal with CSIRT Italia
  (ACN cloud regulation, Annex 3, ID.AM-06.3_O).
- **An incident register outside the installation.** For each customer
  organization: who receives a notice (name, e-mail, phone, a deputy), the
  clocks its contract sets, and whether it is itself subject to NIS rules
  ([below](#4-notify)). Keep it where you can read it while the service is
  down or not trusted (a shared document, a ticketing system), not only in
  the installation. On a multi-tenant installation, a tenant's `externalId`
  or `metadata` ([operations](operations.md#tenants)) can carry the
  register's reference for that customer.
- **The provider contacts** you will need: each AI model provider, the
  hosting provider, the mail service and the backup storage, with where
  their own security notices reach you. AWS sends its notices to the
  administrators named in the AWS console, so keep them current (AWS Data
  Processing Addendum §9.4).
- **A security contact for vulnerability reports**: the installation's
  `securityContact` in the vendor settings
  ([API](api.md#vendor-settings)). From 1.0.55 the server publishes it at
  `/.well-known/security.txt` and on its `/security` page. The disclosure
  policy of the open-source project is in [SECURITY.md](../SECURITY.md).
- **Exercises.** Walk through one scenario of the table below at least
  once a year, and after a change of people or providers. A qualified cloud
  service must hold periodic exercises (Annex 3, RS.CO-01.2_O).

## 1. Detect

Where an incident usually shows first:

| Signal | Where |
| --- | --- |
| Failed answers, failovers, a model deployment paused after failures, webhooks failing | Metrics and suggested alerts ([monitoring](operations.md#monitoring)) |
| A model that keeps failing over, failed or slow answers, budgets, storage, failed syncs, secrets that cannot be read | Console, **Overview → Health and forecast** ([quality](quality.md#overview)) |
| Who changed what, every export and erasure, sign-ins and refused sign-ins | Console, **Audit log**; `GET /v1/admin/audit-log` with `action`, `targetId`, `actorId`, `from`, `to` ([API](api.md#audit-log)); streamed to a SIEM with the `audit.recorded` webhook ([tools](tools.md#webhooks)) |
| Held sign-in attempts, wrong codes, password and factor changes | E-mails the person receives ([security](security.md#console-accounts)) |
| One request end to end | JSON logs with `requestId`, also in error answers and the widget's `error` event ([monitoring](operations.md#monitoring)) |
| A provider's own breach | The provider's notice ([notify](#4-notify), upstream rows) |
| A vulnerability | A report to the security contact or through GitHub ([SECURITY.md](../SECURITY.md)) |
| Anything else | A customer, a visitor or a colleague who saw something odd |

As soon as someone suspects an incident, open an entry in the register:
the time (with its time zone), who noticed, what they saw, and where. For a
qualified cloud service, the 1-hour clock to the customer starts when the
event is recorded and classified ([notify](#4-notify)), so record first,
then investigate.

## 2. Assess

**What counts as an incident.** An event that compromises, or may have
compromised, the availability, integrity or confidentiality of the service
or of the data it holds. A personal data breach is one kind: a breach of
security that leads to the destruction, loss, change, disclosure of or
access to personal data (GDPR art. 4(12)). Attempts that did not succeed
(scans, blocked sign-ins, refused requests) are not incidents: they stay in
the logs.

**Classify** with the table below, and write the severity and the reason in
the register. That entry is the classification: from it the 1-hour clock
runs. When in doubt, choose the higher severity; lowering it later costs
less than a late notice.

| Severity | Meaning | Examples in this product |
| --- | --- | --- |
| Critical | Data of one organization or person reached someone else, or an attacker controls part of the service | A visitor or an organization shown another's conversation or knowledge; someone signed in to the console who should not have (an owner or admin account, a stolen session); `SECRET_KEY` and a copy of the database both leaked; an action or MCP tool sent personal data where it should not, driven by injected text; a model provider's breach that covers your data; a vulnerability being exploited |
| High | A credential or weakness that gives access, with no sign of use yet | An admin API key, an AI model key, a widget identity secret or a webhook signing secret seen in a public place; `SECRET_KEY` leaked without the database; a vulnerability report with a working proof |
| Medium | Service degraded or a risk without access to data | The service down for every customer; answers wrong for many visitors because a source was altered; a vulnerability report without proof |
| Low | Nothing reached data or access | A misconfiguration found and fixed before anyone used it |

A personal data breach is at least High, whatever else, because of its own
clocks ([notify](#4-notify)).

## 3. Contain

Stop the harm first, and keep the evidence:

- **Keep the evidence before you change things.** Export the audit log
  entries of the period (`GET /v1/admin/audit-log?from=&to=`), copy the
  server and proxy logs, and take a database copy (`./backup.sh` with the
  [single-server kit](../deploy/single-server/README.md), or `pg_dump` as in
  [backups](operations.md#backups-and-restore)). Keep them with restricted
  access: they hold personal data. Do not erase a visitor's data that is
  part of the evidence until the investigation no longer needs it.
- **Write every step in the register**, with its time.

What the product offers, by case:

| Case | Do this |
| --- | --- |
| Visitors must not reach the chat | **Pause** the widget: `hide` (no button) or `notice` (the chat shows that it is paused, with the widget's **Notice** and **Links**: write the reason and other channels there first) ([guide](guide/en/admin-guide.md#pause-the-chat), [API](api.md#pausing-a-widget)). From the moment the pause is saved nothing new is sent to a model and no tool runs. A messaging channel: switch it off ([guide](guide/en/admin-guide.md#switch-a-channel-off)). |
| A whole organization must stop | On a multi-tenant installation, the operator suspends the tenant: its widgets disappear and its keys, console sessions and single sign-on stop until it is reactivated; its data stays ([operations](operations.md#tenants)). |
| Admin or MCP API key leaked | **Settings → API keys → Revoke** ([guide](guide/en/admin-guide.md#api-keys)); the key gets `401` at once. Filter the audit log by that key to see what it did. |
| AI model key leaked | Revoke it at the provider first, then enter the new one under **AI models → Edit** ([guide](guide/en/admin-guide.md#replace-a-key-test-a-model)); for a key in the server's configuration, change it there and redeploy. For an AWS access key, AWS says to update the key and delete the previous one ([AWS](https://docs.aws.amazon.com/IAM/latest/UserGuide/securing_access-keys.html)). |
| Widget identity secret leaked | **Widgets → Rotate secret**, together with the site's developers: the old secret stops at once ([guide](guide/en/admin-guide.md#widgets), [API](api.md#admin-api)). |
| Webhook signing secret leaked | **Webhooks → Rotate secret**, and give the new one to the receiving side ([tools](tools.md#webhooks)). |
| `SECRET_KEY` leaked | Rotate it ([operations](operations.md#rotating-secret_key)): deploy the new key with the old one in `SECRET_KEY_PREVIOUS`, run `node dist/cli/rotateSecrets.js`, then remove `SECRET_KEY_PREVIOUS` as soon as it reports no errors, without waiting the usual session lifetime: sessions signed with the old key end, recovery codes made before stop working (people make new ones in **My account**), and on messaging channels, for up to 8 days, a message from before a person's erasure that the provider delivers again can bring that person back as a new thread. If the database may have leaked too, treat every stored secret as leaked and replace each at its source (the table in [restored under another key](operations.md#restored-under-another-key) lists them): rotating `SECRET_KEY` does not change widget secrets, admin keys or webhook secrets. |
| Someone got into the console | **Team and sign-in**: **Disable** the account (its sessions end at once), **Reset verification**, send a new set-password link ([guide](guide/en/admin-guide.md#manage-people)). A person signs out their own other sessions with `DELETE /v1/admin/me/sessions`. When nobody can get in, whoever runs the server uses [`console-access`](operations.md#the-console-access-command). Then read the audit log for everything that account did. |
| An action or MCP tool sent data where it should not | Pause the widget, then take the action or MCP server off the assistant, or narrow `allowedTools` ([MCP](mcp.md#remote-mcp-servers-as-tools), [tools](tools.md#http-actions)). Keep `confirm` on for tools that change or send data. |
| A model provider had a breach | Put another provider first under **AI models → Model order**, or turn that provider's connection off; with no model left, the assistant answers with quotes only ([guide](guide/en/admin-guide.md#automatic-fallback)). The `private` alias keeps private assistants on models of your own network ([security](security.md)). |
| Data shown to the wrong visitor or organization | Pause the widget, export the conversations involved (**Conversations → Export**, [guide](guide/en/admin-guide.md#export)), and keep them as evidence. Erase a visitor's data ([guide](guide/en/admin-guide.md#erase-a-visitors-data)) only once the evidence is kept and the customer agrees. |
| A vulnerability report | Acknowledge it (Italian template F in [modelli](guide/it/modelli-notifica-incidenti.md)) and follow [SECURITY.md](../SECURITY.md). For a vulnerability not yet public that CSIRT Italia coordinates, the national policy asks for a workaround within 7 days and a fix within 90 days of its validation ([ACN](https://www.acn.gov.it/portale/csirt-italia/cvd)). |

## 4. Notify

Who must tell whom, and how fast. "Customer" is the organization the
service is provided to; for a personal data breach it is usually the
controller, and the supplier running the installation its processor.

| Who notifies | Whom | By when | The clock starts | How | Rule |
| --- | --- | --- | --- | --- | --- |
| The provider of a cloud service qualified by ACN | The public administration it serves | **1 hour** | When the incident or data breach is recorded and classified | The contact in the contract (the register) | ACN cloud regulation, Annex 3, RS.CO-01.4_O ("entro 1 ora dalla registrazione e classificazione dell'evento"), every level |
| The same provider | The public administration that reported an event with a critical impact | Respond within **1 hour** | The administration's report | As the contract says | Annex 3, QU.LS-01.1_O (c), with 24/7 emergency support (b) |
| The same provider | CSIRT Italia | Voluntary at the ordinary level | — | [Portale Segnalazioni](https://segnalazioni.acn.gov.it), section *Ulteriori soggetti* | Annex 3, RS.RP-01.1_O ("su base volontaria"); D.Lgs. 138/2024 art. 26 |
| A processor | The controller (the customer) | Without undue delay | When it becomes aware of a personal data breach | The contact in the contract | GDPR art. 33(2) |
| The controller | The data protection authority (in Italy the Garante) | Without undue delay and, where feasible, within **72 hours**, unless no risk is likely | When the controller becomes aware | The authority's own channel | GDPR art. 33(1). The controller's duty: the supplier gives it the facts in time |
| The controller | The people concerned | Without undue delay, when the risk is high | — | Its own channels | GDPR art. 34(1) |
| An essential or important NIS entity (a customer may be one: ask it) | CSIRT Italia | Early warning within **24 hours**, notification within **72 hours**, final report within **1 month** | When it becomes aware of a significant incident | The ACN services portal ([portale.acn.gov.it](https://portale.acn.gov.it/)) | D.Lgs. 138/2024 art. 25(5). The customer's duty; a supplier outside NIS has no direct duty (art. 26), but the contract may pass clauses down (art. 24(2)(d)) |
| A public administration that Law 90/2024 lists: central administrations, regions and autonomous provinces, metropolitan cities, municipalities over 100,000 inhabitants and every regional capital, local health authorities, some public transport companies, and their in-house companies for IT, transport, waste water or waste (a customer may be one: ask it) | ACN (CSIRT Italia) | Report without delay and within **24 hours**, complete notification within **72 hours** | When it becomes aware of an incident of a type in ACN's taxonomy | ACN's procedures: the [Portale Segnalazioni](https://segnalazioni.acn.gov.it) has a reporter type for this law | Law 90/2024 art. 1(1)-(2). The customer's duty, not the supplier's: your first notice is what lets it meet it. Some entities are excluded (art. 1(7)); how it combines with NIS for an entity subject to both is for the customer to check |
| A manufacturer of software it places on the market (copies customers run themselves) | The coordinating CSIRT and ENISA | **24 hours** early warning, **72 hours** notification, then a final report | When it becomes aware of an actively exploited vulnerability or a severe incident | The single reporting platform (CRA art. 16) | Cyber Resilience Act art. 14, applied since 11 September 2026. A service run only as SaaS is not a product under it (recital 12); whether your copies are is for your counsel |
| AWS | You | Without undue delay | When AWS becomes aware of a security incident | Any means AWS selects, e-mail included, to the administrators named in the AWS console | AWS Data Processing Addendum §9.1, §9.4 |
| Anthropic | You | Without undue delay, within **48 hours** | When Anthropic becomes aware of a security breach | In writing | Anthropic Data Processing Addendum §G.1 |
| You | Anthropic | Promptly | When you believe the account you use has been compromised, or is under a denial of service | The notice address in the Commercial Terms (§M.1) | Anthropic Commercial Terms of Service §D.5 |
| You or the provider | Any other provider (another model provider, hosting, mail, backup storage) | As its own terms say | — | — | Read its terms when you add it, and write the clock in the register |

Order of the first hour, for a qualified cloud service:

1. Record and classify (section 2): the clock starts.
2. Contain what you can in minutes (section 3), but do not let it delay the
   notice.
3. Notify every affected customer with the first-notice template, even if
   much is still unknown: say what is known, what is not, and when the next
   update comes.
4. Send updates at the times you promised, and a final report when it is
   closed.

Write in each notice only what is needed: no secrets, no more personal data
than the reader needs, and no details of an unfixed weakness beyond what the
customer must know to protect itself.

## 5. Recover

- **Fix the cause** and deploy the fixed version ([upgrading](operations.md#upgrading)).
- **Restore data** that was changed or lost from a copy made before the
  incident ([backups and restore](operations.md#backups-and-restore)); a
  copy restored under another key loses the stored secrets until they are
  entered again ([restored under another key](operations.md#restored-under-another-key)).
- **Check before reopening**: the widget's readiness check
  ([operations](operations.md#readiness-check)), the quality tests on the
  assistant ([quality](quality.md)), and the alerts back to normal.
- **Reopen**: **Resume** the widget or switch the channel back on, and
  remove the incident text from its **Notice** if it is no longer needed.
- **Tell the customers** it is resolved, and when the final report comes.
- Keep watching the signals of section 1 for a few days.

## 6. After-action report

Write it within the time the contract sets (one month is the NIS final
report's), send it to each affected customer, and keep it in the register.
Headings:

1. **Summary**: what happened, in three sentences.
2. **Timeline**, with time zone: first sign, detection, classification,
   each notice, containment, recovery, closure.
3. **Detection**: how it was found, and how it could have been found
   sooner.
4. **Impact**: which organizations, how many people, which kinds of data,
   how long the service was affected.
5. **Cause**: the technical cause and what let it happen.
6. **Containment and recovery**: what was done and when.
7. **Notices**: to whom, when, the reference numbers received.
8. **What worked and what did not**.
9. **Actions**: each with an owner and a date.
10. **Evidence**: what was kept, where, and until when.

Then close the entry in the register, and put the actions in the plan.

## Sources

- ACN, cloud regulation for public administrations (Decreto Direttoriale
  n. 21007/24, Annex 3): [regolamento](https://www.acn.gov.it/portale/documents/d/guest/regolamentocloud),
  [overview](https://www.acn.gov.it/portale/cloud/regolamento-cloud-per-la-pa).
- ACN, national coordinated vulnerability disclosure policy (October 2026):
  [CVD](https://www.acn.gov.it/portale/csirt-italia/cvd).
- CSIRT Italia: [Portale Segnalazioni](https://segnalazioni.acn.gov.it),
  [FAQ](https://www.acn.gov.it/portale/csirt-italia/faq).
- GDPR, Regulation (EU) 2016/679, art. 4(12), 33, 34:
  [EUR-Lex](https://eur-lex.europa.eu/eli/reg/2016/679/oj).
- Law 28 June 2024 no. 90, art. 1 (incident notification by listed public administrations):
  [Normattiva](https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:2024-06-28;90).
- D.Lgs. 138/2024 (NIS2): [art. 25](https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:decreto.legislativo:2024-09-04;138~art25),
  [art. 26](https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:decreto.legislativo:2024-09-04;138~art26).
- Cyber Resilience Act, Regulation (EU) 2024/2847, art. 14, art. 71(2),
  recital 12: [EUR-Lex](https://eur-lex.europa.eu/eli/reg/2024/2847/oj).
- AWS Data Processing Addendum §9: [PDF](https://d1.awsstatic.com/legal/aws-dpa/aws-dpa.pdf).
- Anthropic: [Data Processing Addendum](https://www.anthropic.com/legal/data-processing-addendum) §G.1,
  [Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms) §D.5, §M.1.

Checked on 17 December 2026. Rules and terms change: check them again at
each exercise.
