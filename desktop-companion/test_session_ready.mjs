import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('./rp/reader.js',import.meta.url),'utf8');
async function check(states,{previous=null,requireSigned=true}={}){
  let calls=0;
  const context={chrome:{tabs:{get:async()=>({status:'complete'})}},setTimeout:callback=>callback()};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('async function run('),source.indexOf('async function stamp(')),context);
  context.run=async()=>states[Math.min(calls++,states.length-1)];
  try{await context.ready(1,previous,requireSigned);return {calls};}
  catch(error){return {calls,error};}
}
const base={stamp:2,complete:true,signed:false,login:false};
let result=await check([base,base,{...base,signed:true}]);
assert.equal(result.error,undefined);assert.equal(result.calls,3,'Wait for signed controls instead of declaring expiry');
result=await check([{...base,login:true}]);
assert.match(result.error.message,/session expired/);assert.equal(result.calls,1);
result=await check([{...base,login:true,signed:true}]);assert.equal(result.error,undefined);
result=await check([base]);
assert.match(result.error.message,/signed-in controls did not load/);
assert.doesNotMatch(result.error.message,/session expired/);assert.equal(result.calls,100);
result=await check([base],{requireSigned:false});assert.equal(result.error,undefined);
result=await check([{...base,signed:true}],{previous:2});
assert.match(result.error.message,/stale page/);
console.log('Session readiness passed: delayed header, explicit login, non-authenticated viewer, missing controls and stale document.');
