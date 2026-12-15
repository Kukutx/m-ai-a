/** Romanian: see types.ts. */
import type { ServerLanguage } from "./types.js";

export default {
  name: "Română",
  englishName: "Romanian",
  address: { default: "formal", informal: { takeoverGreeting: "Bună, sunt {operator}. Cu ce te pot ajuta?" } },
  messages: {
    extractiveIntro: "Iată ce am găsit în sursele disponibile:",
    extractiveNothing:
      "Nu am găsit nimic despre acest subiect în sursele pe care le pot consulta. Încercați să reformulați întrebarea sau adresați-vă biroului competent.",
    refusal: "Îmi pare rău, nu vă pot ajuta cu această solicitare.",
    failed: {
      model_error: "Serviciul de inteligență artificială nu este disponibil momentan. Încercați din nou în curând.",
      timeout: "Răspunsul a durat prea mult. Încercați din nou.",
      internal_error: "A apărut o eroare în timpul răspunsului. Încercați din nou.",
      executor_lost: "Răspunsul s-a întrerupt. Încercați din nou.",
    },
    paused: "Asistentul este suspendat momentan. Încercați din nou mai târziu.",
    filesOnly: "Am trimis aceste fișiere fără o întrebare. Spune pe scurt despre ce este vorba și întreabă cum mă poți ajuta.",
    handoff: "Am transmis solicitarea dumneavoastră unui operator. Vă vom răspunde cât mai curând posibil.",
    handoffOriginal: "Solicitarea dumneavoastră a fost transmisă personalului. Iată mesajul său, în limba originală:",
    guardrailRefusal: "Îmi pare rău, nu vă pot ajuta cu această solicitare. Vă pot fi de folos cu altceva?",
    guardrailSupport:
      "Se pare că treceți printr-un moment dificil. Nu trebuie să treceți prin asta fără ajutor: vorbiți cu o persoană în care aveți încredere sau, dacă sunteți în pericol, sunați la 112 sau la un serviciu de sprijin emoțional.",
    draftPlaceholder: "[de verificat: data de livrare]",
    draftNeedsModel: "Pentru a pregăti o ciornă este nevoie de un model lingvistic: conectați unul în Modele de IA (sau în configurația serverului).",
    draftNoVisitor: "Vizitatorul nu a scris încă nimic.",
    draftNothingNew: "Vizitatorul nu a scris nimic după ultimul răspuns al echipei.",
    draftFailed: "Modelul nu a returnat o ciornă. Încercați din nou sau verificați modelul în Modele de IA.",
    teamName: "Operator",
    takeoverGreeting: "Bună ziua, sunt {operator}. Cu ce vă pot ajuta?",
    officialStep: "Se consultă site-urile oficiale",
    officialNotOnSite: "Această informație nu se află pe site: am preluat-o de pe site-ul {source} ({link}).",
    quotesModeNotice: "Asistentul răspunde cu pasaje din surse, fără a scrie un rezumat.",
    handoffCard: {
      question: "Doriți să vorbiți cu un operator?",
      line: "Solicitarea ajunge la personalul biroului.",
      yes: "Da, vreau să vorbesc cu un operator",
      no: "Nu, continui cu asistentul",
      cancel: "Anulați solicitarea",
      busy: "În acest moment toți operatorii sunt ocupați. Puteți continua să scrieți aici asistentului.",
    },
    handoffUnavailable: "Momentan nu este disponibil nimeni din echipă.",
    nextAvailable: "Echipa revine {when}.",
    availableNow: "O persoană din echipă este disponibilă acum.",
    availableUntil: "O persoană din echipă este disponibilă până la ora {time}.",
    handoffRecorded: "Am transmis solicitarea dumneavoastră echipei. Momentan nu este disponibil nimeni: vi se va răspunde aici {when}.",
    when: {
      at: { today: "astăzi la ora {time}", tomorrow: "mâine la ora {time}", weekday: "{weekday} la ora {time}", date: "{weekday}, {date}, la ora {time}" },
      from: { today: "astăzi, începând cu ora {time}", tomorrow: "mâine, începând cu ora {time}", weekday: "{weekday}, începând cu ora {time}", date: "{weekday}, {date}, începând cu ora {time}" },
    },
    answersOnlyIn: "Răspund doar în {languages}.",
    languageInList: "{language}",
    officialIn: "Textul oficial în limba {language}: {refs}",
  },
  newAssistant: {
    greeting: "Cu ce vă pot ajuta?",
    disclaimer: "Vorbiți cu un asistent bazat pe inteligență artificială, care poate face greșeli: verificați informațiile importante.",
  },
  seed: {
    assistantName: "Asistent",
    greeting: "Bună ziua! Întrebați-mă orice despre acest produs.",
    suggestions: ["Cum se integrează asistentul într-un site?", "Cum recunoaște asistentul utilizatorii autentificați?", "Ce modele de IA sunt acceptate?"],
    disclaimer: "Răspunsurile sunt generate de inteligența artificială și pot conține erori. Verificați informațiile importante.",
  },
} satisfies ServerLanguage;
