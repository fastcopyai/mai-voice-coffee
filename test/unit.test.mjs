import test from "node:test";
import assert from "node:assert/strict";
import { quote } from "../src/catalog.js";
import { CallSession } from "../src/agent.js";

test("buy 2 get 1: free bags and total come from code, not from the model", () => {
  const q = quote([{ product: "robusta_clc", bags: 2, grind: "phin" }, { product: "arabica_cau_dat", bags: 5 }]);
  assert.equal(q.free_bags, 1 + 2);
  assert.equal(q.total_vnd, 2 * 450000 + 5 * 690000);
  assert.equal(q.shipping, 0);
  assert.equal(q.lines[1].grind, "phin"); // default grind
});

test("unknown products are rejected", () => {
  assert.ok(quote([{ product: "gift_box", bags: 1 }]).error);
});

function session(modelSaid, callerSaid) {
  const s = new CallSession({ send() {}, store: { saveOrder: async () => "BC-0001" } });
  s.history = [
    { role: "user", parts: [{ text: "I want coffee" }] },
    { role: "model", parts: [{ text: modelSaid }] },
    { role: "user", parts: [{ text: callerSaid }] },
  ];
  return s;
}
const order = { customer_confirmed: true, name: "Linda Tran", address: "12 Hang Bac street, Hoan Kiem, Hanoi", items: [{ product: "robusta_clc", bags: 2 }] };

test("order is saved only after a read-back and a yes", async () => {
  const ok = session("So that is two bags for Linda Tran at twelve Hang Bac street, Hoan Kiem. Is that correct?", "Yes, that's right");
  assert.equal((await ok.runTool("place_order", order)).order_id, "BC-0001");
});

test("no read-back -> not saved, even if the model says customer_confirmed", async () => {
  const s = session("Is the number you are calling from okay for delivery?", "Yes this number is fine");
  assert.ok((await s.runTool("place_order", order)).error);
});

test("caller corrects the read-back -> not saved", async () => {
  const s = session("Linda Tran at twelve Hang Bac street, Hoan Kiem. Correct?", "No, change it to three bags");
  assert.ok((await s.runTool("place_order", order)).error);
});

test("Vietnamese read-back and confirmation", async () => {
  const s = session("Em xác nhận: chị Nguyễn Thị Hoa, số 5 ngõ 10 Trần Duy Hưng, Cầu Giấy. Đúng chưa ạ?", "Đúng rồi em");
  const r = await s.runTool("place_order", { ...order, name: "Nguyễn Thị Hoa", address: "số 5 ngõ 10 Trần Duy Hưng, Cầu Giấy, Hà Nội" });
  assert.equal(r.order_id, "BC-0001");
});
