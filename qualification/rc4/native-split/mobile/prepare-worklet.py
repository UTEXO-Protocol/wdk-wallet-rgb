from pathlib import Path
root=Path(__file__).parent
sdk=root.parents[1]/'wdk-wallet-rgb-contract-import'
s=(sdk/'scripts/packed-platform-smoke.mjs').read_text()
contract=s.split('async function verifyPublicContract () {')[1].split('  let exported')[0]
configs=s.split('const configurations = ')[1].split('\n\nasync function expectCode')[0]
source='''import 'bare-node-runtime/global'
import fs from 'bare-fs/promises'
import { join } from 'bare-path'
import { WalletManagerRgb } from '@utexo/wdk-wallet-rgb'
import { sha256 } from '@noble/hashes/sha2.js'
const digest = bytes => Array.from(sha256(bytes), n => n.toString(16).padStart(2, '0')).join('')
const settings=JSON.parse(Bare.argv.at(-1))
const root=settings.dataDir
const seed = new Uint8Array(64).map((_,i)=>i+1)
const receipt={runtime:Bare.version,target:Bare.Addon.host,sdkPackageSha256:settings.sdkPackageSha256,checks:[],networks:{},phase:'starting'}
const save=()=>fs.writeFile(join(root,'receipt.json'),JSON.stringify(receipt,null,2))
const check=(test,message)=>{if(!test)throw Error(message)}
const sameRecord=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(key=>a[key]===b[key])
const identityFields=record=>{const out={};for(const key of ['addressSha256','publicKeysSha256']){check(typeof record?.[key]==='string'&&/^[a-f0-9]{64}$/.test(record[key]),'Invalid identity digest '+key);out[key]=record[key]}return out}
const sameIdentity=(a,b)=>sameRecord(identityFields(a),identityFields(b))
const configurations='''+configs+'''
const common={startupMode:'offline',nativeSha256:settings.nativeSha256,
 androidNativeLibraryDir:settings.androidNativeLibraryDir,
 iosNativeFrameworkDir:settings.iosNativeFrameworkDir,
 maxFeeSats:'5000',authorize:()=>{throw Error('No financial authorization allowed')},authorizeMessage:()=>true}
async function expectCode(operation,code){try{await operation()}catch(error){if(error.code===code)return;throw error}throw Error('Expected '+code)}
async function open(network,read=true){
 const manager=new WalletManagerRgb(seed,{...common,...configurations[network],dataDir:join(root,network)})
 try{const account=await manager.getAccount();const keys=account.getPublicKeys()
 check(account.getConnectionStatus()==='offline','Expected offline')
 check(await account.getBalance()===0n,'Unexpected balance')
 check(Object.isFrozen(keys)&&keys!==account.getPublicKeys(),'Public key ownership')
 const address=await account.getMessageSigningAddress()
 const message='WDK split payload mobile offline acceptance'
 const signature=await account.signMessageBip322(message,address)
 check(await account.verifyMessageBip322(message,address,signature),'BIP322 verify failed')
 check(!await account.verifyMessageBip322(message+'changed',address,signature),'BIP322 accepted changed message')
 for(const [schema,params] of [['Nia',{ticker:'VTEST'}],['Cfa',{}]]){
 await expectCode(()=>account['issueAsset'+schema]({operationId:'fixture-mobile-'+schema.toLowerCase()+'-issue-1',name:'Offline Test',precision:2,amounts:['1000'],...params}),'WALLET_OFFLINE')}
 return {addressSha256:digest(new TextEncoder().encode(address)),publicKeysSha256:digest(new TextEncoder().encode(JSON.stringify(keys)))}
 }finally{await manager.shutdown()}
}
async function contractAcceptance(){'''+contract+'''
 let exported
 for(const round of (settings.restart?[1]:[0,1,2])){
 const manager=new WalletManagerRgb(seed,{...common,...configurations.regtest,dataDir:join(root,round===2?'contract-copy':'contract')})
 try{const account=await manager.getAccount();const exists=(await account.listAssets()).some(x=>x.assetId===assetId)
 if(round===1)check(exists===true,'Saved contract metadata missing on reopen or restart')
 if(!exists)await account.registerAssetContract({assetId,contract:round===2?exported:contract,sha256:round===2?digest(exported):digest})
 const bytes=await account.exportAssetContract(assetId)
 if(exported)check(bytes.length===exported.length&&bytes.every((b,i)=>b===exported[i]),'Contract export changed')
 else exported=bytes
 check((await account.listTransfers()).length===0,'Contract imported transfers')
 check(Object.values(await account.getAssetBalance(assetId)).every(x=>x==='0'),'Contract imported balance')
 await expectCode(()=>account.registerAssetContract({assetId,contract,sha256:digest}),'ASSET_ALREADY_KNOWN')
 }finally{await manager.shutdown()}}
 receipt.contract={assetId,sourceSha256:digest,exportSha256:hashBytes(exported)};receipt.contractChecks={retainedContractRequired:true,copyImported:!settings.restart}
}
const hashBytes=digest
async function run(){await fs.mkdir(root,{recursive:true});await save()
 if(settings.restart){
 receipt.phase='restart';await save()
 check(settings.previousReceipt?.result==='PASS','Missing previous successful receipt')
 const identity=await open('regtest');const previous=identityFields(settings.previousReceipt.networks.regtest)
 receipt.networks.regtest={...identity,reopen:true,offline:true,bip322:true}
 receipt.identityComparison={previous,current:identityFields(identity),namedFieldsEqual:sameIdentity(identity,previous)}
 check(sameIdentity(identity,previous),'Identity changed across process restart')
 await contractAcceptance()
 for(const field of ['assetId','sourceSha256','exportSha256'])check(receipt.contract[field]===settings.previousReceipt.contract[field],'Contract changed across process restart: '+field)
 receipt.checks.push('full process restart preserves public identity and BIP322 signing','saved contract must exist before export and duplicate rejection after process restart')
 receipt.nativeSha256=settings.nativeSha256;receipt.result='PASS';receipt.phase='finished';await save();return}

 const wrong=new WalletManagerRgb(seed,{...common,...configurations.regtest,dataDir:join(root,'wrong'),nativeSha256:'0'.repeat(64)})
 try{await expectCode(()=>wrong.getAccount(),'NATIVE_IDENTITY_MISMATCH')}finally{await wrong.shutdown()}
 receipt.checks.push('wrong native hash rejected before wallet readiness');await save()
 for(const network of (settings.profiles??Object.keys(configurations))){
 receipt.phase=network;await save();const first=await open(network);const second=await open(network)
 check(sameIdentity(first,second),'Reopened wallet identity changed');receipt.networks[network]={...first,reopen:true,offline:true,bip322:true};await save()}
 receipt.phase='contract';await save();await contractAcceptance()
 receipt.checks.push('offline create/read/dispose/reopen: '+Object.keys(receipt.networks).join(','),'public account identities stable','BIP322 signing and changed-message rejection','issuance reaches native offline guard','contract import/export/reopen/reimport without allocations')
 receipt.nativeSha256=settings.nativeSha256;receipt.result='PASS';receipt.phase='finished';await save()}
run().catch(async error=>{receipt.result='FAIL';receipt.error={code:error.code??error.name,message:error.message,stack:error.stack};await save()}).finally(()=>{seed.fill(0);Bare.exit(0)})
'''
# contract local digest shadows hash function; use hashBytes for reimport.
source=source.replace('round===2?digest(exported):digest','round===2?hashBytes(exported):digest')
(root/'worklet.mjs').write_text(source)
