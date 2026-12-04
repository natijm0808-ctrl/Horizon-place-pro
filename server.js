const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto"),{spawn}=require("child_process");
const PORT=process.env.PORT||3000,DATA=path.join(__dirname,"data"),KEYS=path.join(__dirname,"keys");
const IDLE_MS=(+process.env.IDLE_MIN||30)*60e3,ROOM_TTL=(+process.env.ROOM_TTL_H||24*7)*3600e3,HIB_TTL=30*24*3600e3;
fs.mkdirSync(DATA,{recursive:true});fs.mkdirSync(KEYS,{recursive:true});
const rooms=new Map(),fails=new Map(),h=s=>crypto.createHash("sha256").update(s).digest("hex");
const keystore=()=>{try{return JSON.parse(fs.readFileSync(KEYS+"/keystore.json"))}catch{return{}}};
const getKey=id=>{const k=keystore();return k[id]&&Buffer.from(k[id],"hex")};
const setKey=(id,b)=>{const k=keystore();k[id]=b.toString("hex");fs.writeFileSync(KEYS+"/keystore.json",JSON.stringify(k))};
const delKey=id=>{const k=keystore();delete k[id];fs.writeFileSync(KEYS+"/keystore.json",JSON.stringify(k))};
const send=(res,c,o,hd={})=>{res.writeHead(c,{"content-type":"application/json",...hd});res.end(JSON.stringify(o))};
const body=req=>new Promise(r=>{let d="";req.on("data",c=>{d+=c;if(d.length>1e6)req.destroy()});req.on("end",()=>{try{r(JSON.parse(d||"{}"))}catch{r({})}})});
const ip=req=>req.socket.remoteAddress;
function blocked(i){const f=fails.get(i);return f&&f.until>Date.now()?Math.ceil((f.until-Date.now())/1000):0}
function fail(i){const f=fails.get(i)||{n:0,until:0,lvl:0};f.n++;if(f.n>=5){f.lvl++;f.until=Date.now()+Math.pow(2,f.lvl)*30e3;f.n=0}fails.set(i,f)}
function newCode(){for(let t=0;t<2000;t++){const c=String(Math.floor(Math.random()*1e4)).padStart(4,"0");if(!rooms.has(c))return c}return null}
function isOwner(room,req){const t=req.headers["x-token"]||"";return !!room&&!!t&&room.tokenHash===h(t)}
function encrypt(dir,id){const key=crypto.randomBytes(32);setKey(id,key);
 for(const f of fs.readdirSync(dir)){if(f.endsWith(".enc"))continue;const p=path.join(dir,f),iv=crypto.randomBytes(12),c=crypto.createCipheriv("aes-256-gcm",key,iv);
 const enc=Buffer.concat([c.update(fs.readFileSync(p)),c.final()]);fs.writeFileSync(p+".enc",Buffer.concat([iv,c.getAuthTag(),enc]));fs.unlinkSync(p)}}
function decrypt(dir,id){const key=getKey(id);if(!key)throw new Error("chave não encontrada");
 for(const f of fs.readdirSync(dir)){if(!f.endsWith(".enc"))continue;const p=path.join(dir,f),b=fs.readFileSync(p),d=crypto.createDecipheriv("aes-256-gcm",key,b.subarray(0,12));
 d.setAuthTag(b.subarray(12,28));fs.writeFileSync(p.slice(0,-4),Buffer.concat([d.update(b.subarray(28)),d.final()]));fs.unlinkSync(p)}}
let nextPort=4000;
function start(s){const cmd=s.ext==".js"?process.execPath:"php",args=s.ext==".js"?[s.file]:["-S","127.0.0.1:"+s.port,"-t",s.dir];
 const env={PATH:process.env.PATH,PORT:String(s.port),...s.env};
 s.proc=spawn(cmd,args,{cwd:s.dir,env});s.status="rodando";s.lastActive=Date.now();
 const log=d=>{s.logs.push(...String(d).split("\n").filter(Boolean));s.logs=s.logs.slice(-30)};
 s.proc.stdout.on("data",log);s.proc.stderr.on("data",log);
 s.proc.on("error",e=>{log("erro: "+e.message);s.status="erro"});
 s.proc.on("exit",()=>{if(s.status=="rodando"){s.status="reiniciando";setTimeout(()=>{if(s.status=="reiniciando")start(s)},2000)}})}
function stop(s){const p=s.proc;s.proc=null;s.status="parado";if(p)p.kill()}
function hibernate(s){if(s.status=="hibernando")return;stop(s);encrypt(s.dir,s.id);s.status="hibernando";s.hibAt=Date.now()}
function wake(s){if(s.status!="hibernando")return;decrypt(s.dir,s.id);start(s)}
function remove(room,s){stop(s);fs.rmSync(s.dir,{recursive:true,force:true});delKey(s.id);delete room.servers[s.id]}
const pub=s=>({id:s.id,name:s.name,status:s.status,logs:s.logs,origins:s.origins});
const vis=s=>({id:s.id,name:s.name,status:s.status});
setInterval(()=>{const n=Date.now();for(const[c,r]of rooms){for(const s of Object.values(r.servers)){
 if(s.status=="rodando"&&n-s.lastActive>IDLE_MS)hibernate(s);
 if(s.status=="hibernando"&&n-s.hibAt>HIB_TTL)remove(r,s)}
 if(n-r.lastActive>ROOM_TTL){for(const s of Object.values(r.servers))remove(r,s);rooms.delete(c)}}},30e3);
async function proxy(req,res,code,id,rest){const r=rooms.get(code),s=r&&r.servers[id];if(!s)return send(res,404,{error:"não encontrado"});
 const origin=req.headers.origin,ok=s.origins.includes("*")||s.origins.includes(origin);
 const cors=ok&&origin?{"access-control-allow-origin":origin,"access-control-allow-headers":"*","access-control-allow-methods":"*"}:{};
 if(req.method=="OPTIONS"){res.writeHead(204,cors);return res.end()}
 if(s.status!="rodando")return send(res,503,{error:"servidor "+s.status},cors);
 s.lastActive=Date.now();r.lastActive=Date.now();
 const pr=http.request({host:"127.0.0.1",port:s.port,path:rest||"/",method:req.method,headers:{...req.headers,host:"127.0.0.1"}},p=>{res.writeHead(p.statusCode,{...p.headers,...cors});p.pipe(res)});
 pr.on("error",()=>send(res,502,{error:"servidor não respondeu"},cors));req.pipe(pr)}
const MIME={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript"};
http.createServer(async(req,res)=>{const u=new URL(req.url,"http://x"),P=u.pathname,i=ip(req);
 try{
 let m;if(m=P.match(/^\/s\/(\d{1,4})\/([a-f0-9]+)(\/.*)?$/))return proxy(req,res,m[1],m[2],(m[3]||"/")+u.search);
 if(P=="/api/rooms"&&req.method=="POST"){const b=blocked(i);if(b)return send(res,429,{error:"aguarde "+b+"s"});
  const code=newCode();if(!code)return send(res,503,{error:"sem códigos livres"});
  const token=crypto.randomBytes(32).toString("hex"),rec=crypto.randomBytes(16).toString("hex");
  rooms.set(code,{tokenHash:h(token),recHash:h(rec),servers:{},lastActive:Date.now()});return send(res,200,{code,token,recoveryKey:rec})}
 if(P=="/api/rooms/enter"&&req.method=="POST"){const b=blocked(i);if(b)return send(res,429,{error:"muitas tentativas, aguarde "+b+"s"});
  const d=await body(req),r=rooms.get(String(d.code||""));
  if(!r){fail(i);return send(res,404,{error:"sala não encontrada"})}
  r.lastActive=Date.now();
  if(isOwner(r,req))return send(res,200,{code:d.code,owner:true});
  if(d.recoveryKey){if(r.recHash==h(d.recoveryKey)){const t=crypto.randomBytes(32).toString("hex");r.tokenHash=h(t);return send(res,200,{code:d.code,token:t,owner:true})}
   fail(i);return send(res,401,{error:"chave de recuperação incorreta"})}
  return send(res,200,{code:d.code,owner:false})}
 if(m=P.match(/^\/api\/rooms\/(\d{1,4})\/servers(?:\/([a-f0-9]+))?(?:\/(wake|hibernate))?$/)){
  const r=rooms.get(m[1]);if(!r)return send(res,404,{error:"sala não encontrada"});
  const own=isOwner(r,req);
  if(!m[2]&&req.method=="GET")return send(res,200,{owner:own,servers:Object.values(r.servers).map(own?pub:vis)});
  if(!own){fail(i);return send(res,401,{error:"apenas o dono da sala pode fazer isso"})}
  r.lastActive=Date.now();const s=m[2]&&r.servers[m[2]];
  if(!m[2]&&req.method=="POST"){const d=await body(req);if(Object.keys(r.servers).length>=3)return send(res,400,{error:"limite de 3 servidores por sala"});
   let url;try{url=new URL(d.url)}catch{return send(res,400,{error:"link inválido"})}
   if(!/^https?:$/.test(url.protocol))return send(res,400,{error:"use http(s)"});
   const ext=path.extname(url.pathname);if(![".js",".php"].includes(ext))return send(res,400,{error:"só .js ou .php"});
   const f=await fetch(url,{redirect:"follow"});if(!f.ok)return send(res,400,{error:"não consegui baixar o arquivo"});
   const buf=Buffer.from(await f.arrayBuffer());if(buf.length>1e6)return send(res,400,{error:"arquivo grande demais (1MB)"});
   const id=crypto.randomBytes(4).toString("hex"),dir=path.join(DATA,m[1]+"_"+id);fs.mkdirSync(dir,{recursive:true});
   const file=path.join(dir,"app"+ext);fs.writeFileSync(file,buf);
   const s2={id,name:path.basename(url.pathname),dir,file,ext,port:nextPort++,env:{},logs:[],origins:String(d.origins||"").split(",").map(x=>x.trim()).filter(Boolean),status:"parado",lastActive:Date.now()};
   r.servers[id]=s2;start(s2);return send(res,200,pub(s2))}
  if(!s)return send(res,404,{error:"servidor não encontrado"});
  if(m[3]=="wake"){wake(s);return send(res,200,pub(s))}
  if(m[3]=="hibernate"){hibernate(s);return send(res,200,pub(s))}
  if(req.method=="DELETE"){remove(r,s);return send(res,200,{ok:true})}}
 let f=P=="/"?"/index.html":P;const base=path.join(__dirname,"public");f=path.join(base,path.normalize(f).replace(/^(\.\.[\/\\])+/,""));
 if(f.startsWith(base)&&fs.existsSync(f)&&fs.statSync(f).isFile()){res.writeHead(200,{"content-type":MIME[path.extname(f)]||"text/plain"});return fs.createReadStream(f).pipe(res)}
 send(res,404,{error:"não encontrado"})}catch(e){send(res,500,{error:e.message})}}).listen(PORT,()=>console.log("Horizon Place em http://localhost:"+PORT));
