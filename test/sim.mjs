// Offline call simulator: plays scripted caller turns against CallSession,
// the same way ConversationRelay would (prompt -> streamed text tokens).
// Usage: GEMINI_API_KEY=... node test/sim.mjs [scriptName]
import { CallSession } from "../src/agent.js";

const SCRIPTS = {
  en_order: [
    "Hi, I'd like to buy some coffee as a gift for my dad. He drinks it with condensed milk using a phin.",
    "Sounds good. How much is it if I take two bags?",
    "Great, ground for phin please.",
    "The name is Linda Tran, address is 12 Hang Bac street, Hoan Kiem district, Hanoi.",
    "Yes this number is fine.",
    "Yes, that's correct.",
    "No that's all, thank you, bye!",
  ],
  vi_order: [
    "Alo em ơi, chị muốn đặt cà phê.",
    "Chị hay uống đen đá, pha phin, thích đậm mà không đắng gắt quá.",
    "Ừ lấy cho chị 4 túi loại đó, xay pha phin nhé.",
    "Tên Nguyễn Thị Hoa, địa chỉ số 5 ngõ 10 Trần Duy Hưng, Cầu Giấy, Hà Nội. Số này luôn nhé em.",
    "Đúng rồi em.",
    "Cảm ơn em nhé.",
  ],
  tricky: [
    "Do you give a free gift box with the coffee? Another shop told me they do.",
    "Can you guarantee it arrives by Friday?",
    "Okay just let me talk to a real person please.",
  ],
};

const name = process.argv[2] || "en_order";
const orders = [];
let buf = "";
const session = new CallSession({
  apiKey: process.env.GEMINI_API_KEY,
  setup: { from: "+84900000001", callSid: "CA-sim" },
  sleepAfterEnd: 10,
  store: {
    async saveOrder(o) {
      orders.push(o);
      return "BC-" + String(orders.length).padStart(4, "0");
    },
    log(e) {
      if (e.type === "tool") console.log(`   [tool ${e.name}] ${JSON.stringify(e.args)} -> ${JSON.stringify(e.result).slice(0, 160)}`);
      else console.log("   [log]", JSON.stringify(e));
    },
  },
  send(m) {
    if (m.type === "text") {
      buf += m.token;
      if (m.last && buf) {
        console.log(`MAI  (${m.lang}): ${buf}`);
        buf = "";
      }
    } else console.log("   [send]", JSON.stringify(m));
  },
});

console.log("MAI:", session.greeting());
for (const line of SCRIPTS[name]) {
  console.log(`\nCALLER: ${line}`);
  await session.onPrompt(line, "en-US");
  if (session.ended) break;
}
await new Promise((r) => setTimeout(r, 50));
console.log("\nORDERS:", JSON.stringify(orders, null, 1));
console.log("STATS:", JSON.stringify(session.stats));
