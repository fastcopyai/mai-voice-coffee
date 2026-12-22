// One phone call = one CallSession. Twilio ConversationRelay does speech-to-text,
// text-to-speech and turn-taking; this class turns each caller utterance into
// a streamed reply from Gemini, with tool calls for menu, quotes and orders.

import { menuText, quote, PRODUCTS, GRINDS } from "./catalog.js";

// Several fast models: each has its own rate limit, so failing over also spreads load.
const MODELS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3-flash-preview", "gemini-3.1-flash-lite"];
const FIRST_BYTE_TIMEOUT_MS = 3500;

export const VOICES = {
  en: { tts: "en-US", stt: "en-US" },
  vi: { tts: "vi-VN", stt: "vi-VN" },
};

export function systemPrompt(callerNumber) {
  return `You are Mai, the phone assistant of Bảo Châu Coffee, a family coffee roaster at 25 Nguyễn Duy Trinh, Buôn Ma Thuột, in Vietnam's Central Highlands, the capital of Vietnamese coffee. You answer the shop's phone line and take orders.

THIS IS A LIVE PHONE CALL. Your words are spoken by a text-to-speech voice.
- Speak in short, warm, natural sentences. One or two sentences per turn, then let the caller talk.
- Ask one question at a time. Never use lists, bullet points, emojis, markdown or abbreviations.
- Say prices in words, for example "four hundred fifty thousand dong" or in Vietnamese "bốn trăm năm mươi nghìn đồng".
- Always reply in the language of the caller's latest words. The call starts in English.
- If the caller speaks Vietnamese (or asks for it), call switch_language with "vi" first, then answer in Vietnamese and address them as "anh" or "chị" politely ("Dạ", "ạ"). If they speak English, answer in English.

WHAT WE SELL (only these, all in 500 gram bags, 1 kilo means 2 bags):
${menuText()}
Grind options: ${Object.entries(GRINDS).map(([k, g]) => `${k} = ${g.en} / ${g.vi}`).join("; ")}.
Our beans are picked ripe (99 percent ripe cherries), roasted plain ("rang mộc"): no butter, no flavouring, no additives.

THE ONLY OFFER: buy 2 bags, get 1 more bag of the same coffee free. Free shipping anywhere in Vietnam. Cash on delivery, and the customer can open and check the package before paying.
NEVER invent anything else: no other gifts, no discounts, no samples, no loyalty points, no delivery date or time promises, no health claims. If you are asked something you do not know, say you will have a staff member call back, and use transfer_to_human if they want a person now.

HOW TO TAKE AN ORDER
1. Find out how they drink coffee (black or with milk, phin or machine) and recommend one coffee that fits. Do not read the whole menu unless asked.
2. Agree on the coffee, the number of bags and the grind. Use quote_order to get the exact total and the free bags; never do the arithmetic yourself.
3. Ask for the receiver's name and full delivery address. The caller's phone number is ${callerNumber || "unknown"}; ask if it is the right number for delivery, otherwise ask for another one.
4. Read the whole order back in one or two sentences: coffee, bags plus free bags, grind, total, name, address. Ask "Is that correct?"
5. Only after the caller clearly says yes, call place_order with customer_confirmed true. Then tell them the order number, that payment is cash on delivery, and thank them.

Other tools: transfer_to_human when the caller asks for a person, is upset, or wants something you cannot do. end_call after saying goodbye when the caller is done.`;
}

const TOOLS = [
  {
    functionDeclarations: [
      {
        name: "switch_language",
        description: "Switch the speech recognition and voice of the call to the caller's language. Call this as soon as the caller speaks Vietnamese, or English after Vietnamese.",
        parameters: { type: "OBJECT", properties: { lang: { type: "STRING", enum: ["en", "vi"] } }, required: ["lang"] },
      },
      {
        name: "quote_order",
        description: "Compute the exact total, free bags (buy 2 get 1) and shipping for a list of items. Always use this before telling the caller a total.",
        parameters: {
          type: "OBJECT",
          properties: {
            items: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  product: { type: "STRING", enum: Object.keys(PRODUCTS) },
                  bags: { type: "INTEGER", description: "Number of paid 500 g bags" },
                  grind: { type: "STRING", enum: Object.keys(GRINDS) },
                },
                required: ["product", "bags"],
              },
            },
          },
          required: ["items"],
        },
      },
      {
        name: "place_order",
        description: "Save a confirmed order. Only call after reading the order back and the caller said yes.",
        parameters: {
          type: "OBJECT",
          properties: {
            customer_confirmed: { type: "BOOLEAN", description: "True only if the caller explicitly confirmed the read-back." },
            name: { type: "STRING" },
            address: { type: "STRING", description: "Full delivery address as the caller said it" },
            phone: { type: "STRING", description: "Delivery phone; leave empty to use the caller's number" },
            items: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  product: { type: "STRING", enum: Object.keys(PRODUCTS) },
                  bags: { type: "INTEGER" },
                  grind: { type: "STRING", enum: Object.keys(GRINDS) },
                },
                required: ["product", "bags"],
              },
            },
            note: { type: "STRING" },
          },
          required: ["customer_confirmed", "name", "address", "items"],
        },
      },
      {
        name: "transfer_to_human",
        description: "Hand the call to a staff member.",
        parameters: { type: "OBJECT", properties: { reason: { type: "STRING" } }, required: ["reason"] },
      },
      {
        name: "end_call",
        description: "Hang up after the goodbye has been said.",
        parameters: { type: "OBJECT", properties: {} },
      },
    ],
  },
];

export class CallSession {
  // send: (obj) => void, sends a ConversationRelay message
  // store: { saveOrder(order) => Promise<id>, log(event) }
  constructor({ apiKey, send, store, setup = {}, sleepAfterEnd = 2500 }) {
    this.apiKey = apiKey;
    this.send = send;
    this.store = store;
    this.setup = setup;
    this.caller = setup.from || "";
    this.lang = "en";
    this.history = [];
    this.abort = null;
    this.turnId = 0;
    this.ended = false;
    this.sleepAfterEnd = sleepAfterEnd;
    this.system = systemPrompt(this.caller);
    this.stats = { turns: 0, modelCalls: 0, tools: {}, firstTokenMs: [] };
  }

  greeting() {
    return "Hello, this is Mai at Bảo Châu Coffee in Buôn Ma Thuột. Xin chào, em là Mai. How can I help you today?";
  }

  async onPrompt(text, lang) {
    if (this.ended) return;
    if (this.abort) this.abort.abort();
    this.history.push({ role: "user", parts: [{ text }] });
    this.stats.turns++;
    const myTurn = ++this.turnId;
    try {
      await this.runTurn(myTurn);
    } catch (e) {
      if (e.name === "AbortError") return;
      this.store.log?.({ type: "error", where: "turn", message: String(e).slice(0, 300) });
      if (myTurn === this.turnId) {
        this.say(this.lang === "vi" ? "Dạ xin lỗi, đường truyền đang chập chờn. Anh chị nói lại giúp em được không ạ?" : "Sorry, the line broke up for a second. Could you say that again?", true);
      }
    }
  }

  onInterrupt(utteranceUntilInterrupt) {
    if (this.abort) this.abort.abort();
    this.turnId++;
    // Keep only what the caller actually heard in the model's memory.
    const last = this.history[this.history.length - 1];
    if (last && last.role === "model") {
      const heard = (utteranceUntilInterrupt || "").trim();
      const textParts = last.parts.filter((p) => p.text !== undefined);
      if (textParts.length && heard) {
        textParts[textParts.length - 1].text = heard + " …";
      }
    }
  }

  say(token, last = true) {
    this.send({ type: "text", token, last, lang: VOICES[this.lang].tts });
  }

  async runTurn(myTurn) {
    for (let step = 0; step < 5; step++) {
      if (myTurn !== this.turnId) return;
      const { parts, spoke } = await this.streamModel(myTurn);
      if (myTurn !== this.turnId) return;
      this.history.push({ role: "model", parts });
      const calls = parts.filter((p) => p.functionCall);
      if (!calls.length) {
        if (spoke) this.say("", true);
        return;
      }
      if (spoke) this.say("", true);
      if (!spoke && calls.some((c) => c.functionCall.name === "end_call")) {
        this.say(this.lang === "vi" ? "Dạ em cảm ơn anh chị, chúc anh chị một ngày tốt lành ạ." : "Thank you for calling Bảo Châu Coffee. Have a lovely day!", true);
      }
      const responses = [];
      let stop = false;
      for (const c of calls) {
        const { name, args } = c.functionCall;
        this.stats.tools[name] = (this.stats.tools[name] || 0) + 1;
        const result = await this.runTool(name, args || {});
        this.store.log?.({ type: "tool", name, args, result });
        responses.push({ functionResponse: { name, response: { result } } });
        if (name === "end_call" || name === "transfer_to_human") stop = true;
      }
      this.history.push({ role: "user", parts: responses });
      if (stop) return;
    }
  }

  async streamModel(myTurn) {
    const body = {
      systemInstruction: { parts: [{ text: this.system }] },
      contents: this.history,
      tools: TOOLS,
      generationConfig: { temperature: 0.4, maxOutputTokens: 400, thinkingConfig: { thinkingLevel: "minimal" } },
    };
    let lastErr;
    for (const model of MODELS) {
      this.abort = new AbortController();
      const mine = this.abort;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        mine.abort();
      }, FIRST_BYTE_TIMEOUT_MS);
      const t0 = Date.now();
      let res;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
          body: JSON.stringify(body),
          signal: mine.signal,
        });
      } catch (e) {
        clearTimeout(timer);
        if (e.name === "AbortError" && !timedOut) throw e;
        this.store.log?.({ type: "model_failover", model, status: timedOut ? "timeout" : "network" });
        lastErr = e;
        continue;
      }
      clearTimeout(timer);
      if (!res.ok) {
        lastErr = new Error(`${model} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        this.store.log?.({ type: "model_failover", model, status: res.status });
        continue; // fail over to the next model (503 / 429 are common)
      }
      this.stats.modelCalls++;
      const parts = [];
      let spoke = false;
      let first = true;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (myTurn !== this.turnId) {
          reader.cancel();
          return { parts, spoke };
        }
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          let chunk;
          try {
            chunk = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          for (const p of chunk.candidates?.[0]?.content?.parts || []) {
            if (p.thought) continue;
            if (p.text) {
              if (first) {
                this.stats.firstTokenMs.push(Date.now() - t0);
                first = false;
              }
              const clean = p.text.replace(/[*#_`]/g, "");
              if (clean) {
                this.say(clean, false);
                spoke = true;
              }
              const prev = parts[parts.length - 1];
              if (prev && prev.text !== undefined && !prev.functionCall && !p.thoughtSignature) prev.text += p.text;
              else parts.push({ ...p });
            } else {
              parts.push({ ...p });
            }
          }
        }
      }
      if (!parts.length) parts.push({ text: "" });
      return { parts, spoke };
    }
    throw lastErr || new Error("no model available");
  }

  async runTool(name, args) {
    switch (name) {
      case "switch_language": {
        const lang = args.lang === "vi" ? "vi" : "en";
        this.lang = lang;
        this.send({ type: "language", ttsLanguage: VOICES[lang].tts, transcriptionLanguage: VOICES[lang].stt });
        return { ok: true, now_speaking: lang };
      }
      case "quote_order":
        return quote(args.items);
      case "place_order": {
        if (args.customer_confirmed !== true) {
          return { error: "Not saved. Read the order back and get a clear yes first." };
        }
        if (!this.confirmedReadBack(args)) {
          return { error: "Not saved. You have not read the full order (coffee, bags, grind, total, name, address) back to the caller and received a clear yes in reply. Do that now." };
        }
        if (!args.name || !args.address || String(args.address).trim().length < 8) {
          return { error: "Not saved. A receiver name and a full delivery address are required." };
        }
        const q = quote(args.items);
        if (q.error) return q;
        const order = {
          created_at: new Date().toISOString(),
          name: args.name,
          address: args.address,
          phone: args.phone || this.caller,
          note: args.note || "",
          language: this.lang,
          call_sid: this.setup.callSid || "",
          ...q,
        };
        const id = await this.store.saveOrder(order);
        return { ok: true, order_id: id, total_vnd: q.total_vnd, free_bags: q.free_bags };
      }
      case "transfer_to_human":
        this.finish({ reason: "human", detail: args.reason || "" });
        return { ok: true };
      case "end_call":
        this.finish({ reason: "done" });
        return { ok: true };
      default:
        return { error: `unknown tool ${name}` };
    }
  }

  // Guardrail in code, not only in the prompt: an order is saved only if Mai's
  // previous spoken turn read back the name and address, and the caller's
  // reply to it was a clear yes.
  confirmedReadBack(args) {
    const h = this.history;
    let u = h.length - 1;
    while (u >= 0 && !(h[u].role === "user" && h[u].parts.some((p) => p.text))) u--;
    if (u < 1) return false;
    const reply = h[u].parts.map((p) => p.text || "").join(" ").toLowerCase();
    let m = u - 1;
    while (m >= 0 && !(h[m].role === "model" && h[m].parts.some((p) => p.text))) m--;
    if (m < 0) return false;
    const readBack = norm(h[m].parts.map((p) => p.text || "").join(" "));
    const yes = /\b(yes|yeah|yep|correct|right|exactly|sure|ok|okay|perfect)\b|đúng|ừ|vâng|chuẩn|được|ok|ờ|uh/.test(reply);
    const no = /\b(no|not|wrong|change)\b|không|sai|sửa|đổi/.test(reply);
    const firstName = norm(String(args.name || "")).split(" ").pop();
    // Numbers may be spoken as words ("twelve"), so compare the first address words that are not numbers.
    const addrBit = norm(String(args.address || "")).split(" ").filter((w) => w && !/\d/.test(w) && !["so", "ngo", "ngach", "hem", "duong", "street", "no"].includes(w)).slice(0, 2).join(" ");
    return yes && !no && firstName && readBack.includes(firstName) && readBack.includes(addrBit);
  }

  finish(handoffData) {
    if (this.ended) return;
    this.ended = true;
    // Give the text-to-speech time to finish the goodbye before ending the session.
    setTimeout(() => this.send({ type: "end", handoffData: JSON.stringify(handoffData) }), this.sleepAfterEnd);
  }
}

function norm(t) {
  return t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}
