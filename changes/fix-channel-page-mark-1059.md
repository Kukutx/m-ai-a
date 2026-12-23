### Fixes

- **A conversation's channel texts are paged like the other lists**: `nextCursor` of
  `GET /v1/admin/conversations/{id}/channel` is the last item's id. Pass it back as it is, as before.
