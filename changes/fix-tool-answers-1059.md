### New

- **A tool's schema and arguments are checked within a time limit**, in actions, MCP tools and page tools: half a second
  for one check, and a total for the calls of one answer. A call whose arguments cannot be checked in time is not made:
  the model is told, and the server's log names the tool.

### Changed

- **What a page tool returns is kept only until the answer has used it**, and so is a visitor's word on a confirmation
  card. One that no answer used is emptied by the hourly clean-up.

## Per i clienti

### Novità

- **Dati letti dalla pagina: restano solo il tempo della risposta.** Quando l'assistente legge un dato dalla pagina aperta, per esempio il contenuto di un modulo, quel dato viene tolto appena la risposta lo ha usato.
