### Changed

- **Each pull request writes its changelog entry in a file of its own.** A change is described in `changes/<branch>.md` (the branch's name with each `/` as `-`), under the changelog's own headings, instead of in `CHANGELOG.md`, so that open pull requests no longer conflict over that one file. At release, `node scripts/fold-changes.mjs` puts every note's bullets under the same heading of the release's section and deletes the notes; `--dry-run` shows the section first. CI checks each note's name and headings. How to write one: [CONTRIBUTING](CONTRIBUTING.md).
