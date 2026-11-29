"use strict";
const debug = document.body.dataset.view === "debug";
const $ = selector => document.querySelector(selector);
const names = {
  get_user_info_tool:"核对账户资料", get_user_orders_info_tool:"查询订单列表",
  manage_order_tool:"查询订单详情", get_installation_service_info_tool:"查看安装条件",
  get_auxiliary_materials_info_tool:"查询安装辅材", get_logistics_info_tool:"查询物流进度",
  schedule_service_tool:"提交安装预约", manage_urgent_tool:"办理订单加急",
  register_needs:"登记顾客需求", propose_plan:"拟定办理方案", search_policy:"查询政策",
  click_confirm:"点击版本确认"
};
const kinds={model:"模型请求",memory:"记忆注入",tool:"工具调用",write:"执行回执",event:"服务事件",message:"对话"};
const caseList=cases.map(c=>{
  const steps=[];
  c.groups.forEach((g,t)=>{
    function add(item){steps.push({...item,t,index:steps.length});}
    for(const item of g.items){
      add(item);
      if(item.kind==="model" && item.data.角色==="顾客" && !item.data.模型输出.工具.length)
        add({kind:"message",name:g.user==="###STOP###"?"顾客结束会话":"顾客发言",data:{文本:g.user}});
      if(item.name==="click_confirm") add({kind:"message",name:"顾客确认",data:{文本:g.user}});
    }
    if(g.reply) add({kind:"message",name:"客服答复",data:{文本:g.reply}});
  });
  return {...c,steps};
});
let current,selected,limit,timer=null,caseSearch="",stepSearch="",filter="all";
function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text!=null) node.textContent=text;
  if(cls) node.className=cls;
  return node;
}
function button(text,fn,cls){
  const b=el("button",text,cls); b.type="button"; b.onclick=fn;return b;
}
function link(text,url){const a=el("a",text);a.href=url;return a;}
function url(page,c,i){return page+".html#case="+c.id+"&step="+i;}
function fields(container,data){
  for(const [k,v] of Object.entries(data)){
    const group=el("div",null,"val");
    group.append(el("h3",k),el("pre",typeof v==="string"?v:JSON.stringify(v,null,2)));
    container.append(group);
  }
}
function stop(){if(timer!==null) clearInterval(timer);timer=null;}
function loadPage(){
  stop();
  const params=new URLSearchParams(location.hash.slice(1));
  current=caseList.find(c=>c.id===params.get("case"))||caseList[0];
  selected=Math.min(current.steps.length-1,Math.max(0,Number.parseInt(params.get("step"),10)||0));
  limit=current.groups.length-1; stepSearch="";filter="all";
  library(); if(debug) developer();else chat();
  if(params.has("step")) reveal();
}
function switchLink(){
  const sw=$("#switch");sw.textContent=debug?"查看客服会话":"打开开发回放";
  sw.href=url(debug?"index":"debug",current,selected);
}
function library(){
  const nav=$("#library");
  nav.replaceChildren(el("h2","案例库"));
  const search=el("input"); search.type="search";search.placeholder="搜索案例或原话";search.setAttribute("aria-label","搜索案例或原话");search.value=caseSearch;
  nav.append(search);
  function list(){
    nav.querySelectorAll(".case,.empty").forEach(n=>n.remove());
    const matched=caseList.filter(c=>(c.title+" ECom "+c.id+" "+c.groups.map(g=>[g.user,g.reply].join(" ")).join(" ")).includes(caseSearch.trim()));
    for(const c of matched){
      const b=button(c.title,()=>{location.hash="case="+c.id;},"case");
      b.append(el("small",debug?"ECom "+c.id+" · 6.2 首次配对":"模拟顾客 · 会话记录"));
      b.setAttribute("aria-current",String(current.id===c.id));nav.append(b);
    }
    if(!matched.length)nav.append(el("small","没有匹配的案例","empty"));
  }
  search.oninput=()=>{caseSearch=search.value;list();};list();
}
function focusTurn(t){
  const target=document.getElementById("turn-"+t);
  if(!target)return;
  document.querySelectorAll(".focus").forEach(n=>n.classList.remove("focus"));
  target.classList.add("focus");target.scrollIntoView({block:"nearest"});
}
function reveal(){
  if(debug)document.getElementById("step-"+selected)?.scrollIntoView({block:"nearest"});
  else focusTurn(current.steps[selected].t);
}
function pretty(text){return text.replace(/\*\*([^*]+)\*\*/g,"$1");}
function shortName(name){return names[name]||name;}
function message(role,text,t){
  const group=el("div",null,"msg "+(role==="顾客"?"user":"agent"));
  const bubble=el("div",null,"bubble");
  const start=text.indexOf('[{"args"'),end=text.lastIndexOf("}]");
  if(start>=0 && end>start){
    const actions=JSON.parse(text.slice(start,end+2));
    bubble.append(el("p",text.slice(0,start)));
    for(const a of actions){
      const card=el("div",null,"card receipt");
      card.append(el("strong",shortName(a.tool)),el("small",[a.args.order_id,a.args.service_type,a.args.service_time].filter(Boolean).join(" · ")));
      if(a.result)card.append(el("span",a.result));
      bubble.append(card);
    }
    if(text.slice(end+2))bubble.append(el("p",text.slice(end+2).replace(/^。/,"")));
  }else bubble.textContent=pretty(text);
  group.append(el("div",role,"who"),bubble);
  const i=current.steps.find(s=>s.t===t && s.kind==="message" && (role==="客服"?s.name==="客服答复":s.name.startsWith("顾客")));
  if(i)group.ondblclick=()=>{location.href=url("debug",current,i.index);};
  return group;
}
function chat(scrollLast=false){
  const main=$("#main"), side=$("#side");main.replaceChildren();side.replaceChildren();switchLink();
  const head=el("div",null,"mainhead");head.append(el("small","零售客服 · 历史会话"),el("h1",current.title));
  const bar=el("div",null,"tools");
  const last=current.groups.length-1;
  bar.append(button("完整会话",()=>{stop();limit=last;chat();}),button(timer?"暂停播放":"逐轮播放",()=>{
    if(timer){stop();chat(true);return;}
    if(limit===last)limit=0;
    timer=setInterval(()=>{limit=Math.min(last,limit+1);if(limit===last)stop();chat(true);},4200);chat(true);
  }));
  const next=button("下一轮",()=>{stop();limit=limit===last?0:limit+1;chat(true);});
  if(limit===last) next.textContent="从头回放";
  bar.append(next);head.append(bar);main.append(head);
  const scroll=el("div",null,"scroll");main.append(scroll);
  current.groups.slice(0,limit+1).forEach((g,t)=>{
    const row=el("section",null,"group");row.id="turn-"+t;
    if(g.user && g.user!=="###STOP###")row.append(message("顾客",g.user,t));
    if(g.reply)row.append(message("客服",g.reply,t));
    scroll.append(row);
  });
  main.append(el("div",limit===last?"会话已结束":"正在回放 · 第 "+limit+" 轮","foot"));
  const ops=current.steps.filter(s=>s.t<=limit && (s.kind==="write" || s.kind==="tool" && /^(get_|manage_order_tool|search_policy)/.test(s.name)));
  side.append(el("h2","办理记录"),el("p","随会话进度更新","meta"));
  function operation(s){
    const card=el("div",null,s.kind==="write"?"card receipt":"card");
    const args=s.data.参数||{};
    card.append(el("small","第 "+s.t+" 轮 · "+(s.kind==="write"?"已办理":"已查询"),"tag"),el("strong",shortName(s.name)));
    const desc=[args.order_id,args.service_time,s.kind==="write"?s.data.返回:""].filter(Boolean).join(" · ");
    if(desc)card.append(el("p",desc));
    const links=el("div",null,"tools");
    links.append(button("定位对话",()=>{focusTurn(s.t);selected=s.index;switchLink();},"jump"),link("查看执行详情",url("debug",current,s.index)));
    card.append(links);return card;
  }
  const writes=ops.filter(s=>s.kind==="write");
  writes.forEach(s=>side.append(operation(s)));
  if(!writes.length)side.append(el("p","当前还没有已提交的业务操作。","meta"));
  const reads=ops.filter(s=>s.kind==="tool");
  if(reads.length){
    const box=el("details");box.open=!writes.length;box.append(el("summary","查询记录（"+reads.length+"）"));
    reads.forEach(s=>box.append(operation(s)));side.append(box);
  }
  if(scrollLast)scroll.scrollTop=scroll.scrollHeight;
}
function titleOf(s){
  if(s.kind==="model")return s.name+" #"+s.data.请求序号;
  if(s.kind==="memory")return "送入经验正文 · 请求 #"+s.data.送入请求;
  if(s.kind==="tool" || s.kind==="write")return shortName(s.name);
  return s.name;
}
function selectStep(i,focus=false){
  selected=i;history.replaceState(null,"",url("debug",current,i));
  document.querySelectorAll(".step").forEach(b=>b.setAttribute("aria-current",String(b.id==="step-"+i)));
  switchLink();inspect();
  if(focus)reveal();
}
function inspect(){
  const side=$("#side"),s=current.steps[selected];side.replaceChildren();
  side.append(el("small","第 "+s.t+" 轮 · "+kinds[s.kind]),el("h2",titleOf(s)));
  const nav=el("div",null,"tools");
  for(const [label,delta] of [["上一步",-1],["下一步",1]]){
    const b=button(label,()=>{filter="all";stepSearch="";selected+=delta;developer();selectStep(selected,true);});
    b.disabled=!current.steps[selected+delta];nav.append(b);
  }
  side.append(nav);
  if(s.kind==="memory")fields(side,{"经验正文":current.note,...s.data});
  else {
    if(s.kind==="tool" || s.kind==="write")fields(side,{"工具名":s.name});
    fields(side,s.data);
    if(s.kind==="model" && s.data.正文){
      const m=current.steps.find(x=>x.kind==="memory" && x.data.送入请求===s.data.请求序号);
      side.append(button("查看此次注入的经验正文",()=>{filter="all";stepSearch="";selected=m.index;developer();selectStep(selected,true);}));
    }
  }
  side.scrollTop=0;
}
function developer(){
  const main=$("#main");main.replaceChildren();switchLink();
  const head=el("div",null,"mainhead");
  head.append(el("small","ECom "+current.id+" · C 配置 · 6.2 首次整题 · 直接注入"),el("h1",current.title));
  const model=current.steps.filter(s=>s.kind==="model").length;
  const memory=current.steps.filter(s=>s.kind==="memory").length;
  head.append(el("p",model+" 次模型请求 · "+memory+" 次正文送达 · 整题"+(current.score.score?"通过":"未通过"),"meta"));
  const bar=el("div",null,"tools"),select=el("select"),search=el("input");
  select.setAttribute("aria-label","筛选事件类型");
  for(const [k,v] of Object.entries({all:"全部事件",...kinds})){const o=el("option",v);o.value=k;select.append(o);}
  select.value=filter;search.type="search";search.placeholder="搜索工具、事件或原话";search.setAttribute("aria-label",search.placeholder);search.value=stepSearch;
  bar.append(select,search);head.append(bar);main.append(head);
  const scroll=el("div",null,"scroll");main.append(scroll);
  function timeline(){
    scroll.replaceChildren();
    const visible=current.steps.filter(s=>(filter==="all"||filter===s.kind) &&
      (s.name+" "+titleOf(s)+" "+JSON.stringify(s.data)+(s.kind==="memory"?current.note:"")).toLowerCase().includes(stepSearch.toLowerCase()));
    let turn=-1;
    for(const s of visible){
      if(s.t!==turn){
        turn=s.t;const g=current.groups[turn],h=el("section",null,"turn");
        h.append(el("h3",turn?"第 "+turn+" 轮":"会话开始"),el("p",g.user==="###STOP###"?"模拟顾客结束会话":g.user||g.reply));
        scroll.append(h);
      }
      const b=button("",()=>selectStep(s.index),"step");b.id="step-"+s.index;
      b.setAttribute("aria-current",String(selected===s.index));
      b.append(el("small",kinds[s.kind]),el("span",titleOf(s)));scroll.append(b);
    }
    if(!visible.length)scroll.append(el("p","没有匹配的事件。"));
    return visible;
  }
  function onFilter(){
    filter=select.value;stepSearch=search.value.trim();const visible=timeline();
    if(visible.length && !visible.some(s=>s.index===selected))selectStep(visible[0].index);
    if(!visible.length)$("#side").replaceChildren(el("p","没有匹配的事件。"));
    else inspect();
  }
  select.onchange=onFilter;search.oninput=onFilter;timeline();inspect();
}
window.addEventListener("hashchange",loadPage);
loadPage();
