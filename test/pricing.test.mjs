import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFxRate, addModelPrice, computeUsageEvent, dashboardPricingFields, gateMoneyCall,
  migrateBudgetSettings, resolveFx, resolveModelPrice, MISSING_PRICE_MESSAGE,
} from '../src/host/pricing.mjs';
import { pricingGateInputs } from '../src/local-host.mjs';
import { validateBudgetSettings } from '../src/host/budget.mjs';
import { renderLocalHostHtml } from '../src/local-host-ui.mjs';

const fx=(id,base,quote,rate,fetched='2026-12-30T00:00:00.000Z')=>({
  fx_rate_id:id,base,quote,rate_nano:String(Math.round(rate*1e9)),rate_date:'2026-12-30',
  source:'manual',source_url:null,fetched_at:fetched,status:'manual',
});

test('exact beats prefix and unknown model has no generic price',()=>{
  assert.equal(resolveModelPrice(undefined,{provider:'openai',model:'gpt-4o-mini-2024'}).model_pattern,'gpt-4o-mini');
  assert.equal(resolveModelPrice(undefined,{provider:'openai',model:'unknown-x'}),null);
  const ev=computeUsageEvent({provider:'openai',model:'unknown-x',inputTokens:1000});
  assert.equal(ev.pricing_status,'missing_price');assert.equal(ev.display_cost_minor,null);
});

test('BigInt overflow boundary stays exact and persists as string',()=>{
  const catalog=addModelPrice([],{
    price_id:'p1',provider:'x',model_pattern:'m',match_type:'exact',unit:'per_1m_tokens',currency:'USD',
    input_nano_per_1m:'9007199254740993000',output_nano_per_1m:'0',
    effective_from:'2026-01-01T00:00:00.000Z',status:'custom',
  });
  const ev=computeUsageEvent({provider:'x',model:'m',inputTokens:1000000,catalog,
    fxRates:[fx('f1','USD','TWD',32.5)],displayCurrency:'TWD',costBufferBps:0,
    at:new Date('2026-12-30T01:00:00Z')});
  assert.equal(typeof ev.source_cost_nano,'string');
  assert.equal(ev.source_cost_nano,'9007199254740993000');
  assert.equal(ev.display_cost_minor,((9007199254740993000n*325n+10n*1000000000n-1n)/(10n*1000000000n)).toString());
  assert.deepEqual(JSON.parse(JSON.stringify(ev)).fx_rate_ids,['f1']);
});

test('fx direct inverse cross ids and TWD exponent',()=>{
  const rates=[fx('a','USD','TWD',32),fx('b','USD','SGD',1.3)];
  assert.deepEqual(resolveFx(rates,'USD','TWD').fx_rate_ids,['a']);
  assert.deepEqual(resolveFx(rates,'TWD','USD').fx_rate_ids,['a']);
  assert.deepEqual(resolveFx(rates,'TWD','SGD').fx_rate_ids,['a','b']);
  const ev=computeUsageEvent({provider:'openai',model:'gpt-4o-mini',inputTokens:1000000,
    fxRates:rates,displayCurrency:'TWD',costBufferBps:0,at:new Date('2026-12-30T01:00:00Z')});
  assert.equal(ev.display_cost_minor,'5'); // 0.15 USD *32 = 4.8 -> ceil 5 TWD (exponent 0)
});

test('cache tokens not double counted when input includes cache',()=>{
  const ev=computeUsageEvent({provider:'openai',model:'gpt-4o-mini',inputTokens:1000000,
    cacheReadTokens:1000000,inputIncludesCache:true,costBufferBps:0});
  assert.equal(ev.source_cost_nano,'150000000');
});

test('gate: token-only allowed, money limit missing price blocked with friendly exits',()=>{
  assert.equal(gateMoneyCall({settings:{dailyTokens:1000},provider:'openai',model:'unknown'}).allowed,true);
  const blocked=gateMoneyCall({settings:{dailyUsd:1},provider:'openai',model:'unknown'});
  assert.equal(blocked.allowed,false);assert.equal(blocked.message,MISSING_PRICE_MESSAGE);
  assert.deepEqual(blocked.actions.map((a)=>a.id),['token_only','manual_price']);
  const noFx=gateMoneyCall({settings:{dailyMoneyMinor:'100',displayCurrency:'TWD'},provider:'openai',model:'gpt-4o-mini'});
  assert.equal(noFx.reason,'missing_fx');
});

test('migration keeps USD minor, legacy flag; dashboard naming estimated',()=>{
  const m=migrateBudgetSettings({dailyUsd:1.5,monthlyUsd:null,dailyTokens:1000});
  assert.equal(m.dailyMoneyMinor,'150');assert.equal(m.budgetCurrency,'USD');assert.equal(m.legacy_estimate,true);
  const fields=dashboardPricingFields(computeUsageEvent({provider:'openai',model:'gpt-4o-mini',inputTokens:10}));
  assert.ok('estimatedCost' in fields);assert.ok(!('actualUsd' in fields));
});

test('overlap and duplicate fx unique key rejected; stale fx flagged',()=>{
  assert.throws(()=>addFxRate([fx('a','USD','TWD',32)],fx('b','USD','TWD',33)),/duplicate/);
  const ev=computeUsageEvent({provider:'openai',model:'gpt-4o-mini',inputTokens:1000,
    fxRates:[fx('old','USD','TWD',32,'2026-12-20T00:00:00.000Z')],displayCurrency:'TWD',
    at:new Date('2026-12-30T01:00:00Z')});
  assert.equal(ev.pricing_status,'stale_fx');
});

test('UI wiring: currency/manual fields validate and feed the gate',()=>{
  const budget=validateBudgetSettings({enabled:true,dailyTokens:1000,monthlyTokens:null,
    dailyUsd:1,monthlyUsd:null,displayCurrency:'TWD',budgetCurrency:'TWD',manualFxRate:32.5,
    manualPriceInputUsdPer1m:1,manualPriceOutputUsdPer1m:2});
  assert.equal(budget.displayCurrency,'TWD');
  assert.throws(()=>validateBudgetSettings({...budget,displayCurrency:'JPY'}),/只支援/);
  assert.throws(()=>validateBudgetSettings({...budget,manualPriceOutputUsdPer1m:null}),/一起填/);
  assert.throws(()=>validateBudgetSettings({...budget,manualFxRate:0}),/不小於/);
  assert.throws(()=>validateBudgetSettings({...budget,manualFxRate:1e-13}),/不小於/);
  const inputs=pricingGateInputs(budget,'openai','unknown-x');
  const gate=gateMoneyCall({settings:budget,provider:'openai',model:'unknown-x',...inputs});
  assert.equal(gate.allowed,true);
  const noFx=gateMoneyCall({settings:{...budget,manualFxRate:null},provider:'openai',model:'unknown-x',
    ...pricingGateInputs({...budget,manualFxRate:null},'openai','unknown-x')});
  assert.equal(noFx.reason,'missing_fx');
  assert.deepEqual(noFx.actions.map((a)=>a.id),['token_only','manual_fx']);
  const html=renderLocalHostHtml({token:'t'});
  for(const id of ['budget-display-currency','budget-manual-fx','budget-manual-price-input',
    'budget-manual-price-output','pricing-actions']) assert.ok(html.includes(id),id);
  assert.ok(html.includes('/api/budget/token-only'));
  const tiny=pricingGateInputs({...budget,manualFxRate:0.0000001,
    manualPriceInputUsdPer1m:0.0000001,manualPriceOutputUsdPer1m:0.0000002},'openai','unknown-x');
  assert.equal(gateMoneyCall({settings:budget,provider:'openai',model:'unknown-x',...tiny}).allowed,true);
});
