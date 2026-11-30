import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, symlink, chmod, readdir, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BacktestLedgerStore, backtestLedgerSchema, summarizeBacktestLedger, readBacktestLedgerFile, BACKTEST_LEDGER_MAX_BYTES } from '../../build/backtestLedger.js';
const fixture=JSON.parse(await readFile(new URL('../fixtures/backtest-ledger.json',import.meta.url),'utf8'));
const id=(x)=>'sha256:'+createHash('sha256').update(JSON.stringify(backtestLedgerSchema.parse(x))).digest('hex');
const options=(extra={})=>({artifact_id:id(fixture),round_trip_cost_bps:2,...extra});
test('break-even cost uses known gross outcomes and distinguishes negative, zero and missing',()=>{
  for (const [values,mean,status,limit] of [
    [[10,-2,null],4,'defined',4], [[-2,-4],-3,'negative_gross_mean',null],
    [[2,-2],0,'defined',0], [[null],null,'no_known_outcomes',null],
  ]) {
    const ledger={...fixture,trades:values.map((value,i)=>({...fixture.trades[0],trade_id:`cost-${i}`,gross_return_bps:value}))};
    for(const cost of [0,2,10]) {
      const r=summarizeBacktestLedger(ledger,{artifact_id:id(ledger),round_trip_cost_bps:cost,group_by:'symbol'});
      const b=r.overall.break_even_cost;
      assert.equal(b.mean_gross_bps,mean);
      assert.equal(b.status,status);
      assert.equal(b.max_nonnegative_round_trip_cost_bps,limit);
      assert.equal(b.headroom_at_assumed_cost_bps,mean===null?null:mean-cost);
      assert.equal(b.known_outcomes,values.filter(v=>v!==null).length);
      assert.equal(b.missing_outcomes,values.filter(v=>v===null).length);
      assert.deepEqual(r.groups[0].break_even_cost,b);
      assert.deepEqual(r.comparison.baseline.break_even_cost,b);
      assert.equal(r.comparison.excluded.break_even_cost.status,'no_known_outcomes');
      if(limit!==null) assert.ok(Math.abs(summarizeBacktestLedger(ledger,{artifact_id:id(ledger),round_trip_cost_bps:limit}).overall.mean_net_bps)<1e-10);
    }
  }
});
test('ledger comparison partitions the entire ledger and separates gross selection from avoided costs',()=>{
  const r=summarizeBacktestLedger(fixture,options({exclude_symbols:['XAUUSD']}));
  const c=r.comparison;
  assert.equal(c.status,'partial');
  assert.deepEqual(c.selected,r.overall);
  assert.equal(c.baseline.records,5);
  assert.equal(c.excluded.records,1);
  assert.equal(c.baseline.net_sum_bps,102);
  assert.equal(c.excluded.net_sum_bps,98);
  assert.equal(c.baseline.profit_factor,26.5);
  assert.equal(c.excluded.profit_factor,null);
  assert.equal(c.common_opportunities.known_outcomes,4);
  assert.equal(c.common_opportunities.missing_outcomes,1);
  assert.equal(c.common_opportunities.baseline_mean_net_bps,25.5);
  assert.equal(c.common_opportunities.selected_policy_mean_net_bps,1);
  assert.equal(c.common_opportunities.delta_mean_net_bps,-24.5);
  assert.equal(c.common_opportunities.delta_mean_gross_bps,-25);
  assert.equal(c.common_opportunities.avoided_cost_mean_bps,0.5);
});
test('comparison reconciles all filters and grouping without averaging subgroup PFs',()=>{
  for(const filters of [{},{include_symbols:['EURUSD']},{exclude_symbols:['XAUUSD']},{direction:'short'},
    {from:'2024-02-01T00:00:00.000Z'},{to:'2024-02-01T00:00:00.000Z'},
    {direction:'long',include_symbols:['EURUSD'],from:'2024-02-01T00:00:00.000Z'},
    {from:'2025-01-01T00:00:00.000Z'}]) {
    for(const group_by of ['none','symbol','year','month']) {
      const r=summarizeBacktestLedger(fixture,options({...filters,group_by}));
      const {baseline,selected,excluded,common_opportunities:c}=r.comparison;
      assert.deepEqual(selected,r.overall);
      for(const field of ['records','closed_trades','missing_outcomes','gross_profit_bps','gross_loss_bps','net_sum_bps'])
        assert.equal(selected[field]+excluded[field],baseline[field]);
      assert.equal(c.delta_mean_net_bps,c.selected_policy_mean_net_bps-c.baseline_mean_net_bps);
      assert.equal(c.delta_mean_net_bps,c.delta_mean_gross_bps+c.avoided_cost_mean_bps);
    }
  }
});
test('comparison handles empty selection and unknown outcomes without claiming zero missing returns',()=>{
  const empty=summarizeBacktestLedger(fixture,options({from:'2025-01-01T00:00:00.000Z'}));
  assert.equal(empty.status,'empty');
  assert.equal(empty.comparison.common_opportunities.selected_policy_mean_net_bps,0);
  const missing={...fixture,trades:fixture.trades.map(r=>({...r,gross_return_bps:null}))};
  const r=summarizeBacktestLedger(missing,{...options(),artifact_id:id(missing)});
  assert.equal(r.comparison.status,'partial');
  assert.equal(r.comparison.common_opportunities.known_outcomes,0);
  for(const [key,value] of Object.entries(r.comparison.common_opportunities))
    if(key.endsWith('_bps')) assert.equal(value,null);
  const onlyKnown=summarizeBacktestLedger(fixture,options({include_symbols:['EURUSD']}));
  assert.equal(onlyKnown.status,'complete');
  assert.equal(onlyKnown.comparison.status,'partial');
  assert.equal(onlyKnown.comparison.excluded.missing_outcomes,1);
});
test('ledger exposes the unfiltered denominator for every slice including missing outcomes',()=>{
  for (const extra of [{}, {include_symbols:['EURUSD']}, {exclude_symbols:['XAUUSD']},
    {direction:'short'}, {from:'2024-02-01T00:00:00.000Z'}, {to:'2024-02-01T00:00:00.000Z'},
    {from:'2025-01-01T00:00:00.000Z'}]) {
    for (const group_by of ['none','symbol','year','month']) {
      const r=summarizeBacktestLedger(fixture,options({...extra,group_by}));
      const expected=fixture.trades.filter(t=>(!extra.include_symbols||extra.include_symbols.includes(t.symbol))
        && !extra.exclude_symbols?.includes(t.symbol) && (!extra.direction||t.direction===extra.direction)
        && (!extra.from||t.exit_at>=extra.from) && (!extra.to||t.exit_at<extra.to)).length;
      assert.equal(r.ledger_records,fixture.trades.length);
      assert.equal(r.overall.records,expected);
      assert.equal(r.selected_fraction,expected/fixture.trades.length);
      assert.equal(r.candidateEligible,false);
      // The limitations are what a reader leans on, and nothing else holds them: the
      // whole list can be deleted with every other assertion still green.
      assert.deepEqual(r.limitations,['content_hash_is_integrity_not_source_authentication',
        'source_metadata_is_importer_supplied','content_hash_does_not_prove_prespecified_slice_selection',
        'slice_search_count_is_not_tracked','missing_outcomes_are_not_zero_returns',
        'bps_sums_are_not_portfolio_returns','not_a_statistical_candidate_test',
        'break_even_cost_is_sample_mean_not_execution_feasibility_or_confidence_bound']);
    }
  }
});
async function directory(t) { const d=await mkdtemp(join(tmpdir(),'ledger-test-'));t.after(()=>rm(d,{recursive:true,force:true}));return d; }

test('ledger recomputes pooled PF, applies cost once, and preserves missing and zero outcomes',()=>{
  const all=summarizeBacktestLedger(fixture,options());
  assert.equal(all.overall.profit_factor,26.5);
  const r=summarizeBacktestLedger(fixture,options({exclude_symbols:['XAUUSD'],group_by:'symbol'}));
  assert.equal(r.overall.profit_factor,2);
  assert.equal(r.overall.closed_trades,3);
  assert.equal(r.overall.missing_outcomes,1);
  assert.equal(r.overall.net_sum_bps,4);
  assert.equal(r.overall.win_rate,1/3);
  assert.equal(r.status,'partial');
  assert.deepEqual(r.groups.map(x=>x.key),['EURUSD','USDJPY']);
  assert.equal(r.groups[0].profit_factor,null);
  assert.equal(r.groups[0].profit_factor_status,'no_losses');
  assert.equal(JSON.stringify(r).includes('trade_id'),false);
});
test('ledger filters and groups by UTC exit, includes from, excludes to',()=>{
  const r=summarizeBacktestLedger(fixture,options({from:'2024-02-01T00:00:00.000Z',to:'2024-03-01T00:00:00.000Z',group_by:'month'}));
  assert.equal(r.overall.closed_trades,1);assert.equal(r.groups[0].key,'2024-02');
  const jan=summarizeBacktestLedger(fixture,options({to:'2024-02-01T00:00:00.000Z',direction:'long'}));
  assert.equal(jan.overall.closed_trades,2);
  const empty=summarizeBacktestLedger(fixture,options({from:'2025-01-01T00:00:00.000Z'}));
  assert.equal(empty.status,'empty');assert.equal(empty.overall.mean_net_bps,null);
  assert.equal(empty.overall.profit_factor_status,'no_closed_trades');
});
test('ledger groups exact entry comments without splitting mixed tags and retains untagged trades',()=>{
  const comments=['ORB','ORB / SAR','SAR',null,'untagged'];
  const ledger={...fixture,trades:fixture.trades.map((row,i)=>({...row,entry_comment:comments[i]}))};
  const result=summarizeBacktestLedger(ledger,options({artifact_id:id(ledger),group_by:'entry_comment'}));
  const byComment=new Map(result.groups.map(group=>[group.entry_comment,group]));
  assert.equal(byComment.size,5);
  assert.equal(byComment.get('ORB / SAR').records,1);
  assert.equal(byComment.get('ORB').records,1);
  assert.equal(byComment.get('SAR').records,1);
  assert.equal(byComment.get(null).key,'untagged');
  assert.notEqual(byComment.get('untagged').key,'untagged');
  assert.equal(result.groups.reduce((sum,group)=>sum+group.net_sum_bps,0),result.overall.net_sum_bps);
  const legacy=summarizeBacktestLedger(fixture,options({group_by:'entry_comment'}));
  assert.deepEqual(legacy.groups.map(group=>[group.entry_comment,group.records]),[[null,fixture.trades.length]]);
});

test('entry comment groups have a deterministic order for reproducible summaries',()=>{
  const comments=['z','a','A','ä','Z'];
  const ledger={...fixture,trades:fixture.trades.map((row,i)=>({...row,entry_comment:comments[i]}))};
  const result=summarizeBacktestLedger(ledger,options({artifact_id:id(ledger),group_by:'entry_comment'}));
  assert.deepEqual(result.groups.map(group=>group.entry_comment),['A','Z','a','z','ä']);
});

test('ledger groups by the UTC Monday of the exit week across the year boundary',()=>{
  const exitTimes=['2023-12-31T23:59:59.999Z','2024-01-01T00:00:00.000Z','2024-01-08T00:00:00.000Z'];
  const ledger={...fixture,trades:exitTimes.map((exit_at,i)=>({...fixture.trades[i],
    entry_at:'2023-12-25T01:00:00.000Z',exit_at}))};
  const r=summarizeBacktestLedger(ledger,options({artifact_id:id(ledger),group_by:'week'}));
  assert.deepEqual(r.groups.map(g=>[g.key,g.records,g.net_sum_bps]),[
    ['2023-12-25',1,8],['2024-01-01',1,-4],['2024-01-08',1,98],
  ]);
});

test('fixed IS/OOS partitions selected exits and separates positions carried over boundaries',()=>{
  const from='2024-01-01T00:00:00.000Z';
  const split='2024-01-08T00:00:00.000Z';
  const to='2024-01-15T00:00:00.000Z';
  const make=(trade_id,entry_at,exit_at,gross_return_bps)=>({...fixture.trades[0],
    trade_id,entry_at,exit_at,gross_return_bps});
  const ledger={...fixture,trades:[
    make('from-edge',from,from,10),
    make('last-is',from,'2024-01-07T23:59:59.999Z',0),
    make('on-split-exit',from,split,100),
    make('on-split-entry',split,split,6),
    make('missing-oos',split,'2024-01-14T23:59:59.999Z',null),
    make('carry-in','2023-12-31T23:59:59.999Z',split,-4),
    make('carry-out',split,to,50),
    make('outside',to,to,90),
    {...make('other-symbol',split,to,14),symbol:'GBPUSD'},
  ]};
  const opts=options({artifact_id:id(ledger),include_symbols:['EURUSD'],from,to,is_oos_split_at:split});
  const result=summarizeBacktestLedger(ledger,opts);
  const holdout=result.is_oos;
  assert.equal(holdout.contract,'contained_trade_utc_holdout_v1');
  assert.deepEqual([holdout.from,holdout.split_at,holdout.to],[from,split,to]);
  assert.deepEqual([holdout.in_sample.records,holdout.in_sample.net_sum_bps,holdout.in_sample.profit_factor],[2,6,4]);
  assert.deepEqual([holdout.out_of_sample.records,holdout.out_of_sample.net_sum_bps,holdout.out_of_sample.missing_outcomes],[2,4,1]);
  assert.deepEqual([holdout.spanning_split.records,holdout.spanning_split.net_sum_bps],[1,98]);
  assert.deepEqual([holdout.carry_in.records,holdout.carry_in.net_sum_bps],[1,-6]);
  assert.equal(holdout.carry_out_records,1);
  const groups=[holdout.in_sample,holdout.out_of_sample,holdout.spanning_split,holdout.carry_in];
  for (const field of ['records','closed_trades','net_sum_bps','missing_outcomes']) {
    assert.equal(groups.reduce((sum,g)=>sum+g[field],0),result.overall[field]);
  }
  assert.equal(result.candidateEligible,false);
  for (const patch of [{from:undefined},{to:undefined},{is_oos_split_at:from},{is_oos_split_at:to}]) {
    assert.throws(()=>summarizeBacktestLedger(ledger,{...opts,...patch}),/from < is_oos_split_at < to/);
  }
});

test('ledger rejects wrong units, duplicate IDs, timestamps, unknown fields and nonfinite returns',()=>{
  for(const patch of [{return_unit:'net_bps'},{extra:true},{trades:[fixture.trades[0],fixture.trades[0]]}])
    assert.throws(()=>backtestLedgerSchema.parse({...fixture,...patch}));
  for(const patch of [{gross_return_bps:NaN},{gross_return_bps:Infinity},{entry_at:'bad'},
    {entry_at:'2025-01-01T00:00:00.000Z'},{exit_at:'2024-02-01T09:00:00+09:00'},
    {entry_comment:'x'.repeat(129)}])
    assert.throws(()=>backtestLedgerSchema.parse({...fixture,trades:[{...fixture.trades[0],...patch}]}));
  for(const opt of [{round_trip_cost_bps:undefined},{round_trip_cost_bps:-1},{from:'2025-01-01T00:00:00.000Z',to:'2024-01-01T00:00:00.000Z'},
    {include_symbols:['TYPO']},{include_symbols:['EURUSD'],exclude_symbols:['EURUSD']},{artifact_id:'sha256:'+'a'.repeat(64)}])
    assert.throws(()=>summarizeBacktestLedger(fixture,options(opt)));
});
test('ledger limits grouped output',()=>{
  const data={...fixture,trades:Array.from({length:501},(_,i)=>{
    const time=new Date(Date.UTC(2000, i, 1)).toISOString();
    return {...fixture.trades[0],trade_id:String(i),entry_at:time,exit_at:time};
  })};
  assert.throws(()=>summarizeBacktestLedger(data,{artifact_id:id(data),round_trip_cost_bps:0,group_by:'month'}),/too many groups/);
});
test('ledger stores atomically and concurrent identical imports are idempotent',async(t)=>{
  const dir=await directory(t);const store=new BacktestLedgerStore(dir);
  const results=await Promise.all(Array.from({length:5},()=>store.register(fixture)));
  assert.ok(results.every(r=>r.artifact_id===id(fixture)));
  assert.deepEqual(await store.get(id(fixture)),fixture);
  assert.deepEqual(await readdir(dir),[id(fixture).slice(7)+'.json']);
  await assert.rejects(store.get('../secret'));
  const path=join(dir,id(fixture).slice(7)+'.json');
  await writeFile(path,'{}');
  await assert.rejects(store.get(id(fixture)),/hash mismatch/);
  await assert.rejects(store.register(fixture),/hash mismatch/);
  assert.equal(await readFile(path,'utf8'),'{}');
});
test('ledger refuses symlink artifacts and symlink roots including dangling files',async(t)=>{
  const dir=await directory(t);const root=join(dir,'root');const target=join(dir,'target');
  await writeFile(target,'{}',{mode:0o600});
  const path=join(dir,id(fixture).slice(7)+'.json');
  try { await symlink(target,path); } catch(e) { if(e.code==='EPERM'){t.skip('symlinks unavailable');return;}throw e; }
  const store=new BacktestLedgerStore(dir);
  await assert.rejects(store.get(id(fixture)),/symlink/);
  await rm(path);await symlink(join(dir,'missing'),path);
  await assert.rejects(store.register(fixture),/symlink/);
  await symlink(dir,root,process.platform==='win32'?'junction':'dir');
  await assert.rejects(new BacktestLedgerStore(root).get(id(fixture)),/directory/);
});
test('ledger read is bounded and owner permissions are enforced on POSIX',async(t)=>{
  const dir=await directory(t);const path=join(dir,'large');await writeFile(path,'x');
  await truncate(path,BACKTEST_LEDGER_MAX_BYTES+1);
  await assert.rejects(readBacktestLedgerFile(path),/size/);
  const store=new BacktestLedgerStore(dir);await store.register(fixture);
  if(process.platform!=='win32'){
    await chmod(join(dir,id(fixture).slice(7)+'.json'),0o644);
    await assert.rejects(store.get(id(fixture)),/owner-only/);
  }
});
test('ledger CLI requires explicit confirmation and returns an importable artifact ID',async(t)=>{
  const dir=await directory(t);const input=join(dir,'input.json');await writeFile(input,JSON.stringify(fixture));
  const cli=new URL('../../build/backtestLedgerCli.js',import.meta.url);
  const run=promisify(execFile);const env={...process.env,TRADINGVIEW_MCP_BACKTEST_LEDGER_DIRECTORY:join(dir,'store')};
  const {fileURLToPath}=await import('node:url');
  await assert.rejects(run(process.execPath,[fileURLToPath(cli),'--input',input],{env}));
  const {stdout}=await run(process.execPath,[fileURLToPath(cli),'--input',input,'--confirm-local-import'],{env});
  assert.equal(JSON.parse(stdout).artifact_id,id(fixture));
  assert.deepEqual(await new BacktestLedgerStore(env.TRADINGVIEW_MCP_BACKTEST_LEDGER_DIRECTORY).get(id(fixture)),fixture);
  if(process.platform!=='win32') {
    const bin=join(dir,'tradingview-mcp-import-ledger');
    await symlink(fileURLToPath(cli),bin);
    const linked=await run(process.execPath,[bin,'--input',input,'--confirm-local-import'],{env});
    assert.equal(JSON.parse(linked.stdout).artifact_id,id(fixture));
  }
});

test('ledger rejects a regular file replaced by a FIFO before open without hanging',async(t)=>{
  if(process.platform==='win32'){t.skip('POSIX FIFO regression');return;}
  const dir=await directory(t);const path=join(dir,'race');await writeFile(path,'x');
  const moduleUrl=new URL('../../build/backtestLedger.js',import.meta.url).href;
  const script=`
    import fs from 'node:fs/promises';
    import {syncBuiltinESMExports} from 'node:module';
    import {execFile} from 'node:child_process';
    import {promisify} from 'node:util';
    import assert from 'node:assert/strict';
    const path=process.argv[1]; const original=fs.lstat; let replaced=false;
    fs.lstat=async function(p,...args){
      const stat=await original(p,...args);
      if(p===path && !replaced){replaced=true;await fs.unlink(path);await promisify(execFile)('mkfifo',[path]);}
      return stat;
    };
    syncBuiltinESMExports();
    const {readBacktestLedgerFile}=await import(${JSON.stringify(moduleUrl)});
    await assert.rejects(readBacktestLedgerFile(path),/changed while opening/);
    assert.equal(replaced,true);
  `;
  await promisify(execFile)(process.execPath,['--input-type=module','-e',script,path],{timeout:5000});
});
