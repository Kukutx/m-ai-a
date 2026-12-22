### Fixes

- **A notification to the operators is tried again after a brief failure of the server**, such as a database call that failed, instead of being lost: after 30 seconds and after another minute, for the computers not told yet. A request's reminder to the administrators too. While the database stays unreachable nothing can be tried again: a notification is then dropped once it is older than five minutes, and a reminder still goes, up to about 15 minutes late.

## Per i clienti

### Correzioni

- **Gli avvisi agli operatori vengono ritentati dopo un errore momentaneo del server**, entro un minuto e mezzo, senza avvisare due volte lo stesso computer.
