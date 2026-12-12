const categories = [
  {
    label: 'Team & Club Orders',
    note: 'Minimum order of 10 pieces — pricing confirmed on enquiry.',
    items: [
      { name: 'Muay Thai Shorts', enquiryOnly: true },
      { name: 'Jiu-Jitsu Gis', enquiryOnly: true },
      { name: 'MMA Gear', enquiryOnly: true },
      { name: 'Football Kits', enquiryOnly: true },
      { name: 'Rugby Kits', enquiryOnly: true },
    ],
  },
  {
    label: 'Fighter Bundles',
    note: 'Includes Ring Jacket, Fight Shorts, and T-Shirt or Vest',
    items: [
      { name: 'Kids Fighter Bundle', fromPrice: 150 },
      { name: 'Adults Fighter Bundle', fromPrice: 250 },
    ],
  },
  {
    label: 'Fight Shorts',
    items: [
      { name: 'Standard Fight Shorts', fromPrice: 120 },
      { name: 'Gladiator Shorts', fromPrice: 140 },
    ],
  },
  {
    label: 'Training Kit',
    items: [{ name: 'Training T-Shirt & Shorts Set', fromPrice: 40 }],
  },
  {
    label: 'Clothing',
    items: [
      { name: 'T-Shirt', fromPrice: 25 },
      { name: 'Vest', fromPrice: 20 },
      { name: 'Hoodie', fromPrice: 35 },
    ],
  },
  {
    label: 'Flags & Walkout Banners',
    items: [
      { name: 'Walkout Flag', fromPrice: 20 },
      { name: 'Walkout Banner', fromPrice: 20 },
    ],
  },
];

const SPORT_FIELDS = {
  'Fight Wear': [
    { id: 'discipline', label: 'Fight Discipline', type: 'select', options: ['Boxing', 'MMA', 'Muay Thai', 'Brazilian Jiu-Jitsu', 'Kickboxing', 'Other'] },
    { id: 'items', label: 'Items Needed', type: 'select', options: ['Fight Shorts', 'Ring Jacket', 'Full Fighter Bundle (Shorts + Jacket + Top)', 'Training Kit', 'Other / Multiple'] },
    { id: 'fighterName', label: 'Fighter / Gym Name for Customisation', type: 'text', placeholder: 'e.g. Team Lioness Boxing' },
  ],
  'Rugby Kits': [
    { id: 'teamName', label: 'Team / Club Name', type: 'text', placeholder: 'e.g. Northfields RFC' },
    { id: 'kitType', label: 'Kit Type', type: 'select', options: ['Home Kit', 'Away Kit', 'Home & Away', 'Training Kit', 'Full Club Package'] },
    { id: 'league', label: 'League / Division (optional)', type: 'text', placeholder: 'e.g. National League 2' },
  ],
  'Football Kits': [
    { id: 'teamName', label: 'Team / Club Name', type: 'text', placeholder: 'e.g. Oakfield FC' },
    { id: 'kitType', label: 'Kit Type', type: 'select', options: ['Home Kit', 'Away Kit', 'Home & Away', 'Goalkeeper Kit', 'Training Kit', 'Full Club Package'] },
    { id: 'league', label: 'League / Division (optional)', type: 'text', placeholder: 'e.g. Sunday League Division 1' },
  ],
  'Gym Wear': [
    { id: 'gymName', label: 'Gym / Brand Name', type: 'text', placeholder: 'e.g. Elite Fitness' },
    { id: 'items', label: 'Items Needed', type: 'select', options: ['T-Shirts', 'Hoodies', 'Shorts', 'Full Training Set', 'Mixed Items'] },
  ],
  'Dancewear': [
    { id: 'danceStyle', label: 'Dance Style', type: 'select', options: ['Street Dance', 'Ballet / Contemporary', 'Cheerleading', 'Competition Dance', 'Other'] },
    { id: 'groupName', label: 'Group / School Name', type: 'text', placeholder: 'e.g. Rhythm Dance Academy' },
    { id: 'eventType', label: 'Event / Purpose', type: 'text', placeholder: 'e.g. Competition, end of year show' },
  ],
  'Custom & Other': [
    { id: 'itemType', label: 'What Are You Looking For?', type: 'text', placeholder: 'e.g. Walkout flag, banner, custom hoodie...' },
    { id: 'purpose', label: 'Purpose / Event', type: 'text', placeholder: 'e.g. Fight night walkout, club fundraiser' },
  ],
};


export const DEFAULT_CATALOGUE={categories:categories.map(c=>({...c,items:c.items.map(p=>({...p,active:true,minQty:p.enquiryOnly?10:1}))})),sports:SPORT_FIELDS};
export const FIGHTER_BUNDLES=['Kids Fighter Bundle','Adults Fighter Bundle'];
export const FIGHT_SHORTS=['Standard Fight Shorts','Gladiator Shorts'];
export const SPECIAL_PRODUCTS=[...FIGHTER_BUNDLES,...FIGHT_SHORTS,'T-Shirt'];
export const TSHIRT_BUNDLES=[{minQty:20,price:350},{minQty:10,price:200}];
export const getTShirtBundle=qty=>TSHIRT_BUNDLES.find(b=>qty>=b.minQty)??null;
export const productOf=(c,name)=>c.categories.flatMap(g=>g.items).find(p=>p.name===name&&p.active);
export function estimatePence(c,item){
 const p=productOf(c,item.garmentType),qty=Number(item.quantity);
 if(!p||p.enquiryOnly||!Number.isSafeInteger(qty)||qty<p.minQty||qty>10000)return null;
 let total=Math.round(p.fromPrice*100)*qty;
 if(p.name==='T-Shirt'){if(qty>20)return null;const bundle=getTShirtBundle(qty);if(bundle)total=bundle.price*100;}
 const upgrade=FIGHTER_BUNDLES.includes(p.name)?item.bundleConfig?.fightShorts:FIGHT_SHORTS.includes(p.name)?item:null;
 if(upgrade?.premiumMaterials===true)total+=2000*qty;
 if(upgrade?.embroideredSideBand===true)total+=1500*qty;
 return total;
}
export const estimateLabel=p=>p==null?'Price on enquiry':'From £'+(p/100).toFixed(2).replace(/\.00$/,'');
const reserved=new Set(['name','email','phone','quantity','colour preferences','additional info','sport category','estimated total','note','catalogue revision','__proto__','constructor','prototype']);
const str=(v,max)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max;
export function validateCatalogue(c){
 if(!c||!Array.isArray(c.categories)||c.categories.length!==DEFAULT_CATALOGUE.categories.length||!c.sports||typeof c.sports!=='object')return 'Invalid catalogue.';
 const names=new Set();let count=0;
 for(const [i,g] of c.categories.entries()){
  if(!g||g.label!==DEFAULT_CATALOGUE.categories[i].label||typeof (g.note??'')!=='string'||(g.note??'').length>250||!Array.isArray(g.items))return 'Invalid category.';
  for(const p of g.items){
   if(!p||++count>150||!str(p.name,100)||names.has(p.name.toLowerCase())||typeof p.active!=='boolean'||!Number.isSafeInteger(p.minQty)||p.minQty<1||p.minQty>10000||typeof p.enquiryOnly!=='boolean'&&p.enquiryOnly!==undefined)return 'Check product names, minimum quantity and active status. Names must be unique.';
   names.add(p.name.toLowerCase());
   if(!p.enquiryOnly&&(!Number.isFinite(p.fromPrice)||p.fromPrice<=0||p.fromPrice>10000||Math.abs(p.fromPrice*100-Math.round(p.fromPrice*100))>0.00001))return 'Enter a starting price between £0.01 and £10,000.';
   if(p.fixedPrice!==undefined||p.name==='T-Shirt'&&p.enquiryOnly)return 'The T-shirt bundle must retain a starting price; fixed pricing is not supported.';
  }
 }
 if(!c.categories.some(g=>g.items.some(p=>p.active)))return 'Keep at least one product active.';
 for(const n of SPECIAL_PRODUCTS)if(!c.categories.some(g=>g.items.some(p=>p.name===n)))return 'Keep special products; hide rather than rename them.';
 if(Object.keys(c.sports).length!==Object.keys(DEFAULT_CATALOGUE.sports).length)return 'Invalid sports forms.';
 for(const s of Object.keys(DEFAULT_CATALOGUE.sports)){
  const list=c.sports[s],ids=new Set(),labels=new Set();if(!Array.isArray(list)||list.length>15)return 'Each sports form supports up to 15 questions.';
  for(const f of list){
   if(!f||!str(f.id,40)||!/^\w+$/.test(f.id)||['fullName','email','phone','quantity','colours','additionalInfo','__proto__','constructor','prototype'].includes(f.id)||ids.has(f.id)||!str(f.label,100)||reserved.has(f.label.toLowerCase())||labels.has(f.label.toLowerCase())||!['text','select'].includes(f.type)||typeof (f.required??false)!=='boolean')return 'Check question names, types and unique IDs.';
   ids.add(f.id);labels.add(f.label.toLowerCase());
   if(f.type==='select'&&(!Array.isArray(f.options)||!f.options.length||f.options.length>40||new Set(f.options).size!==f.options.length||!f.options.every(x=>str(x,120))))return 'Dropdowns need 1–40 unique choices.';
   if(f.placeholder!==undefined&&(typeof f.placeholder!=='string'||f.placeholder.length>200))return 'Question hint is too long.';
  }
 }
 return '';
}
