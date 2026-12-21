### Changed

- **Each pull request writes its changelog entry in a file of its own.** A change is described in `changes/<branch>.md` (the branch's name with each `/` as `-`), under the changelog's own headings, instead of in `CHANGELOG.md`, so that open pull requests no longer conflict over that one file. At release, `node scripts/fold-changes.mjs` puts every note's bullets under the same heading of the release's section and deletes the notes; `--dry-run` shows the section first. A note may also say, in Italian under `## Per i clienti`, what changes for customers: those bullets go into the customers' release notes, [Novità per i clienti](docs/guide/it/novita.md). CI checks each note's name and headings, and names in a warning a note that changes something for users with nothing for customers. How to write one: [CONTRIBUTING](CONTRIBUTING.md).

## Per i clienti
