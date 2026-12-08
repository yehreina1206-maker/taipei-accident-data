(function(){
'use strict';
const rules={'未注意車前狀態':'檢查照明、視距與標線辨識度','未保持行車安全距離':'評估安全車距警示及速度管理','未依規定讓車':'檢討路權標示與號誌','變換車道或方向不當':'檢測標線反光與車道導引','變換車道不當':'檢測標線與車道導引','左轉彎未依規定':'檢討左轉號誌與動線','右轉彎未依規定':'檢討右轉動線與行人衝突','搶越行人穿越道':'評估行人早開或專用時相'};
const pct=(n,d)=>d?(100*n/d).toFixed(2)+'%':'無資料';
const top=(a)=>[...(a||[])].filter(x=>x.count>0).sort((a,b)=>b.count-a.count);
const name=s=>Object.values(s.filterLabels).join('／');
function report(s,a){
 if(!s.total)return '本次篩選無事故資料，無法提出可靠建議。';
 const d=top(s.byDistrict),r=top(s.byRoadType),c=top(s.topCauses), out=[`本次篩選（${name(s)}）共 ${s.total} 件事故，A1 ${s.a1} 件（${pct(s.a1,s.total)}），平均每件受傷 ${(s.injuries/s.total).toFixed(2)} 人。`];
 if(d.length)out.push(`行政區件數前三（依現有篩選範圍）：${d.slice(0,3).map(x=>`${x.label} ${pct(x.count,s.total)}`).join('、')}。`);
 if(r.length)out.push(`道路型態以${r[0].label}最多（${pct(r[0].count,s.total)}）。`);
 if(c.length)out.push(`肇因資料分母 ${s.causeRows} 件（含未判定 ${s.undeterminedCauses} 件），主要肇因為${c.slice(0,3).map(x=>`${x.label} ${pct(x.count,s.causeRows)}`).join('、')}。建議${rules[c[0].label]||'進行現地調查'}。`);else out.push('無可排名的肇因資料。');
 if(a&&a.total){out.push(`比較基準：${name(a)}。A1占比由 ${pct(a.a1,a.total)} 至 ${pct(s.a1,s.total)}。`);
 const common=top(a.byDistrict).slice(0,3).filter(x=>d.slice(0,3).some(y=>y.label===x.label));if(common.length)out.push('共同前三行政區：'+common.map(x=>x.label).join('、')+'。');
 if(top(a.byRoadType)[0]?.label===r[0]?.label&&r.length)out.push('兩組最多事故的道路型態皆為'+r[0].label+'。');
 if(a.causeRows&&s.causeRows){const dif=c.filter(x=>a.topCauses.some(y=>y.label===x.label)).map(x=>({label:x.label,delta:100*(x.count/s.causeRows-a.topCauses.find(y=>y.label===x.label).count/a.causeRows)})).sort((x,y)=>y.delta-x.delta);if(dif[0]?.delta>0)out.push(`共同前十大肇因中，${dif[0].label}占比增加最多（${dif[0].delta.toFixed(2)} 個百分點）。建議${rules[dif[0].label]||'進一步調查'}。`);}
 const hours={'0':3,'1':5,'2':5,'3':3,'4':8};const h=hours[s.filters.period],ha=hours[a.filters.period];if(h&&ha&&Object.keys(s.filters).every(k=>k==='period'||s.filters[k]===a.filters[k]))out.push(`依時段長度調整，基準 ${ (a.total/ha).toFixed(1)}、目前 ${(s.total/h).toFixed(1)} 件／小時區間（累計，非實際事故率）。`);
 }
 if(s.total<30||a&&a.total<30)out.push('樣本數少，比例可能不穩定。');
 out.push('以上為描述性分析；未控制交通暴露量，不能推論因果。道路型態與肇因為分開統計，建議須經現地調查驗證。');return out.join('\n\n');
}
const section=document.createElement('section');section.style.cssText='padding:20px;background:white;color:#222;margin:16px;border-radius:10px';section.innerHTML='<h2>自動市政分析</h2><p id="ma-status">請先套用篩選</p><button id="ma-save">儲存目前情境 A</button> <button id="ma-clear">清除 A</button> <button id="ma-run">生成分析報告</button><p id="ma-base"></p><h3>個人 AI 進階分析</h3><p>僅整理統計摘要，不會自動傳送資料。請複製指令，前往 AI 平台並使用自己的帳號貼上。</p><button id="ma-copy">複製 AI 分析指令</button> <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">前往 ChatGPT</a> ｜ <a href="https://gemini.google.com/" target="_blank" rel="noopener noreferrer">前往 Gemini</a><p id="ma-copy-status" role="status"></p><textarea id="ma-prompt" readonly hidden style="width:100%;min-height:180px"></textarea><div id="ma-output" style="white-space:pre-wrap;line-height:1.7"></div>';document.getElementById('stats-section').after(section);
let current=null,base=null,version=0;const el=id=>document.getElementById(id);const output=el('ma-output');
window.addEventListener('accident-stats',e=>{current=e.detail;version++;output.textContent='';el('ma-status').textContent=current?name(current):'請先套用篩選';});
el('ma-save').onclick=()=>{if(current){base=JSON.parse(JSON.stringify(current));el('ma-base').textContent='情境 A：'+name(base);version++;output.textContent='';}};
el('ma-clear').onclick=()=>{base=null;version++;el('ma-base').textContent='';output.textContent='';};
function summary(s){return {條件:s.filterLabels,事故件數:s.total,A1:s.a1,受傷人數:s.injuries,死亡人數:s.deaths,行政區:s.byDistrict,道路型態:s.byRoadType,前十大肇因:s.topCauses,肇因資料分母:s.causeRows,未判定肇因:s.undeterminedCauses};}
function buildPrompt(){return '請以繁體中文撰寫臺北市交通安全市政分析報告。根據以下統計摘要，整理主要特徵、共同點與差異（若有兩組）、可能解釋、具體改善建議與限制。不得虛構數據或路段，不得將事故件數當作事故發生率，不得將分開統計的道路型態與肇因視為交叉統計；注意樣本數、肇因分母及時段長度。\n\n'+JSON.stringify({情境A:base?summary(base):null,目前情境:summary(current)},null,2)+'\n\n規則式分析參考：\n'+report(current,base);}
function resetPrompt(){el('ma-prompt').hidden=true;el('ma-prompt').value='';el('ma-copy-status').textContent='';}
window.addEventListener('accident-stats',resetPrompt);el('ma-save').addEventListener('click',resetPrompt);el('ma-clear').addEventListener('click',resetPrompt);
el('ma-run').onclick=()=>{if(!current){output.textContent='請先套用篩選。';return;}output.textContent='【規則式分析】\n'+report(current,base);};
el('ma-copy').onclick=async()=>{if(!current||!current.total){el('ma-copy-status').textContent='請先篩選出有效事故資料。';return;}const p=el('ma-prompt');p.value=buildPrompt();p.hidden=false;try{await navigator.clipboard.writeText(p.value);el('ma-copy-status').textContent='已複製，請前往 AI 平台貼上。';}catch(e){p.focus();p.select();el('ma-copy-status').textContent='請按 Ctrl+C（或手動複製）後前往 AI 平台貼上。';}};
})();
