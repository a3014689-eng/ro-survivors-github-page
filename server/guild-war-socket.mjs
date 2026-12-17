import {WebSocket,WebSocketServer} from "ws";
import {WAR_PROTOCOL} from "../ro-survivors-frontend-2026-12-02/standalone-guild-war-rules.js";
import {createGuildWar} from "./guild-war.mjs";
const tokenPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function guildWarFromEnv(env){
  if(env.GUILD_WAR!=="on")return null;
  const url=new URL("/rest/v1/rpc/ro_redeem_guild_war_pass",env.GUILD_WAR_SUPABASE_URL);
  const key=env.GUILD_WAR_PUBLIC_KEY;
  if(url.protocol!=="https:" || !key?.startsWith("sb_publishable_") || !env.GUILD_WAR_FILE)
    throw Error("Configure guild war with the HTTPS account service, publishable key and a persistent journal.");
  return {
    arena:createGuildWar({file:env.GUILD_WAR_FILE,log:console.error}),
    async redeem(token){
      const response=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
        headers:{"content-type":"application/json",apikey:key},body:JSON.stringify({p_token:token})});
      if(!response.ok)throw Error("Guild membership service unavailable");
      return response.json();
    },
  };
}

// All members of all guilds join the same arena. Only accept an opaque,
// single-use token from the game client, never a client-supplied guild ID.
export function mountGuildWar({arena,redeem},{allowedOrigin,limited,clientAddress,rateNow}){
  const sockets=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false});
  const connections=new Map();
  function upgrade(request,socket,head){
    const ip=clientAddress(request);
    if(!allowedOrigin(request.headers.origin)||sockets.clients.size>=256||limited("war:"+ip,1,60,60000)){
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");socket.destroy();return;
    }
    sockets.handleUpgrade(request,socket,head,ws=>sockets.emit("connection",ws,request));
  }
  function dismiss(ws,error,extra={}){
    if(ws.readyState!==WebSocket.OPEN)return;
    ws.send(JSON.stringify({t:"error",error,...extra}));
    ws.close(1008,error);
  }
  function detach(ws){
    if(ws.id && connections.get(ws.seat)===ws){
      connections.delete(ws.seat);
      if(arena.start===ws.round)arena.leave(ws.id);
    }
  }
  sockets.on("connection",ws=>{
    ws.until=rateNow()+10000;
    ws.on("error",()=>{});
    ws.on("close",()=>detach(ws));
    ws.on("message",async(raw,binary)=>{
      if(ws.readyState!==WebSocket.OPEN)return;
      let msg;
      try{if(binary)throw Error();msg=JSON.parse(raw.toString());}catch{return dismiss(ws,"invalid");}
      if(!msg||typeof msg!=="object")return dismiss(ws,"invalid");
      if(ws.id&&msg.t==="native"){
        if(limited("war:move:"+ws.seat,1,50,1000))return dismiss(ws,"rate");
        if(ws.round===arena.start && connections.get(ws.seat)===ws)arena.control(ws.id,msg);
        return;
      }
      if(ws.pending || msg.t!==(ws.id?"renew":"join") || !tokenPattern.test(msg.token) ||
          (ws.id && rateNow()-ws.checked<5000))return dismiss(ws,"invalid");
      if(!ws.id&&msg.v!==WAR_PROTOCOL)return dismiss(ws,"upgrade");
      ws.pending=true;
      try{
        const user=await redeem(msg.token);
        if(ws.readyState!==WebSocket.OPEN)return;
        if(!user?.guild||!user.seat || (ws.id&&(user.seat!==ws.seat||user.guild!==ws.guild)))
          return dismiss(ws,"membership");
        ws.checked=rateNow();
        ws.until=ws.checked+35000;
        if(ws.id)return;
        const joined=arena.join(user,msg.profile,msg.build,msg.start);
        if(joined.error)return dismiss(ws,joined.error,{job:joined.job,build:joined.build});
        const old=connections.get(user.seat);
        ws.seat=user.seat;ws.guild=user.guild;ws.round=msg.start;ws.id=joined.id;
        connections.set(user.seat,ws);
        if(old)dismiss(old,"replaced");
        ws.send(JSON.stringify({t:"welcome",me:ws.id,spawn:joined.spawn,profile:joined.profile,...arena.status()}));
      }catch{dismiss(ws,"unavailable");}
      finally{ws.pending=false;}
    });
  });
  let lastRevision=-1,metadata;
  const tick=setInterval(()=>{
    const state=arena.tick();
    if(!sockets.clients.size)return;
    const frame=JSON.stringify({t:"frame",...state});
    if(lastRevision!==state.revision||state.events.some(e=>e.kind==="capture"||e.kind==="kill")){
      metadata=JSON.stringify({t:"roster",entities:arena.roster(),rows:arena.rank()});
      lastRevision=state.revision;
      for(const ws of connections.values())ws.updated=false;
    }
    for(const ws of sockets.clients){
      if(ws.readyState!==WebSocket.OPEN)continue;
      if(ws.id&&state.start!==ws.round){
        ws.send(JSON.stringify({t:"result",...arena.status().previous}));ws.close(1000,"ended");continue;
      }
      if(ws.until<=rateNow()){dismiss(ws,"expired");continue;}
      if(!ws.id)continue;
      if(ws.bufferedAmount>524288){ws.terminate();continue;}
      if(!ws.updated){ws.send(metadata);ws.updated=true;}
      ws.send(frame);
    }
  },100);
  tick.unref();
  return {upgrade,status:arena.status,close(){
    clearInterval(tick);
    for(const ws of sockets.clients){detach(ws);ws.terminate();}
    sockets.close();
    arena.save();
  }};
}
