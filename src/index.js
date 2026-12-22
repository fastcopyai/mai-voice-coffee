// Cloudflare Worker: Twilio voice webhook + ConversationRelay WebSocket + live order board.
import { CallSession } from "./agent.js";
import { PRODUCTS } from "./catalog.js";
import { boardHtml } from "./board.js";

const xml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const host = url.host;

    if (url.pathname === "/ws") return handleWebSocket(request, env, ctx);

    if (url.pathname === "/voice" && request.method === "POST") {
      const form = await request.formData();
      if (!(await validTwilio(request, url, form, env))) return new Response("bad signature", { status: 403 });
      const greeting = new CallSession({ send() {}, store: {} }).greeting();
      const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="https://${host}/after">
    <ConversationRelay url="wss://${host}/ws" welcomeGreeting="${xml(greeting)}" language="en-US"
      ttsProvider="ElevenLabs"${env.EN_VOICE ? ` voice="${xml(env.EN_VOICE)}"` : ""} transcriptionProvider="Deepgram" speechModel="nova-3-general"
      interruptible="speech" dtmfDetection="true" hints="Bảo Châu, Robusta, Arabica, Cầu Đất, Honey, phin, Buôn Ma Thuột">
      <Language code="vi-VN" ttsProvider="Google" voice="vi-VN-Neural2-A" transcriptionProvider="Google" speechModel="telephony" />
    </ConversationRelay>
  </Connect>
</Response>`;
      return new Response(twiml, { headers: { "content-type": "text/xml" } });
    }

    if (url.pathname === "/after" && request.method === "POST") {
      const form = await request.formData();
      if (!(await validTwilio(request, url, form, env))) return new Response("bad signature", { status: 403 });
      let data = {};
      try {
        data = JSON.parse(form.get("HandoffData") || "{}");
      } catch {}
      let body;
      if (data.reason === "human" && env.STAFF_PHONE) {
        body = `<Say voice="Google.en-US-Neural2-F">Connecting you to our staff now.</Say><Dial timeout="25">${xml(env.STAFF_PHONE)}</Dial><Say voice="Google.en-US-Neural2-F">Sorry, nobody is free right now. We will call you back soon. Goodbye.</Say>`;
      } else if (data.reason === "human") {
        body = `<Say voice="Google.en-US-Neural2-F">Our staff will call you back on this number very soon. Thank you, goodbye.</Say>`;
        ctx.waitUntil(saveCallback(env, form.get("CallSid"), data.detail));
      } else {
        body = "";
      }
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}<Hangup/></Response>`, { headers: { "content-type": "text/xml" } });
    }

    if (url.pathname === "/api/orders") {
      const list = await env.ORDERS.list({ prefix: "order:", limit: 50 });
      const orders = [];
      for (const k of list.keys.reverse()) {
        const o = await env.ORDERS.get(k.name, "json");
        if (o) orders.push(publicOrder(o));
      }
      return Response.json({ orders, products: PRODUCTS });
    }

    if (url.pathname === "/" || url.pathname === "/board") {
      return new Response(boardHtml({ phone: env.PUBLIC_PHONE || "" }), { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    return new Response("not found", { status: 404 });
  },
};

// The board is public (judges watch orders arrive), so it never shows full phone numbers.
function publicOrder(o) {
  const p = String(o.phone || "");
  return { ...o, phone: p ? "•••• " + p.slice(-3) : "", call_sid: undefined };
}

async function saveCallback(env, callSid, detail) {
  await env.ORDERS.put(`callback:${Date.now()}`, JSON.stringify({ callSid, detail, at: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 30 });
}

function handleWebSocket(request, env, ctx) {
  if (request.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();

  let session = null;
  const events = [];
  const send = (m) => {
    try {
      server.send(JSON.stringify(m));
    } catch {}
  };
  const store = {
    async saveOrder(order) {
      const n = (Number(await env.ORDERS.get("counter")) || 0) + 1;
      await env.ORDERS.put("counter", String(n));
      const id = "BC-" + String(n).padStart(4, "0");
      await env.ORDERS.put(`order:${Date.now()}`, JSON.stringify({ id, ...order }), { expirationTtl: 60 * 60 * 24 * 90 });
      return id;
    },
    log(e) {
      events.push({ t: Date.now(), ...e });
      console.log(JSON.stringify(e));
    },
  };

  server.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    switch (msg.type) {
      case "setup":
        session = new CallSession({ apiKey: env.GEMINI_API_KEY, send, store, setup: msg });
        console.log(JSON.stringify({ type: "call_start", callSid: msg.callSid, direction: msg.direction }));
        if (env.RECORD_CALLS === "1" && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) ctx.waitUntil(startRecording(env, msg.callSid));
        break;
      case "prompt":
        if (session) ctx.waitUntil(session.onPrompt(msg.voicePrompt, msg.lang));
        break;
      case "interrupt":
        session?.onInterrupt(msg.utteranceUntilInterrupt);
        break;
      case "dtmf":
        if (session && msg.digit === "0") ctx.waitUntil(session.runTool("transfer_to_human", { reason: "caller pressed 0" }));
        break;
      case "error":
        console.log(JSON.stringify({ type: "relay_error", description: msg.description }));
        break;
    }
  });
  server.addEventListener("close", () => {
    if (session) console.log(JSON.stringify({ type: "call_end", stats: session.stats }));
  });

  return new Response(null, { status: 101, webSocket: client });
}

// https://www.twilio.com/docs/usage/security#validating-requests
async function validTwilio(request, url, form, env) {
  if (!env.TWILIO_AUTH_TOKEN) return true; // local development
  const sig = request.headers.get("X-Twilio-Signature") || "";
  const keys = [...form.keys()].sort();
  let data = url.toString();
  for (const k of keys) data += k + form.get(k);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.TWILIO_AUTH_TOKEN), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return expected === sig;
}

// Optional (RECORD_CALLS=1): record the call with Twilio, used to make the demo video.
async function startRecording(env, callSid) {
  const auth = btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`);
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls/${callSid}/Recordings.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "content-type": "application/x-www-form-urlencoded" },
    body: "RecordingChannels=dual",
  });
  console.log(JSON.stringify({ type: "recording", status: r.status }));
}
