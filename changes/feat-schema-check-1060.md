### Before you upgrade

- **See which tools need a correction.** A tool whose parameters are not a JSON Schema this version can read is not
  called: a limit written wrong (`maxLength: "3"`), a type that does not exist, a `$ref` that leads nowhere or to
  another document. To list them before upgrading, run the new version's `checkTools.js` on the current database, which
  it only reads: on a single server, in its folder,
  `M_AI_A_VERSION=1.0.60 docker compose run --rm --no-deps server node dist/cli/checkTools.js`. After the upgrade the
  server's log names them at start, and the console marks them in *Actions* and *MCP servers → Tools*. Correct the
  parameters there, or on the MCP server.
- **Try the actions you rely on.** *Actions → Test* checks the arguments you write as a conversation's are checked, and
  names each one at fault. It calls the action when they are right.

### New

- **`node dist/cli/checkTools.js`** names the actions and the approved MCP tools whose parameters cannot be read. The API
  says where: `schemaUnread` on actions and MCP tools, `schema_unread` when an action is refused.

### Changed

- **A tool's schema is checked by a complete JSON Schema validator**: actions, MCP tools and page tools, 2020-12 and the
  keywords of the drafts before it. A call whose arguments do not match, or whose schema cannot be read, is refused, and
  the model is told why. What is read, and which formats are checked: [docs/tools.md](docs/tools.md#json-schema).

## Per i clienti

### Prima di aggiornare

- **Controllare le azioni e gli strumenti collegati.** Uno strumento i cui parametri non sono scritti correttamente non viene chiamato. La console lo segnala in **Azioni** e in **Server MCP → Strumenti**, con il punto da correggere.

### Modifiche

- **Più controllo su ciò che l'assistente invia ad altri programmi.** I dati di ogni chiamata vengono confrontati per intero con le regole dello strumento; se non le rispettano, la chiamata non parte.
