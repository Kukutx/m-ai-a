# Guida alla console del fornitore

Per il personale del fornitore che gestisce il servizio per più organizzazioni: chi tiene d'occhio i clienti, risponde
alle loro richieste di assistenza e aggiorna i dati del fornitore. Non servono competenze tecniche: basta un account
da operatore con un ruolo della piattaforma e la verifica in due passaggi.

Indice: [Come si apre](#come-si-apre) · [Clienti](#clienti) · [La pagina di un cliente](#la-pagina-di-un-cliente) ·
[Accesso di assistenza](#accesso-di-assistenza) · [Operatori del fornitore](#operatori-del-fornitore) ·
[Registro della piattaforma](#registro-della-piattaforma) · [Impostazioni del fornitore](#impostazioni-del-fornitore) ·
[Che cosa non vedi](#che-cosa-non-vedi)

## Come si apre

Accedi dalla solita pagina di accesso della console con il tuo account da operatore: la **Console del fornitore** si
apre su **Clienti**. Se ti chiede prima di attivare la verifica in due passaggi, fallo in **Il mio account** e poi
torna. Il menu mostra solo le pagine che il tuo ruolo può aprire; in fondo al menu trovi il tuo nome, l'e-mail, il
ruolo ed **Esci**.

| Ruolo | Può |
| --- | --- |
| Proprietario della piattaforma | Tutto, compresi operatori, chiavi, impostazioni del fornitore ed eliminazione di un cliente |
| Operazioni | Crea, etichetta e sospende i clienti; limiti, recupero e accesso di assistenza; legge il registro della piattaforma |
| Assistenza | Legge i clienti e il loro stato; chiede e usa l'accesso di assistenza |
| Fatturazione | Legge i clienti, i consumi e le esportazioni per la fatturazione |
| Visualizzatore | Legge i clienti e il loro stato |

## Clienti

Tutte le organizzazioni che servi, 50 alla volta (**Mostra altri** per le successive). Puoi cercare per nome oppure
mostrare solo quelle attive o sospese. Ogni riga riporta:

- **Stato**: attivo, sospeso (con il motivo, se indicato) o eliminazione programmata.
- **Ultima attività**: l'ultima conversazione e l'ultimo accesso alla console. Un cliente fermo da settimane su
  entrambi forse merita una telefonata.
- **Ultimi 30 giorni**: conversazioni e token.
- **Oggi**: i token usati oggi e una barra con la quota del limite giornaliero del suo sito più carico.
- **Da controllare**: ciò su cui qualcuno dovrebbe intervenire, ciascuno con il link alla scheda che lo mostra:
  proprietari senza verifica in due passaggi, nessun proprietario, siti non pronti, siti oltre il limite giornaliero,
  fonti in errore, visitatori in attesa di un operatore. Se non c'è nulla: **Tutto in ordine**.

## La pagina di un cliente

Apri un cliente dal suo nome. Le schede:

- **Panoramica**: cosa controllare, i numeri principali e l'ultima attività.
- **Persone**: quante persone possono accedere, i proprietari, i proprietari ancora senza verifica in due passaggi.
  Solo numeri.
- **Siti**: ogni sito web o canale di messaggistica, la sua verifica (pronto, oppure quanti punti bloccanti e consigli
  restano, come li mostra la Panoramica del cliente) e i token di oggi rispetto al limite giornaliero.
- **Consumi**: token e conversazioni degli ultimi 30 giorni e di oggi, e il tetto giornaliero dell'intera
  organizzazione, se impostato.
- **Registro**: cosa hanno fatto su questo cliente gli operatori, le chiavi della piattaforma e il token condiviso (per
  i ruoli che leggono il registro della piattaforma).
- **Accesso di assistenza**: ogni volta che qualcuno del fornitore ha chiesto di entrare nella console di questo
  cliente.
- **Impostazioni**: nome, il tuo identificativo, etichette, stato, eliminazione e la regola di accesso del cliente,
  entro il minimo valido per tutti i clienti.

## Accesso di assistenza

Per guardare dentro la console di un cliente devi chiederlo, e un proprietario del cliente deve approvare, per un
ambito (configurazione, conversazioni) e per un numero di ore. Questa pagina elenca ogni richiesta, la risposta e la
durata; il cliente vede lo stesso elenco. Su una nuova installazione l'accesso di assistenza resta disattivato finché
non supera la verifica di sicurezza: la pagina lo dice.

## Operatori del fornitore

Il personale del fornitore: ruolo, verifica in due passaggi, come accede e quando ha fatto l'ultimo accesso. I clienti
vedono nomi e ruoli del personale del fornitore. **Ruoli** spiega cosa può fare ciascun ruolo.

## Registro della piattaforma

Cosa hanno fatto gli operatori, le chiavi della piattaforma e il token condiviso, dal più recente. Scegli un tipo di
azione (clienti, accesso di assistenza, operatori, chiavi della piattaforma, dati del fornitore) oppure aprilo dalla
pagina di un cliente per vedere solo quel cliente. Ogni azione su un cliente compare anche nel registro delle attività
del cliente, dove il cliente la vede.

## Impostazioni del fornitore

- **Dati del fornitore**: chi fornisce e gestisce il servizio. Li vedono tutti i clienti e compaiono nei documenti per
  il responsabile della protezione dei dati o per una gara. Un proprietario della piattaforma li cambia con
  **Modifica**; ogni cliente vede la modifica nel proprio registro delle attività.
- **Accesso alla console: il minimo**: le regole di accesso sotto le quali nessun cliente può scendere.
- **Chiavi della piattaforma**: le chiavi usate dagli script per chiamare l'API della piattaforma (solo i proprietari
  della piattaforma).

## Che cosa non vedi

La console mostra numeri, non contenuti: qui non vedi mai una conversazione, un visitatore, il nome o l'indirizzo
e-mail di una persona né i documenti di una fonte. Appartengono al cliente, e li vedi solo durante un accesso di
assistenza approvato da un proprietario, entro il suo ambito e le sue ore.
