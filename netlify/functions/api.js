// Clash of Realms API. Variabel lingkungan Netlify: SUPABASE_URL dan SUPABASE_SERVICE_KEY
const U=process.env.SUPABASE_URL,K=process.env.SUPABASE_SERVICE_KEY;
const CATALOG={furuki:25000,gillingham:25000,tenzo:30000};
const MIN_ARENA_SEC=30,MIN_PRACTICE_SEC=25,MAX_PRACTICE_SEC=1800,PRACTICE_BP=100;
const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const out=(c,o)=>({statusCode:c,headers:{...CORS,'Content-Type':'application/json'},body:JSON.stringify(o)});
async function q(path,opt={}){
  const r=await fetch(U+'/rest/v1/'+path,{...opt,headers:{apikey:K,...(String(K).startsWith('eyJ')?{Authorization:'Bearer '+K}:{}),'Content-Type':'application/json',...(opt.headers||{})}});
  const t=await r.text();if(!r.ok)throw new Error(t);return t?JSON.parse(t):null;
}
const rankOf=async p=>1+(await q('players?select=id&or=('+encodeURIComponent('bp.gt.'+p.bp+',and(bp.eq.'+p.bp+',id.lt.'+p.id+')')+')')).length;
exports.handler=async ev=>{
  if(ev.httpMethod==='OPTIONS')return out(204,{});
  if(!U||!K)return out(500,{error:'Server belum dikonfigurasi',detail:'SUPABASE_URL atau SUPABASE_SERVICE_KEY belum diisi di Netlify'});
  if(ev.httpMethod!=='POST')return out(405,{error:'Metode tidak didukung'});
  let b;try{b=JSON.parse(ev.body||'{}')}catch{return out(400,{error:'Permintaan tidak valid'})}
  try{
    if(b.a==='rank')return out(200,{rows:await q('players?select=id,name,bp&order=bp.desc,id.asc')});
    const id=String(b.id||'').trim().toUpperCase();
    if(!/^RQ-[A-Z]{3}-\d{4}$/.test(id))return out(400,{error:'Format ID salah'});
    const [p]=await q('players?select=*&id=eq.'+id);
    if(!p)return out(404,{error:'ID tidak terdaftar'});
    if(b.a==='login')return out(200,{id,name:p.name,bp:p.bp,rank:await rankOf(p),heroes:p.heroes||[]});
    if(b.a==='buy'){
      const price=CATALOG[b.hero],have=p.heroes||[];
      if(!price)return out(400,{error:'Hero tidak dikenal'});
      if(have.includes(b.hero))return out(409,{error:'Hero sudah dimiliki'});
      if(p.bp<price)return out(409,{error:'BP tidak cukup'});
      const heroes=[...have,b.hero];
      const r=await q('players?id=eq.'+id+'&bp=eq.'+p.bp,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({bp:p.bp-price,heroes})});
      if(!r||!r.length)return out(409,{error:'Data berubah, coba beli lagi'});
      return out(200,{bp:r[0].bp,heroes,rank:await rankOf(r[0])});
    }
    if(b.a==='pstart'){await q('players?id=eq.'+id,{method:'PATCH',body:JSON.stringify({pstart:new Date().toISOString()})});return out(200,{ok:1})}
    if(b.a==='pend'){
      if(!p.pstart)return out(409,{error:'Practice belum dimulai'});
      const sec=(Date.now()-Date.parse(p.pstart))/1000;
      if(sec<MIN_PRACTICE_SEC)return out(409,{error:'Practice terlalu singkat'});
      if(sec>MAX_PRACTICE_SEC)return out(409,{error:'Sesi Practice kedaluwarsa'});
      const r=await q('players?id=eq.'+id+'&pstart=eq.'+encodeURIComponent(p.pstart),{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({bp:p.bp+PRACTICE_BP,pstart:null})});
      if(!r||!r.length)return out(409,{error:'Hadiah sudah diambil'});
      return out(200,{bp:r[0].bp,rank:await rankOf(r[0])});
    }
    if(b.a==='aopen'){
      const code='ARENA-'+Math.floor(1000+Math.random()*9000);
      await q('arenas',{method:'POST',body:JSON.stringify({code,judge:id})});
      return out(200,{code});
    }
    if(['ajoin','astart','aend'].includes(b.a)){
      const code=String(b.code||'').trim().toUpperCase();
      const [ar]=await q('arenas?select=*&code=eq.'+code);
      if(!ar||ar.done)return out(404,{error:'Ruangan tidak ditemukan atau sudah selesai'});
      if(b.a==='ajoin'){
        if(id===ar.judge)return out(409,{error:'Juri tidak boleh bertarung'});
        if(CATALOG[b.hero]&&!(p.heroes||[]).includes(b.hero))return out(403,{error:'Hero itu belum Anda miliki'});
        if(ar.a===id)return out(200,{role:'a'});
        if(ar.b===id)return out(200,{role:'b'});
        const role=!ar.a?'a':!ar.b?'b':null;
        if(!role)return out(409,{error:'Ruangan sudah penuh'});
        const r=await q('arenas?code=eq.'+code+'&'+role+'=is.null',{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({[role]:id})});
        if(!r||!r.length)return out(409,{error:'Slot sudah terisi, coba lagi'});
        return out(200,{role});
      }
      if(id!==ar.judge)return out(403,{error:'Hanya juri yang boleh'});
      if(b.a==='astart'){
        if(!ar.a||!ar.b)return out(409,{error:'Petarung belum lengkap'});
        await q('arenas?code=eq.'+code,{method:'PATCH',body:JSON.stringify({started:new Date().toISOString()})});
        return out(200,{ok:1});
      }
      if(!ar.started)return out(409,{error:'Pertandingan belum dimulai'});
      if((Date.now()-Date.parse(ar.started))/1000<MIN_ARENA_SEC)return out(409,{error:'Pertandingan terlalu singkat'});
      const win=b.winner==='b'?'b':'a',lose=win==='a'?'b':'a';
      const c=await q('arenas?code=eq.'+code+'&done=eq.false',{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({done:true})});
      if(!c||!c.length)return out(409,{error:'Hasil sudah dicatat'});
      const res={};
      for(const [r,add] of [[win,500],[lose,300]]){
        const [pl]=await q('players?select=*&id=eq.'+ar[r]);
        const u=await q('players?id=eq.'+pl.id,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({bp:pl.bp+add})});
        res[r]={id:pl.id,bp:u[0].bp,add};
      }
      return out(200,{win,res});
    }
    return out(400,{error:'Aksi tidak dikenal'});
  }catch(e){console.error(e.message);return out(500,{error:'Kesalahan server',detail:String(e.message).slice(0,140)})}
};
