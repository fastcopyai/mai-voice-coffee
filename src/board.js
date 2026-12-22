// Live order board: shows orders as Mai saves them during a call.
export function boardHtml({ phone }) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mai · Bảo Châu Coffee phone line</title>
<style>
:root{--bg:#f6f1ea;--ink:#2b1d14;--muted:#7a6656;--card:#fff;--accent:#8a4b22;--ok:#2f7a4a}
*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--ink)}
header{padding:28px 20px 12px;max-width:880px;margin:auto}
h1{margin:0;font-size:26px}p.lead{color:var(--muted);margin:6px 0 0}
.call{display:inline-block;margin-top:14px;background:var(--accent);color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600}
main{max-width:880px;margin:auto;padding:8px 20px 40px}
.empty{color:var(--muted);padding:30px 0}
.order{background:var(--card);border-radius:14px;padding:16px 18px;margin:12px 0;box-shadow:0 1px 3px rgba(0,0,0,.06);animation:in .5s ease}
.order.new{outline:3px solid var(--ok)}
.row{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
.id{font-weight:700}.total{font-weight:700;color:var(--accent)}
.meta{color:var(--muted);font-size:14px}
ul{margin:8px 0 0;padding-left:18px}
.tag{font-size:12px;background:#efe4d8;border-radius:6px;padding:2px 6px;margin-left:6px}
@keyframes in{from{opacity:0;transform:translateY(-6px)}to{opacity:1}}
</style></head><body>
<header>
<h1>☕ Mai, the Bảo Châu Coffee phone line</h1>
<p class="lead">An AI voice agent built on Twilio ConversationRelay. Call, speak English or Vietnamese, and watch your order land here in real time.</p>
${phone ? `<a class="call" href="tel:${phone}">Call ${phone}</a>` : ""}
</header>
<main><div id="list" class="empty">No orders yet. Call the number and order a bag of coffee.</div></main>
<script>
const seen=new Set();let first=true;
const vnd=n=>n.toLocaleString('en-US')+' ₫';
const grind={phin:'phin grind',machine:'espresso grind',whole:'whole bean'};
async function load(){
  try{
    const r=await fetch('/api/orders');const {orders}=await r.json();
    if(!orders.length)return;
    const el=document.getElementById('list');el.className='';
    el.innerHTML=orders.map(o=>{
      const isNew=!first&&!seen.has(o.id);
      const items=o.lines.map(l=>'<li>'+l.bags+' × '+l.name_en+' ('+l.name_vi+'), '+grind[l.grind]+(l.free_bags?' <b>+'+l.free_bags+' free</b>':'')+'</li>').join('');
      return '<div class="order'+(isNew?' new':'')+'"><div class="row"><span class="id">'+o.id+'<span class="tag">'+(o.language==='vi'?'Tiếng Việt':'English')+'</span></span><span class="total">'+vnd(o.total_vnd)+' · COD</span></div>'+
        '<div class="meta">'+new Date(o.created_at).toLocaleString()+' · '+esc(o.name)+' · '+esc(o.address)+' · '+esc(o.phone)+'</div><ul>'+items+'</ul></div>';
    }).join('');
    orders.forEach(o=>seen.add(o.id));first=false;
  }catch(e){}
}
function esc(s){return String(s||'').replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]))}
load();setInterval(load,2000);
</script></body></html>`;
}
