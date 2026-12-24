### Changed

- **The code is installed and built with pnpm 12** (it was 10; `npm install -g pnpm@12`, or `corepack enable` on Node.js 24
  and older). For who works on the code: an install also refuses what the lockfile holds when it is younger than 7 days
  and not listed in `minimumReleaseAgeExclude`, and a new dependency with an install script stops it until the script is
  allowed or refused in `allowBuilds` (`pnpm-workspace.yaml`).

## Per i clienti
