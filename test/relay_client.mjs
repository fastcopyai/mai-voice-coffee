// Pretends to be Twilio ConversationRelay: connects to /ws, sends setup + prompts, prints replies.
import WebSocket from "ws";
const url = process.argv[2] || "ws://127.0.0.1:8787/ws";
const turns = ["Hi, do you sell Arabica?", "Two bags, whole bean please. How much?"];
const ws = new WebSocket(url);
let buf = "", i = 0;
const next = () => { if (i < turns.length) { const t = turns[i++]; console.log("CALLER:", t); ws.send(JSON.stringify({ type: "prompt", voicePrompt: t, lang: "en-US", last: true })); } else { ws.close(); } };
ws.on("open", () => { ws.send(JSON.stringify({ type: "setup", callSid: "CAtest", from: "+15550001111", to: "+15550002222", direction: "inbound" })); setTimeout(next, 200); });
ws.on("message", (d) => { const m = JSON.parse(d); if (m.type === "text") { buf += m.token; if (m.last && buf) { console.log("MAI:", buf); buf = ""; setTimeout(next, 300); } } else console.log("MSG", m); });
ws.on("close", () => process.exit(0));
setTimeout(() => { console.log("timeout"); process.exit(1); }, 60000);
