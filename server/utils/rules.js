const patterns={Adulteration:[/\bdilut\w*/i,/\badulterat\w*/i,/\bchemical\w*/i,/\bfake\b/i,/\bsynthetic\b/i,/\bspurious\b/i,/\bcolou?ring agent\b/i],'Foreign-Object':[/\bglass\b/i,/\bhairs?\b/i,/\bstones?\b/i,/\bpebbles?\b/i,/\bmetal\b/i,/\bplastic\b/i,/\bnails?\b/i,/\bwires?\b/i,/\bforeign object\b/i,/\binsect\w*\b/i],Hygiene:[/\bdirt\w*/i,/\bunhygien\w*/i,/\bhygien\w*/i,/\bfilth\w*/i,/\bcockroach\w*/i,/\brats?\b/i,/\bpests?\b/i,/\bflies\b/i,/\bunclean\b/i,/\bmou?ld\w*/i,/\bsanitation\b/i],Mislabeling:[/\bexpir\w*/i,/\bmislabel\w*/i,/\blabel\w*/i,/\bmrp\b/i,/\bbest before\b/i,/\bfalse (claim|advertis)\w*/i,/\bmanufactur\w*/i],Service:[/\brude\b/i,/\bslow\b/i,/\bdelay\w*/i,/\bservice\b/i,/\bstaff\b/i,/\bwaiter\b/i,/\bovercharg\w*/i,/\bbill\b/i,/\bbehaviou?r\b/i,/\brefus\w*/i,/\bwait\w*/i]};
export function validateComplaintId(id=''){const regex=/^COMP-[0-9]{8}-[A-Z]{3}[0-9]{4}$/;const seq=[...'COMP-',...'DDDDDDDD','-',...'AAA',...'DDDD'];let state=0,trace=[0];for(const ch of String(id)){const s=seq[state];const ok=s==='D'?/[0-9]/.test(ch):s==='A'?/[A-Z]/.test(ch):s===ch;state=ok?state+1:-1;trace.push(state);if(state===-1)break;}const dfa=state===seq.length,re=regex.test(String(id));let dateOK=false,date=null,reason='Malformed ID: expected COMP-YYYYMMDD-AAA1234.';if(dfa&&re){const raw=id.slice(5,13),iso=`${raw.slice(0,4)}-${raw.slice(4,6)}-${raw.slice(6,8)}`,d=new Date(`${iso}T00:00:00Z`);dateOK=!Number.isNaN(+d)&&d.toISOString().slice(0,10)===iso;date=dateOK?iso:null;reason=dateOK?'Valid complaint ID.':`Impossible date '${raw}'.`;}return {complaint_id:id,dfa,regex:re,agree:dfa===re,dfa_trace:trace,date_ok:dateOK,valid:dfa&&re&&dateOK,reason,resto_code:dfa&&re?id.slice(14,17):null,date};}
export function classify(description=''){const hits={};for(const [cat,regs] of Object.entries(patterns)){const found=regs.map(r=>description.match(r)?.[0]).filter(Boolean);if(found.length)hits[cat]=found;}const order=['Adulteration','Foreign-Object','Hygiene','Mislabeling','Service'];const category=order.find(c=>hits[c])||'Unclassified';return {category,manualReview:category==='Unclassified',matched:hits,conflict:Object.keys(hits).length>1};}
export const priorityFor=(c,u)=>u==='Emergency'?1:({Adulteration:1,'Foreign-Object':1,Hygiene:2,Mislabeling:3,Service:4,Unclassified:4}[c]||4);

export const escapeRegex = (s = '') => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SLA_HOURS = { 1: 48, 2: 96, 3: 168, 4: 240 };
export const slaHoursFor = (priority, urgency) => (urgency === 'Emergency' ? 24 : SLA_HOURS[priority] || 240);
export const effectivePriority = (c, now = new Date()) => {
  const waitedHours = Math.max(0, (now - new Date(c.prioritySince || c.createdAt)) / 3600000);
  return Math.max(1, (c.priorityBase ?? c.priority) - Math.floor(waitedHours / 24));
};

export function priorityDecision(category, urgency, description = '') {
  const severe = /\b(hospitali[sz]ed|unconscious|poisoning|bloody|choking|severe allergic|breathing difficulty)\b/i.test(description);
  const priority = severe ? 1 : priorityFor(category, urgency);
  return { priority, reason: severe ? 'P1: description indicates severe health harm' : urgency === 'Emergency' ? 'P1: emergency indication requires urgent investigation' : `P${priority}: category ${category} under the illustrative food-safety rules` };
}
