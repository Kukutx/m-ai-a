/** Slovenian: see types.ts. */
import type { ServerLanguage } from "./types.js";

export default {
  name: "Slovenščina",
  englishName: "Slovenian",
  address: { default: "formal", informal: { takeoverGreeting: "Živjo, sem {operator}. Kako ti lahko pomagam?" } },
  messages: {
    extractiveIntro: "V razpoložljivih virih je navedeno naslednje:",
    extractiveNothing:
      "V virih, ki so mi na voljo, o tej temi ni podatkov. Poskusite drugače oblikovati vprašanje ali se obrnite na pristojni urad.",
    refusal: "Žal vam pri tej zahtevi ne morem pomagati.",
    failed: {
      model_error: "Storitev umetne inteligence trenutno ni na voljo. Poskusite znova čez nekaj trenutkov.",
      timeout: "Odgovor je trajal predolgo. Poskusite znova.",
      internal_error: "Med pripravo odgovora je prišlo do napake. Poskusite znova.",
      executor_lost: "Odgovor je bil prekinjen. Poskusite znova.",
    },
    paused: "Pomočnik je trenutno začasno ustavljen. Poskusite znova pozneje.",
    filesOnly: "Pošiljam te datoteke brez vprašanja. Na kratko povej, o čem govorijo, in vprašaj, kako mi lahko pomagaš.",
    handoff: "Vaša zahteva je bila posredovana operaterju. Odgovorili vam bomo v najkrajšem možnem času.",
    handoffOriginal: "Vaša zahteva je bila posredovana osebju. Tukaj je njihovo sporočilo v izvirnem jeziku:",
    guardrailRefusal: "Žal vam pri tej zahtevi ne morem pomagati. Vam lahko pomagam kako drugače?",
    guardrailSupport:
      "Zdi se, da preživljate težko obdobje. S tem se vam ni treba spopadati brez pomoči: pogovorite se z osebo, ki ji zaupate, ali, če ste v nevarnosti, pokličite 112 ali telefon za pomoč v stiski.",
    draftPlaceholder: "[preveriti: datum dostave]",
    draftNeedsModel: "Za pripravo osnutka je potreben jezikovni model: povežite ga v razdelku z modeli UI (ali v konfiguraciji strežnika).",
    draftNoVisitor: "Obiskovalec še ni ničesar napisal.",
    draftNothingNew: "Obiskovalec po zadnjem odgovoru ekipe ni napisal ničesar.",
    draftFailed: "Model ni vrnil osnutka. Poskusite znova ali preverite model v razdelku z modeli UI.",
    teamName: "Operater",
    takeoverGreeting: "Dober dan, sem {operator}. Kako vam lahko pomagam?",
    officialStep: "Preverjanje uradnih spletnih mest",
    officialNotOnSite: "Te informacije ni na spletnem mestu: vzeta je s spletnega mesta {source} ({link}).",
    quotesModeNotice: "Pomočnik odgovarja z odlomki iz virov, brez povzetka.",
    handoffCard: {
      question: "Bi se želeli pogovoriti z operaterjem?",
      line: "Zahteva bo posredovana osebju urada.",
      yes: "Da, pogovor z operaterjem",
      no: "Ne, nadaljuj s pomočnikom",
      cancel: "Prekliči zahtevo",
      busy: "Trenutno so vsi operaterji zasedeni. Tukaj lahko še naprej pišete pomočniku.",
    },
    handoffUnavailable: "Trenutno ni na voljo nikogar iz ekipe.",
    nextAvailable: "Ekipa bo spet na voljo: {when}.",
    availableNow: "Član ekipe je zdaj na voljo.",
    availableUntil: "Član ekipe je na voljo do {time}.",
    handoffRecorded: "Vašo zahtevo smo posredovali ekipi. Trenutno ni na voljo nikogar. Odgovor lahko pričakujete tukaj ({when}).",
    when: {
      at: { today: "danes ob {time}", tomorrow: "jutri ob {time}", weekday: "{weekday} ob {time}", date: "{weekday}, {date}, ob {time}" },
      from: { today: "danes od {time}", tomorrow: "jutri od {time}", weekday: "{weekday} od {time}", date: "{weekday}, {date}, od {time}" },
    },
    answersOnlyIn: "Odgovarjam samo v teh jezikih: {languages}.",
    languageInList: "{language}",
    officialIn: "Uradno besedilo ({language}): {refs}",
  },
  newAssistant: {
    greeting: "Kako vam lahko pomagam?",
    disclaimer: "Pogovarjate se s pomočnikom, ki temelji na umetni inteligenci in se lahko zmoti: preverite pomembne informacije.",
  },
  seed: {
    assistantName: "Pomočnik",
    greeting: "Pozdravljeni! Vprašajte me karkoli o tem izdelku.",
    suggestions: ["Kako vključim pomočnika v spletno mesto?", "Kako pomočnik prepozna prijavljene uporabnike?", "Kateri modeli UI so podprti?"],
    disclaimer: "Odgovore ustvarja umetna inteligenca in lahko vsebujejo napake. Preverite pomembne informacije.",
  },
} satisfies ServerLanguage;
