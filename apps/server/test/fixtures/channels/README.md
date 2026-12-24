Recorded payloads for the channel adapters, in each provider's documented format (numbers and ids are fictitious):

- `whatsapp-*.json`: WhatsApp Cloud API webhook payloads, as in Meta's
  [payload examples](https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples)
  (text, image, interactive button reply, reaction, status update).
- `telegram-*.json`: Telegram Bot API `Update` objects, with the fields of
  [Update](https://core.telegram.org/bots/api#update), [Message](https://core.telegram.org/bots/api#message) and
  [CallbackQuery](https://core.telegram.org/bots/api#callbackquery).

Tests replace the times with the current time where the reply window matters.
- `messenger-*.json`: Messenger Platform `messages` and `messaging_postbacks` webhooks (`object: "page"`, `entry[].messaging[]`), as in
  Meta's [messages webhook reference](https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messages)
  (text, quick reply, postback, image and file attachments, an echo with a read and a delivery, another Page).
- `instagram-*.json`: Instagram messaging webhooks (`object: "instagram"`), as in Meta's
  [webhook notification examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples)
  (text, quick reply, image attachment, an echo, a deleted and an unsupported message, a postback).
