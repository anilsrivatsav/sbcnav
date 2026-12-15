import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('./rp/collect.mjs',import.meta.url),'utf8');
const viewer=vm.runInNewContext(source.match(/const viewer=(\/.*\/);/)[1]);
for(const host of ['www.ireps.gov.in','ireps.gov.in'])
  for(const app of ['epsn','epsr'])
    for(const suffix of ['', '?lotAuctionId=123', '#viewer'])
      assert.equal(viewer.test(`https://${host}/${app}/commAuction/viewBiddingDetail.do${suffix}`),true);
for(const url of [
  'https://evil.example/epsr/commAuction/viewBiddingDetail.do',
  'https://www.ireps.gov.in.evil.example/epsr/commAuction/viewBiddingDetail.do',
  'http://www.ireps.gov.in/epsr/commAuction/viewBiddingDetail.do',
  'https://www.ireps.gov.in/epsr/commAuction/viewBiddingDetail.do/other',
  'https://www.ireps.gov.in/epsr/commAuction/viewBiddingDetail.doWrong',
  'https://www.ireps.gov.in/epsx/commAuction/viewBiddingDetail.do'
]) assert.equal(viewer.test(url),false,url);
assert.ok(source.includes('info.stamp!==before.get(candidate)'));
assert.ok(source.includes("throw Error('Bid viewer belongs to another lot.')"));
const start=source.indexOf('sandbox.acceptedBid=async(tab,lot)=>{');
const end=source.indexOf('\ntry{const rows=',start);
assert.ok(start>0&&end>start);
async function scenario(outcomes){
  let calls=0;
  const sandbox={};
  vm.runInNewContext(source.slice(start,end),{sandbox,acceptedBidOnce:async(tab,lot)=>{
    assert.equal(tab,5);assert.equal(lot,'EXACT-LOT');
    const outcome=outcomes[Math.min(calls++,outcomes.length-1)];
    if(outcome instanceof Error)throw outcome;
    return outcome;
  }});
  try{return {value:await sandbox.acceptedBid(5,'EXACT-LOT'),calls};}
  catch(error){return {error,calls};}
}
const valid={bid_rate:42000,bid_source:'https://www.ireps.gov.in/epsr/commAuction/viewBiddingDetail.do'};
let result=await scenario([valid]);assert.equal(result.calls,1);assert.equal(result.value,valid);
result=await scenario([new Error('IREPS did not provide a freshly loaded bid viewer.'),valid]);
assert.equal(result.calls,2);assert.equal(result.value,valid);
for(const message of ['IREPS did not provide a freshly loaded bid viewer.','Bid viewer belongs to another lot.','Target page has been closed','Timeout 8000ms exceeded']){
  result=await scenario([new Error(message)]);
  assert.equal(result.calls,2);
  assert.equal(result.value.bid_details_pending,true);
  assert.ok(result.value.bid_details_unavailable.includes(message));
  assert.equal(result.value.bid_rate,undefined);
  assert.equal(result.value.awardee,undefined);
  assert.equal(result.value.bid_read_attempts,2);
}
for(const message of ['IREPS session expired. Sign in again before continuing.','The exact sold lot could not be verified.','The exact sold lot has ambiguous bid-detail links.','Only IREPS pages can be read.']){
  result=await scenario([new Error(message),valid]);
  assert.equal(result.calls,1);assert.equal(result.error?.message,message);
}
console.log('PASS: immediate success, recoverable retry, bounded two-attempt failure, explicit missing evidence, no invented rate, and immediate authentication/identity stop.');

