### Fixes

- **The Docker image contains the new console.** With `CONSOLE_PREVIEW=platform` (or `true`) `/console/` answered 404 on an installation from the image, because the image was built without it. Its built files are now in the image, in `/app/console`, and the server finds them with no other setting; an installation that has set `CONSOLE_NEXT_DIST_DIR` keeps its own folder. With the preview off nothing changes: `/console/` answers 404. CI starts every image it builds and checks both (`scripts/check-image.sh`).

## Per i clienti
