import assert from 'node:assert/strict'
import test from 'node:test'
import type {Campaign,Result} from '../types.ts'
import {metrics,reportRows,reportCsv} from './metrics.ts'
const run:Campaign={id:'run-1',name:'Appointment',state:'completed',total:15,createdAt:'2026-01-01',updatedAt:'2026-01-01',counts:{submitted:2,sent:2,delivered:3,read:2,failed:1,skipped:4,opted_out:1}}
test('delivery includes read receipts, excludes rehearsals, drafts and authorized test sends',()=>{
  assert.deepEqual(metrics([run,{...run,state:'draft'},{...run,test:true}]),{accepted:9,delivered:5,failed:1,read:2,attempted:10,uncertain:0,waiting:4,rate:50})
  assert.equal(metrics([{...run,counts:{failed:10}}]).rate,0)
  assert.equal(metrics([{...run,counts:{skipped:10}}]).rate,null)
})
test('reports preserve individual confirmation times and escape CSV cells',()=>{
  const row:Result={id:'target',name:'A, "Test"',status:'read',message:'=Test',phone:'12025550100',note:'line 1\nline 2',updatedAt:'2026-01-01',events:{delivered:'2026-01-01T00:00:04Z',read:'2026-01-01T00:00:09Z'}}
  const sheet=reportRows(run,[row])
  assert.equal(sheet[1][sheet[0].indexOf('Read (UTC)')],row.events?.read)
  assert.equal(sheet[1][sheet[0].indexOf('Delivered (UTC)')],row.events?.delivered)
  assert.equal(sheet[1][sheet[0].indexOf('Submitted (UTC)')],'')
  const csv=reportCsv(sheet)
  for(const cell of ['"A, ""Test"""', '"line 1\nline 2"', '"\'=Test"', '"\'+12025550100"'])assert.ok(csv.includes(cell))
})
