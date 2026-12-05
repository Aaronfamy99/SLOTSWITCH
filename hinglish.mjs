// Canonicalize common scheduling phrases while preserving unknown words for
// the selected model. Original text remains the transcript and model input.
const vocabulary={
  'आज':'aaj','कल':'kal','परसों':'parson','सुबह':'subah','शाम':'shaam','दोपहर':'dopahar','रात':'raat',
  'एक':'ek','दो':'do','तीन':'teen','चार':'chaar','पांच':'paanch','पाँच':'paanch','छह':'chhe','सात':'saat','आठ':'aath','नौ':'nau','दस':'das','ग्यारह':'gyarah','बारह':'baarah',
  'साढ़े':'saadhe','सवा':'sawa','पौने':'paune','बजे':'baje',
  'सोमवार':'somvaar','मंगलवार':'mangalvaar','बुधवार':'budhvaar','गुरुवार':'guruvaar','शुक्रवार':'shukravaar','शनिवार':'shanivaar','रविवार':'ravivaar',
  'मेरा':'mera','मेरी':'meri','मेरे':'mere','मुझे':'mujhe','हमारी':'hamari','आप':'aap',
  'कर':'kar','करो':'karo','करना':'karna','करें':'karein','दीजिए':'dijiye','दो':'do','देना':'dena','है':'hai','हैं':'hain','के':'ke','की':'ki','का':'ka','को':'ko','लिए':'liye','पर':'par','और':'aur',
  'नहीं':'nahi','मत':'mat','हाँ':'haan','हां':'haan','जी':'ji',
  'पहला':'pehla','पहली':'pehli','दूसरा':'doosra','दूसरी':'doosri','तीसरा':'teesra','तीसरी':'teesri','वाला':'wala','वाली':'wali','वाले':'wale','दोनों':'dono','सभी':'sabhi',
  'अपॉइंटमेंट':'appointment','अपॉइंटमेंट्स':'appointments','बुकिंग':'booking','बुक':'book','कैंसिल':'cancel','कैंसल':'cancel','रद्द':'cancel','शेड्यूल':'schedule','मीटिंग':'meeting','हेयरकट':'haircut','कन्फर्म':'confirm','कन्फर्मेशन':'confirmation','रिशेड्यूल':'reschedule',
  'दिखाओ':'dikhao','दिखाइए':'dikhaiye','बताओ':'batao','रुको':'ruko','रुकिए':'rukiye','बस':'bas','रहने':'rehne','शिफ्ट':'shift','बदल':'badal','बंद':'band','फिर':'phir','से':'se','सुनाओ':'sunao',
};
const numbers={ek:1,do:2,teen:3,char:4,chaar:4,panch:5,paanch:5,che:6,chhe:6,chhah:6,saat:7,aath:8,nau:9,das:10,gyarah:11,barah:12,baarah:12};
const days={aaj:'today',somvar:'monday',somvaar:'monday',mangalvar:'tuesday',mangalvaar:'tuesday',budhvar:'wednesday',budhvaar:'wednesday',guruvar:'thursday',guruvaar:'thursday',shukravar:'friday',shukravaar:'friday',shanivar:'saturday',shanivaar:'saturday',ravivar:'sunday',ravivaar:'sunday',itvaar:'sunday'};
export function normalizeHinglish(input,splitGroups=true){
  const original=input.trim();
  let text=original.toLowerCase().normalize('NFC').replace(/[०-९]/g,n=>'०१२३४५६७८९'.indexOf(n))
    .replace(/[\p{Script=Devanagari}]+/gu,word=>vocabulary[word]??word)
    .replace(/[।?!]+/g,' ').replace(/\s+/g,' ').trim();
  const mixed=/[\p{Script=Devanagari}]/u.test(original)||/\b(?:aur|kal|aaj|parso|parson|subah|shaam|sham|dopahar|raat|baje|mujhe|mera|meri|mere|karo|karna|kardo|karein|dijiye|wala|wali|haan|hanji|phir|dobara|band|nahi|nahin|mat|ruko|rukiye|pehla|doosra|dusra|teesra|bas|rehne|dono|sabhi|somvaar|mangalvaar|budhvaar|guruvaar|shukravaar|shanivaar|ravivaar)\b/.test(text);
  if(!mixed)return {text:original,mixed:false};
  text=text.replace(/\bkar\s+do\b|\bkardo\b/g,'karo').replace(/\b(?:please|plz|zara|ji|aap|mujhe)\b/g,' ').replace(/\s+/g,' ').trim();
  if(/\b(?:nahi|nahin|mat)\b/.test(text)){
    if(/\b(?:cancel|delete|remove|reschedule|move|book|schedule|confirm|karo|karna)\b/.test(text))return {text:'never mind',mixed:true};
    if(/^(nahi|nahin)$/.test(text))return {text:'no',mixed:true};
    return {text:original,mixed:true};
  }
  if(/\b(?:parso|parson|beeta|pichla|tha|thi)\b/.test(text))
    return {text:original,mixed:true,clarify:'Kaunsi exact date chahiye? Please tell me the date, for example January 12, and include AM or PM.'};
  if(/^(?:haan|han|hanji|yes)(?: (?:confirm|karo|karna|dijiye|bilkul))*$/.test(text))return {text:'confirm',mixed:true};
  if(/^(?:ruko|rukiye|bas|ruk jao)$/.test(text))return {text:'stop',mixed:true};
  if(/^(?:phir se sunao|dobara bolo|repeat karo)$/.test(text))return {text:'repeat that',mixed:true};
  if(/^(?:call band karo|call khatam karo)$/.test(text))return {text:'hang up',mixed:true};
  if(/^rehne do$/.test(text))return {text:'never mind',mixed:true};
  if(/^(?:(?:haan|dono|sabhi|sab|bookings|appointments|booking|appointment|confirm|book|karo|karna|dijiye|kar)\s*)+$/.test(text)&&
    /\b(?:dono|sabhi|sab)\b/.test(text)&&/\b(?:confirm|book)\b/.test(text))return {text:'confirm all',mixed:true};
  const adding=/\bek aur\b/.test(text);
  text=text.replace(/\bek aur\b/g,'another');
  if(adding&&!/\b(?:book|add|schedule|create)\b/.test(text))text='add '+text;
  const rawParts=splitGroups?text.split(/\s+(?:aur|and(?: then)?|phir|then|also)\s+|,\s*(?=(?:kal|aaj|subah|shaam|sham|dopahar|raat|\d|[a-z]+ baje))/):[text];
  if(rawParts.length>1&&/\b(?:book|add|schedule|create)\b/.test(text)){
    if(/\b(?:cancel|delete|remove|move|shift|reschedule|confirm)\b/.test(text))
      return {text:original,mixed:true,clarify:'Please give booking and cancellation or move requests separately.'};
    let period='';
    const parts=rawParts.map(part=>{
      const explicit=/\b(?:subah|shaam|sham|dopahar|raat|am|pm)\b/i.exec(part)?.[0];
      if(explicit)period=explicit;
      const timed=period&&!explicit?part+' '+period:part;
      const clause=/\b(?:book|add|schedule|create)\b/.test(timed)?timed:'book '+timed;
      return normalizeHinglish(clause,false);
    });
    const unclear=parts.find(part=>part.clarify);
    if(unclear)return unclear;
    return {text:parts.map(part=>part.text).join(' and '),parts:parts.map(part=>part.text),mixed:true,adding};
  }
  const ordinal=/^(?:pehla|pehli|doosra|doosri|dusra|dusri|teesra|teesri)(?: (?:wala|wali|wale|appointment|booking|choose|select|karo))*$/.exec(text);
  if(ordinal)return {text:text.startsWith('pehl')?'the first one':/^(doo|dus)/.test(text)?'the second one':'the third one',mixed:true};
  if(/\b(?:dikhao|dikhaiye|batao)\b/.test(text)&&/\b(?:appointments?|bookings?|schedule)\b/.test(text))return {text:'show my appointments',mixed:true};
  text=text.replace(/\bshift\b/g,'reschedule');
  const action=/\b(cancel|delete|remove|reschedule|move|book|schedule|add|confirm)\b/.exec(text)?.[1];
  if(!action&&!/\b(?:baje|subah|shaam|sham|dopahar|raat|kal|aaj)\b/.test(text))return {text:original,mixed:true};
  if(/^(?:(?:booking|appointment|my|meri|mera|confirm|karo|karna|dijiye|haan)\s*)+$/.test(text)&&action==='confirm')return {text:'confirm',mixed:true};
  text=text.replace(/\bkal\b/g,'tomorrow').replace(/\b[a-z]+\b/g,w=>days[w]??w);
  const period=/\bsubah\b/.test(text)?'AM':/\b(?:shaam|sham|dopahar|raat)\b/.test(text)?'PM':'';
  text=text.replace(/\b(?:subah|shaam|sham|dopahar|raat)\b/g,' ');
  text=text.replace(/\b(saadhe|sadhe|sawa|paune)\s+(\d{1,2}|[a-z]+)(?:\s+baje)?/g,(all,fraction,h)=>{
    let hour=Number(h)||numbers[h];if(!hour)return all;
    if(fraction==='paune')hour=hour===1?12:hour-1;
    return 'at '+hour+':'+(fraction==='sawa'?'15':fraction==='paune'?'45':'30')+(period?' '+period:'');
  });
  text=text.replace(/\b(\d{1,2}(?::[0-5]\d)?|[a-z]+)\s+baje\b/g,(all,h)=>{
    const hour=/^\d/.test(h)?h:numbers[h];
    return hour?'at '+hour+(period?' '+period:''):all;
  });
  if(period&&!/\b(?:am|pm)\b/i.test(text)&&/\d/.test(text))text+=' '+period;
  if(period&&!text.trim())text=period;
  text=text.replace(/\b(?:mera|meri|mere|hamari)\b/g,'my')
    .replace(/\b(?:karo|karna|karein|kar|dijiye|dena|hai|hain|ke|ki|ka|ko|liye|par)\b/g,' ')
    .replace(/\s+/g,' ').trim();
  if(action){
    text=text.replace(new RegExp('\\b'+action+'\\b'),'').trim();
    text=action+' '+text;
  }
  return {text:text.trim(),mixed:true,adding};
}
