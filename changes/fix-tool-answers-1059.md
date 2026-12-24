### Fixes

- **A tool's `pattern` is checked within a time limit**, in actions, MCP tools and page tools. A call whose arguments
  cannot be checked in time is not made: the model is told, and the server's log names the tool.
- **What a page tool returns is kept only until the answer has used it**, and so is a visitor's word on a confirmation
  card. One that no answer used is emptied by the hourly clean-up.

## Per i clienti

### Correzioni

- **Dati letti dalla pagina: restano solo il tempo della risposta.** Quando l'assistente legge un dato dalla pagina aperta, per esempio il contenuto di un modulo, quel dato viene tolto appena la risposta lo ha usato.
