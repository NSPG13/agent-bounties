/* Separate sample submissions. The downloaded tests contain no sample answers. */
(function(root){
  "use strict";
  const api=typeof module!=="undefined"&&module.exports?require("./project-checks.js"):root.AgentizableTests;
  const {list,pack,utf8}=api.shared();
  function web(d,fault) {
    const replaced=Object.fromEntries(d.replaced);
    const links=[],pages=[],brands=[];
    let number=0;
    for(const name of d.makes) {
      brands.push(`<a href="#${name}">${name}</a>`);
      links.push(`<h2 id="${name}">${name}</h2>`);
      for(let j=0;j<d.models;j++){
        const ids=d.fits[number++];
        links.push(`<a href="#M${number}">Model ${number}</a>`);
        pages.push(`<section id="M${number}"><h2>Model ${number}</h2><ul>`);
        const used=new Set();
        for(const original of ids){
          const p=d.parts[replaced[original]??original];
          if(used.has(p.code))continue;
          used.add(p.code);
          const cents=p.price+Number(fault&&number===820&&used.size===7);
          pages.push(`<li>${p.code} / $${Math.floor(cents/100)}.${String(cents%100).padStart(2,"0")} / ${p.stock} in stock</li>`);
        }
        pages.push('</ul><a href="#start">Choose another model</a></section>');
      }
    }
    return utf8(['<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Parts finder</title><style>body{margin:32px auto;padding:0 20px;max-width:960px;color:#183227;font:18px/1.5 system-ui}a{display:inline-block;border:1px solid #bad9c1;border-radius:9px;padding:8px 12px;margin:4px;color:#125536;text-decoration:none}a:hover,a:focus{background:#d6f1d5}h2{scroll-margin-top:24px}section{display:none}section:target{display:block;padding:20px;border:2px solid #487b46;border-radius:16px}body:has(section:target)>:not(section){display:none}ul{list-style:none;padding:0}li{padding:9px;border-bottom:1px solid #becac1}li:nth-child(odd){background:#f3f8f1}</style><body><h1 id="start">Find parts</h1>',...brands,...links,...pages,'</body></html>',''].join("\n"));
  }
  function automation(shops,fault) {
    const mappings={};
    for(const shop of shops){
      const fields=["order","revision","state","product","units","price"].map(key=>shop.columns.find(column=>column.startsWith(key+"_")));
      const cancel=fault&&shop.name==="Retailer-7"?"MISSED":shop.cancel;
      mappings[shop.name]={fields,cancel,pack:shop.pack,scale:shop.scale};
    }
    return utf8(JSON.stringify(mappings));
  }
  function data(d,fault) {
    const ledger=d.agreements.map(()=>new Array(24).fill(0));
    for(const [a,m,paid,correction] of d.usage)ledger[a][m]+=paid+correction;
    const lines=["artist,month,artist_cents,label_cents"];
    ledger.forEach((months,a)=>months.forEach((pool,m)=>{
      const [first,second,start]=d.agreements[a];
      const share=Math.round(pool*(m<start?first:second)/10000)+Number(fault&&a===448&&m===9);
      lines.push([a+1,m+1,share,pool-share].join(","));
    }));
    return utf8(lines.join("\n")+"\n");
  }
  function testing(items,fault) {
    const output=["Redirect from,Redirect to"];
    items.forEach(({old,newSlug,locales,retired,successor},i)=>{
      for(const lang of locales){
        const target=fault&&i===8431&&lang==="fr"?"en":lang;
        output.push(`/${lang}/old/${old},/${target}/products/${retired?successor:newSlug}`);
      }
    });
    return utf8(output.join("\n")+"\n");
  }
  function research(days,fault) {
    // A solver used exact shortest tours per assigned van, serving the urgent stop first.
    const routes=[[[1,9,11,14,2,12,6,4,3,13,8,7,10,5],[15,18,20,16,27,25,28,22,17,26,19,21,24,23],[29,35,42,34,39,33,36,38,30,37,41,31,40,32],[43,49,54,51,50,46,44,47,52,53,48,55,56,45],[57,70,61,59,62,63,60,69,58,67,64,68,65,66],[71,81,72,77,73,79,76,80,84,75,78,82,83,74],[85,87,96,88,95,91,93,97,90,86,94,92,89],[98,109,110,104,102,105,107,101,106,99,100,103,108],[111,120,121,123,116,118,122,113,119,112,114,115,117],[124,129,125,134,127,131,130,135,133,132,136,126,128],[137,143,146,147,145,140,148,138,141,142,149,144,139],[150,159,154,161,152,156,162,151,153,155,160,158,157],[163,168,170,167,166,171,175,165,174,164,172,169,173],[176,182,177,187,178,181,188,186,179,180,185,183,184],[189,201,195,200,194,199,193,196,197,192,191,190,198],[202,208,209,205,203,213,207,204,211,210,212,214,206],[215,222,216,219,217,226,225,223,220,221,224,218,227],[228,238,232,230,239,236,234,240,237,235,229,233,231]],[[1,5,6,14,4,9,8,11,2,3,7,12,13,10],[15,23,26,17,18,19,27,24,16,21,22,25,20,28],[29,39,30,42,35,36,31,40,33,32,38,34,41,37],[43,51,45,46,55,54,47,52,48,44,50,56,49,53],[57,70,68,66,58,61,69,65,67,64,63,59,62,60],[71,82,72,77,84,73,74,76,75,83,78,80,79,81],[85,93,94,89,87,88,86,95,92,97,90,96,91],[98,105,110,99,104,106,107,102,100,101,109,108,103],[111,122,120,112,115,117,114,119,113,121,116,118,123],[124,136,131,133,129,130,126,128,125,127,135,132,134],[137,139,144,149,142,143,140,138,148,145,146,147,141],[150,155,152,159,162,161,154,160,153,157,151,158,156],[163,171,173,166,170,165,169,172,175,164,174,167,168],[176,178,181,177,187,180,184,186,182,179,188,185,183],[189,201,193,195,199,194,197,190,198,192,200,196,191],[202,211,205,210,212,203,209,213,207,206,208,214,204],[215,227,223,224,221,220,219,218,225,217,226,222,216],[228,236,229,231,237,232,239,235,233,238,240,234,230]],[[1,13,5,8,2,11,4,6,7,14,12,3,9,10],[15,20,23,26,18,21,22,16,17,25,19,27,24,28],[29,36,40,38,37,34,30,35,32,39,42,31,33,41],[43,53,56,47,52,48,54,44,45,50,49,46,55,51],[57,59,58,64,60,62,70,66,67,65,69,61,68,63],[71,73,81,80,84,76,74,75,79,77,83,78,82,72],[85,95,93,94,88,91,87,90,89,92,97,96,86],[98,108,101,100,102,110,104,99,109,107,106,103,105],[111,115,116,112,113,123,114,120,117,118,119,121,122],[124,132,125,126,129,135,134,131,127,136,128,130,133],[137,141,147,144,145,148,139,142,143,140,138,146,149],[150,154,153,152,161,160,159,162,157,155,151,158,156],[163,164,175,169,166,171,168,172,174,165,173,167,170],[176,181,177,182,184,187,178,179,185,186,188,180,183],[189,199,192,197,190,194,201,198,193,200,196,191,195],[202,207,208,205,212,204,214,211,203,213,209,210,206],[215,221,220,224,226,222,223,217,227,219,218,216,225],[228,236,229,235,237,231,230,238,240,234,232,239,233]],[[1,2,11,4,13,3,12,10,8,14,5,7,6,9],[15,22,24,26,28,21,18,25,16,17,19,20,23,27],[29,40,37,38,30,32,42,33,41,31,35,36,39,34],[43,44,53,48,45,52,49,46,50,54,56,47,51,55],[57,61,65,67,66,64,70,62,59,69,63,60,68,58],[71,80,78,81,73,82,83,79,84,72,74,75,77,76],[85,94,89,92,96,87,90,88,91,93,86,97,95],[98,107,101,103,105,100,102,108,106,104,110,109,99],[111,121,119,118,120,114,112,116,115,117,113,122,123],[124,128,129,127,134,130,133,136,132,131,125,135,126],[137,149,139,148,143,141,146,144,138,147,145,140,142],[150,155,159,158,161,157,160,156,154,152,151,153,162],[163,166,172,165,174,171,170,169,164,167,168,173,175],[176,183,178,184,181,186,188,179,177,182,187,180,185],[189,196,194,193,201,192,199,190,200,198,191,197,195],[202,208,206,210,207,205,204,211,213,209,214,212,203],[215,217,226,222,218,225,216,223,219,221,224,227,220],[228,239,232,237,238,231,235,236,230,233,234,240,229]],[[1,12,14,13,6,7,5,9,4,8,2,3,10,11],[15,26,20,21,23,16,18,27,24,19,28,25,17,22],[29,41,37,39,42,40,36,38,32,35,31,33,30,34],[43,51,54,53,49,52,46,48,47,44,55,50,56,45],[57,69,65,66,61,63,60,58,70,62,68,59,64,67],[71,77,84,76,74,78,83,73,75,80,79,72,81,82],[85,93,90,96,88,86,92,87,95,89,97,91,94],[98,104,102,110,103,106,100,107,99,108,105,109,101],[111,114,122,121,119,116,123,120,113,118,117,112,115],[124,127,125,132,130,128,129,134,136,126,133,131,135],[137,139,145,147,141,149,138,148,142,144,140,146,143],[150,156,152,157,161,158,160,153,155,162,154,159,151],[163,171,173,174,166,164,172,167,165,169,170,175,168],[176,188,178,179,181,184,187,186,185,183,180,182,177],[189,201,196,192,194,200,198,193,199,195,197,191,190],[202,210,204,211,212,206,209,207,205,208,214,203,213],[215,226,227,221,223,225,218,216,224,220,222,217,219],[228,237,230,229,235,239,236,231,232,238,233,240,234]]];
    if(fault)routes[3][4].splice(3,1);
    return utf8(JSON.stringify(routes));
  }
  function market(d,fault) {
    // Invented people and answers. No real person was interviewed for this sample.
    const says=[
      ["I want a lower price before anything else","Getting it faster matters most to me","I need more options to choose from","Good help when something fails is what I need"],
      ["I always buy on the website at night","I use the app because it is quicker","I like to go to the store and look","I buy on a marketplace with everything together"],
      ["I spend less than twenty five dollars","It is around fifty dollars most months","Close to one hundred dollars a month","More than two hundred when I stock up"],
      ["I also buy from a large chain nearby","My local shop knows what I like","Another online store has better photos","I do not buy this from anybody else"],
      ["The price stops me most of the time","I am not sure I can trust the seller","It takes too long to get here","I never find the product I want"],
      ["A small discount would bring me back","Free delivery would make me order today","I forget about it and a reminder would help","I would come back for something new"]
    ];
    const pick=(g,i,q)=>(i*[2,3,4,5,6,8][q]+g*3+q)%7<3?(g*q+q)%4:(i+g+q)%4;
    const form=d.groups.flatMap((group,g)=>list(d.form_per_group,i=>({id:"F"+String(g*100+i+1).padStart(3,"0"),group,told_it_is_ai:true,agreed:true,answers:d.questions.map((_,q)=>pick(g,i,q))})));
    const interviews=d.groups.flatMap((group,g)=>list(d.interviews_per_group,i=>({id:"P"+String(g*10+i+1).padStart(3,"0"),group,told_it_is_ai:true,agreed:true,
      answers:d.questions.map((_,q)=>says[q][pick(g,i,q)]+", and that has been true for "+(i+2)+" months.")})));
    const findings=d.questions.map((question,q)=>{
      const counts=d.groups.map(group=>question.options.map((_,o)=>form.filter(p=>p.group===group&&p.answers[q]===o).length));
      const totals=question.options.map((_,o)=>counts.reduce((sum,row)=>sum+row[o],0));
      const quotes=[0,11,22].map(n=>interviews[n+q]).map(p=>({interview:p.id,text:p.answers[q].split(",")[0]}));
      return {question:question.id,counts,top:totals.indexOf(Math.max(...totals)),quotes};
    });
    if(fault)findings[3].quotes[1].text="Everybody I know has already switched to you";
    return utf8(JSON.stringify({form,interviews,findings}));
  }
  function media(d,fault) {
    function format(t) {
      const pad=n=>String(n).padStart(2,"0");
      return pad(Math.floor(t/3600000))+":"+pad(Math.floor(t/60000)%60)+":"+pad(Math.floor(t/1000)%60)+"."+String(t%1000).padStart(3,"0");
    }
    const files=[];
    for(const {id,segments,cues} of d.lessons){
      const output=Object.fromEntries(Object.keys(d.phrases).map(lang=>[lang,["WEBVTT",""]]));
      for(const [a,b,line] of cues){
        let cut=0;
        for(const [s,e] of segments){
          const from=Math.max(a,s),to=Math.min(b,e);
          if(from<to)for(const [lang,phrases] of Object.entries(d.phrases)){
            const drift=fault&&id===87&&lang==="es"&&a===7700?1000:0;
            output[lang].push(format(cut+from-s+drift)+" --> "+format(cut+to-s),phrases[line],"");
          }
          cut+=e-s;
        }
      }
      for(const [lang,lines] of Object.entries(output))files.push([`lesson-${id}-${lang}.vtt`,lines.join("\n")+"\n"]);
    }
    return pack(files);
  }
  function writing(d,fault) {
    const selected=d.chapters.filter(c=>d.current[d.sections.indexOf(c.title)]===c.version);
    return pack(d.stores.map(({id,area,pickup,delivery})=>{
      const region=d.regions[area];
      const entries=selected.filter(c=>!(c.title==="Deliveries"&&!delivery||c.title==="Pickups"&&!pickup));
      const contents=entries.map(c=>{
        let text=c.text;
        for(const [key,number] of Object.entries(region))text=text.replace("{"+key+"}",String(number));
        if(fault&&id===1163&&c.title==="Returns")text=text.replace(String(region.days),"90");
        return `<h2>${c.title}</h2><p>${text}</p>`;
      });
      const book=`<!doctype html><html lang="en"><meta charset="utf-8"><title>Branch ${id}</title><body><h1>Branch ${id}</h1>\n${contents.join("\n")}\n</body></html>\n`;
      return ["branch-"+id+".html",book];
    }));
  }
  const make={web,automation,data,testing,research,market,media,writing};
  const sample=(id,fault=false)=>make[id](api.project(id).inputs(),fault);
  if(typeof module!=="undefined"&&module.exports)module.exports=sample;
  else root.AgentizableSample=sample;
})(globalThis);
