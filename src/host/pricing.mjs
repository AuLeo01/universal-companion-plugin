// P1.5 phase 1: versioned model-price catalog, manual FX snapshots, and
// integer-exact cost estimation. No external FX API is contacted and no
// allowlist host is added in this phase; rates are manual/versioned only.
// All money intermediate math uses BigInt; persisted BigInt values are
// decimal strings (JSON cannot serialize BigInt).
export const SUPPORTED_CURRENCIES = Object.freeze({
  USD: Object.freeze({ exponent: 2 }),
  TWD: Object.freeze({ exponent: 0 }),
  SGD: Object.freeze({ exponent: 2 }),
});
export const MISSING_PRICE_MESSAGE = '還不知道這個模型的單價，怕亂花錢先暫停一下；可以改只開 Token 上限先聊，或手動填一個估價';
export const DEFAULT_COST_BUFFER_BPS = 1000;
const NANO = 1000000000n;

function plain(v){return v&&typeof v==='object'&&!Array.isArray(v);}
function reqStr(v,name){if(typeof v!=='string'||!v)throw new TypeError('required field missing');return v;}
function nano(v,name,{nullable=false}={}){
  if(v===null||v===undefined){if(nullable)return null;throw new TypeError('required field missing');}
  const b=typeof v==='bigint'?v:(typeof v==='string'&&/^\d+$/.test(v)?BigInt(v):(Number.isSafeInteger(v)&&v>=0?BigInt(v):null));
  if(b===null||b<0n)throw new TypeError('must be a non-negative integer');
  return b.toString();
}
export function currencyExponent(c) {
  const entry = SUPPORTED_CURRENCIES[c];
  if (!entry) {
    throw new TypeError('unsupported currency');
  }
  return entry.exponent;
}
export function ceilDiv(a,b){return (a+b-1n)/b;}

function priceEntry(provider,model,inputUsd,outputUsd){
  // USD per 1M tokens -> nano-USD per 1M tokens, exact decimal via string.
  const toNano=(x)=>{const [i,f='']=String(x).split('.');return (BigInt(i)*NANO+BigInt((f+'000000000').slice(0,9))).toString();};
  return Object.freeze({
    price_id:`bundled:${provider}:${model}:v1`,provider,model_pattern:model,match_type:'prefix',
    api_region:null,service_tier:null,unit:'per_1m_tokens',currency:'USD',
    input_nano_per_1m:toNano(inputUsd),output_nano_per_1m:toNano(outputUsd),
    cache_read_nano_per_1m:null,cache_write_nano_per_1m:null,cache_null_means:'included',
    effective_from:'2026-01-01T00:00:00.000Z',effective_to:null,
    source_url:null,source_checked_at:null,status:'verified',
  });
}
// Bundled catalog: exact/prefix only. There is deliberately no provider
// "default" entry; unknown models must not fall into a generic price.
export const DEFAULT_MODEL_PRICES = Object.freeze([
  priceEntry('openai','gpt-4o-mini',0.15,0.6),priceEntry('openai','gpt-4o',2.5,10),
  priceEntry('anthropic','claude-3-5-haiku',0.8,4),priceEntry('anthropic','claude-3-5-sonnet',3,15),
  priceEntry('gemini','gemini-1.5-flash',0.075,0.3),priceEntry('gemini','gemini-1.5-pro',1.25,5),
]);

export function normalizeModelPrice(raw){
  if(!plain(raw))throw new TypeError('model_price must be an object');
  currencyExponent(raw.currency);
  if(raw.unit!=='per_1m_tokens')throw new TypeError('unit must be per_1m_tokens');
  if(!['exact','prefix'].includes(raw.match_type))throw new TypeError('match_type must be exact or prefix');
  if(!['verified','custom','stale','incomplete','disabled'].includes(raw.status))throw new TypeError('invalid price status');
  const cacheNull=raw.cache_null_means??(raw.status==='incomplete'?'incomplete':'included');
  if(!['included','incomplete'].includes(cacheNull))throw new TypeError('invalid cache_null_means');
  return {
    price_id:reqStr(raw.price_id,'price_id'),provider:reqStr(raw.provider,'provider'),
    model_pattern:reqStr(raw.model_pattern,'model_pattern'),match_type:raw.match_type,
    api_region:raw.api_region??null,service_tier:raw.service_tier??null,unit:raw.unit,currency:raw.currency,
    input_nano_per_1m:nano(raw.input_nano_per_1m,'input_nano_per_1m'),
    output_nano_per_1m:nano(raw.output_nano_per_1m,'output_nano_per_1m'),
    cache_read_nano_per_1m:nano(raw.cache_read_nano_per_1m,'cache_read',{nullable:true}),
    cache_write_nano_per_1m:nano(raw.cache_write_nano_per_1m,'cache_write',{nullable:true}),
    cache_null_means:cacheNull,
    effective_from:reqStr(raw.effective_from,'effective_from'),effective_to:raw.effective_to??null,
    source_url:raw.source_url??null,source_checked_at:raw.source_checked_at??null,status:raw.status,
  };
}
function overlaps(a,b){
  const aEnd=a.effective_to?Date.parse(a.effective_to):Infinity,bEnd=b.effective_to?Date.parse(b.effective_to):Infinity;
  return Date.parse(a.effective_from)<bEnd&&Date.parse(b.effective_from)<aEnd;
}
export function addModelPrice(catalog,raw){
  const entry=normalizeModelPrice(raw);const list=[...(catalog??[])].map(normalizeModelPrice);
  const clash=list.find((p)=>p.provider===entry.provider&&p.model_pattern===entry.model_pattern
    &&p.match_type===entry.match_type&&(p.api_region??null)===(entry.api_region??null)
    &&(p.service_tier??null)===(entry.service_tier??null)&&overlaps(p,entry));
  if(clash)throw new TypeError('price effective period overlaps existing version');
  return [...list,entry]; // new version appended; referenced old versions never overwritten
}
export function resolveModelPrice(catalog,{provider,model,apiRegion=null,serviceTier=null,at=new Date()}={}){
  const t=at instanceof Date?at.getTime():Date.parse(at);
  const usable=(catalog??DEFAULT_MODEL_PRICES).map(normalizeModelPrice).filter((p)=>
    p.provider===provider&&p.status!=='disabled'
    &&Date.parse(p.effective_from)<=t&&(p.effective_to===null||t<Date.parse(p.effective_to)));
  const rank=(p)=>{
    const exact=p.model_pattern===model;
    const prefix=p.match_type==='prefix'&&typeof model==='string'&&model.startsWith(p.model_pattern);
    if(p.match_type==='exact'&&!exact)return -1;
    if(p.match_type==='prefix'&&!prefix)return -1;
    let score=exact&&p.match_type==='exact'?300:(exact?200:100+p.model_pattern.length);
    if(apiRegion&&p.api_region===apiRegion)score+=20; else if(p.api_region&&p.api_region!==apiRegion)return -1;
    if(serviceTier&&p.service_tier===serviceTier)score+=10; else if(p.service_tier&&p.service_tier!==serviceTier)return -1;
    return score;
  };
  const scored=usable.map((p)=>({p,s:rank(p)})).filter((x)=>x.s>=0).sort((a,b)=>b.s-a.s);
  return scored[0]?.p??null;
}

export function normalizeFxRate(raw){
  if(!plain(raw))throw new TypeError('fx_rate must be an object');
  currencyExponent(raw.base);currencyExponent(raw.quote);
  if(raw.base===raw.quote)throw new TypeError('fx base and quote must differ');
  if(BigInt(nano(raw.rate_nano,'rate_nano'))<=0n)throw new TypeError('rate_nano must be positive');
  if(!['verified','manual','stale','unavailable'].includes(raw.status))throw new TypeError('invalid fx status');
  return {
    fx_rate_id:reqStr(raw.fx_rate_id,'fx_rate_id'),base:raw.base,quote:raw.quote,
    rate_nano:nano(raw.rate_nano,'rate_nano'),rate_date:reqStr(raw.rate_date,'rate_date'),
    source:reqStr(raw.source,'source'),source_url:raw.source_url??null,
    fetched_at:reqStr(raw.fetched_at,'fetched_at'),status:raw.status,
  };
}
export function addFxRate(rates,raw){
  const entry=normalizeFxRate(raw);const list=[...(rates??[])].map(normalizeFxRate);
  if(list.some((r)=>r.base===entry.base&&r.quote===entry.quote&&r.source===entry.source&&r.rate_date===entry.rate_date))
    throw new TypeError('duplicate fx_rate unique key (base, quote, source, rate_date)');
  return [...list,entry];
}
function latestFx(rates,base,quote){
  return rates.filter((r)=>r.base===base&&r.quote===quote&&r.status!=='unavailable')
    .sort((a,b)=>Date.parse(b.fetched_at)-Date.parse(a.fetched_at))[0]??null;
}
// Returns {fx_rate_ids, numerator, denominator} meaning multiply by num/den,
// or null. Direct length 1, inverse length 1, cross via USD length 2.
export function resolveFx(rates,from,to){
  if(from===to)return{fx_rate_ids:[],numerator:1n,denominator:1n};
  const list=(rates??[]).map(normalizeFxRate);
  const direct=latestFx(list,from,to);
  if(direct)return{fx_rate_ids:[direct.fx_rate_id],numerator:BigInt(direct.rate_nano),denominator:NANO,rates:[direct]};
  const inverse=latestFx(list,to,from);
  if(inverse)return{fx_rate_ids:[inverse.fx_rate_id],numerator:NANO,denominator:BigInt(inverse.rate_nano),rates:[inverse]};
  const leg1=latestFx(list,from,'USD')??null,leg1Inv=leg1?null:latestFx(list,'USD',from);
  const leg2=latestFx(list,'USD',to)??null,leg2Inv=leg2?null:latestFx(list,to,'USD');
  const a=leg1??leg1Inv,b=leg2??leg2Inv;
  if(!a||!b)return null;
  const aNum=leg1?BigInt(a.rate_nano):NANO,aDen=leg1?NANO:BigInt(a.rate_nano);
  const bNum=leg2?BigInt(b.rate_nano):NANO,bDen=leg2?NANO:BigInt(b.rate_nano);
  return{fx_rate_ids:[a.fx_rate_id,b.fx_rate_id],numerator:aNum*bNum,denominator:aDen*bDen,rates:[a,b]};
}
export function fxFreshness(rate,now=new Date()){
  if(!rate)return'unavailable';
  const age=(now instanceof Date?now.getTime():Date.parse(now))-Date.parse(rate.fetched_at);
  return age<=72*3600*1000?'verified':'stale';
}

function tokens(v){return Number.isSafeInteger(v)&&v>=0?BigInt(v):0n;}
export function computeUsageEvent({
  eventId,provider,model,at=new Date(),inputTokens=0,outputTokens=0,
  cacheReadTokens=0,cacheWriteTokens=0,inputIncludesCache=false,
  catalog=DEFAULT_MODEL_PRICES,fxRates=[],displayCurrency='USD',budgetCurrency=null,
  costBufferBps=DEFAULT_COST_BUFFER_BPS,usageReported=false,apiRegion=null,serviceTier=null,
}={}){
  currencyExponent(displayCurrency);currencyExponent(budgetCurrency??displayCurrency);
  const occurred=at instanceof Date?at:new Date(at);
  const price=resolveModelPrice(catalog,{provider,model,apiRegion,serviceTier,at:occurred});
  const base={
    event_id:eventId??`evt-${occurred.getTime()}`,occurred_at_utc:occurred.toISOString(),
    provider,model_id:model,input_tokens:Number(tokens(inputTokens)),output_tokens:Number(tokens(outputTokens)),
    cache_read_tokens:Number(tokens(cacheReadTokens)),cache_write_tokens:Number(tokens(cacheWriteTokens)),
    usage_reported:usageReported===true,usage_schema_version:1,
    price_id:price?.price_id??null,fx_rate_ids:[],source_cost_nano:null,
    display_currency:displayCurrency,display_cost_minor:null,budget_currency:budgetCurrency??displayCurrency,budget_cost_minor:null,source_currency:price?.currency??null,price_snapshot:price?{price_id:price.price_id,currency:price.currency,input_nano_per_1m:price.input_nano_per_1m,output_nano_per_1m:price.output_nano_per_1m,status:price.status}:null,fx_snapshot:[],
    pricing_status:'missing_price',usage_source:usageReported?'provider_reported':'estimated',
    estimated_cost:null,estimated_cost_currency:displayCurrency,
  };
  if(!price||price.status==='incomplete')return base;
  const cacheRead=tokens(cacheReadTokens),cacheWrite=tokens(cacheWriteTokens);
  if((cacheRead>0n&&price.cache_read_nano_per_1m===null&&price.cache_null_means==='incomplete')
    ||(cacheWrite>0n&&price.cache_write_nano_per_1m===null&&price.cache_null_means==='incomplete')){
    return{...base,pricing_status:'missing_price'};
  }
  let input=tokens(inputTokens);
  if(inputIncludesCache)input=input>cacheRead+cacheWrite?input-cacheRead-cacheWrite:0n;
  const per1m=(count,nanoPer1m)=>ceilDiv(count*BigInt(nanoPer1m),1000000n);
  let sourceNano=per1m(input,price.input_nano_per_1m)+per1m(tokens(outputTokens),price.output_nano_per_1m);
  if(price.cache_read_nano_per_1m!==null)sourceNano+=per1m(cacheRead,price.cache_read_nano_per_1m);
  else if(price.cache_null_means==='included')sourceNano+=per1m(cacheRead,price.input_nano_per_1m);
  if(price.cache_write_nano_per_1m!==null)sourceNano+=per1m(cacheWrite,price.cache_write_nano_per_1m);
  else if(price.cache_null_means==='included')sourceNano+=per1m(cacheWrite,price.input_nano_per_1m);
  const budgetCur=budgetCurrency??displayCurrency;
  const fx=resolveFx(fxRates,price.currency,displayCurrency);
  const fxBudget=resolveFx(fxRates,price.currency,budgetCur);
  if(!fx&&!fxBudget)return{...base,source_cost_nano:sourceNano.toString(),pricing_status:'missing_price',fx_status:'unavailable'};
  const bufferBps=Number.isSafeInteger(costBufferBps)&&costBufferBps>=0?BigInt(costBufferBps):0n;
  const buffered=ceilDiv(sourceNano*(10000n+bufferBps),10000n);
  const convert=(f,cur)=>f?ceilDiv(buffered*f.numerator*(10n**BigInt(currencyExponent(cur))),f.denominator*NANO):null;
  const minor=convert(fx,displayCurrency);
  const budgetMinor=convert(fxBudget,budgetCur);
  const allRates=[...(fx?.rates??[]),...(fxBudget?.rates??[])];
  const uniqRates=[...new Map(allRates.map((r)=>[r.fx_rate_id,r])).values()];
  const staleFx=uniqRates.some((r)=>fxFreshness(r,occurred)==='stale');
  return{
    ...base,fx_rate_ids:[...new Set([...(fx?.fx_rate_ids??[]),...(fxBudget?.fx_rate_ids??[])])],
    source_cost_nano:sourceNano.toString(),
    display_cost_minor:minor?.toString()??null,budget_cost_minor:budgetMinor?.toString()??null,
    fx_snapshot:uniqRates.map((r)=>({fx_rate_id:r.fx_rate_id,base:r.base,quote:r.quote,rate_nano:r.rate_nano,fetched_at:r.fetched_at,status:r.status})),
    estimated_cost:minor?.toString()??null,
    pricing_status:budgetMinor===null?'missing_price':(price.status==='custom'?'custom_price':(staleFx?'stale_fx':(price.status==='stale'?'stale_price':'priced'))),
    fx_status:uniqRates.length===0?'same_currency':(staleFx?'stale':'verified'),
    fx_as_of:uniqRates.map((r)=>r.fetched_at).sort().at(-1)??null,
  };
}

// Safety gate before a cloud call. Token-only budgets always may proceed.
export function gateMoneyCall({settings,provider,model,catalog=DEFAULT_MODEL_PRICES,fxRates=[],at=new Date()}={}){
  if(settings?.enabled===false)return{allowed:true,price_status:'brake_disabled',actions:[]};
  if(provider==='local')return{allowed:true,price_status:'free_local',actions:[]};
  const moneyLimit=settings?.dailyMoneyMinor??settings?.monthlyMoneyMinor??settings?.dailyUsd??settings?.monthlyUsd??null;
  const displayCurrency=settings?.budgetCurrency??settings?.displayCurrency??'USD';
  if(moneyLimit===null||moneyLimit===undefined)
    return{allowed:true,price_status:'not_required',display_note:'金額尚未估算',actions:[]};
  const price=resolveModelPrice(catalog,{provider,model,at});
  if(!price||price.status==='incomplete')
    return{allowed:false,reason:'missing_price',message:MISSING_PRICE_MESSAGE,
      actions:[{id:'token_only',label:'改只開 Token 上限'},{id:'manual_price',label:'手動填估價'}]};
  const fx=resolveFx(fxRates,price.currency,displayCurrency);
  if(!fx)
    return{allowed:false,reason:'missing_fx',
      message:`還不知道 ${price.currency} 換 ${displayCurrency} 的匯率，怕亂花錢先暫停一下；可以改只開 Token 上限先聊，或手動填匯率`,
      actions:[{id:'token_only',label:'改只開 Token 上限'},{id:'manual_fx',label:'手動填匯率'}]};
  return{allowed:true,price_status:price.status,fx_rate_ids:fx.fx_rate_ids,actions:[]};
}

export function migrateBudgetSettings(raw){
  const s=plain(raw)?raw:{};
  const toMinor=(usd)=>usd===null||usd===undefined?null:(typeof usd==='number'&&Number.isFinite(usd)&&usd>=0?String(Math.round(usd*100)):null);
  currencyExponent(s.displayCurrency??'USD');currencyExponent(s.budgetCurrency??'USD');
  return{
    enabled:s.enabled!==false,
    dailyTokens:s.dailyTokens??null,monthlyTokens:s.monthlyTokens??null,
    displayCurrency:s.displayCurrency??'USD',budgetCurrency:s.budgetCurrency??'USD',
    dailyMoneyMinor:s.dailyMoneyMinor??((s.budgetCurrency??'USD')==='USD'?toMinor(s.dailyUsd):null),
    monthlyMoneyMinor:s.monthlyMoneyMinor??((s.budgetCurrency??'USD')==='USD'?toMinor(s.monthlyUsd):null),
    dailyUsd:(s.budgetCurrency??'USD')==='USD'?null:(s.dailyUsd??null),
    monthlyUsd:(s.budgetCurrency??'USD')==='USD'?null:(s.monthlyUsd??null),
    timezoneId:s.timezoneId??null,costBufferBps:s.costBufferBps??DEFAULT_COST_BUFFER_BPS,
    legacy_estimate:true, // pre-P1.5 USD costs are legacy estimates, never recomputed
  };
}
export function dashboardPricingFields(event){
  return{
    displayCurrency:event?.display_currency??'USD',
    budgetCurrency:event?.display_currency??'USD',
    priceStatus:event?.pricing_status??'missing_price',
    fxStatus:event?.fx_status??'unavailable',fxAsOf:event?.fx_as_of??null,
    estimatedCost:event?.estimated_cost??null,
    estimatedCostCurrency:event?.estimated_cost_currency??'USD',
    usageSource:event?.usage_source??'estimated',
  };
}
