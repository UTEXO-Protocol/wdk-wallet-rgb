import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash,randomBytes } from 'node:crypto'
import { readFile,writeFile,rm } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { createInterface } from 'node:readline'
const [consumerArg,sourceArg,bareArg]=process.argv.slice(2)
const root=import.meta.dirname,consumer=resolve(consumerArg),source=resolve(sourceArg),bare=resolve(bareArg)
const previous=JSON.parse(await readFile(join(source,'result.json'),'utf8')),state=JSON.parse(await readFile(join(root,'copies.private.json'),'utf8'))
const distribution=JSON.parse(await readFile(join(process.env.WDK_DISTRIBUTION_DIRECTORY,'distribution-manifest.json'),'utf8'))
assert(previous.complete)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const config={network:'regtest',startupMode:'offline',indexerUrl:'tcp://127.0.0.1:48001',transportEndpoint:'rpc://127.0.0.1:48090/json-rpc',evmRpcUrls:{31337:'http://127.0.0.1:48545'},burnDestinationRoutes:[{chainId:'eip155:42161',dstEid:0},{chainId:'eip155:1',dstEid:30101},{chainId:'eip155:137',dstEid:30109},{chainId:'eip155:9745',dstEid:30383},{chainId:'tron:728126428',dstEid:30420}],maxFeeSats:'10000'}
async function peer(runtime) {
 const file=join(consumer,'.split-recovery-'+randomBytes(6).toString('hex')+'.mjs')
 await writeFile(file,await readFile(join(root,'readonly-peer.mjs')),{mode:0o600,flag:'wx'})
 const child=spawn(runtime==='node'?process.execPath:bare,[file],{cwd:consumer,stdio:['pipe','pipe','pipe']})
 let sequence=0,pending,failure,stderr=''
 child.stderr.on('data',part=>{stderr=(stderr+part).slice(-8000)})
 function fail(error){failure??=error;pending?.reject(failure);pending=undefined}
 child.on('error',fail);child.stdin.on('error',fail)
 const exit=new Promise(done=>child.once('close',(code,signal)=>{fail(new Error('Peer exited '+(signal??code)+' '+stderr));done(code)}))
 const lines=createInterface({input:child.stdout})
 lines.on('line',line=>{try{const reply=JSON.parse(line);assert.equal(reply.id,pending?.id);const request=pending;pending=undefined;reply.error?request.reject(Object.assign(new Error(reply.error.message),{code:reply.error.code})):request.resolve(reply.result)}catch(error){fail(error)}})
 async function request(method,args=[],params){if(failure)throw failure;assert.equal(pending,undefined);const timer=setTimeout(()=>{fail(new Error('Timed out '+method));child.kill()},120000)
  try{return await new Promise((yes,no)=>{pending={id:++sequence,resolve:yes,reject:no};child.stdin.write(JSON.stringify({id:sequence,method,args,params})+'\n')})}finally{clearTimeout(timer)}}
 return {request,async open(data,online=false){return request('open',[],{seed:data.seed,config:{...config,startupMode:online?'online':'offline',dataDir:data.dataDir}})},async stop(){try{if(!failure)await request('stop')}finally{child.stdin.end();const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{assert.equal(await exit,0)}finally{clearTimeout(timer);lines.close();await rm(file)}}}}
}
const expected={assetId:previous.assetId,schema:'Bfa',name:'Upgrade Fixture Dollar',ticker:'BUSDT',precision:6}
const result={source:distribution.source,distributionManifestSha256:sha(await readFile(join(process.env.WDK_DISTRIBUTION_DIRECTORY,'distribution-manifest.json'))),sdkArchiveSha256:distribution.packages.find(item=>item.kind==='sdk').sha256,rgbSource:distribution.native.source,nativeHashes:{},defaultPackageAutoload:true,originalWalletsOpened:false,financialMutationsRequested:false,runtimes:{},scope:'Recovery and reads from independent copies of previously funded local wallets; no new funding, issuance, mint, send, burn, invoice or import.'}
for(const runtime of ['node','bare']) {
 const name='@utexo/wdk-wallet-rgb-'+runtime+'-darwin-arm64'
 const packageRow=distribution.packages.find(item=>item.name===name);assert(packageRow)
 const nativePath=Object.keys(packageRow.files).find(path=>runtime==='node'?path.endsWith('.node'):path.endsWith('.bare'))
 assert(nativePath)
 const nativeHash=sha(await readFile(join(consumer,'node_modules',name,nativePath)))
 assert.equal(nativeHash,previous.nativeHashes[runtime]);result.nativeHashes[runtime]=nativeHash
 const old=previous.runtimes[runtime],row={nativePackage:name,nativeArchiveSha256:packageRow.sha256,offline:{},online:{},recoveredTransfers:[],recoveredBurns:[]};result.runtimes[runtime]=row
 // Full host process one: offline metadata, persisted balances and saved burn proofs.
 const first=await peer(runtime)
 try {
  for(const role of ['sender','receiver']) {
   await first.open(state.runtimes[runtime][role])
   assert.equal(await first.request('getConnectionStatus'),'offline')
   const assets=await first.request('listAssets'),asset=assets.find(item=>item.assetId===previous.assetId),metadata=await first.request('getAssetMetadata',[previous.assetId])
   for(const [key,value]of Object.entries(expected)){assert.equal(asset[key],value);assert.equal(metadata[key],value)}
   assert.equal((await first.request('getAssetBalance',[previous.assetId])).spendable,old.restart[role==='sender'?'bfaSender':'bfaRecipient'])
   for(const item of old.ordinary)assert.equal((await first.request('getAssetBalance',[item.assetId])).spendable,role==='sender'?'900':'100')
   const transfers=await first.request('listTransfers'),transactions=await first.request('getTransactions'),btc=await first.request('getBtcBalance')
   if(role==='sender') {
    assert.deepEqual(await first.request('getPublicKeys'),old.keys)
    assert.equal(await first.request('getMessageSigningAddress'),old.signingAddress)
    assert.equal(await first.request('verifyMessageBip322',['WDK first release qualification',old.signingAddress,old.signature]),true)
    for(const transfer of [old.bfaSend,...old.ordinary]){const recovered=await first.request('recoverSend',[transfer.operationId]);assert.equal(recovered.txid,transfer.txid);assert.equal(recovered.state,'submitted');assert(transfers.some(item=>item.txid===transfer.txid))}
    assert(transactions.some(item=>item.txid===old.btcSend.txid))
    for(const burn of old.burns){const recovered=await first.request('recoverBurn',[burn.operationId]);assert.equal(recovered.txid,burn.txid);assert.equal(sha(Buffer.from(recovered.proof.data,'base64')),burn.proofSha256);const proof=await first.request('getConsignment',[{assetId:previous.assetId,txid:burn.txid}]);assert.equal(sha(Buffer.from(proof.data,'base64')),burn.proofSha256)}
   }
   row.offline[role]={metadataAndRgbBalancesMatched:true,btcBalance:btc,transferCount:transfers.length,transactionCount:transactions.length}
   await first.request('close')
  }
  row.offline.nativeOperations=await first.request('calls')
 }finally{await first.stop()}
 // Full host process two: normal online reopening and actual BTC/RGB recovery APIs.
 const second=await peer(runtime)
 try {
  for(const role of ['sender','receiver']) {
   await second.open(state.runtimes[runtime][role],true)
   assert.equal(await second.request('getConnectionStatus'),'connected')
   const network=await second.request('getNetworkInfo');assert.equal(network.network,'regtest')
   const metadata=await second.request('getAssetMetadata',[previous.assetId]);assert.deepEqual(metadata,expected)
   const balance=await second.request('getAssetBalance',[previous.assetId]);assert.equal(balance.spendable,old.restart[role==='sender'?'bfaSender':'bfaRecipient'])
   if(role==='sender') {
    for(const transfer of [old.bfaSend,old.btcSend,...old.ordinary]){const recovered=await second.request('recoverSend',[transfer.operationId]);assert.equal(recovered.txid,transfer.txid);assert.equal(recovered.state,'submitted');row.recoveredTransfers.push({operationId:transfer.operationId,txid:transfer.txid,state:recovered.state})}
    for(const burn of old.burns){const recovered=await second.request('recoverBurn',[burn.operationId]);assert.equal(recovered.txid,burn.txid);const digest=sha(Buffer.from(recovered.proof.data,'base64'));assert.equal(digest,burn.proofSha256);const proof=await second.request('getConsignment',[{assetId:previous.assetId,txid:burn.txid}]);assert.equal(sha(Buffer.from(proof.data,'base64')),digest);row.recoveredBurns.push({operationId:burn.operationId,txid:burn.txid,sha256:digest,afterFullProcessRestart:true})}
   }
   row.online[role]={connected:true,chain:'regtest',height:network.height,metadataAndBfaBalanceMatched:true}
   await second.request('close')
  }
  row.online.nativeOperations=await second.request('calls')
 }finally{await second.stop()}
 row.complete=true
}
assert.equal(Object.values(result.runtimes).reduce((n,row)=>n+row.recoveredTransfers.length,0),8)
assert.equal(Object.values(result.runtimes).reduce((n,row)=>n+row.recoveredBurns.length,0),10)
result.complete=true
await writeFile(join(root,'recovery.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600,flag:'wx'})
console.log(JSON.stringify({complete:true,runtimes:2,walletCopies:4,transfers:8,burnProofs:10,financialMutations:false,defaultAutoload:true}))
