/**
 * The ready-made quick replies (1.0.51): an organization of the public sector gets, word for word, the set every
 * organization had before 1.0.55 (for a public office); any other the neutral one, in the same form of address.
 */
import { describe, expect, it } from "vitest";
import { examplesFor } from "../src/inbox/savedReplyExamples.js";

/** The set of 1.0.54, as it was written. */
const BEFORE = {
  "FORMAL": {
    "it": [
      {
        "title": "Verifico e rispondo",
        "body": "Grazie, verifico subito e le rispondo a breve."
      },
      {
        "title": "Serve un dettaglio",
        "body": "Per aiutarla mi serve un dettaglio in più: per quale servizio o pratica mi scrive?"
      },
      {
        "title": "Servizio online",
        "body": "Può fare la richiesta online dal sito, nella pagina del servizio: lì trova i passaggi e può allegare i documenti in modo sicuro."
      },
      {
        "title": "Appuntamento",
        "body": "Per questa pratica serve un appuntamento con l'ufficio: può prenotarlo dal sito. Se non trova una data utile, me lo scriva."
      },
      {
        "title": "Niente dati personali in chat",
        "body": "Per la sua sicurezza non scriva qui dati personali o documenti: li invii tramite il servizio online o all'ufficio."
      },
      {
        "title": "È ancora in linea?",
        "body": "È ancora in linea? Se ha bisogno, sono qui."
      },
      {
        "title": "Chiusura",
        "body": "La ringrazio per averci scritto. Se ha altre domande, ci trova qui. Buona giornata!"
      }
    ],
    "en": [
      {
        "title": "Checking",
        "body": "Thank you, I'm checking now and will get back to you shortly."
      },
      {
        "title": "Need a detail",
        "body": "To help you I need one more detail: which service or application is this about?"
      },
      {
        "title": "Online service",
        "body": "You can apply online on our website, on the service's page: it lists the steps and lets you attach documents securely."
      },
      {
        "title": "Appointment",
        "body": "This needs an appointment with the office: you can book one on our website. If no date suits you, let me know."
      },
      {
        "title": "No personal data in chat",
        "body": "For your safety, please don't write personal data or documents here: send them through the online service or to the office."
      },
      {
        "title": "Still there?",
        "body": "Are you still there? If you need anything, I'm here."
      },
      {
        "title": "Closing",
        "body": "Thank you for writing to us. If you have other questions, we're here. Have a good day!"
      }
    ],
    "zh": [
      {
        "title": "正在核实",
        "body": "谢谢，我马上核实，稍后回复您。"
      },
      {
        "title": "需要更多信息",
        "body": "为了帮到您，还需要一点信息：您咨询的是哪项服务或哪件事务？"
      },
      {
        "title": "在线办理",
        "body": "您可以在网站上该服务的页面在线申请，页面上有办理步骤，也可以安全地上传材料。"
      },
      {
        "title": "预约",
        "body": "这项事务需要先预约办理，可以在网站上预约。如果没有合适的时间，请告诉我。"
      },
      {
        "title": "请勿在聊天中发送个人信息",
        "body": "为了您的安全，请不要在这里发送个人信息或证件，请通过在线服务或到窗口提交。"
      },
      {
        "title": "还在吗",
        "body": "请问您还在吗？如有需要，我在这里。"
      },
      {
        "title": "结束语",
        "body": "感谢您的来信。如有其他问题，随时在这里联系我们。祝您愉快！"
      }
    ]
  },
  "INFORMAL": {
    "it": [
      {
        "title": "Verifico e rispondo",
        "body": "Grazie, verifico subito e ti rispondo a breve."
      },
      {
        "title": "Serve un dettaglio",
        "body": "Per aiutarti mi serve un dettaglio in più: per quale servizio o pratica mi scrivi?"
      },
      {
        "title": "Servizio online",
        "body": "Puoi fare la richiesta online dal sito, nella pagina del servizio: lì trovi i passaggi e puoi allegare i documenti in modo sicuro."
      },
      {
        "title": "Appuntamento",
        "body": "Per questa pratica serve un appuntamento con l'ufficio: puoi prenotarlo dal sito. Se non trovi una data utile, scrivimelo."
      },
      {
        "title": "Niente dati personali in chat",
        "body": "Per la tua sicurezza non scrivere qui dati personali o documenti: inviali tramite il servizio online o all'ufficio."
      },
      {
        "title": "Sei ancora in linea?",
        "body": "Sei ancora in linea? Se hai bisogno, sono qui."
      },
      {
        "title": "Chiusura",
        "body": "Grazie per averci scritto. Se hai altre domande, ci trovi qui. Buona giornata!"
      }
    ],
    "zh": [
      {
        "title": "正在核实",
        "body": "谢谢，我马上核实，稍后回复你。"
      },
      {
        "title": "需要更多信息",
        "body": "为了帮到你，还需要一点信息：你咨询的是哪项服务或哪件事务？"
      },
      {
        "title": "在线办理",
        "body": "你可以在网站上该服务的页面在线申请，页面上有办理步骤，也可以安全地上传材料。"
      },
      {
        "title": "预约",
        "body": "这项事务需要先预约办理，可以在网站上预约。如果没有合适的时间，请告诉我。"
      },
      {
        "title": "请勿在聊天中发送个人信息",
        "body": "为了你的安全，请不要在这里发送个人信息或证件，请通过在线服务或到窗口提交。"
      },
      {
        "title": "还在吗",
        "body": "你还在吗？如有需要，我在这里。"
      },
      {
        "title": "结束语",
        "body": "感谢你的来信。如有其他问题，随时在这里联系我们。祝你愉快！"
      }
    ]
  }
} as const;

describe("ready-made quick replies", () => {
  it("gives a public administration the set it had, byte for byte, in each form of address", () => {
    expect(examplesFor("it", "formal", "public")).toEqual(BEFORE.FORMAL.it);
    expect(examplesFor("en", "formal", "public")).toEqual(BEFORE.FORMAL.en);
    expect(examplesFor("en", "informal", "public")).toEqual(BEFORE.FORMAL.en);
    expect(examplesFor("zh", "formal", "public")).toEqual(BEFORE.FORMAL.zh);
    expect(examplesFor("it", "informal", "public")).toEqual(BEFORE.INFORMAL.it);
    expect(examplesFor("zh", "informal", "public")).toEqual(BEFORE.INFORMAL.zh);
    // Italian's usual form is tu: the default is the informal set.
    expect(examplesFor("it", "default", "public")).toEqual(BEFORE.INFORMAL.it);
  });

  it("gives any other organization neutral words: no office and no online service of a public body", () => {
    for (const language of ["it", "en", "zh"] as const)
      for (const address of ["formal", "informal", "default"] as const) {
        const list = examplesFor(language, address);
        expect(list, `${language} ${address}`).toHaveLength(7);
        expect(JSON.stringify(list), `${language} ${address}`).not.toMatch(/ufficio|pratica|servizio online|office|online service|application|窗口|事务|在线办理/i);
        expect(examplesFor(language, address, "general")).toEqual(list);
      }
    // The same form of address as the public set: Lei and 您 formal, tu and 你 informal.
    expect(examplesFor("it", "formal").map((e) => e.body).join(" ")).not.toMatch(/\b(ti|tuo|tua|puoi|hai|scrivi|trovi)\b/);
    expect(examplesFor("it", "informal").map((e) => e.body).join(" ")).not.toMatch(/\b(le|sua|può|ha|scriva|trova)\b/);
    expect(examplesFor("zh", "formal").map((e) => e.body).join("")).not.toContain("你");
    expect(examplesFor("zh", "informal").map((e) => e.body).join("")).not.toContain("您");
  });
});
