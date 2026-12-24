/**
 * Small knowledge base used by `pnpm seed`, so a fresh install answers its own example questions at once, without a
 * model, in the language it speaks.
 */
import type { Language } from "../i18n/languages/index.js";

export interface DemoDoc {
  slug: string;
  title: string;
  content: string;
}

const EN: DemoDoc[] = [
  {
    slug: "embedding",
    title: "Embedding the assistant on a website",
    content: `# Embedding the assistant on a website

## The script tag
Add one script tag to any page, in any framework or CMS:

\`<script src="https://YOUR-SERVER/widget/loader.js" data-widget-id="wgt_..." async></script>\`

The loader is tiny. It shows the launcher button right away and downloads the full widget the first time a visitor opens the chat.

## Allowed websites
Every widget has a list of allowed origins, such as https://www.example.com. Requests from other websites are refused. Use * only for testing.

## Options
Optional attributes on the script tag: data-locale (for example zh or it), data-position (bottom-right or bottom-left), data-accent-color, data-open (open on load) and data-launcher="false" to hide the default button and open the chat from your own button.

## JavaScript API
After loading, window.MAiA offers open(), close(), toggle(), ask(question), setContext({ url, title, attributes }), identify(getUserToken) and on(event, handler).`,
  },
  {
    slug: "identity",
    title: "Signed-in users and private knowledge",
    content: `# Signed-in users and private knowledge

## Anonymous visitors
Without any setup, visitors are anonymous. They only get answers from knowledge marked public, and their chat history stays in their browser profile.

## Signed-in users
To recognise a signed-in user, your backend signs a short JSON Web Token with the widget's identity secret (HS256). Claims: sub (your user id, required), exp (required, at most one hour ahead), and optionally name, email and groups.

Pass a function that returns a fresh token: MAiA.identify(async () => (await fetch("/my-backend/assistant-token")).text()).

Any language that can sign a JWT works: Node.js, Python, Go, Java, C#, Ruby, Rust and others.

## Access groups
Every knowledge source has access tags. public is visible to everyone, users to any signed-in user, and any other tag only to users whose token lists it in groups. Filtering happens in the database before the AI sees anything, so restricted text can never leak into an answer for the wrong person.`,
  },
  {
    slug: "models",
    title: "Supported AI models",
    content: `# Supported AI models

## Providers
The server talks to Claude through the official Anthropic SDK, to any OpenAI-compatible endpoint (OpenAI, Azure OpenAI, Ollama, vLLM, LiteLLM, LM Studio and others), and has a built-in offline mode that answers by quoting the documentation.

## Aliases and failover
Assistants use a model alias such as standard, fast or private instead of a vendor model name. Each alias lists deployments in order. If the first one is unavailable before the answer starts, the next one takes over automatically. Change models in one configuration file, or connect them in the admin console under AI models, without touching assistants.

## Self-hosting
Everything runs with one Postgres database (with pgvector). No other infrastructure is needed. Point an alias at a local Ollama model to keep all data on your own servers.`,
  },
  {
    slug: "knowledge",
    title: "Adding knowledge",
    content: `# Adding knowledge

## Crawl a website
Create a knowledge source of type website (a start page; links on the same site are followed), sitemap (a sitemap.xml or llms.txt) or url (one page). The server crawls it in the background and keeps it up to date on a schedule or when you press sync. Pages that disappear are removed.

## Push documents
For content that is not on a public website, create a manual source and push documents with PUT /v1/admin/sources/{id}/documents from any system: a CMS, a ticketing tool, a docs build or a script. Sending the same externalId again replaces the document.

## Search
Answers use hybrid search: keyword search that works in many languages (including Chinese and Japanese) plus vector search when an embeddings model is configured. Every answer cites its sources with numbered links.`,
  },
];

const IT: DemoDoc[] = [
  {
    slug: "embedding",
    title: "Inserire l'assistente in un sito",
    content: `# Inserire l'assistente in un sito

## Il codice da incollare
L'assistente si inserisce in un sito con una riga di codice, in qualsiasi CMS o sistema di pubblicazione:

\`<script src="https://IL-TUO-SERVER/widget/loader.js" data-widget-id="wgt_..." async></script>\`

Il codice pronto si copia dalla console, in Widget, alla voce Incorpora. Va incollato subito prima di </body>, di solito una volta sola nel piè di pagina comune del sito. Il pulsante compare subito; la finestra della chat si carica solo quando il visitatore la apre, quindi la pagina non rallenta.

## Siti autorizzati
Ogni widget ha un elenco di siti autorizzati, per esempio https://www.example.com. Le richieste che arrivano da altri siti vengono rifiutate. Usa * soltanto per le prove.

## Opzioni
Sul tag script si possono aggiungere degli attributi: data-locale (per esempio it oppure en), data-position (bottom-right o bottom-left), data-accent-color, data-open (la chat si apre insieme alla pagina) e data-launcher="false", che nasconde il pulsante predefinito e fa aprire la chat da un pulsante del sito.

## API JavaScript
Dopo il caricamento, window.MAiA offre open(), close(), toggle(), ask(domanda), setContext({ url, title, attributes }), identify(getUserToken) e on(evento, funzione).`,
  },
  {
    slug: "identity",
    title: "Utenti autenticati e contenuti riservati",
    content: `# Utenti autenticati e contenuti riservati

## Visitatori anonimi
Senza alcuna configurazione i visitatori sono anonimi: ricevono risposte solo dai contenuti pubblici e la cronologia della chat resta nel loro browser.

## Come l'assistente riconosce gli utenti autenticati
Per riconoscere un utente autenticato, il server del sito firma un breve JSON Web Token con il segreto di identità del widget (HS256). Contiene sub (l'identificativo dell'utente, obbligatorio), exp (la scadenza, obbligatoria, al massimo entro un'ora) e, se servono, name, email e groups.

Alla chat si passa una funzione che restituisce un token nuovo: MAiA.identify(async () => (await fetch("/il-mio-server/token")).text()).

Va bene qualsiasi linguaggio capace di firmare un JWT: PHP, Node.js, Python, Java, C#, Go, Ruby e altri.

## Gruppi di accesso
Ogni fonte indica chi la può leggere: tutti, chi ha effettuato l'accesso oppure solo alcuni gruppi, quelli elencati in groups nel token. Il filtro avviene nel database, prima che l'intelligenza artificiale veda qualcosa: un testo riservato non può finire nella risposta data alla persona sbagliata.`,
  },
  {
    slug: "models",
    title: "Modelli di IA supportati",
    content: `# Modelli di IA supportati

## Fornitori
Sono supportati i modelli di IA Claude, con la libreria ufficiale di Anthropic, e quelli di qualsiasi servizio compatibile con OpenAI (OpenAI, Azure OpenAI, Ollama, vLLM, LiteLLM, LM Studio e altri). Senza un modello c'è una modalità integrata che risponde citando i contenuti della base di conoscenza.

## Alias e riserva
Gli assistenti non usano il nome di un modello ma un alias, come standard, fast o private. Ogni alias elenca uno o più modelli in ordine: se il primo non è disponibile prima che la risposta cominci, subentra da solo il successivo. I modelli si cambiano nella console, in Modelli di IA, o in un unico file di configurazione, senza toccare gli assistenti.

## Sui propri server
Tutto funziona con un solo database Postgres (con pgvector), senza altra infrastruttura. Con un alias che punta a un modello Ollama locale, tutti i dati restano sui propri server.`,
  },
  {
    slug: "knowledge",
    title: "Aggiungere contenuti alla base di conoscenza",
    content: `# Aggiungere contenuti alla base di conoscenza

## Leggere un sito web
Crea una fonte di tipo sito web (una pagina iniziale: il server segue i link dello stesso sito), Sitemap (un file sitemap.xml o llms.txt) oppure pagina singola. Il server legge le pagine da solo e le tiene aggiornate a intervalli regolari o quando premi Aggiorna ora. Le pagine che scompaiono dal sito vengono tolte.

## Inviare documenti
Per i contenuti che non si trovano su un sito pubblico, crea una fonte con testi aggiunti a mano o da un altro sistema e invia i documenti con PUT /v1/admin/sources/{id}/documents: da un CMS, da un gestionale o da uno script. Un documento inviato di nuovo con lo stesso externalId sostituisce il precedente.

## Ricerca
Le risposte usano una ricerca doppia: per parole chiave, in molte lingue, e per significato quando è configurato un modello di embedding. Ogni risposta indica le sue fonti con collegamenti numerati.`,
  },
];

const ZH: DemoDoc[] = [
  {
    slug: "embedding",
    title: "把助手嵌入网站",
    content: `# 把助手嵌入网站

## 如何嵌入：一行代码
在网站的任意页面加入一行代码即可嵌入助手，任何框架或 CMS 都适用：

\`<script src="https://YOUR-SERVER/widget/loader.js" data-widget-id="wgt_..." async></script>\`

现成的代码可以在控制台的“小组件”中复制。把它粘贴到 </body> 之前，通常只需在网站的公共页脚中粘贴一次。按钮会立即显示；完整的聊天窗口在访客第一次打开时才加载，不会拖慢页面。

## 允许的网站
每个小组件都有一份允许的网站列表，例如 https://www.example.com。来自其他网站的请求会被拒绝。* 只应在测试时使用。

## 选项
可以在 script 标签上添加属性：data-locale（例如 zh 或 it）、data-position（bottom-right 或 bottom-left）、data-accent-color、data-open（页面加载时打开聊天），以及 data-launcher="false"（隐藏默认按钮，由网站自己的按钮打开聊天）。

## JavaScript API
加载完成后，window.MAiA 提供 open()、close()、toggle()、ask(question)、setContext({ url, title, attributes })、identify(getUserToken) 和 on(event, handler)。`,
  },
  {
    slug: "identity",
    title: "已登录用户与受限内容",
    content: `# 已登录用户与受限内容

## 匿名访客
不做任何设置时，访客是匿名的：他们只能得到来自公开内容的回答，聊天记录保存在自己的浏览器中。

## 已登录用户如何使用
要识别已登录用户，网站的后端用小组件的身份密钥（HS256）签发一个简短的 JSON Web Token，其中包含 sub（用户 ID，必填）、exp（到期时间，必填，最长一小时），以及可选的 name、email 和 groups。

然后向聊天传入一个返回新令牌的函数：MAiA.identify(async () => (await fetch("/my-backend/assistant-token")).text())。

任何能签发 JWT 的语言都可以：Node.js、Python、Go、Java、C#、Ruby、PHP 等。

## 访问分组
每个知识来源都规定谁可以读取：所有人、已登录用户，或只限某些分组（令牌的 groups 中列出的分组）。筛选在数据库中完成，早于 AI 看到任何内容，因此受限文字不会出现在给错误对象的回答里。`,
  },
  {
    slug: "models",
    title: "支持的 AI 模型",
    content: `# 支持的 AI 模型

## 支持哪些 AI 模型
通过 Anthropic 官方 SDK 支持 Claude，也支持任何兼容 OpenAI 接口的服务（OpenAI、Azure OpenAI、Ollama、vLLM、LiteLLM、LM Studio 等）。没有连接模型时，内置的离线模式会直接引用知识库中的内容来回答。

## 别名与故障切换
助手使用 standard、fast 或 private 这样的别名，而不是具体的模型名称。每个别名按顺序列出一个或多个模型：如果第一个在回答开始前不可用，会自动换用下一个。更换模型只需在控制台的“AI 模型”中或在一个配置文件里修改，不必改动助手。

## 自行部署
整个系统只需要一个 Postgres 数据库（带 pgvector），不需要其他基础设施。把别名指向本地的 Ollama 模型，所有数据就都留在自己的服务器上。`,
  },
  {
    slug: "knowledge",
    title: "添加知识",
    content: `# 添加知识

## 读取网站
新建一个知识来源，类型可以是网站（从起始页开始，跟随同一网站的链接）、Sitemap（sitemap.xml 或 llms.txt）或单个页面。服务器在后台读取，并按计划或在你点击“同步”时更新。网站上已消失的页面会被移除。

## 发送文档
对于不在公开网站上的内容，请新建手动来源，并从任何系统（CMS、工单系统或脚本）用 PUT /v1/admin/sources/{id}/documents 发送文档。再次发送相同的 externalId 会替换原来的文档。

## 搜索
回答使用混合搜索：支持多种语言（包括中文和日文）的关键词搜索，以及在配置了嵌入模型时的向量搜索。每个回答都用带编号的链接标明来源。`,
  },
];

/**
 * The first setup's pages by language, the same ones (`slug`) in each: the console's languages. Another language is one
 * more entry here, with the questions its first assistant suggests (i18n/languages) answered by them without a model.
 */
export const DEMO_DOCS = { en: EN, it: IT, zh: ZH } satisfies Partial<Record<Language, DemoDoc[]>>;

/** Those of a language, else the English ones. */
export const demoDocs = (lang: Language): DemoDoc[] => (DEMO_DOCS as Partial<Record<Language, DemoDoc[]>>)[lang] ?? EN;
