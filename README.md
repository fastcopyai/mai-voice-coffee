# Mai: the phone line that answers for a small Vietnamese coffee roaster

**Twilio Voice AI Hackathon · Track 1: The Voice AI Agent**

Mai answers the phone for Bảo Châu Coffee, a family roaster in Buôn Ma Thuột, the coffee capital of Vietnam.
She recommends a coffee from how you drink it, quotes the exact price with the shop's real "buy 2, get 1" offer,
takes your name and address, reads the order back, and saves it. She switches between **English and Vietnamese**
mid-call, and hands you to a person when you ask.

> **Try it:** call **`PHONE_NUMBER_HERE`** and watch the order appear on the live board: **`BOARD_URL_HERE`**

## Why this exists

We sell coffee online with Facebook ads. In one week, 44 people tapped the "Call" button on our landing page and
**not one call was answered**: the shop is two people, the roaster is loud, and orders come in at 7am and 9pm.
Many of our customers are 40 to 60 years old and would rather talk than fill in a form. Mai is the
person who always picks up.

## How it works

```
Caller ──► Twilio number ──► POST /voice (TwiML <Connect><ConversationRelay>)
                                   │  speech-to-text (Deepgram en / Google vi), text-to-speech (ElevenLabs en / Google vi),
                                   │  turn-taking and barge-in are handled by ConversationRelay
                                   ▼
                     wss://…/ws  Cloudflare Worker (CallSession)
                                   │  streams each utterance to Gemini, streams tokens back to Twilio
                                   │  tools: switch_language · quote_order · place_order · transfer_to_human · end_call
                                   ▼
                     Workers KV (orders) ──► live order board (/)
```

* **Streaming, low latency.** Tokens are sent to ConversationRelay as they arrive (`last: false`), so Mai starts
  speaking after the first few words (first token usually 0.5 to 0.9 s in our tests, with thinking set to minimal).
* **Barge-in that the model understands.** On an `interrupt` message the current generation is aborted and the model's
  memory of its last turn is cut to `utteranceUntilInterrupt`, so Mai only "remembers" what the caller really heard.
* **Bilingual in one call.** When the caller speaks Vietnamese, the model calls `switch_language`, the Worker sends a
  ConversationRelay `language` message, and both recognition and voice switch to `vi-VN`.
* **Model failover.** If a model returns 429/503 or no first byte within 3.5 s, the same turn is retried on the next
  fast model. Each model has its own rate limit, so this also spreads load.
* **Hand-off.** `transfer_to_human` (or pressing 0) ends the relay session with `handoffData`; the `<Connect action>`
  callback dials the staff phone, or promises a call back and logs it.
* **Security.** Twilio webhooks are checked with `X-Twilio-Signature` (HMAC-SHA1) when `TWILIO_AUTH_TOKEN` is set.
  The public board masks phone numbers.

### Guardrails in code, not just in the prompt

Our first text chatbot once promised a customer a free gift box we do not have. So Mai's prices and promises are not
left to the model:

* `quote_order` computes the total and free bags in code; the prompt forbids doing arithmetic.
* The prompt lists the only offer, and forbids invented gifts, discounts and delivery dates.
* `place_order` **refuses to save** unless Mai's previous spoken turn read back the caller's name and address and the
  caller's reply to it was a clear yes (English or Vietnamese). The model cannot skip the read-back by setting
  `customer_confirmed: true`. See `confirmedReadBack()` in `src/agent.js` and the tests.

## Run it

```bash
npm install
echo "GEMINI_API_KEY=..." > .dev.vars
npm test                         # unit tests: pricing + read-back guardrail
node test/sim.mjs vi_order       # text-only call simulation (en_order, vi_order, tricky)
npx wrangler dev                 # local Worker; node test/relay_client.mjs fakes ConversationRelay
```

Deploy:

```bash
npx wrangler kv namespace create ORDERS     # put the id in wrangler.toml
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TWILIO_AUTH_TOKEN   # enables webhook signature checks
npx wrangler deploy
```

In the Twilio console set the phone number's **A call comes in** webhook to `https://<worker>/voice` (HTTP POST).
Optional vars: `STAFF_PHONE` (hand-off target), `PUBLIC_PHONE` (shown on the board), `EN_VOICE` (ElevenLabs voice id),
`RECORD_CALLS=1` with `TWILIO_ACCOUNT_SID` (record calls for demos).

## Notes

* Orders taken by this demo line go to a demo store, not to the shop's real order sheet.
* Prices are the shop's real retail prices (VND per 500 g bag).
* Built with help from Claude Code (AI pair programming).

MIT licensed.
