/** Albanian: see types.ts. */
import type { ServerLanguage } from "./types.js";

export default {
  name: "Shqip",
  englishName: "Albanian",
  address: { default: "formal", informal: { takeoverGreeting: "Përshëndetje, jam {operator}. Si mund të të ndihmoj?" } },
  messages: {
    extractiveIntro: "Ja çfarë gjeta në burimet e disponueshme:",
    extractiveNothing:
      "Nuk gjeta asgjë për këtë temë në burimet që mund të konsultoj. Provoni ta riformuloni pyetjen ose drejtojuni zyrës përkatëse.",
    refusal: "Më vjen keq, nuk mund t'ju ndihmoj me këtë kërkesë.",
    failed: {
      model_error: "Shërbimi i inteligjencës artificiale nuk është i disponueshëm për momentin. Provoni sërish pas pak.",
      timeout: "Përgjigjja kërkoi shumë kohë. Provoni sërish.",
      internal_error: "Ndodhi një gabim gjatë përgjigjes. Provoni sërish.",
      executor_lost: "Përgjigjja u ndërpre. Provoni sërish.",
    },
    paused: "Asistenti është pezulluar për momentin. Provoni sërish më vonë.",
    filesOnly: "I dërgova këta skedarë pa pyetje. Thuaj shkurt për çfarë bëhet fjalë dhe pyet si mund të më ndihmosh.",
    handoff: "E kam përcjellë kërkesën tuaj te një operator. Do t'ju përgjigjemi sa më shpejt të jetë e mundur.",
    handoffOriginal: "Kërkesa juaj iu përcoll stafit. Ja mesazhi i stafit, në gjuhën origjinale:",
    guardrailRefusal: "Më vjen keq, nuk mund t'ju ndihmoj me këtë kërkesë. A mund t'ju ndihmoj me diçka tjetër?",
    guardrailSupport:
      "Duket se po kaloni një moment të vështirë. Nuk duhet ta përballoni vetëm: flisni me një person që i besoni ose, nëse jeni në rrezik, telefononi 112 ose një linjë mbështetjeje.",
    draftPlaceholder: "[për t'u verifikuar: data e dorëzimit]",
    draftNeedsModel: "Për të përgatitur një draft nevojitet një model gjuhësor: lidhni një te Modelet e IA (ose në konfigurimin e serverit).",
    draftNoVisitor: "Vizitori nuk ka shkruar ende asgjë.",
    draftNothingNew: "Vizitori nuk ka shkruar asgjë pas përgjigjes së fundit të ekipit.",
    draftFailed: "Modeli nuk ktheu asnjë draft. Provoni sërish ose kontrolloni modelin te Modelet e IA.",
    teamName: "Operator",
    takeoverGreeting: "Mirëdita, jam {operator}. Si mund t'ju ndihmoj?",
    officialStep: "Po kontrollohen faqet zyrtare",
    officialNotOnSite: "Ky informacion nuk gjendet në faqe: e kam marrë nga faqja e {source} ({link}).",
    quotesModeNotice: "Asistenti përgjigjet me pjesë nga burimet, pa shkruar një përmbledhje.",
    handoffCard: {
      question: "Dëshironi të flisni me një operator?",
      line: "Kërkesa i shkon stafit të zyrës.",
      yes: "Po, dua të flas me një operator",
      no: "Jo, dua të vazhdoj me asistentin",
      cancel: "Anulo kërkesën",
      busy: "Për momentin të gjithë operatorët janë të zënë. Mund të vazhdoni t'i shkruani këtu asistentit.",
    },
    handoffUnavailable: "Për momentin nuk ka askënd nga ekipi të disponueshëm.",
    nextAvailable: "Ekipi do të jetë sërish në dispozicion: {when}.",
    availableNow: "Një person nga ekipi është i disponueshëm tani.",
    availableUntil: "Një person nga ekipi është i disponueshëm deri në orën {time}.",
    handoffRecorded: "Ia përcolla kërkesën tuaj ekipit. Do të merrni përgjigje këtu kur ekipi të jetë sërish në dispozicion: {when}.",
    when: {
      at: { today: "sot në orën {time}", tomorrow: "nesër në orën {time}", weekday: "{weekday} në orën {time}", date: "{weekday}, më {date}, në orën {time}" },
      from: {
        today: "sot duke filluar nga ora {time}",
        tomorrow: "nesër në orën {time}",
        weekday: "{weekday} në orën {time}",
        date: "{weekday}, më {date}, në orën {time}",
      },
    },
    answersOnlyIn: "Përgjigjem vetëm në {languages}.",
    languageInList: "{language}",
    officialIn: "Teksti zyrtar në {language}: {refs}",
  },
  newAssistant: {
    greeting: "Si mund t'ju ndihmoj?",
    disclaimer: "Po flisni me një asistent të bazuar në inteligjencën artificiale, i cili mund të bëjë gabime: verifikoni informacionet e rëndësishme.",
  },
  seed: {
    assistantName: "Asistent",
    greeting: "Përshëndetje! Më pyesni çfarëdo për këtë produkt.",
    suggestions: ["Si vendoset asistenti në një faqe interneti?", "Si i njeh asistenti përdoruesit që kanë hyrë në llogari?", "Cilat modele të IA mbështeten?"],
    disclaimer: "Përgjigjet gjenerohen nga inteligjenca artificiale dhe mund të përmbajnë gabime. Verifikoni informacionet e rëndësishme.",
  },
} satisfies ServerLanguage;
