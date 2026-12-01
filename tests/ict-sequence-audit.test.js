"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {auditICTSequences}=require("../ict-sequence-audit");
function bars(){return [
{open:100,high:101,low:99,close:100},{open:100,high:101,low:98,close:99},{open:99,high:100,low:98.5,close:99},
{open:99,high:100,low:98.8,close:99},{open:99,high:100,low:98.7,close:99},
{open:99,high:100,low:98.6,close:99},{open:99,high:100,low:98.5,close:99},
{open:99,high:100,low:98.4,close:99},{open:99,high:100,low:98.3,close:99},
{open:99,high:100,low:98.2,close:99},{open:99,high:100,low:98.1,close:99},
{open:99,high:100,low:98,close:99},{open:99,high:100,low:98,close:99},
{open:99,high:100,low:98,close:99},{open:99,high:100,low:98,close:99},
{open:99,high:101,low:99,close:100.8},{open:100.8,high:102,low:100.7,close:101.8},
{open:101.8,high:103,low:101.5,close:102.8},{open:102.8,high:104,low:102.7,close:103.8},
{open:103.8,high:104,low:103,close:103.5},{open:103.5,high:104,low:102.5,close:103}
];}
const event={id:"s1",sweepIndex:12,direction:"BUY",ambiguous:false,alternatives:{strictCloseMSSIndex:14}};
test("fails closed for invalid input",()=>assert.equal(auditICTSequences([],null).ok,false));
test("MSS must be after sweep and bounded",()=>{const r=auditICTSequences(bars(),[{...event,alternatives:{strictCloseMSSIndex:12}}],{windows:{mss:2,displacement:5,fvg:5,entry:10}});assert.equal(r.counts.mss,0);});
test("reports missing downstream stage and preserves chronology",()=>{const r=auditICTSequences(bars(),[event],{windows:{mss:5,displacement:3,fvg:5,entry:10},displacementBodyAtrMin:100});assert.equal(r.ok,true);assert.equal(r.rows[0].stage,"MSS");assert.equal(r.rows[0].reason,"DISPLACEMENT_NOT_FOUND_WITHIN_WINDOW");});
test("duplicate MSS is not reused",()=>{const r=auditICTSequences(bars(),[event,{...event,id:"s2",sweepIndex:13}],{windows:{mss:5,displacement:5,fvg:5,entry:10}});assert.ok(r.rows[1].reason==="MSS_MISSING_STALE_OR_REUSED"||r.rows[1].mssIndex!==event.alternatives.strictCloseMSSIndex);});
test("every assigned stage follows previous stage",()=>{const r=auditICTSequences(bars(),[event]);for(const x of r.rows){if(x.mssIndex!==null)assert.ok(x.mssIndex>x.sweepIndex);if(x.displacementIndex!==null)assert.ok(x.displacementIndex>x.mssIndex);if(x.fvgIndex!==null)assert.ok(x.fvgIndex>x.displacementIndex);if(x.entryIndex!==null)assert.ok(x.entryIndex>x.fvgIndex);}});

test("synthetic sequence reaches entry retest in correct order",()=>{
 const c=Array.from({length:15},()=>({open:10,high:10.5,low:9.5,close:10}));
 c[12]={open:10,high:12.1,low:9.9,close:12};
 c[13]={open:12,high:12.5,low:12.2,close:12.4};
 c[14]={open:12.4,high:12.6,low:11.8,close:12.1};
 const e={id:"complete",sweepIndex:10,direction:"BUY",ambiguous:false,alternatives:{strictCloseMSSIndex:11}};
 const r=auditICTSequences(c,[e],{windows:{mss:3,displacement:3,fvg:3,entry:3},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25});
 assert.equal(r.counts.entryRevisit,1);
 const x=r.rows[0];assert.equal(x.reason,"SEQUENCE_COMPLETE");assert.ok(x.sweepIndex<x.mssIndex&&x.mssIndex<x.displacementIndex&&x.displacementIndex<x.fvgIndex&&x.fvgIndex<x.entryIndex);
});
