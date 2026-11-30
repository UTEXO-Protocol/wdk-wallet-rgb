import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const source=fs.readFileSync(new URL('./worklet.mjs',import.meta.url),'utf8')
const utilities=source.slice(source.indexOf('const check='),source.indexOf('const configurations='))
const expect=source.slice(source.indexOf('async function expectCode'),source.indexOf('async function open('))
const contract=source.slice(source.indexOf('async function contractAcceptance'),source.indexOf('const hashBytes='))
const baseline=JSON.parse(fs.readFileSync(new URL('./acceptance/ios-initial.json',import.meta.url)))
const checks=[]
const context=vm.createContext({})
vm.runInContext(utilities+'\nglobalThis.sameIdentity=sameIdentity',context)
const identity=baseline.networks.regtest
assert(context.sameIdentity(identity,{publicKeysSha256:identity.publicKeysSha256,addressSha256:identity.addressSha256}))
checks.push('flags and JSON field order do not change identity comparison')
for(const key of ['addressSha256','publicKeysSha256']){
 assert(!context.sameIdentity(identity,{...identity,[key]:'0'.repeat(64)}))
 for(const bad of [undefined,42,'wrong'])assert.throws(()=>context.sameIdentity(identity,{...identity,[key]:bad}))
}
checks.push('changed, missing, malformed and nonstring identity digests rejected')
async function scenario(restart,missingAtReopen,existing){
 const state=new Map(existing?[['root/contract',new Uint8Array([1,2,3])]]:[])
 let opens=0,imports=0
 const c=vm.createContext({settings:{restart},seed:new Uint8Array(64),common:{},configurations:{regtest:{}},root:'root',join:(...s)=>s.join('/'),receipt:{},hashBytes:b=>createHash('sha256').update(b).digest('hex'),WalletManagerRgb:class{
  constructor(seed,c){this.dir=c.dataDir;opens++;if(missingAtReopen&&opens===2)state.delete(this.dir)}
  async shutdown(){}
  async getAccount(){const dir=this.dir;return {
   listAssets:async()=>state.has(dir)?[{assetId:'rgb:mp_lQhFX-fPKiRA8-N_Rcwho-QrMcV1N-U2gI6HE-FL96Hj4'}]:[],
   registerAssetContract:async({contract})=>{if(state.has(dir))throw Object.assign(Error('known'),{code:'ASSET_ALREADY_KNOWN'});imports++;state.set(dir,contract)},
   exportAssetContract:async()=>state.get(dir),listTransfers:async()=>[],getAssetBalance:async()=>({settled:'0'})
  }}
 }})
 vm.runInContext(utilities+expect+contract+'\nglobalThis.run=contractAcceptance',c)
 try{await c.run();return{imports,opens,result:'PASS'}}catch(e){return{imports,opens,result:e.message}}
}
assert.deepEqual(await scenario(false,false,false),{imports:2,opens:3,result:'PASS'})
assert.deepEqual(await scenario(false,true,false),{imports:1,opens:2,result:'Saved contract metadata missing on reopen or restart'})
assert.deepEqual(await scenario(true,false,false),{imports:0,opens:1,result:'Saved contract metadata missing on reopen or restart'})
assert.deepEqual(await scenario(true,false,true),{imports:0,opens:1,result:'PASS'})
checks.push('fresh contract import and copy allowed; missing reopened/restarted contract rejected without repair')
const receipt={status:'PASS',scope:'qualification harness oracle only; no SDK/native assertion',workletSha256:createHash('sha256').update(source).digest('hex'),checks}
fs.writeFileSync(new URL('./acceptance/harness-oracle-regression.json',import.meta.url),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt))
