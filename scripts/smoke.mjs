#!/usr/bin/env node
// Deployment check: tests a running m-ai-a server from this computer, the way a visitor's
// browser reaches it (public address, HTTPS, proxy, CORS). Node 20+, no dependencies.
//
//   node scripts/smoke.mjs https://assistant.example.com --widget wgt_… --origin https://www.example.com
//
// It changes nothing on the server but test conversations, deleted at once. See docs/operations.md,
// "Checking a deployment".
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** The languages of the output: --lang, SMOKE_LANG, else the computer's. */
export const LANGUAGES = ["it", "en"];

/**
 * Every text a person reads, Italian and English side by side. A {name} is a value put in as it is
 * (an address, a number, a header, a setting). A count picks one of three forms: none, one, more.
 * Console places use the classic console's own labels in each language (its menu, buttons, fields).
 */
export const MESSAGES = {
  // Usage. An option's row: its name, a tab, what it does; a second line continues it.
  "usage.intro": {
    it: `Controlla da questo computer un server m-ai-a pubblicato, come lo raggiunge il
browser di un visitatore: indirizzo pubblico, HTTPS, proxy, CORS, streaming. Crea
solo conversazioni di prova, eliminate subito.

Uso:
  node scripts/smoke.mjs <indirizzo del server> [--widget <id> --origin <sito>] [opzioni]`,
    en: `Checks a deployed m-ai-a server from this computer, the way a visitor's
browser reaches it: public address, HTTPS, proxy, CORS, streaming. It only creates
test conversations, deleted at once.

Usage:
  node scripts/smoke.mjs <server address> [--widget <id> --origin <site>] [options]`,
  },
  "usage.url": {
    it: "<indirizzo del server>\tindirizzo pubblico del server, ad es. https://assistant.example.com",
    en: "<server address>\tpublic address of the server, e.g. https://assistant.example.com",
  },
  "usage.widget": {
    it: "--widget <id>\tl'id di un widget (wgt_...), da Widget > Incorpora nella console",
    en: "--widget <id>\ta widget id (wgt_...), from Widgets > Embed in the console",
  },
  "usage.origin": {
    it: "--origin <sito>\tun sito tra i Siti autorizzati di quel widget",
    en: "--origin <site>\ta website in that widget's Allowed websites",
  },
  "usage.ask": {
    it: "--ask <domanda>\tfa anche una domanda reale: costa una chiamata al modello di IA",
    en: "--ask <question>\talso ask one real question: costs one AI model call",
  },
  "usage.userToken": {
    it: "--user-token <jwt>\tun token utente, per i widget riservati agli utenti autenticati;\nmeglio nella variabile, così non resta nella cronologia della shell",
    en: "--user-token <jwt>\ta user token, for widgets limited to signed-in users;\nbetter in the variable, so it stays out of the shell history",
  },
  "usage.loader": {
    it: "--loader <url>\tda dove il sito carica loader.js, se non dal server (CDN)",
    en: "--loader <url>\twhere the site loads loader.js from, if not from the server (CDN)",
  },
  "usage.timeout": {
    it: "--timeout <secondi>\tlimite per ogni richiesta (predefinito 10)",
    en: "--timeout <seconds>\tlimit for each request (default 10)",
  },
  "usage.json": {
    it: "--json\trisultati in JSON, per il monitoraggio",
    en: "--json\tresults as JSON, for monitoring",
  },
  "usage.lang": {
    it: "--lang <it|en>\tlingua dei messaggi (predefinita: quella del computer)",
    en: "--lang <it|en>\tlanguage of the output (default: the computer's language)",
  },
  "usage.exit": {
    it: "Codice di uscita: 0 se nessun controllo fallisce (avvisi ammessi), 1 se uno fallisce, 2 per un errore negli argomenti.",
    en: "Exit status: 0 when no check failed (warnings allowed), 1 when one failed, 2 for a usage error.",
  },

  // Arguments.
  "args.lang": {
    it: "--lang (o SMOKE_LANG) deve essere uno tra {accepted}, non: {value}",
    en: "--lang (or SMOKE_LANG) must be one of {accepted}, not: {value}",
  },
  "args.unknownOption": { it: "opzione sconosciuta: {option}", en: "unknown option: {option}" },
  "args.needsValue": { it: "{option} richiede un valore", en: "{option} needs a value" },
  "args.noValue": { it: "{option} non accetta un valore", en: "{option} takes no value" },
  "args.unclear": { it: "argomenti non chiari: {reason}", en: "unclear arguments: {reason}" },
  "args.notHttp": { it: "{what} non è un indirizzo http(s): {raw}", en: "{what} is not an http(s) address: {raw}" },
  "args.serverAddress": { it: "l'indirizzo del server", en: "the server address" },
  "args.oneAddress": { it: "un solo indirizzo del server, non: {list}", en: "one server address only, not: {list}" },
  "args.noAddress": {
    it: "indica l'indirizzo pubblico del server, ad es. https://assistant.example.com",
    en: "give the server's public address, e.g. https://assistant.example.com",
  },
  "args.widgetOrigin": {
    it: "--widget e --origin vanno insieme: l'id di un widget e un sito tra i suoi Siti autorizzati",
    en: "--widget and --origin go together: a widget's id and a website in its Allowed websites",
  },
  "args.needWidget": { it: "--ask e --user-token richiedono --widget e --origin", en: "--ask and --user-token need --widget and --origin" },
  "args.timeout": { it: "--timeout è in secondi, da 1 a 600", en: "--timeout is in seconds, from 1 to 600" },
  notHttp: { it: "non è un indirizzo http(s): {raw}", en: "not an http(s) address: {raw}" },

  // The checks' names in the text output (--json keeps the English ones in "title").
  "title.server": { it: "Server", en: "Server" },
  "title.address": { it: "Indirizzo", en: "Address" },
  "title.https": { it: "HTTPS", en: "HTTPS" },
  "title.widget-files": { it: "File del widget", en: "Widget files" },
  "title.public-url": { it: "Indirizzo pubblico", en: "Public address" },
  "title.admin": { it: "API amministrativa", en: "Admin API" },
  "title.metrics": { it: "Metriche", en: "Metrics" },
  "title.widget": { it: "Widget", en: "Widget" },
  "title.config": { it: "Configurazione widget", en: "Widget config" },
  "title.other-sites": { it: "Altri siti", en: "Other sites" },
  "title.session": { it: "Sessione", en: "Session" },
  "title.streaming": { it: "Streaming", en: "Streaming" },
  "title.answer": { it: "Risposta", en: "Answer" },

  // The text output around the checks.
  "text.header": { it: "Controllo dell'installazione m-ai-a su {base}", en: "m-ai-a deployment check of {base}" },
  "text.headerWidget": {
    it: "Controllo dell'installazione m-ai-a su {base}, widget {widget} su {origin}",
    en: "m-ai-a deployment check of {base}, widget {widget} on {origin}",
  },
  "text.todo": { it: "Da fare: {hint}", en: "To do: {hint}" },
  "text.result": { it: "Esito: {failures}, {warnings}.", en: "Result: {failures}, {warnings}." },
  "text.failures": { it: ["nessun errore", "1 errore", "{n} errori"], en: ["no failures", "1 failure", "{n} failures"] },
  "text.warnings": { it: ["nessun avviso", "1 avviso", "{n} avvisi"], en: ["no warnings", "1 warning", "{n} warnings"] },
  "text.passed": { it: "Esito: tutti i controlli superati.", en: "Result: all checks passed." },
  "text.requestIds": {
    it: "Nel log del server queste richieste hanno un id che inizia con {prefix}.",
    en: "In the server log these requests have ids starting with {prefix}.",
  },

  // Shared words and hints.
  "time.days": { it: ["{n} giorni", "{n} giorno", "{n} giorni"], en: ["{n} days", "{n} day", "{n} days"] },
  "time.hours": { it: ["{n} ore", "{n} ora", "{n} ore"], en: ["{n} hours", "{n} hour", "{n} hours"] },
  "time.minutes": { it: "{n} min", en: "{n} min" },
  both: { it: "{first} e {last}", en: "{first} and {last}" },
  noContentType: { it: "nessun tipo di contenuto", en: "no content type" },
  "hint.serverLog": { it: "Controlla il log del server", en: "Check the server log" },
  "hint.proxyV1": {
    it: "Controlla il log del server, e che il proxy inoltri /v1/ al server",
    en: "Check the server log, and that the proxy passes /v1/ to the server",
  },
  "hint.later": { it: "Esegui di nuovo il controllo più tardi", en: "Run the check again later" },
  // Hints describe the fix or name the setting: release packages do not ship the docs folder.
  "hint.buffer": {
    it: "Disattiva nel proxy il buffering delle risposte per i flussi di eventi (text/event-stream) (nginx: proxy_buffering off, e un proxy_read_timeout lungo)",
    en: "Turn off response buffering for event streams (text/event-stream) at the proxy (nginx: proxy_buffering off, and a long proxy_read_timeout)",
  },
  "hint.cors": {
    it: "Il proxy deve inoltrare invariate l'intestazione Origin e le intestazioni Access-Control-* del server (senza regole CORS proprie)",
    en: "The proxy must pass the Origin header and the server's Access-Control-* headers unchanged (no CORS rules of its own)",
  },

  // A request that got no answer.
  "net.timeout": { it: "nessuna risposta da {host} entro {time}", en: "no answer from {host} within {time}" },
  "net.timeoutHint": {
    it: "Controlla che il server sia attivo e che nessun firewall blocchi questo computer",
    en: "Check that the server runs and that no firewall stops this computer",
  },
  "net.dns": { it: "il nome {hostname} non si risolve (DNS)", en: "the name {hostname} does not resolve (DNS)" },
  "net.dnsHint": { it: "Controlla l'indirizzo, e il record DNS del nome del server", en: "Check the address, and the DNS record of the server's name" },
  "net.refused": {
    it: "{host} rifiuta la connessione: nessun servizio è in ascolto su quella porta, oppure un firewall la rifiuta",
    en: "{host} refuses the connection: nothing listens on that port, or a firewall refuses it",
  },
  "net.refusedHint": {
    it: "Controlla che il server, o il proxy davanti a esso, sia attivo e in ascolto su quella porta",
    en: "Check that the server, or the proxy in front of it, runs and listens on that port",
  },
  "net.unreachable": {
    it: "{host} non è raggiungibile (nessun percorso di rete, oppure la connessione scade)",
    en: "{host} cannot be reached (no route, or the connection times out)",
  },
  "net.unreachableHint": { it: "Controlla il firewall e le regole di rete (porte 80 e 443)", en: "Check the firewall and the network rules (ports 80 and 443)" },
  "net.expired": { it: "il certificato HTTPS di {hostname} è scaduto", en: "the HTTPS certificate of {hostname} has expired" },
  "net.expiredHint": {
    it: "Rinnovalo (Caddy e la maggior parte dei proxy lo rinnovano da soli: controlla il loro log)",
    en: "Renew it (Caddy and most proxies renew it by themselves: check their log)",
  },
  "net.untrusted": {
    it: "il certificato HTTPS di {hostname} non è attendibile (autofirmato, o di un'autorità privata)",
    en: "the HTTPS certificate of {hostname} is not trusted (self-signed, or from a private authority)",
  },
  "net.untrustedHint": {
    it: "Anche i browser dei visitatori lo rifiutano, a meno che i loro computer non si fidino di quell'autorità; se è così (un'autorità aziendale), esegui il controllo con NODE_EXTRA_CA_CERTS=<file .pem di quell'autorità>",
    en: "Visitors' browsers refuse it too, unless their computers trust that authority; if they do (a company authority), run the check with NODE_EXTRA_CA_CERTS=<that authority's .pem file>",
  },
  "net.altName": { it: "il certificato HTTPS non è per {hostname}", en: "the HTTPS certificate is not for {hostname}" },
  "net.altNameHint": {
    it: "Ottieni un certificato per questo nome, oppure usa il nome per cui è stato emesso",
    en: "Get a certificate for this name, or use the name it was issued for",
  },
  "net.handshake": {
    it: "l'handshake HTTPS con {host} non è riuscito ({reason}): quella porta serve http semplice?",
    en: "the HTTPS handshake with {host} failed ({reason}): does that port serve plain http?",
  },
  "net.handshakeHint": { it: "Usa l'indirizzo https del server (la porta 443 dietro il proxy)", en: "Use the server's https address (port 443 behind the proxy)" },
  "net.reset": { it: "{host} ha chiuso la connessione prima di rispondere", en: "{host} closed the connection before answering" },
  "net.resetHint": { it: "Controlla il log del proxy", en: "Check the proxy's log" },
  "net.other": { it: "impossibile raggiungere {host}: {reason}", en: "cannot reach {host}: {reason}" },
  "net.otherHint": { it: "Controlla l'indirizzo e la rete", en: "Check the address and the network" },

  // An HTTP answer in a few words.
  "answered.nothing": { it: "nessuna risposta", en: "nothing" },
  "answered.redirect": { it: "HTTP {status}, un reindirizzamento a {location}", en: "HTTP {status}, a redirect to {location}" },
  "answered.nowhere": { it: "nessun indirizzo", en: "nowhere" },
  "answered.page": {
    it: "HTTP {status} con una pagina web (non di m-ai-a: un proxy, o un altro sito?)",
    en: "HTTP {status} with a web page (not from m-ai-a: a proxy, or another site?)",
  },

  // What is wrong with Access-Control-Allow-Origin, after what was checked.
  "cors.none": { it: "non ha l'intestazione Access-Control-Allow-Origin", en: "has no Access-Control-Allow-Origin header" },
  "cors.two": {
    it: "ha due valori Access-Control-Allow-Origin ({acao}): qualcosa davanti al server aggiunge il proprio",
    en: "has two Access-Control-Allow-Origin values ({acao}): something in front of the server adds its own",
  },
  "cors.only": { it: "consente solo {acao} (Access-Control-Allow-Origin)", en: "allows only {acao} (Access-Control-Allow-Origin)" },

  // Where the server's name points.
  "address.unknown": { it: "non è stato possibile risolvere {host} da qui", en: "{host} could not be looked up from here" },
  "address.shown": { it: "{host} punta a {ips}", en: "{host} is {ips}" },
  "address.local": { it: "{shown}: questo computer (un test locale)", en: "{shown}: this computer (a local test)" },
  "address.public": { it: "{shown} (indirizzo pubblico)", en: "{shown} (public)" },
  "address.privateWarn": {
    it: "{shown}, un indirizzo di rete privata, ma {origin} è pubblico: i visitatori fuori dalla tua rete non raggiungono il server, e i browser chiedono ai visitatori il permesso prima che un sito pubblico raggiunga un indirizzo privato (Local Network Access)",
    en: "{shown}, a private network address, but {origin} is public: visitors outside your network cannot reach the server, and browsers ask visitors before a public site reaches a private address (Local Network Access)",
  },
  "address.privateHint": {
    it: "Pubblica il server su un indirizzo pubblico, oppure usalo solo per siti nella stessa rete",
    en: "Publish the server on a public address, or use it only for sites inside the same network",
  },
  "address.private": { it: "{shown} (rete privata: raggiungibile solo al suo interno)", en: "{shown} (private network: reachable only inside it)" },

  // HTTPS and HSTS.
  "https.local": { it: "http semplice su questo computer (va bene per un test locale)", en: "plain http on this computer (fine for a local test)" },
  "https.proxyHint": {
    it: "Metti il server dietro un proxy HTTPS (Caddy ottiene e rinnova il certificato da solo) e controlla il suo indirizzo https",
    en: "Put the server behind an HTTPS proxy (Caddy gets and renews the certificate by itself) and check its https address",
  },
  "https.mixed": {
    it: "il server usa http semplice, quindi i browser lo bloccano su {origin} (contenuto misto)",
    en: "the server uses plain http, so browsers block it on {origin} (mixed content)",
  },
  "https.plain": { it: "il server usa http semplice: i messaggi viaggiano senza cifratura", en: "the server uses plain http: messages travel unencrypted" },
  "https.hstsHint": {
    it: 'Aggiungi nel proxy l\'intestazione "Strict-Transport-Security: max-age=31536000" e ricaricalo',
    en: 'Add the header "Strict-Transport-Security: max-age=31536000" at the proxy and reload it',
  },
  "https.noHsts": {
    it: "HTTPS funziona, ma senza l'intestazione Strict-Transport-Security (HSTS)",
    en: "HTTPS works, but without a Strict-Transport-Security header (HSTS)",
  },
  "https.hstsOff": {
    it: "HTTPS funziona, ma Strict-Transport-Security ha max-age=0, che lo disattiva",
    en: "HTTPS works, but Strict-Transport-Security has max-age=0, which turns it off",
  },
  "https.ok": { it: "HTTPS, con Strict-Transport-Security", en: "HTTPS, with Strict-Transport-Security" },

  // A check that stopped on an error.
  stopped: { it: "il controllo si è interrotto: {error}", en: "the check stopped: {error}" },
  stoppedHint: { it: "Eseguilo di nuovo; se si ripete, segnalalo con questo messaggio", en: "Run it again; if it repeats, report it with this message" },

  // 1. Server.
  "server.redirectHint": { it: "Esegui il controllo con l'indirizzo a cui reindirizza ({origin})", en: "Run the check with the address it redirects to ({origin})" },
  "server.upstreamHint": {
    it: "Il proxy non raggiunge il server: controlla che sia attivo, e l'indirizzo upstream del proxy",
    en: "The proxy cannot reach the server: check that it runs, and the proxy's upstream address",
  },
  "server.wrongHint": {
    it: "È questo il server m-ai-a? Controlla l'indirizzo, e che il proxy gli inoltri ogni percorso",
    en: "Is this the m-ai-a server? Check the address, and that the proxy passes every path to it",
  },
  "server.health": { it: "il controllo di stato (/healthz) ha risposto {answer}", en: "the health check (/healthz) answered {answer}" },
  "server.notReady": {
    it: "la versione {version} risponde ma non è pronta (/readyz 503): non raggiunge il suo database, oppure si sta arrestando",
    en: "version {version} answers but is not ready (/readyz 503): it cannot reach its database, or it is shutting down",
  },
  "server.notReadyHint": {
    it: "Controlla il log del server, e che il database sia attivo e il server lo raggiunga",
    en: "Check the server log, and that the database runs and the server reaches it",
  },
  "server.ok": { it: "la versione {version} risponde", en: "version {version} answers" },
  "server.okDb": { it: "la versione {version} risponde, database raggiungibile", en: "version {version} answers, database reachable" },

  // 4. Widget files.
  "files.loader": { it: "loader.js ({loader}) ha risposto {answer}", en: "loader.js ({loader}) answered {answer}" },
  "files.loaderHint": { it: "Controlla l'indirizzo da cui il sito carica loader.js", en: "Check the address the site loads loader.js from" },
  "files.settingsHint": {
    it: "Controlla le impostazioni del server SERVE_WIDGET (true) e WIDGET_DIST_DIR, oppure passa --loader con l'indirizzo da cui il sito carica loader.js",
    en: "Check the server settings SERVE_WIDGET (true) and WIDGET_DIST_DIR, or pass --loader with the address the site loads loader.js from",
  },
  "files.cachedLong": {
    it: "loader.js può restare in cache per {age}: dopo un aggiornamento i visitatori tengono quello vecchio",
    en: "loader.js may be cached for {age}: after an upgrade visitors keep the old one",
  },
  "files.cachedLongHint": {
    it: "Mantieni nel proxy o nella CDN il Cache-Control del server per loader.js (5 minuti)",
    en: "Keep the server's Cache-Control for loader.js (5 minutes) at the proxy or CDN",
  },
  "files.noApp": {
    it: "loader.js non nomina nessun file dell'interfaccia della chat (assistant.<hash>.js)",
    en: "loader.js names no chat UI file (assistant.<hash>.js)",
  },
  "files.noAppHint": { it: "Controlla che loader.js sia il loader di m-ai-a", en: "Check that loader.js is the m-ai-a loader" },
  "files.app": { it: "{app}, che loader.js carica, ha risposto {answer}", en: "{app}, which loader.js loads, answered {answer}" },
  "files.appHint": {
    it: "loader.js e il file dell'interfaccia della chat sono di versioni diverse: svuota la cache di /widget/ nel proxy o nella CDN",
    en: "loader.js and the chat UI file come from different versions: purge the proxy or CDN cache of /widget/",
  },
  "files.versions": {
    it: "i file del widget sono della versione {files}, il server della {server}",
    en: "the widget files are version {files}, the server {server}",
  },
  "files.versionsHint": {
    it: "Una cache o una CDN serve file del widget vecchi: svuotala, oppure attendi che scada",
    en: "A cache or CDN serves old widget files: purge it, or wait until it expires",
  },
  "files.cached": { it: "in cache {age}", en: "cached {age}" },
  "files.noCache": { it: "nessun Cache-Control", en: "no Cache-Control" },
  "files.ok": { it: "loader.js ({cached}) e {app} si caricano su altri siti", en: "loader.js ({cached}) and {app} load on other sites" },
  "files.type": {
    it: "{name} arriva come {type}, non come JavaScript: i browser rifiutano di eseguirlo",
    en: "{name} comes as {type}, not JavaScript: browsers refuse to run it",
  },
  "files.typeHint": {
    it: "Il proxy deve inoltrare i file di /widget/ come li invia il server (forse risponde con una pagina propria)",
    en: "The proxy must pass /widget/ files as the server sends them (it may answer with a page of its own)",
  },
  "files.corp": {
    it: "{name} ha Cross-Origin-Resource-Policy: {corp}, quindi i browser lo rifiutano su altri siti",
    en: "{name} has Cross-Origin-Resource-Policy: {corp}, so browsers refuse it on other sites",
  },
  "files.corpHint": {
    it: "Rimuovi quell'intestazione per /widget/ nel proxy (il server invia cross-origin)",
    en: "Remove that header for /widget/ at the proxy (the server sends cross-origin)",
  },
  "files.cors": {
    it: "{name} {problem}: i browser lo rifiutano (il widget lo carica con CORS)",
    en: "{name} {problem}: browsers refuse it (the widget loads it with CORS)",
  },
  "files.corsHint": {
    it: "Mantieni nel proxy o nella CDN l'intestazione Access-Control-Allow-Origin del server sui file di /widget/",
    en: "Keep the server's Access-Control-Allow-Origin header on /widget/ files at the proxy or CDN",
  },

  // 5. Public address.
  "publicUrl.unread": {
    it: "non è stato possibile leggere PUBLIC_BASE_URL (/openapi.json ha risposto {answer})",
    en: "PUBLIC_BASE_URL could not be read (/openapi.json answered {answer})",
  },
  "publicUrl.other": {
    it: "PUBLIC_BASE_URL del server è {pub}, ma questo controllo lo ha raggiunto a {base}: il codice di incorporamento e i link della console puntano a {pub}",
    en: "the server's PUBLIC_BASE_URL is {pub}, but this check reached it at {base}: the console's embed code and links point to {pub}",
  },
  "publicUrl.otherHint": {
    it: "Imposta PUBLIC_BASE_URL nelle impostazioni del server sull'indirizzo che usano i visitatori, e riavvia il server",
    en: "Set PUBLIC_BASE_URL in the server settings to the address visitors use, and restart the server",
  },
  "publicUrl.ok": { it: "PUBLIC_BASE_URL è questo indirizzo", en: "PUBLIC_BASE_URL is this address" },

  // 6. Admin API and metrics.
  "admin.open": { it: "{path} risponde senza chiave (HTTP {status})", en: "{path} answers without a key (HTTP {status})" },
  "admin.openHint": {
    it: "Qualcosa davanti al server risponde al suo posto, o aggiunge una chiave a ogni richiesta: correggi subito il proxy",
    en: "Something in front of the server answers for it, or adds a key to every request: fix the proxy at once",
  },
  "admin.answered": { it: "{path} ha risposto {answer}", en: "{path} answered {answer}" },
  "admin.ok": { it: "rifiuta le richieste senza chiave ({seen})", en: "refuses requests without a key ({seen})" },
  "metrics.open": {
    it: "/metrics è leggibile da chiunque: mostra il traffico e i dettagli interni del server",
    en: "/metrics is readable by anyone: it shows the server's traffic and internals",
  },
  "metrics.openHint": {
    it: "Imposta METRICS_TOKEN nelle impostazioni del server e riavvia il server, oppure blocca /metrics nel proxy",
    en: "Set METRICS_TOKEN in the server settings and restart the server, or block /metrics at the proxy",
  },
  "metrics.token": { it: "/metrics richiede METRICS_TOKEN", en: "/metrics needs METRICS_TOKEN" },
  "metrics.closed": { it: "/metrics non è leggibile da qui (HTTP {status})", en: "/metrics is not readable from here (HTTP {status})" },
  "widget.skip": {
    it: "passa --widget e --origin per controllare un widget su un sito (CORS, sessione, streaming)",
    en: "pass --widget and --origin to check a widget on a site (CORS, session, streaming)",
  },

  // 7. Widget config.
  "config.notSettings": {
    it: "la configurazione ha risposto {answer}, non con le impostazioni del widget",
    en: "the configuration answered {answer}, not the widget's settings",
  },
  "config.notSettingsHint": {
    it: "Il proxy deve inoltrare /v1/ al server (forse risponde con una pagina propria)",
    en: "The proxy must pass /v1/ to the server (it may answer with a page of its own)",
  },
  "config.cors": { it: "la configurazione per {origin} {problem}: i browser la bloccano", en: "the configuration for {origin} {problem}: browsers block it" },
  "config.ok": { it: '{origin} è autorizzato; assistente "{name}", {access}', en: '{origin} is allowed; assistant "{name}", {access}' },
  "config.signedIn": { it: "solo per utenti autenticati", en: "for signed-in users only" },
  "config.everyone": { it: "aperto a tutti i visitatori", en: "open to every visitor" },
  "config.notAllowed": { it: "{origin} non è tra i Siti autorizzati del widget", en: "{origin} is not in the widget's Allowed websites" },
  "config.notAllowedHint": {
    it: "Nella console, Widget > Modifica > Siti autorizzati: aggiungi il sito esattamente come lo mostra il browser (https, www, porta)",
    en: "In the console, Widgets > Edit > Allowed websites: add the site exactly as the browser shows it (https, www, port)",
  },
  "config.missing": { it: "su questo server non c'è nessun widget {widget}", en: "there is no widget {widget} on this server" },
  "config.missingHint": { it: "Copia l'id del widget da Widget > Incorpora nella console", en: "Copy the widget id from Widgets > Embed in the console" },
  "config.answered": { it: "la configurazione ha risposto {answer}", en: "the configuration answered {answer}" },

  // 8. Other sites.
  "other.config": { it: "la configurazione", en: "the configuration" },
  "other.session": { it: "una sessione", en: "a session" },
  "other.noCors": {
    it: "una richiesta da {site} ha ottenuto {what} e nessuna intestazione CORS: il server non ha visto la sua Origin",
    en: "a request from {site} got {what} and no CORS header: the server did not see its Origin",
  },
  "other.noCorsHint": {
    it: "Il proxy deve inoltrare l'intestazione Origin al server, altrimenti il server non distingue i siti",
    en: "The proxy must pass the Origin header to the server, or it cannot tell sites apart",
  },
  "other.star": {
    it: 'una richiesta da {site} ha ottenuto {what}, con "Access-Control-Allow-Origin: *" da qualcosa davanti al server (il server indica il sito): un proxy risponde da sé ai controlli CORS e può nascondere l\'Origin',
    en: 'a request from {site} got {what}, with "Access-Control-Allow-Origin: *" from in front of the server (the server names the site): a proxy answers CORS itself and may hide the Origin',
  },
  "other.vary": {
    it: "una richiesta da {site} ha ottenuto una risposta destinata a {acao}: una cache ignora Vary: Origin",
    en: "a request from {site} got an answer meant for {acao}: a cache ignores Vary: Origin",
  },
  "other.varyHint": {
    it: "Non mettere in cache /v1/ nel proxy o nella CDN, oppure mantieni la sua intestazione Vary",
    en: "Do not cache /v1/ at the proxy or CDN, or keep its Vary header",
  },
  // {what} is "other.config" or "other.session" (both feminine in Italian).
  "other.unchecked": { it: "{what} per {site} non è stata verificata: {answer}", en: "{what} for {site} could not be checked: {answer}" },
  "other.open": {
    it: 'qualsiasi sito può incorporare questo widget e usare il suo limite giornaliero di token ("*" in Siti autorizzati): {site} ottiene {what}',
    en: 'any website can embed this widget and use its daily token budget ("*" in Allowed websites): {site} gets {what}',
  },
  "other.openHint": {
    it: 'Se non è voluto: nella console, Widget > Modifica > Siti autorizzati, elenca i tuoi siti al posto di "*"',
    en: 'If that is not intended: in the console, Widgets > Edit > Allowed websites, list your sites instead of "*"',
  },
  "other.ok": { it: "un sito non presente in Siti autorizzati viene rifiutato (403)", en: "a site not in Allowed websites is refused (403)" },

  // 9. Session.
  "session.skip": { it: "non verificata: {origin} non è autorizzato (vedi {check})", en: "not checked: {origin} is not allowed (see {check})" },
  "session.cors": { it: "la risposta della sessione {problem}: i browser la bloccano", en: "the session answer {problem}: browsers block it" },
  "session.user": { it: "la sessione di un utente autenticato si avvia", en: "a signed-in user's session starts" },
  "session.anonymous": { it: "la sessione di un visitatore anonimo si avvia", en: "an anonymous visitor's session starts" },
  "session.signedInOnly": {
    it: "i visitatori anonimi vengono rifiutati, come impostato (solo utenti autenticati); passa --user-token per controllare la sessione di un utente autenticato",
    en: "anonymous visitors are refused, as set (signed-in users only); pass --user-token to check a signed-in session",
  },
  "session.token": { it: "il token utente è stato rifiutato: {reason}", en: "the user token was refused: {reason}" },
  "session.tokenHint": {
    it: "Firma un nuovo token (HS256, con una scadenza) con il segreto di identità attuale del widget (il pulsante Rigenera il segreto in Widget ne crea uno nuovo e rende non validi i token precedenti)",
    en: "Sign a fresh token (HS256, with an expiry time) with the widget's current identity secret (Rotate secret in Widgets issues a new one and makes older tokens invalid)",
  },
  "session.refused": { it: "la sessione è stata rifiutata: {reason}", en: "the session was refused: {reason}" },
  "session.originHint": { it: "Il proxy deve inoltrare l'intestazione Origin al server", en: "The proxy must pass the Origin header to the server" },
  "session.busy": { it: "troppe nuove sessioni da questo indirizzo: {reason}", en: "too many new sessions from this address: {reason}" },
  "session.rateLimited": { it: "limite di richieste raggiunto", en: "rate limited" },
  "session.answered": { it: "la sessione ha risposto {answer}", en: "the session answered {answer}" },
  "session.needUser": {
    it: "richiede la sessione di un utente autenticato: passa --user-token",
    en: "needs a signed-in user's session: pass --user-token",
  },
  "session.needSession": { it: "richiede una sessione (vedi {check})", en: "needs a session (see {check})" },

  // 10. Streaming, and the browser's CORS checks.
  "stream.status": { it: "il flusso di eventi ha risposto HTTP {status}", en: "the event stream answered HTTP {status}" },
  "stream.type": { it: "il flusso di eventi arriva come {type}", en: "the event stream comes as {type}" },
  "stream.typeHint": { it: "Il proxy deve inoltrare invariati i flussi di eventi", en: "The proxy must pass event streams unchanged" },
  "stream.cors": { it: "il flusso di eventi {problem}: i browser lo bloccano", en: "the event stream {problem}: browsers block it" },
  "stream.closed": { it: "il flusso di eventi si è chiuso senza dati", en: "the event stream closed without data" },
  "stream.slow": {
    it: "i primi dati sono arrivati dopo {time}: lento, o trattenuto da un proxy",
    en: "the first data took {time}: slow, or held back by a proxy",
  },
  "stream.ok": { it: "i flussi di eventi arrivano subito (primi dati dopo {time})", en: "event streams arrive at once (first data after {time})" },
  "stream.none": {
    it: "nessun dato sul flusso di eventi entro {time}: un proxy lo trattiene (buffering)",
    en: "no data on the event stream within {time}: a proxy holds it back (buffering)",
  },
  "preflight.answered": {
    it: "il controllo CORS del browser (OPTIONS {path}) ha risposto {answer}",
    en: "the browser's CORS check (OPTIONS {path}) answered {answer}",
  },
  "preflight.answeredHint": { it: "Il proxy deve inoltrare al server le richieste OPTIONS", en: "The proxy must pass OPTIONS requests to the server" },
  "preflight.cors": { it: "il controllo CORS del browser su {path} {problem}", en: "the browser's CORS check of {path} {problem}" },
  "preflight.post": { it: "il controllo CORS del browser su {path} non consente POST", en: "the browser's CORS check of {path} does not allow POST" },
  "preflight.headers": {
    it: "il controllo CORS del browser su {path} non consente {headers}",
    en: "the browser's CORS check of {path} does not allow {headers}",
  },

  // Test conversations.
  "conversation.start": {
    it: "non è stato possibile avviare una conversazione di prova: {answer}",
    en: "a test conversation could not be started: {answer}",
  },
  "conversation.notDeleted": {
    it: "non è stato possibile eliminare la conversazione di prova {id} ({answer})",
    en: "the test conversation {id} could not be deleted ({answer})",
  },
  "conversation.deleteHint": { it: "Eliminala nella console (Conversazioni), se serve", en: "Delete it in the console (Conversations) if it matters" },

  // 11. Answer (--ask).
  "answer.refused": { it: "la domanda non è stata accettata: {answer}", en: "the question was not accepted: {answer}" },
  "answer.busyHint": {
    it: "Il server è occupato o limita questo indirizzo: riprova tra poco",
    en: "The server is busy or limits this address: try again shortly",
  },
  "answer.stream": {
    it: "il flusso di eventi della risposta ha risposto HTTP {status}",
    en: "the answer's event stream answered HTTP {status}",
  },
  "answer.incomplete": { it: "nessuna risposta completa entro {time} ({events})", en: "no complete answer within {time} ({events})" },
  "answer.events": { it: ["nessun evento", "1 evento", "{n} eventi"], en: ["no events", "1 event", "{n} events"] },
  "answer.incompleteHint": {
    it: "Controlla la console (Conversazioni) e il log del server",
    en: "Check the console (Conversations) and the server log",
  },
  "answer.failed": { it: "la risposta non è riuscita: {code}: {message}", en: "the answer failed: {code}: {message}" },
  "answer.failedHint": {
    it: "Controlla il modello nella console, Configurazione > Modelli di IA (Prova), e il log del server",
    en: "Check the model in the console, Build > AI models (Test), and the server log",
  },
  "answer.cancelled": { it: "la risposta è stata annullata", en: "the answer was cancelled" },
  "answer.burst": {
    it: "la risposta è arrivata tutta insieme alla fine, benché scritta nell'arco di {time}: un proxy la trattiene (buffering)",
    en: "the answer arrived in one burst at the end, though written over {time}: a proxy buffers it",
  },
  // {marker} is QUOTES_ONLY_MARKER, in English in every language: scripts look for it.
  "answer.quotes": {
    it: "modalità Solo citazioni: nessun modello di IA collegato (o nessuno ha potuto rispondere), quindi le risposte sono estratti dalle fonti; va bene se voluto [{marker}]",
    en: "quotes-only mode: no AI model connected (or none could answer), so answers are passages from the sources; fine if intended [{marker}]",
  },
  "answer.quotesHint": {
    it: "Per avere risposte scritte, collega un modello nella console, Configurazione > Modelli di IA, e usa Prova su quel modello (una chiave errata o il credito esaurito si vedono lì); per le sole citazioni, nulla da fare",
    en: "To get written answers, connect a model in the console, Build > AI models, and use Test on it (a wrong key or no credit shows there); for quotes only, nothing to do",
  },
  "answer.budget": {
    it: "il limite giornaliero di token è esaurito: la risposta è solo citazioni dalle fonti",
    en: "the daily token budget is used up: the answer is only quotes from the sources",
  },
  "answer.budgetHint": {
    it: "Alza il limite giornaliero di token nella console (Widget > Modifica > Limite giornaliero di token, oppure Impostazioni > Limite giornaliero di token per widget), oppure attendi il giorno successivo (UTC)",
    en: "Raise the daily token budget in the console (Widgets > Edit > Daily token budget, or Settings > Daily token budget per widget), or wait for the next day (UTC)",
  },
  "answer.noText": { it: "nessun testo", en: "no text" },
  "answer.firstText": { it: "primo testo dopo {time}", en: "first text after {time}" },
  "answer.ok": {
    it: "risposta in {done} (primo evento dopo {first}, {text}), modello {model}, {sources}",
    en: "answered in {done} (first event after {first}, {text}), model {model}, {sources}",
  },
  "answer.sources": { it: ["{n} fonti", "{n} fonte", "{n} fonti"], en: ["{n} sources", "{n} source", "{n} sources"] },
};

/** The language of the output; main() sets it from the options. */
let current = "en";

/** The text `key` in `lang`, each {name} replaced by vars[name]; for a count, vars.n picks the form. */
function t(key, vars = {}, lang = current) {
  const entry = MESSAGES[key];
  if (!entry) throw new Error(`no text "${key}"`);
  let text = entry[lang] ?? entry.en;
  if (Array.isArray(text)) text = text[vars.n === 0 ? 0 : vars.n === 1 ? 1 : 2];
  return text.replace(/\{(\w+)\}/g, (hole, name) => (name in vars ? String(vars[name]) : hole));
}

class UsageError extends Error {
  constructor(message, lang = current) {
    super(message);
    this.lang = lang;
  }
}

/** The system's locale, as Node sees it (Windows has no LANG). */
function systemLocale() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return "";
  }
}

/**
 * The language of the output: --lang, else SMOKE_LANG, else the computer's (LC_ALL, LC_MESSAGES, LANG,
 * then the system's locale): Italian when it starts with "it", English otherwise. Another value is a
 * usage error, said in the computer's language.
 */
export function chooseLanguage(argv, env = {}, system = systemLocale()) {
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG || system || "";
  const fallback = /^it/i.test(locale) ? "it" : "en";
  const at = argv.findIndex((a) => a === "--lang" || a.startsWith("--lang="));
  const given = at < 0 ? env.SMOKE_LANG : argv[at] === "--lang" ? argv[at + 1] : argv[at].slice("--lang=".length);
  // Without a value parseArgs refuses --lang, in this language.
  if (!given) return fallback;
  if (LANGUAGES.includes(given.toLowerCase())) return given.toLowerCase();
  throw new UsageError(t("args.lang", { accepted: LANGUAGES.join(", "), value: given }, fallback), fallback);
}

/** The help text, with the options' columns lined up. */
function usage(lang = current) {
  const rows = [
    ["usage.url", "SMOKE_URL"],
    ["usage.widget", "SMOKE_WIDGET"],
    ["usage.origin", "SMOKE_ORIGIN"],
    ["usage.ask", "SMOKE_ASK"],
    ["usage.userToken", "SMOKE_USER_TOKEN"],
    ["usage.loader", "SMOKE_LOADER"],
    ["usage.timeout", "SMOKE_TIMEOUT"],
    ["usage.json", "SMOKE_JSON=1"],
    ["usage.lang", "SMOKE_LANG"],
  ].map(([key, variable]) => {
    const [first, ...more] = t(key, {}, lang).split("\n");
    const [name, text] = first.split("\t");
    return { name, text, variable, more };
  });
  const nameWidth = Math.max(...rows.map((r) => r.name.length)) + 2;
  const textWidth = Math.max(...rows.map((r) => r.text.length)) + 2;
  const lines = rows.flatMap((r) => [`  ${r.name.padEnd(nameWidth)}${r.text.padEnd(textWidth)}(${r.variable})`, ...r.more.map((m) => `  ${" ".repeat(nameWidth)}${m}`)]);
  return [t("usage.intro", {}, lang), "", ...lines, "", t("usage.exit", {}, lang)].join("\n");
}

/** A site no widget lists: the reserved .invalid domain belongs to nobody. */
export const OTHER_SITE = "https://not-allowed.invalid";
/** First data on an event stream: on time within STREAM_OK_MS, given up after STREAM_WAIT_MS. */
export const STREAM_OK_MS = 2000;
export const STREAM_WAIT_MS = 5000;
/** How long --ask waits for the whole answer. */
const ANSWER_WAIT_MS = 180_000;

/**
 * The quotes-only line of --ask (an answer without an AI model) holds this text, which scripts look
 * for: keep "no AI model answered" and "only quotes" in it. It stays in English in every language.
 */
export const QUOTES_ONLY_MARKER = "no AI model answered, only quotes from the sources";

const ok = (message, data) => ({ status: "OK", message, data });
const warn = (message, hint, data) => ({ status: "WARN", message, hint, data });
const fail = (message, hint, data) => ({ status: "FAIL", message, hint, data });
const skip = (message) => ({ status: "SKIP", message });
const secs = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const enc = encodeURIComponent;

/** The address without a trailing slash; throws for anything but http(s). */
export function normalBase(raw) {
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new UsageError(t("notHttp", { raw }));
  return u.origin + u.pathname.replace(/\/+$/, "");
}

/** "loopback", "private" (local network, link-local, carrier NAT, unique local) or "public". */
export function addressKind(ip) {
  let a = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) a = mapped[1];
  if (isIP(a) === 4) {
    const [x, y] = a.split(".").map(Number);
    if (x === 127) return "loopback";
    if (x === 10 || x === 0 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254) || (x === 100 && y >= 64 && y <= 127)) return "private";
    return "public";
  }
  if (a === "::1") return "loopback";
  if (a === "::" || /^f[cd]/.test(a) || /^fe[89ab]/.test(a)) return "private";
  return "public";
}

const hostOf = (url) => new URL(url).hostname.replace(/^\[|\]$/g, "");
const isLocalName = (host) => host === "localhost" || host.endsWith(".localhost");

async function addresses(host) {
  if (isIP(host)) return [host];
  try {
    return (await lookup(host, { all: true })).map((a) => a.address);
  } catch {
    return [];
  }
}

/** A request that got no answer, in plain words, with what to do. */
export function networkProblem(err, url, timeoutMs) {
  const { host, hostname } = new URL(url);
  const cause = err?.cause ?? err;
  const said = (key, vars) => ({ message: t(`net.${key}`, vars), hint: t(`net.${key}Hint`) });
  if (["TimeoutError", "AbortError"].includes(cause?.name) || ["TimeoutError", "AbortError"].includes(err?.name)) {
    return said("timeout", { host, time: secs(timeoutMs) });
  }
  const code = String(cause?.code ?? cause?.cause?.code ?? "");
  const reason = String(cause?.message ?? err);
  if (["ENOTFOUND", "EAI_AGAIN", "EAI_NODATA", "EAI_NONAME"].includes(code)) return said("dns", { hostname });
  if (code === "ECONNREFUSED") return said("refused", { host });
  if (["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "ENETUNREACH", "EHOSTUNREACH"].includes(code)) return said("unreachable", { host });
  if (code === "CERT_HAS_EXPIRED") return said("expired", { hostname });
  if (["DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"].includes(code)) {
    return said("untrusted", { hostname });
  }
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID") return said("altName", { hostname });
  if (code === "EPROTO" || code.startsWith("ERR_SSL_") || /ssl|tls/i.test(reason)) return said("handshake", { host, reason });
  if (["ECONNRESET", "UND_ERR_SOCKET", "EPIPE"].includes(code)) return said("reset", { host });
  return said("other", { host, reason: `${reason}${code ? ` (${code})` : ""}` });
}

/** An HTTP answer in a few words: the server's error, a redirect, or a page from someone else. */
function answered(r) {
  if (!r) return t("answered.nothing");
  const e = r.json?.error;
  if (e?.code) return `HTTP ${r.status} ${e.code}: ${e.message}`;
  if (r.status >= 300 && r.status < 400) return t("answered.redirect", { status: r.status, location: r.headers.get("location") ?? t("answered.nowhere") });
  if (/html/i.test(r.headers.get("content-type") ?? "")) return t("answered.page", { status: r.status });
  const text = (r.text ?? "").trim().replace(/\s+/g, " ").slice(0, 100);
  return `HTTP ${r.status}${text ? `: ${text}` : ""}`;
}

/** What is wrong with a response's Access-Control-Allow-Origin for a page on `origin`, or null. */
function corsProblem(r, origin) {
  const acao = r.headers.get("access-control-allow-origin");
  if (!acao) return t("cors.none");
  if (acao === "*" || acao === origin) return null;
  if (acao.includes(",")) return t("cors.two", { acao });
  return t("cors.only", { acao });
}

/** Seconds of Cache-Control max-age (s-maxage counts for shared caches); a year for immutable; null without. */
function cacheSeconds(header) {
  const h = (header ?? "").toLowerCase();
  if (/\bimmutable\b/.test(h)) return 365 * 86400;
  const m = /\bs-maxage=(\d+)/.exec(h) ?? /\bmax-age=(\d+)/.exec(h);
  return m ? Number(m[1]) : null;
}
const age = (s) => {
  const [key, unit] = s >= 86400 ? ["time.days", 86400] : s >= 3600 ? ["time.hours", 3600] : ["time.minutes", 60];
  return t(key, { n: Math.round(s / unit) });
};

/** The chat UI file the loader loads (assistant.<hash>.js), or null. */
export function appFileName(loaderText) {
  return /assistant\.[0-9a-f]{8,}\.js/.exec(loaderText ?? "")?.[0] ?? null;
}

/**
 * True when a proxy held the events back and let them through in one burst: the server wrote
 * them over at least a second (their timestamps), but they arrived within a quarter of that time.
 */
export function burst(events) {
  if (events.length < 3) return false;
  const written = Date.parse(events.at(-1).ts) - Date.parse(events[0].ts);
  const arrived = events.at(-1).at - events[0].at;
  return written >= 1000 && arrived < written / 4;
}

/**
 * Where the server's name points (`ips`): this computer, a public address, or a private one,
 * which visitors of a public site (`siteIps`) cannot reach.
 */
export function addressFinding(host, ips, origin, siteIps) {
  if (!ips.length) return skip(t("address.unknown", { host }));
  const kinds = ips.map(addressKind);
  const shown = isIP(host) ? host : t("address.shown", { host, ips: ips.slice(0, 2).join(", ") });
  if (isLocalName(host) || kinds.every((k) => k === "loopback")) return ok(t("address.local", { shown }));
  if (kinds.includes("public")) return ok(t("address.public", { shown }), { addresses: ips });
  if (siteIps.map(addressKind).includes("public")) {
    return warn(t("address.privateWarn", { shown, origin }), t("address.privateHint"), { addresses: ips });
  }
  return ok(t("address.private", { shown }), { addresses: ips });
}

/** HTTPS: plain http only on this computer; https with HSTS. */
export function httpsFinding(base, origin, hsts) {
  const u = new URL(base);
  const host = hostOf(base);
  if (u.protocol === "http:") {
    if (isLocalName(host) || (isIP(host) && addressKind(host) === "loopback")) return ok(t("https.local"));
    const hint = t("https.proxyHint");
    if (origin?.startsWith("https:")) return fail(t("https.mixed", { origin }), hint);
    return warn(t("https.plain"), hint);
  }
  const hint = t("https.hstsHint");
  if (!hsts) return warn(t("https.noHsts"), hint);
  if (/max-age=0+(?!\d)/i.test(hsts)) return warn(t("https.hstsOff"), hint);
  return ok(t("https.ok"));
}

/** Collects the problems of one check; the worst decides its status. */
function findings() {
  const list = [];
  return {
    fail: (message, hint) => list.push({ status: "FAIL", message, hint }),
    warn: (message, hint) => list.push({ status: "WARN", message, hint }),
    /** With `keep`, the summary stays in front of the problems. */
    result(summary, data, keep = false) {
      if (!list.length) return ok(summary, data);
      const worst = list.find((x) => x.status === "FAIL") ?? list[0];
      const message = [...(keep ? [summary] : []), ...list.map((x) => x.message)].join("; ");
      return { status: worst.status, message, hint: worst.hint, data };
    },
  };
}

/** Reads Server-Sent Events frames as they arrive, each with its arrival time. */
async function* frames(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const at = performance.now();
      buf += decoder.decode(value, { stream: true });
      let end;
      while ((end = buf.indexOf("\n\n")) >= 0) {
        const frame = { event: "message", data: "", at };
        for (const line of buf.slice(0, end).split("\n").map((l) => l.replace(/\r$/, ""))) {
          if (line.startsWith("event:")) frame.event = line.slice(6).trim();
          else if (line.startsWith("data:")) frame.data += (frame.data ? "\n" : "") + line.slice(5).replace(/^ /, "");
        }
        buf = buf.slice(end + 2);
        if (frame.data) yield frame;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** Requests tagged with one run id (x-request-id), so the server log shows them together. */
function client(timeoutMs) {
  const tag = `smoke-${randomBytes(4).toString("hex")}`;
  let n = 0;
  async function call(url, { method = "GET", headers = {}, body, stream = false, signal } = {}) {
    let res;
    try {
      res = await fetch(url, {
        method,
        body,
        redirect: "manual",
        headers: { "user-agent": "m-ai-a-smoke", "x-request-id": `${tag}-${++n}`, ...headers },
        signal: signal ?? AbortSignal.timeout(timeoutMs),
      });
      if (stream) return res;
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, headers: res.headers, text, json };
    } catch (err) {
      throw Object.assign(new Error(`request to ${url} failed`), { url, cause: err, requestFailed: true });
    }
  }
  return { tag, call, timeoutMs };
}

/** A check that stopped on an error: no answer, or a bug in this script. */
function problem(err, timeoutMs) {
  if (err?.requestFailed) return { status: "FAIL", network: true, ...networkProblem(err.cause, err.url, timeoutMs) };
  return fail(t("stopped", { error: err?.message ?? err }), t("stoppedHint"));
}

/** Runs every check; never throws. */
export async function runChecks(opts) {
  const { base, widget, origin, ask, userToken } = opts;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const loader = opts.loader ?? `${base}/widget/loader.js`;
  const http = client(timeoutMs);
  const report = { base, widget: widget ?? null, origin: origin ?? null, version: null, requestIds: `${http.tag}-*`, checks: [] };
  const state = { health: null, widget: "unknown", token: null, signInOnly: false };

  // The check's name in --json ("title") stays in English; the text output shows it in its language.
  const check = async (id, fn) => {
    let r;
    try {
      r = await fn();
    } catch (err) {
      r = problem(err, timeoutMs);
    }
    const { network, stop, ...shown } = r;
    report.checks.push({ id, title: t(`title.${id}`, {}, "en"), ...shown });
    return { ...r, stop: network || stop };
  };

  // 1. The server answers through its public address.
  const server = await check("server", async () => {
    const h = await http.call(`${base}/healthz`);
    state.health = h;
    if (h.status !== 200 || h.json?.status !== "ok") {
      const where = h.headers.get("location");
      const hint =
        h.status >= 300 && h.status < 400 && where
          ? t("server.redirectHint", { origin: new URL(where, base).origin })
          : [502, 503, 504].includes(h.status)
            ? t("server.upstreamHint")
            : t("server.wrongHint");
      // A redirect means the wrong address: every other request would get it too.
      return { ...fail(t("server.health", { answer: answered(h) }), hint), stop: h.status >= 300 && h.status < 400 };
    }
    report.version = h.json.version ?? null;
    const r = await http.call(`${base}/readyz`).catch(() => null);
    if (r?.status === 503) {
      return fail(t("server.notReady", { version: report.version }), t("server.notReadyHint"), { version: report.version });
    }
    return ok(t(r?.status === 200 ? "server.okDb" : "server.ok", { version: report.version }), { version: report.version });
  });
  // Without an answer nothing else can be checked.
  if (server.stop) return summarize(report);

  // 2. Where the name points: a private address cannot serve public sites.
  await check("address", async () => {
    const host = hostOf(base);
    const ips = await addresses(host);
    // The site's addresses matter only for a server on a private network.
    const kinds = ips.map(addressKind);
    const isPrivate = !isLocalName(host) && kinds.includes("private") && !kinds.includes("public");
    const site = origin && isPrivate ? await addresses(hostOf(origin)) : [];
    return addressFinding(host, ips, origin, site);
  });

  // 3. HTTPS and HSTS, as the proxy answers.
  await check("https", async () => httpsFinding(base, origin, state.health?.headers.get("strict-transport-security") ?? null));

  // 4. The widget files load on other sites: loader.js, then the chat UI file it names.
  await check("widget-files", async () => {
    const f = findings();
    const l = await http.call(loader);
    if (l.status !== 200) {
      return fail(t("files.loader", { loader, answer: answered(l) }), t(opts.loader ? "files.loaderHint" : "files.settingsHint"));
    }
    scriptProblems(f, "loader.js", l, null);
    const loaderAge = cacheSeconds(l.headers.get("cache-control"));
    if (loaderAge !== null && loaderAge > 86400) f.warn(t("files.cachedLong", { age: age(loaderAge) }), t("files.cachedLongHint"));
    const m = await http.call(new URL("manifest.json", loader).href).catch(() => null);
    const manifest = m?.status === 200 && m.json && typeof m.json === "object" ? m.json : null;
    const app = appFileName(l.text) ?? (typeof manifest?.app === "string" ? manifest.app : null);
    if (!app) f.warn(t("files.noApp"), t("files.noAppHint"));
    else {
      const page = origin ?? OTHER_SITE;
      const a = await http.call(new URL(app, loader).href, { headers: { origin: page } });
      if (a.status !== 200) f.fail(t("files.app", { app, answer: answered(a) }), t("files.appHint"));
      else scriptProblems(f, app, a, page);
    }
    if (typeof manifest?.version === "string" && report.version && manifest.version !== report.version) {
      f.warn(t("files.versions", { files: manifest.version, server: report.version }), t("files.versionsHint"));
    }
    const cc = l.headers.get("cache-control");
    const cached = loaderAge !== null ? t("files.cached", { age: age(loaderAge) }) : cc ? `Cache-Control: ${cc}` : t("files.noCache");
    return f.result(t("files.ok", { cached, app }), { loader, app });
  });

  // 5. The address the server puts in embed codes and links (PUBLIC_BASE_URL) is this one.
  await check("public-url", async () => {
    const r = await http.call(`${base}/openapi.json`);
    const url = r.status === 200 ? r.json?.servers?.[0]?.url : null;
    if (typeof url !== "string") return skip(t("publicUrl.unread", { answer: answered(r) }));
    let pub = url;
    try {
      pub = normalBase(url);
    } catch {}
    if (pub !== base) return warn(t("publicUrl.other", { pub, base }), t("publicUrl.otherHint"), { publicBaseUrl: pub });
    return ok(t("publicUrl.ok"), { publicBaseUrl: pub });
  });

  // 6. Nothing privileged answers without a key.
  await check("admin", async () => {
    const f = findings();
    const seen = [];
    for (const path of ["/v1/admin/widgets", "/v1/platform/tenants"]) {
      const r = await http.call(`${base}${path}`);
      seen.push(`${path} ${r.status}`);
      if (r.status >= 200 && r.status < 300) {
        f.fail(t("admin.open", { path, status: r.status }), t("admin.openHint"));
      } else if (r.status >= 400 && ![401, 403, 404].includes(r.status)) {
        f.warn(t("admin.answered", { path, answer: answered(r) }), t("hint.serverLog"));
      }
    }
    return f.result(t("admin.ok", { seen: seen.join(", ") }));
  });

  await check("metrics", async () => {
    const r = await http.call(`${base}/metrics`);
    if (r.status === 200 && /^# (HELP|TYPE) /m.test(r.text)) return warn(t("metrics.open"), t("metrics.openHint"));
    return ok(r.status === 401 ? t("metrics.token") : t("metrics.closed", { status: r.status }));
  });

  if (!widget || !origin) {
    await check("widget", async () => skip(t("widget.skip")));
    return summarize(report);
  }

  const configUrl = `${base}/v1/widgets/${enc(widget)}/config`;
  const json = { "content-type": "application/json" };

  // 7. The widget's configuration, from the site, as the loader asks for it.
  await check("config", async () => {
    const r = await http.call(configUrl, { headers: { origin } });
    if (r.status === 200 && typeof r.json?.widgetId !== "string") {
      return fail(t("config.notSettings", { answer: answered(r) }), t("config.notSettingsHint"));
    }
    if (r.status === 200) {
      state.widget = "ok";
      state.signInOnly = r.json?.access === "signed-in";
      const p = corsProblem(r, origin);
      if (p) return fail(t("config.cors", { origin, problem: p }), t("hint.cors"));
      const access = t(state.signInOnly ? "config.signedIn" : "config.everyone");
      return ok(t("config.ok", { origin, name: r.json?.assistant?.name ?? "?", access }), { access: r.json?.access ?? "everyone" });
    }
    const code = r.json?.error?.code;
    if (code === "origin_not_allowed") {
      state.widget = "origin";
      return fail(t("config.notAllowed", { origin }), t("config.notAllowedHint"));
    }
    if (r.status === 404 && code === "not_found") {
      state.widget = "missing";
      return fail(t("config.missing", { widget }), t("config.missingHint"));
    }
    return fail(t("config.answered", { answer: answered(r) }), t("hint.proxyV1"));
  });
  if (state.widget === "missing") return summarize(report);

  // 8. A site that is not allowed gets nothing (checked on the configuration and on new sessions).
  await check("other-sites", async () => {
    const f = findings();
    const c = await http.call(configUrl, { headers: { origin: OTHER_SITE } });
    const s = await http.call(`${base}/v1/sessions`, { method: "POST", headers: { origin: OTHER_SITE, ...json }, body: JSON.stringify({ widgetId: widget }) });
    const site = OTHER_SITE;
    // Let in by the server itself, which names the site in its CORS header: "*" in Allowed websites.
    const open = [];
    for (const [what, r, accepted] of [
      [t("other.config"), c, 200],
      [t("other.session"), s, 201],
    ]) {
      const code = r.json?.error?.code;
      if (code === "origin_not_allowed") continue;
      // "Sign in first" means the site itself passed.
      if (r.status === accepted || code === "sign_in_required") {
        const acao = r.headers.get("access-control-allow-origin");
        if (acao === OTHER_SITE) open.push(what);
        else if (!acao) f.fail(t("other.noCors", { site, what }), t("other.noCorsHint"));
        else if (acao === "*") f.fail(t("other.star", { site, what }), t("hint.cors"));
        else f.warn(t("other.vary", { site, acao }), t("other.varyHint"));
      } else {
        f.warn(t("other.unchecked", { what, site, answer: answered(r) }), t("hint.later"));
      }
    }
    if (open.length) {
      const what = open.length > 1 ? t("both", { first: open.slice(0, -1).join(", "), last: open.at(-1) }) : open[0];
      f.warn(t("other.open", { site, what }), t("other.openHint"));
    }
    return f.result(t("other.ok"));
  });

  // 9. A visitor's session (no model cost), after the browser's CORS checks.
  await check("session", async () => {
    if (state.widget === "origin") return skip(t("session.skip", { origin, check: t("title.config") }));
    const f = findings();
    for (const [path, headers] of [
      ["/v1/sessions", ["content-type"]],
      ["/v1/conversations", ["authorization", "content-type"]],
    ]) {
      const p = await http.call(`${base}${path}`, {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": headers.join(", ") },
      });
      preflightProblems(f, p, origin, path, headers);
    }
    const s = await http.call(`${base}/v1/sessions`, { method: "POST", headers: { origin, ...json }, body: JSON.stringify({ widgetId: widget, ...(userToken ? { userToken } : {}) }) });
    const code = s.json?.error?.code;
    if (s.status === 201 && typeof s.json?.token === "string") {
      state.token = s.json.token;
      const p = corsProblem(s, origin);
      if (p) f.fail(t("session.cors", { problem: p }), t("hint.cors"));
      return f.result(t(s.json.subject?.kind === "user" ? "session.user" : "session.anonymous"));
    }
    if (code === "sign_in_required" && !userToken) {
      state.signInOnly = true;
      return f.result(t("session.signedInOnly"));
    }
    if (userToken && (code === "sign_in_required" || code === "unauthorized")) {
      f.fail(t("session.token", { reason: s.json?.error?.message }), t("session.tokenHint"));
    } else if (code === "origin_not_allowed") {
      f.fail(t("session.refused", { reason: s.json?.error?.message }), t("session.originHint"));
    } else if (s.status === 429) {
      f.warn(t("session.busy", { reason: s.json?.error?.message ?? t("session.rateLimited") }), t("hint.later"));
    } else {
      f.fail(t("session.answered", { answer: answered(s) }), t("hint.serverLog"));
    }
    return f.result("");
  });

  const auth = () => ({ origin, authorization: `Bearer ${state.token}` });
  const noSession = () => skip(state.signInOnly && !userToken ? t("session.needUser") : t("session.needSession", { check: t("title.session") }));

  // 10. Event streams reach the browser at once (no model call): the conversation stream says "ready" first.
  await check("streaming", async () => {
    if (!state.token) return noSession();
    return withConversation(http, base, auth(), async (id) => {
      const f = findings();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), STREAM_WAIT_MS);
      const started = performance.now();
      try {
        const res = await http.call(`${base}/v1/conversations/${enc(id)}/events`, { headers: { ...auth(), accept: "text/event-stream" }, stream: true, signal: ctrl.signal });
        if (res.status !== 200) return fail(t("stream.status", { status: res.status }), t("hint.proxyV1"));
        const type = res.headers.get("content-type") ?? "";
        if (!type.includes("text/event-stream")) f.fail(t("stream.type", { type: type || t("noContentType") }), t("stream.typeHint"));
        const p = corsProblem(res, origin);
        if (p) f.fail(t("stream.cors", { problem: p }), t("hint.cors"));
        const reader = res.body.getReader();
        const first = await reader.read();
        const ms = Math.round(performance.now() - started);
        reader.cancel().catch(() => {});
        if (first.done) return fail(t("stream.closed"), t("hint.buffer"));
        if (ms > STREAM_OK_MS) f.warn(t("stream.slow", { time: secs(ms) }), t("hint.buffer"));
        return f.result(t("stream.ok", { time: secs(ms) }), { firstDataMs: ms });
      } catch (err) {
        if (ctrl.signal.aborted) return fail(t("stream.none", { time: secs(STREAM_WAIT_MS) }), t("hint.buffer"), { firstDataMs: null });
        throw err;
      } finally {
        clearTimeout(timer);
        ctrl.abort();
      }
    });
  });

  // 11. One real question (only with --ask): costs one model call.
  if (ask) {
    await check("answer", async () => {
      if (!state.token) return noSession();
      return withConversation(http, base, auth(), (id) => askQuestion(http, base, auth(), id, ask));
    });
  }

  return summarize(report);
}

function scriptProblems(f, name, r, page) {
  const type = r.headers.get("content-type") ?? "";
  if (!/javascript|ecmascript/i.test(type)) f.fail(t("files.type", { name, type: type || t("noContentType") }), t("files.typeHint"));
  const corp = (r.headers.get("cross-origin-resource-policy") ?? "").toLowerCase();
  if (corp === "same-origin" || corp === "same-site") f.fail(t("files.corp", { name, corp }), t("files.corpHint"));
  const p = page && corsProblem(r, page);
  if (p) f.fail(t("files.cors", { name, problem: p }), t("files.corsHint"));
}

function preflightProblems(f, r, origin, path, headers) {
  if (r.status < 200 || r.status >= 300) {
    f.fail(t("preflight.answered", { path, answer: answered(r) }), t("preflight.answeredHint"));
    return;
  }
  const p = corsProblem(r, origin);
  if (p) f.fail(t("preflight.cors", { path, problem: p }), t("hint.cors"));
  const methods = (r.headers.get("access-control-allow-methods") ?? "").toUpperCase();
  if (methods && !/\bPOST\b|\*/.test(methods)) f.fail(t("preflight.post", { path }), t("hint.cors"));
  const allowed = (r.headers.get("access-control-allow-headers") ?? "").toLowerCase();
  const missing = headers.filter((h) => !allowed.includes(h) && !allowed.includes("*"));
  if (missing.length) f.fail(t("preflight.headers", { path, headers: missing.join(", ") }), t("hint.cors"));
}

/** Runs `fn` in a new conversation, then deletes it whatever happened. */
async function withConversation(http, base, auth, fn) {
  const c = await http.call(`${base}/v1/conversations`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "{}" });
  if (c.status !== 201 || typeof c.json?.id !== "string") return fail(t("conversation.start", { answer: answered(c) }), t("hint.serverLog"));
  const id = c.json.id;
  let result;
  try {
    result = await fn(id);
  } catch (err) {
    result = problem(err, http.timeoutMs);
  }
  const d = await http.call(`${base}/v1/conversations/${enc(id)}`, { method: "DELETE", headers: auth }).catch(() => null);
  if (d?.status !== 204) {
    const note = t("conversation.notDeleted", { id, answer: answered(d) });
    if (result.status === "OK") return warn(`${result.message}; ${note}`, t("conversation.deleteHint"), result.data);
    result = { ...result, message: `${result.message}; ${note}` };
  }
  return result;
}

async function askQuestion(http, base, auth, id, question) {
  const started = performance.now();
  const r = await http.call(`${base}/v1/conversations/${enc(id)}/runs`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ content: question }) });
  if (r.status !== 202 || typeof r.json?.run?.id !== "string") {
    return fail(t("answer.refused", { answer: answered(r) }), t([429, 503].includes(r.status) ? "answer.busyHint" : "hint.serverLog"));
  }
  const res = await http.call(`${base}/v1/runs/${enc(r.json.run.id)}/events`, { headers: { ...auth, accept: "text/event-stream" }, stream: true, signal: AbortSignal.timeout(ANSWER_WAIT_MS) });
  if (res.status !== 200) {
    res.body?.cancel().catch(() => {});
    return fail(t("answer.stream", { status: res.status }), t("hint.serverLog"));
  }
  const events = [];
  let end = null;
  try {
    for await (const frame of frames(res)) {
      let e;
      try {
        e = JSON.parse(frame.data);
      } catch {
        continue;
      }
      events.push({ type: e.type ?? frame.event, ts: e.ts, at: frame.at, data: e.data ?? {} });
      if (/^run\.(completed|failed|cancelled)$/.test(e.type)) {
        end = events.at(-1);
        break;
      }
    }
  } catch (err) {
    if (!["TimeoutError", "AbortError"].includes(err?.name)) throw Object.assign(new Error("stream failed"), { url: base, cause: err, requestFailed: true });
  }
  if (!end) return fail(t("answer.incomplete", { time: secs(ANSWER_WAIT_MS), events: t("answer.events", { n: events.length }) }), t("answer.incompleteHint"));
  const after = (type) => {
    const e = events.find((x) => x.type === type);
    return e ? Math.round(e.at - started) : null;
  };
  const message = events.find((e) => e.type === "message.completed")?.data?.message;
  const preview = typeof message?.content === "string" ? message.content.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const data = {
    firstEventMs: Math.round(events[0].at - started),
    firstTextMs: after("message.delta"),
    doneMs: Math.round(end.at - started),
    modelAlias: events.find((e) => e.type === "run.started")?.data?.modelAlias ?? null,
    mode: message?.mode ?? null,
    citations: Array.isArray(message?.citations) ? message.citations.length : 0,
    preview,
  };
  if (end.type === "run.failed") return fail(t("answer.failed", { code: end.data.code, message: end.data.message }), t("answer.failedHint"), data);
  if (end.type === "run.cancelled") return fail(t("answer.cancelled"), t("hint.serverLog"), data);
  const f = findings();
  if (burst(events)) {
    const written = Date.parse(end.ts) - Date.parse(events[0].ts);
    f.fail(t("answer.burst", { time: secs(written) }), t("hint.buffer"));
  }
  // Quotes only is a supported mode without a model: a warning that says so, with the marker scripts look for.
  if (data.mode === "quotes_fallback") f.warn(t("answer.quotes", { marker: QUOTES_ONLY_MARKER }), t("answer.quotesHint"));
  if (data.mode === "quotes_budget") f.warn(t("answer.budget"), t("answer.budgetHint"));
  const text = data.firstTextMs === null ? t("answer.noText") : t("answer.firstText", { time: secs(data.firstTextMs) });
  const sources = t("answer.sources", { n: data.citations });
  return f.result(t("answer.ok", { done: secs(data.doneMs), first: secs(data.firstEventMs), text, model: data.modelAlias ?? "?", sources }), data, true);
}

function summarize(report) {
  const count = (s) => report.checks.filter((c) => c.status === s).length;
  report.failures = count("FAIL");
  report.warnings = count("WARN");
  report.ok = report.failures === 0;
  return report;
}

/** One line per check, its name in the output's language; status words stay as in --json. */
export function formatText(report) {
  const titles = Object.keys(MESSAGES).filter((key) => key.startsWith("title."));
  const width = Math.max(15, ...titles.map((key) => t(key).length));
  const pad = " ".repeat(5 + 1 + width + 1);
  const header = report.widget ? t("text.headerWidget", { base: report.base, widget: report.widget, origin: report.origin }) : t("text.header", { base: report.base });
  const lines = [header, ""];
  for (const c of report.checks) {
    const title = MESSAGES[`title.${c.id}`] ? t(`title.${c.id}`) : c.title;
    lines.push(`${c.status.padEnd(5)} ${title.padEnd(width)} ${c.message}`);
    const preview = c.data?.preview;
    if (preview) lines.push(`${pad}"${preview}${preview.length >= 200 ? "..." : ""}"`);
    if (c.hint && (c.status === "FAIL" || c.status === "WARN")) lines.push(`${pad}${t("text.todo", { hint: c.hint })}`);
  }
  const counts = { failures: t("text.failures", { n: report.failures }), warnings: t("text.warnings", { n: report.warnings }) };
  lines.push("", report.failures || report.warnings ? t("text.result", counts) : t("text.passed"));
  if (report.version && (report.failures || report.warnings)) lines.push(t("text.requestIds", { prefix: report.requestIds.slice(0, -2) }));
  return lines.join("\n");
}

const BOOLEAN_OPTIONS = ["--json", "--help", "-h"];

/** parseArgs' complaint, as a text key and its values. */
function argumentProblem(err) {
  const option = /'(--?[\w-]+)/.exec(err?.message ?? "")?.[1];
  if (option && err.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") return ["args.unknownOption", { option }];
  if (option && err.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") return [BOOLEAN_OPTIONS.includes(option) ? "args.noValue" : "args.needsValue", { option }];
  return ["args.unclear", { reason: err?.message ?? String(err) }];
}

/** Options from the command line, then the SMOKE_* environment variables; `lang` is the output's language. */
export function readOptions(argv, env = {}) {
  const lang = chooseLanguage(argv, env);
  const wrong = (key, vars) => new UsageError(t(key, vars, lang), lang);
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        widget: { type: "string" },
        origin: { type: "string" },
        ask: { type: "string" },
        "user-token": { type: "string" },
        loader: { type: "string" },
        timeout: { type: "string" },
        json: { type: "boolean" },
        lang: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    throw wrong(...argumentProblem(err));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true, lang };
  const pick = (name, envName) => values[name] || env[envName] || undefined;
  const url = (raw, what) => {
    try {
      return normalBase(raw);
    } catch {
      throw wrong("args.notHttp", { what, raw });
    }
  };
  if (positionals.length > 1) throw wrong("args.oneAddress", { list: positionals.join(" ") });
  const rawBase = positionals[0] || env.SMOKE_URL;
  if (!rawBase) throw wrong("args.noAddress");
  const base = url(rawBase, t("args.serverAddress", {}, lang));
  const widget = pick("widget", "SMOKE_WIDGET");
  const rawOrigin = pick("origin", "SMOKE_ORIGIN");
  const origin = rawOrigin ? new URL(url(rawOrigin, "--origin")).origin : undefined;
  if (!widget !== !origin) throw wrong("args.widgetOrigin");
  const ask = pick("ask", "SMOKE_ASK");
  const userToken = pick("user-token", "SMOKE_USER_TOKEN");
  if ((ask || userToken) && !widget) throw wrong("args.needWidget");
  const rawLoader = pick("loader", "SMOKE_LOADER");
  if (rawLoader) url(rawLoader, "--loader");
  const loader = rawLoader ? new URL(rawLoader).href : undefined;
  const timeout = Number(pick("timeout", "SMOKE_TIMEOUT") ?? 10);
  if (!(timeout > 0 && timeout <= 600)) throw wrong("args.timeout");
  return { base, widget, origin, ask, userToken, loader, timeoutMs: timeout * 1000, json: Boolean(values.json) || env.SMOKE_JSON === "1", lang };
}

async function main() {
  let opts;
  try {
    opts = readOptions(process.argv.slice(2), process.env);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    console.error(`${err.message}\n\n${usage(err.lang)}`);
    process.exitCode = 2;
    return;
  }
  current = opts.lang;
  if (opts.help) {
    console.log(usage());
    return;
  }
  const report = await runChecks(opts);
  console.log(opts.json ? JSON.stringify(report, null, 2) : formatText(report));
  process.exitCode = report.failures ? 1 : 0;
}

const self = fileURLToPath(import.meta.url);
const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (process.platform === "win32" ? self.toLowerCase() === invoked.toLowerCase() : self === invoked) await main();
