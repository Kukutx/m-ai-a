# Guida alla console del fornitore

Per il personale del fornitore che gestisce il servizio per più organizzazioni: chi tiene d'occhio i clienti, risponde
alle loro richieste di assistenza e aggiorna i dati del fornitore. Non servono competenze tecniche: basta un account
da operatore con un ruolo della piattaforma e la verifica in due passaggi.

Indice: [Come si apre](#come-si-apre) · [Clienti](#clienti) · [La pagina di un cliente](#la-pagina-di-un-cliente) ·
[Gestito da noi o solo stato](#gestito-da-noi-o-solo-stato) · [Accesso di assistenza](#accesso-di-assistenza) · [Operatori del fornitore](#operatori-del-fornitore) ·
[Registro della piattaforma](#registro-della-piattaforma) · [Impostazioni del fornitore](#impostazioni-del-fornitore) ·
[Che cosa non vedi](#che-cosa-non-vedi)

## Come si apre

Accedi dalla solita pagina di accesso della console con il tuo account da operatore: la **Console del fornitore** si
apre su **Clienti**. La prima volta apri il link dell'invito (vale 72 ore): scegli la password, configuri l'app di
autenticazione, salvi i codici di recupero e arrivi su **Clienti**. L'app di autenticazione serve a tutti gli operatori
(una passkey da sola non basta: entrare nella console di un cliente e cambiarne la gestione ne chiedono il codice); se
non l'hai ancora, la configuri lì, subito dopo l'accesso. Il menu mostra solo le pagine che il tuo ruolo può aprire; in
fondo al menu trovi il tuo nome e il tuo ruolo, con **Esci**.

### Che cosa può fare ogni ruolo

Il ruolo decide quali pagine vede un operatore del fornitore e che cosa può cambiare.

- **Amministratore del fornitore**: tutto, compresi operatori, chiavi, impostazioni del fornitore ed eliminazione di un
  cliente.
- **Operazioni**: crea, etichetta e sospende i clienti; limiti, recupero e accesso di assistenza; legge il registro
  della piattaforma.
- **Assistenza**: legge i clienti e il loro stato; chiede e usa l'accesso di assistenza.
- **Fatturazione**: legge i clienti, i consumi e le esportazioni per la fatturazione.
- **Visualizzatore**: legge i clienti e il loro stato.

## Clienti

Tutte le organizzazioni che servi, 50 alla volta (**Mostra altri** per le successive). Di norma le vedi come schede,
in due colonne: **Gestito da noi** e **Solo stato** (vedi [Gestito da noi o solo stato](#gestito-da-noi-o-solo-stato));
con **Elenco**, accanto al titolo (su un telefono tra i filtri), le vedi in una tabella. Puoi cercare per nome,
mostrare solo quelle attive o sospese e solo quelle gestite da noi o di cui vediamo solo lo stato. Ogni scheda, e ogni
riga dell'elenco, riporta:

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

- **Panoramica**: come seguiamo il cliente (gestito da noi o solo stato), cosa controllare, i numeri principali e
  l'ultima attività.
- **Persone**: quante persone possono accedere, i proprietari, i proprietari ancora senza verifica in due passaggi.
  Solo numeri. Sotto, il recupero dell'accesso (vedi sotto).
- **Siti**: ogni sito web o canale di messaggistica, la sua verifica (pronto, oppure quanti punti bloccanti e consigli
  restano, come li mostra la Panoramica del cliente) e i token di oggi rispetto al limite giornaliero.
- **Consumi**: token e conversazioni degli ultimi 30 giorni e di oggi, e il tetto giornaliero dell'intera
  organizzazione, se impostato.
- **Registro**: cosa hanno fatto su questo cliente gli operatori, le chiavi della piattaforma e il token condiviso (per
  i ruoli che leggono il registro della piattaforma).
- **Accesso di assistenza**: ogni volta che qualcuno del fornitore ha chiesto di entrare nella console di questo
  cliente.
- **Impostazioni**: nome, il tuo identificativo, etichette, stato (con Sospendi, Riattiva e Programma l'eliminazione)
  e la regola di accesso del cliente, entro il minimo valido per tutti i clienti.

## Sospendere, eliminare e recuperare l'accesso

Queste azioni sono nella pagina di un cliente. Ogni pulsante compare solo se il tuo ruolo lo consente.

### Sospendere un cliente

I suoi siti smettono subito di rispondere, le sue persone non possono accedere e le sue chiavi smettono di funzionare.
I dati vengono conservati.

1. Apri il cliente dal suo nome e poi la scheda **Impostazioni**.
2. In **Stato** premi **Sospendi** e scegli il motivo; se serve aggiungi una nota, che il cliente legge nel suo registro
   attività.
3. Scrivi il codice della tua app di autenticazione e conferma.

**Riattiva**, nello stesso punto, annulla la sospensione.

### Eliminazione, tetto giornaliero e recupero dell'accesso

- **Programma l'eliminazione** (amministratori del fornitore, solo per un cliente sospeso): scrivi esattamente il nome
  del cliente, il motivo e il tuo codice. Il cliente viene eliminato definitivamente dopo almeno 7 giorni; fino ad
  allora **Annulla l'eliminazione** la ferma. I suoi proprietari ricevono un'e-mail in entrambi i casi.
- **Tetto giornaliero** (Consumi, **Modifica**): token al giorno per tutta l'organizzazione. Oltre il tetto, fino alla
  mezzanotte UTC, le sue risposte sono citazioni delle sue fonti. Ogni risposta lo controlla quando inizia, quindi le
  risposte già in corso possono superarlo di poco.
- **Recupero dell'accesso** (Persone): quando nessuno dei suoi proprietari riesce ad accedere. Indica l'indirizzo del
  proprietario, oppure un nuovo indirizzo chiesto per iscritto dall'organizzazione (lo approva un secondo operatore),
  con motivo, ticket e il tuo codice. Il link parte solo per e-mail, dopo almeno 24 ore; i proprietari vengono avvisati
  subito e possono annullarlo nelle loro Impostazioni.

## Gestito da noi o solo stato

Ogni cliente è seguito in uno di due modi, concordato con lui:

- **Solo stato** (il modo iniziale): il cliente si gestisce da sé. Ne vedi lo stato e l'andamento; per entrare nella
  sua console serve una richiesta di accesso di assistenza approvata da un suo proprietario.
- **Gestito da noi**: il cliente ci ha affidato la gestione. Puoi entrare nella sua console quando serve, senza
  chiedere ogni volta.

Per cambiarlo apri la **Panoramica** del cliente e scegli **Cambia gestione**. Per passare a **Gestito da noi** ti
viene chiesto il codice dell'app di autenticazione; tornando a **Solo stato**, i nostri accessi alla sua console
finiscono subito, anche quelli aperti. Ogni cambio compare nel registro della piattaforma e nel registro attività del
cliente.

### Entrare nella console di un cliente

Se il cliente è **Gestito da noi**, premi **Entra nella console** nella sua Panoramica. Se è **Solo stato**, serve prima
una richiesta di accesso di assistenza approvata da un suo proprietario.

1. Scegli cosa puoi fare: **Configurazione, con modifiche** (assistenti, conoscenza, playbook e test di qualità) o
   **Configurazione, in sola lettura**. Le conversazioni, i widget, le persone, le chiavi e le impostazioni restano
   fuori.
2. Scrivi il motivo (il cliente lo legge nel suo registro) e il codice dell'app di autenticazione.
3. Scegli **Entra**: la console del cliente si apre in una nuova scheda del browser. In alto una fascia ricorda di chi
   è la console, chi sta operando e fino a quando; **Esci** chiude l'accesso e la scheda.

Se il browser blocca la nuova scheda, non si apre nessun accesso: consenti le finestre pop-up per il sito e riprova.

### Che cosa resta nelle mani del cliente

Il cliente resta padrone: ogni pagina che apri e ogni modifica compaiono nel suo registro attività, i suoi proprietari
ricevono un'e-mail quando entri, e quando la gestione inizia e finisce, e se disattiva l'accesso di assistenza nessuno
entra più. Se un suo proprietario o amministratore revoca un nostro ingresso, gli ingressi senza richiesta si fermano:
la finestra lo dice, e solo un suo proprietario può consentirli di nuovo dalle sue Impostazioni. Un cliente sospeso non
si può aprire. Una sessione di assistenza che resta senza uso per 30 minuti si chiude: la scheda lo dice e si può
chiudere. Se ricarichi la scheda resti nella console del cliente; un link aperto da lì in un'altra scheda porta invece
alla tua console. Se esci dalla tua console, si chiudono anche quelle dei clienti che hai aperto.

## Accesso di assistenza

Per guardare dentro la console di un cliente devi chiederlo, e un proprietario del cliente deve approvare, per un
ambito (configurazione, conversazioni) e per un numero di ore. Questa pagina elenca ogni richiesta, la risposta e la
durata; il cliente vede lo stesso elenco. Su una nuova installazione l'accesso di assistenza resta disattivato finché
non supera la verifica di sicurezza: la pagina lo dice. Per i clienti gestiti da noi l'accesso funziona comunque, come
descritto sopra.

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
  il responsabile della protezione dei dati o per una gara. Un amministratore del fornitore li cambia con
  **Modifica**; ogni cliente vede la modifica nel proprio registro delle attività.
- **Accesso alla console: il minimo**: le regole di accesso sotto le quali nessun cliente può scendere.
- **Chiavi della piattaforma**: le chiavi usate dagli script per chiamare l'API della piattaforma (solo gli
  amministratori del fornitore).

## Che cosa non vedi

La console mostra numeri, non contenuti: qui non vedi mai una conversazione, un visitatore, il nome o l'indirizzo
e-mail di una persona né i documenti di una fonte. Appartengono al cliente, e li vedi solo durante un accesso di
assistenza approvato da un proprietario, entro il suo ambito e le sue ore.
