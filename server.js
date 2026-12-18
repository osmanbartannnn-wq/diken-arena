const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{WebSocketServer}=require('ws');
const W=5000,PORT=process.env.PORT||3000,KEY=process.env.ADMIN_KEY||'',DT=1.5,ROOMS=77,ROUND=20*60*1000,BOTS=8,GOLD_RATE=3000,ADMIN_MULT=3.4;
if(!KEY)console.log('ADMIN_KEY ayarlı değil: admin paneli ve Gold kapalı.');
const html=fs.readFileSync(path.join(__dirname,'index.html'));
const DB=path.join(process.env.DATA_DIR||__dirname,'data.json');
let rec={players:{},recent:[],users:{},tokens:{},bans:{},gold:{},muted:{},hall:{}};
try{rec=Object.assign(rec,JSON.parse(fs.readFileSync(DB,'utf8')))}catch{}
const save=()=>{try{fs.writeFileSync(DB,JSON.stringify(rec))}catch{}};
setInterval(save,30000);process.on('SIGTERM',()=>{save();process.exit(0)});

// ---------- istatistik + onur tablosu ----------
function stats(){
  const P=Object.values(rec.players).sort((a,b)=>b.best-a.best),T={};
  for(const p of P)if(p.team){const t=T[p.team]||(T[p.team]={team:p.team,score:0,n:0});t.score+=p.best;t.n++}
  return{players:P.slice(0,200),teams:Object.values(T).sort((a,b)=>b.score-a.score).slice(0,50),recent:rec.recent.slice(0,30),top:P[0]||null}}
const hallOf=n=>rec.hall[n]||(rec.hall[n]={});
function hallApi(){
  let best=null;
  for(const h of Object.values(rec.hall))if(h.top&&(!best||h.top.score>best.score))best={name:h.top.name,score:h.top.score};
  const rows=[];
  for(let n=1;n<=ROOMS;n++){const h=rec.hall[n]||{},r=rooms.get(n);rows.push({n,w:h.win||null,t:h.top||null,l:r?Math.max(0,(r.end-Date.now())/1000|0):null})}
  return{best,rows}}
function logRun(p,score){
  if(p.ai||!p.name||score<300)return;
  const k=p.name.toLowerCase(),o=rec.players[k]||(rec.players[k]={name:p.name,best:0,team:'',at:0});
  if(p.team)o.team=p.team;
  if(score>o.best){o.best=score;o.at=Date.now()}
  rec.recent.unshift({name:p.name,team:p.team||'',score,at:Date.now(),room:p.room?p.room.n:0});
  rec.recent.length=Math.min(rec.recent.length,60);
  if(p.room){const h=hallOf(p.room.n);if(!h.top||score>h.top.score)h.top={name:p.name,score,at:Date.now()}}}

// ---------- hesaplar (e-posta + parola) ----------
const hashPw=(pw,salt)=>crypto.scryptSync(pw,salt,32).toString('hex');
const okMail=e=>/^[^\s@]{1,64}@[^\s@]{1,128}\.[^\s@]{2,}$/.test(e);
const same=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y)};
function mkTok(email){
  const t=crypto.randomBytes(24).toString('hex');rec.tokens[t]=email;
  const ks=Object.keys(rec.tokens);if(ks.length>5000)for(const k of ks.slice(0,ks.length-5000))delete rec.tokens[k];
  save();return t}
const tries=new Map();
function limited(ip){const now=Date.now(),o=tries.get(ip)||{n:0,t:now};if(now-o.t>60000){o.n=0;o.t=now}o.n++;tries.set(ip,o);return o.n>12}
setInterval(()=>tries.clear(),600000);
const J=(r,o,c=200)=>{r.writeHead(c,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});r.end(JSON.stringify(o))};
function body(q,cb){let s='';q.on('data',c=>{s+=c;if(s.length>2000)q.destroy()});q.on('end',()=>{try{cb(JSON.parse(s)||{})}catch{cb(null)}})}
function authApi(u,m,r){
  const email=String(m.email||'').trim().toLowerCase(),pass=String(m.pass||'');
  if(!okMail(email))return J(r,{err:'Geçerli bir e-posta yaz.'});
  if(u==='/api/register'){
    if(pass.length<6||pass.length>100)return J(r,{err:'Parola en az 6 karakter olmalı.'});
    if(rec.users[email])return J(r,{err:'Bu e-posta zaten kayıtlı.'});
    const name=String(m.name||'').trim().slice(0,14)||email.split('@')[0].slice(0,14),salt=crypto.randomBytes(16).toString('hex');
    rec.users[email]={salt,hash:hashPw(pass,salt),name};
    return J(r,{token:mkTok(email),email,name})}
  const a=rec.users[email];
  if(!a||!same(a.hash,hashPw(pass,a.salt)))return J(r,{err:'E-posta veya parola yanlış.'});
  if(u==='/api/login')return J(r,{token:mkTok(email),email,name:a.name});
  if(u==='/api/passwd'){
    const np=String(m.np||'');if(np.length<6||np.length>100)return J(r,{err:'Yeni parola en az 6 karakter olmalı.'});
    a.salt=crypto.randomBytes(16).toString('hex');a.hash=hashPw(np,a.salt);
    for(const t of Object.keys(rec.tokens))if(rec.tokens[t]===email)delete rec.tokens[t];
    save();return J(r,{ok:1})}
  J(r,{err:'?'},404)}

const srv=http.createServer((q,r)=>{
  const u=q.url.split('?')[0];
  if(u==='/healthz'){r.writeHead(200);return r.end('ok')}
  if(u==='/api/stats')return J(r,stats());
  if(u==='/api/hall')return J(r,hallApi());
  if(u==='/api/rooms')return J(r,{rooms:[...rooms.values()].map(x=>({n:x.n,c:humans(x)}))});
  if(u==='/api/me'){const t=new URL(q.url,'http://x').searchParams.get('token'),e=rec.tokens[t],a=e&&rec.users[e];return J(r,a?{email:e,name:a.name}:{err:1})}
  if(q.method==='POST'&&['/api/register','/api/login','/api/passwd'].includes(u)){
    const ip=String(q.headers['x-forwarded-for']||q.socket.remoteAddress).split(',')[0].trim();
    if(limited(ip))return J(r,{err:'Çok fazla deneme. Biraz bekle.'},429);
    return body(q,m=>m?authApi(u,m,r):J(r,{err:'Hatalı istek.'},400))}
  r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});r.end(html)});
const wss=new WebSocketServer({server:srv});

// ---------- oyun ----------
const R=m=>4*Math.sqrt(m),rnd=a=>Math.random()*a,hue=()=>rnd(360)|0;
let uid=1;const rooms=new Map();
const humans=r=>{let c=0;for(const p of r.pl.values())if(!p.ai&&!p.spec)c++;return c};
const mkSp=()=>({id:uid++,x:200+rnd(W-400),y:200+rnd(W-400),m:150,f:0,vx:0,vy:0});
const mkF=()=>({x:rnd(W),y:rnd(W),c:hue()});
const piece=(x,y,m)=>({id:uid++,x,y,m,vx:0,vy:0,mg:0});
const tot=p=>p.pieces.reduce((s,q)=>s+q.m,0);
const clampW=o=>{o.x=Math.min(W,Math.max(0,o.x));o.y=Math.min(W,Math.max(0,o.y))};
function spawn(p){p.pieces=[piece(rnd(W),rnd(W),p.ai?150+rnd(1500):250)];p.dead=false}
function addBot(rm){const p={id:'b'+uid++,name:'Bot '+((1+rnd(60))|0),c:hue(),ai:true,pieces:[],tg:{x:W/2,y:W/2},a:rnd(6.28),t:0,rt:0,ej:false,gold:false,room:rm};spawn(p);rm.pl.set(p.id,p)}
function getRoom(n){
  let r=rooms.get(n);
  if(!r){r={n,pl:new Map(),sp:[],pe:[],fd:[],tk:0,end:Date.now()+ROUND,win:null,chat:[]};
    for(let i=0;i<22;i++)r.sp.push(mkSp());
    for(let i=0;i<1000;i++)r.fd.push(mkF());
    for(let i=0;i<BOTS;i++)addBot(r);
    rooms.set(n,r)}
  return r}
const ipOf=req=>String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim();
const snd=(p,o)=>{if(p.ws&&p.ws.readyState===1)p.ws.send(JSON.stringify(o))};
const isBanned=p=>!!(rec.bans['i:'+p.ip]||(p.email&&rec.bans['e:'+p.email]));
const mKey=p=>p.email?'e:'+p.email:'i:'+p.ip;
const isMuted=p=>!!(rec.muted[mKey(p)]||rec.muted['i:'+p.ip]);
const allPlayers=()=>{const a=[];for(const r of rooms.values())for(const p of r.pl.values())if(!p.ai)a.push(p);return a};
function say(rm,o){const m=JSON.stringify(o);for(const p of rm.pl.values())if(!p.ai&&p.ws&&p.ws.readyState===1)p.ws.send(m)}

// ---------- admin ----------
function admList(){return{t:'adm',rooms:rooms.size,hall:rec.hall,
  players:allPlayers().map(p=>({id:p.id,name:p.name,email:p.email||'',room:p.room.n,spec:p.spec?1:0,m:(p.dead||p.spec)?0:(tot(p)|0),gold:p.admin?2:(p.goldOk?1:0),adm:p.admin?1:0,mu:isMuted(p)?1:0})),
  bans:Object.entries(rec.bans).map(([k,v])=>({k,l:v.l,at:v.at})),
  golds:Object.keys(rec.gold)}}
function kick(t,msg,ban){snd(t,{t:ban?'banned':'kick',x:msg});leave(t);if(ban)try{t.ws.close()}catch{}}
function adminCmd(p,m){
  const t=m.id?allPlayers().find(o=>o.id===m.id):null,ac=m.a;
  if(ac==='announce'){const x=String(m.x||'').slice(0,100);if(x)for(const o of allPlayers())snd(o,{t:'ann',x})}
  else if(ac==='gold'){
    const on=!!m.on,em=String(m.email||'').trim().toLowerCase()||(t&&t.email)||'';
    if(em){if(on)rec.gold[em]=1;else delete rec.gold[em];save()}
    for(const o of allPlayers())if(!o.admin&&((t&&o===t)||(em&&o.email===em))){o.goldOk=on;if(!on)o.gold=false;snd(o,{t:'goldok',on})}}
  else if(ac==='unban'){delete rec.bans[String(m.k)];save()}
  else if(ac==='hset'){
    const n=m.room|0,kind=m.kind==='win'?'win':'top',name=String(m.name||'').trim().slice(0,20),score=Math.max(0,Math.min(1e9,+m.score||0)|0);
    if(n>=1&&n<=ROOMS&&name){hallOf(n)[kind]={name,score,at:Date.now()};save()}}
  else if(ac==='hdel'){const n=m.room|0,kind=m.kind==='win'?'win':'top';if(rec.hall[n]){delete rec.hall[n][kind];if(!rec.hall[n].win&&!rec.hall[n].top)delete rec.hall[n];save()}}
  else if(ac==='hclr'){rec.hall={};save()}
  else if(ac==='clrchat'){if(p.room){p.room.chat=[];say(p.room,{t:'chatclr'})}}
  else if(t&&!t.admin){
    if(ac==='grow'&&t.pieces.length){const add=Math.max(0,Math.min(1e6,+m.n||0)),ad=Math.min(add,Math.max(0,2e6-tot(t)));for(const q of t.pieces)q.m+=ad/t.pieces.length}
    else if(ac==='kill')t.pieces=[];
    else if(ac==='kick')kick(t,'Admin seni odadan attı.');
    else if(ac==='mute'){if(isMuted(t))delete rec.muted[mKey(t)],delete rec.muted['i:'+t.ip];else rec.muted[mKey(t)]=1;save()}
    else if(ac==='ban'){
      const k=[];
      if(m.how==='ip'||!t.email)k.push(['i:'+t.ip,'IP '+t.ip+' ('+t.name+')']);
      if(m.how!=='ip'&&t.email)k.push(['e:'+t.email,t.email]);
      for(const [a1,b1] of k)rec.bans[a1]={l:b1,at:Date.now()};
      save();kick(t,'Banlandın.',true)}}
  snd(p,admList())}
function leave(p){
  const r=p.room;if(!r)return;
  if(!p.dead&&!p.spec)logRun(p,p.max|0);
  r.pl.delete(p.id);p.room=null;p.pieces=[];p.dead=true;
  if(![...r.pl.values()].some(o=>!o.ai))rooms.delete(r.n)}

// ---------- hareket ----------
function dir(p,q){const dx=p.tg.x-q.x,dy=p.tg.y-q.y,d=Math.hypot(dx,dy);return d<1?[0,1]:[dx/d,dy/d]}
function split(p){const now=Date.now(),n=[];for(const q of p.pieces){if(q.m>=40&&p.pieces.length+n.length<16){const hm=q.m/2,[dx,dy]=dir(p,q);q.m=hm;q.mg=now+12000;const o=piece(q.x,q.y,hm);o.vx=dx*24;o.vy=dy*24;o.mg=now+12000;n.push(o)}}p.pieces.push(...n)}
function eject(p){const pe=p.room.pe;for(const q of p.pieces){if(q.m>=35){q.m-=16;const [dx,dy]=dir(p,q),r=R(q.m);pe.push({x:q.x+dx*r,y:q.y+dy*r,vx:dx*17,vy:dy*17})}}if(pe.length>400)pe.splice(0,100)}
function think(p){
  let cx=0,cy=0,t=0;for(const q of p.pieces){cx+=q.x*q.m;cy+=q.y*q.m;t+=q.m}cx/=t;cy/=t;
  let best=null,md=600;
  for(const o of p.room.pl.values()){if(o===p)continue;for(const q of o.pieces){const d=Math.hypot(q.x-cx,q.y-cy);if(d<md){md=d;best=q}}}
  if(best&&t>best.m*1.2)p.tg={x:best.x,y:best.y};
  else if(best&&best.m>t*1.2)p.tg={x:cx*2-best.x,y:cy*2-best.y};
  else{p.t-=2;if(p.t<=0){p.a+=rnd(2)-1;p.t=60}p.tg={x:cx+Math.cos(p.a)*300,y:cy+Math.sin(p.a)*300}}}

wss.on('connection',(ws,req)=>{
  const p={id:'u'+uid++,ws,ip:ipOf(req),email:'',goldOk:false,name:'',c:hue(),ai:false,pieces:[],tg:{x:W/2,y:W/2},ej:false,gold:false,admin:false,dead:true,room:null,lc:0};
  ws.on('message',d=>{
    let m;try{m=JSON.parse(d)}catch{return}
    if(m.t==='ping'){ws.send(JSON.stringify({t:'pong',a:m.a}));return}
    if(m.t==='join'){
      leave(p);
      const n=(m.room|0)>=1&&(m.room|0)<=ROOMS?(m.room|0):1,em=rec.tokens[m.token],acc=em&&rec.users[em];
      p.email=em||'';p.admin=!!KEY&&m.key===KEY;
      if(!p.admin&&isBanned(p)){snd(p,{t:'banned',x:'Bu sunucudan banlandın.'});try{ws.close()}catch{}return}
      p.goldOk=!!(p.email&&rec.gold[p.email]);
      p.name=String(m.name||'').trim().slice(0,14)||(acc&&acc.name)||'Oyuncu';
      p.team=String(m.team||'').trim().slice(0,12);
      p.skin=Array.from(String(m.skin||'')).slice(0,3).join('');
      p.spec=!!m.spec;p.gold=false;p.ej=false;p.max=0;
      const rm=getRoom(n);p.room=rm;rm.pl.set(p.id,p);
      if(p.spec){p.pieces=[];p.dead=false}else spawn(p);
      ws.send(JSON.stringify({t:'init',id:p.id,admin:p.admin,gold:p.admin||p.goldOk,spec:p.spec,room:n,chat:rm.chat}));return}
    if(m.t==='adm'){if(p.admin&&p.room)adminCmd(p,m);return}
    if(m.t==='chat'){
      const x=String(m.x||'').replace(/\s+/g,' ').trim().slice(0,120),now=Date.now();
      if(!x||!p.room)return;
      if(isMuted(p)&&!p.admin){snd(p,{t:'chatx',x:'Sohbette susturuldun.'});return}
      if(now-p.lc<1200){snd(p,{t:'chatx',x:'Çok hızlı yazıyorsun.'});return}
      p.lc=now;const o={n:p.name,x,a:p.admin?1:0};
      p.room.chat.push(o);if(p.room.chat.length>30)p.room.chat.shift();
      say(p.room,{t:'chat',...o});return}
    if(p.dead||!p.room)return;
    if(m.t==='in'){p.tg={x:+m.x||0,y:+m.y||0}}
    else if(m.t==='split')split(p);
    else if(m.t==='ej'){p.ej=!!m.on;p.ejT=Date.now()}
    else if(m.t==='gold'&&(p.admin||p.goldOk)){p.gold=!!m.on;p.goldT=Date.now()}
  });
  ws.on('close',()=>leave(p));
  ws.on('error',()=>{});
});

function tickRoom(rm){
  const pl=rm.pl,sp=rm.sp,pe=rm.pe,fd=rm.fd;let now=Date.now();
  // tur bitti: kazananı duyur, onur tablosuna yaz, herkesi sıfırla
  if(now>rm.end){
    let top=null,tm=0;for(const p of pl.values())if(p.pieces.length){const t=tot(p);if(t>tm){tm=t;top=p}}
    if(top){rm.win={name:top.name,score:tm|0};if(!top.ai)hallOf(rm.n).win={name:top.name,score:tm|0,at:now}}
    rm.end=now+ROUND;
    for(const p of pl.values()){if(p.spec)continue;if(!p.ai&&!p.dead){logRun(p,p.max|0);p.max=0}if(p.ai||!p.dead)spawn(p)}
  }
  const ps=[...pl.values()];
  for(const p of ps){
    if(!p.pieces.length){
      if(p.ai){if(!p.rt)p.rt=now+3000;else if(now>p.rt){p.rt=0;spawn(p)}}
      else if(!p.dead&&!p.spec){p.dead=true;logRun(p,p.max|0);p.ws.send('{"t":"dead"}')}
      continue}
    if(p.ai)think(p);else{
      p.max=Math.max(p.max||0,tot(p));
      if(p.ej&&now-(p.ejT||0)>500)p.ej=false;
      if(p.gold&&now-(p.goldT||0)>500)p.gold=false}
    for(const q of p.pieces){
      const dx=p.tg.x-q.x,dy=p.tg.y-q.y,d=Math.hypot(dx,dy);
      if(d>6){const s=Math.max(1.3,28/Math.pow(R(q.m),.45))*DT*Math.min(1,d/70)*(p.ai?.85:1);q.x+=dx/d*s;q.y+=dy/d*s}
      q.x+=q.vx*DT;q.y+=q.vy*DT;const f=Math.pow(.9,DT);q.vx*=f;q.vy*=f;clampW(q)}
    if(p.ej&&now-(p.le||0)>90){eject(p);p.le=now}
    if(p.gold&&(p.admin||p.goldOk)&&tot(p)<(p.admin?2e6:5e5)){const a=GOLD_RATE*(p.admin?ADMIN_MULT:1)/p.pieces.length;for(const q of p.pieces)q.m+=a}
    const a=p.pieces;
    for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++){
      const x=a[i],y=a[j],dx=y.x-x.x,dy=y.y-x.y,d=Math.hypot(dx,dy)||1,rx=R(x.m),ry=R(y.m);
      if(now>x.mg&&now>y.mg){if(d<Math.max(rx,ry)*.7){x.m+=y.m;a.splice(j,1);j--}}
      else if(d<rx+ry){const o=(rx+ry-d)*.25;x.x-=dx/d*o;x.y-=dy/d*o;y.x+=dx/d*o;y.y+=dy/d*o}}
    for(const q of p.pieces){const r=R(q.m);
      for(let i=fd.length-1;i>=0;i--){const f=fd[i];
        if(Math.abs(f.x-q.x)<r&&Math.abs(f.y-q.y)<r&&Math.hypot(f.x-q.x,f.y-q.y)<r){q.m+=3;fd[i]=fd[fd.length-1];fd.pop()}}}
  }
  while(fd.length<1000)fd.push(mkF());
  for(let i=pe.length-1;i>=0;i--){
    const q=pe[i];q.x+=q.vx*DT;q.y+=q.vy*DT;const f=Math.pow(.93,DT);q.vx*=f;q.vy*=f;
    let rmv=q.x<0||q.y<0||q.x>W||q.y>W;
    if(!rmv)for(const s of sp){if(Math.hypot(q.x-s.x,q.y-s.y)<R(s.m)){
      s.f++;if(s.f>=7){s.f=0;if(sp.length<40){const v=Math.hypot(q.vx,q.vy)||1;sp.push({id:uid++,x:s.x,y:s.y,m:150,f:0,vx:q.vx/v*22,vy:q.vy/v*22})}}
      rmv=true;break}}
    if(!rmv&&Math.hypot(q.vx,q.vy)<3)out:for(const p of ps)for(const c of p.pieces)if(Math.hypot(q.x-c.x,q.y-c.y)<R(c.m)){c.m+=14;rmv=true;break out}
    if(rmv)pe.splice(i,1)}
  for(const s of sp){s.x+=s.vx*DT;s.y+=s.vy*DT;const f=Math.pow(.9,DT);s.vx*=f;s.vy*=f;clampW(s)}
  for(let si=sp.length-1;si>=0;si--){
    const s=sp[si];let hit=false;
    for(const p of ps){for(const q of p.pieces){
      if(q.m>s.m*1.15&&Math.hypot(q.x-s.x,q.y-s.y)<R(q.m)-R(s.m)*.3){
        const n=Math.min(8,17-p.pieces.length);
        if(n>=2){q.m/=n;q.mg=now+12000;for(let k=1;k<n;k++){const a=rnd(6.28),o=piece(q.x,q.y,q.m);o.vx=Math.cos(a)*18;o.vy=Math.sin(a)*18;o.mg=now+12000;p.pieces.push(o)}}
        else q.m+=s.m*.5;
        hit=true;break}}
      if(hit)break}
    if(hit){sp.splice(si,1);if(sp.length<22)sp.push(mkSp())}}
  for(const a of ps)for(const b of ps){
    if(a===b)continue;
    for(const x of a.pieces)for(let j=b.pieces.length-1;j>=0;j--){
      const y=b.pieces[j];
      if(x.m>y.m*1.2&&Math.hypot(x.x-y.x,x.y-y.y)<R(x.m)*.85){x.m+=y.m;if(a.ai)x.m=Math.min(x.m,8000);b.pieces.splice(j,1)}}}
  if(++rm.tk%2)return;
  const live=ps.filter(p=>p.pieces.length);
  const base={t:'s',r:rm.n,tm:Math.max(0,(rm.end-now)/1000|0),w:rm.win,
    e:live.map(p=>[p.id,p.name,p.c,p.pieces.map(q=>[q.id,q.x|0,q.y|0,q.m|0]),p.skin||'']),
    s:sp.map(s=>[s.id,s.x|0,s.y|0]),p:pe.map(q=>[q.x|0,q.y|0]),
    lb:live.map(p=>[p.id,p.name,tot(p)|0]).sort((a,b)=>b[2]-a[2]).slice(0,5),n:live.length};
  for(const p of ps){
    if(p.ai||p.dead||p.ws.readyState!==1)continue;
    let src=p.pieces;if(p.spec){const L=live.find(o=>base.lb[0]&&o.id===base.lb[0][0]);src=L?L.pieces:[]}
    if(!src.length)continue;
    let cx=0,cy=0,t=0;for(const q of src){cx+=q.x*q.m;cy+=q.y*q.m;t+=q.m}cx/=t;cy/=t;
    const r=Math.min(7000,Math.max(1300,R(t)*7)),f=[];
    for(const o of fd)if(Math.abs(o.x-cx)<r&&Math.abs(o.y-cy)<r)f.push([o.x|0,o.y|0,o.c]);
    p.ws.send(JSON.stringify({...base,f}))}}
setInterval(()=>{for(const rm of rooms.values())tickRoom(rm)},25);
srv.listen(PORT,()=>console.log('Diken Arena çalışıyor: port '+PORT));
