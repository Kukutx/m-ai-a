# Security policy

Thank you for helping keep m-ai-a and the services built on it safe. Please report a vulnerability privately, never in a public issue, pull request or discussion.

## Where to report

There are two kinds of report, and they go to different people:

- **A vulnerability in the m-ai-a software** (the server, the widget, the consoles, the packages, the Docker image or the workflows of this repository): report it to the project through GitHub's private vulnerability reporting, [Report a vulnerability](https://github.com/Kukutx/m-ai-a/security/advisories/new) (the **Security** tab of this repository).
- **A problem with a service someone runs with m-ai-a** (its configuration, hosting, accounts or data): report it to that service's operator, at the contact in its `/.well-known/security.txt` or on its `/security` page. The project does not run other people's installations and cannot see their data. When you are not sure which it is, write to the operator: an operator forwards a vulnerability in the software to the project.

For a vulnerability that is not yet publicly known you can also report to CSIRT Italia through ACN's [reporting portal](https://segnalazioni.acn.gov.it): it coordinates the disclosure with the project under the national policy below.

## What to include

- the version (or the release tag) and where you found the problem;
- what the vulnerability allows, and its impact;
- the steps to reproduce it, with a proof of concept if you have one;
- how we can reach you, and whether you want to be credited.

## What to expect

- An acknowledgement within 5 working days.
- Our assessment. For a confirmed vulnerability: a workaround or another measure that reduces the risk within 7 calendar days of confirming it, and a fix within 90 calendar days, unless a case of high complexity, or with specific risks for users, needs longer, which we explain to you.
- News on our progress.
- Coordinated disclosure: the fix comes as a new patch version, noted in the [changelog](CHANGELOG.md), with a GitHub security advisory (and a CVE where one applies). We agree the publication date with you; it follows the fix, unless the vulnerability is already exploited and users must protect themselves sooner. We credit you if you wish.

The 7 and 90 days follow Italy's national coordinated vulnerability disclosure policy (ACN, October 2026), which asks the vendor for a workaround within 7 calendar days and a patch within 90 calendar days of the vulnerability's validation, longer only for a case of high complexity or with specific risks for users, and publication once the patch exists. When CSIRT Italia coordinates a report, we work with it on its terms.

## Research in good faith

- Test only installations you own or are allowed to test, or a local copy (see [README](README.md)).
- Do not access, copy, change or delete other people's data. If you come across it, stop and tell us.
- Do not disrupt a service, and use no social engineering, spam or physical attacks.
- Do not publish details before the fix or the agreed date.

If you report in good faith and follow these rules, the project will not file a criminal complaint against you for the research and the report. This commitment cannot bind the authorities or the operators of installations, and it does not make lawful what the law forbids: the national policy reminds researchers that their activity must not be a crime, such as unauthorised access to a computer system.

## Supported versions

Security fixes are released as new patch versions of the latest release and noted in the changelog. Older versions are not patched: upgrade to the latest release. An operator states how long it keeps each version it runs supported (the vendor settings' support period) on its `/security` page.

## Software bill of materials (SBOM)

Each GitHub release from 1.0.55 carries its SBOMs in CycloneDX JSON, made by the [Release workflow](.github/workflows/release.yml) with [Syft](https://github.com/anchore/syft) ([scripts/sbom.sh](scripts/sbom.sh)):

- `m-ai-a-<version>-source.cdx.json`: the code's dependencies, from the lockfile;
- `m-ai-a-<version>-image-linux-amd64.cdx.json` and `m-ai-a-<version>-image-linux-arm64.cdx.json`: the packages of the Docker image of that version, as published. The libraries built into the new console's files (React and the like) are listed in the first one only.

## For operators

Set your security contact (an e-mail address or an `https://` page) in the console under **Settings → Vendor details**, or with `PATCH /v1/admin/settings/vendor` (`/v1/platform/vendor` with the platform API). Your server then serves `/.well-known/security.txt` (RFC 9116) and the page `/security` with it; until then `/.well-known/security.txt` answers 404 and the readiness check reminds you. Details in [docs/security.md](docs/security.md#reporting-vulnerabilities); what to do in an incident in [docs/incident-response.md](docs/incident-response.md).

The threat model and built-in mitigations are described in [docs/security.md](docs/security.md).

## Sources

- RFC 9116, *A File Format to Aid in Security Vulnerability Disclosure*: <https://www.rfc-editor.org/rfc/rfc9116>
- ACN, national coordinated vulnerability disclosure policy (art. 16 of D.Lgs. 138/2024): <https://www.acn.gov.it/portale/csirt-italia/cvd>
- DPCM 30 April 2025, Annex 1, Part II (an SBOM and a contact for reporting vulnerabilities): <https://www.gazzettaufficiale.it/eli/id/2025/05/05/25A02717/sg>
- ACN cloud regulation (DD 21007/24), Annex 3, RS.AN-05 (processes to receive and answer vulnerability reports): <https://www.acn.gov.it/portale/cloud/regolamento-cloud-per-la-pa>
- CycloneDX: <https://cyclonedx.org/specification/overview/>
