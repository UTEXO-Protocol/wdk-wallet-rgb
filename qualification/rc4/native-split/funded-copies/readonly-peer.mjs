import { WalletManagerRgb } from '@utexo/wdk-wallet-rgb'
const isBare = typeof Bare !== 'undefined'
const io = isBare ? (await import('bare-stdio')).default : { in: process.stdin, out: process.stdout }
const RuntimeURL = isBare ? (await import('bare-url')).URL : URL
const { OnchainWorker } = await import(new RuntimeURL('./src/onchain-' + (isBare ? 'bare-worker' : 'worker') + '.js', import.meta.resolve('@utexo/wdk-wallet-rgb')))
const original = OnchainWorker.prototype.request
// Journal binding/recovery bookkeeping is allowed only inside copied wallet directories.
const allowedNative = new Set(['version','open','goOnline','getNetworkInfo','getBtcBalance','getAssetBalance','listAssets','listTransactions','getAssetMetadata','listTransfers','getSendStatus','getConsignment','bindJournal','writeJournalRecord','close'])
const calls = []
OnchainWorker.prototype.request = function(method, params) {
 calls.push(method)
 if (!allowedNative.has(method)) throw new Error('Qualification forbids native operation: ' + method)
 return original.call(this, method, params)
}
const allowed = new Set(['getConnectionStatus','getPublicKeys','getMessageSigningAddress','verifyMessageBip322','getBtcBalance','getAssetBalance','getAssetMetadata','listAssets','listTransfers','getTransactions','recoverSend','recoverBurn','getConsignment','getInfo','getNetworkInfo'])
let manager,account
async function dispatch({method,args=[],params}) {
 if (method==='open') {
  if(manager)throw new Error('Already open')
  if('nativeAddon' in params.config || 'nativeSha256' in params.config)throw new Error('Must use default package autoload')
  manager=new WalletManagerRgb(Uint8Array.from(params.seed),{...params.config,authorize(){throw new Error('Unexpected financial approval')},authorizeMessage(){throw new Error('Unexpected signing approval')}})
  try { account=await manager.getAccount() } catch(error) { await manager.shutdown();manager=undefined;throw error }
  return true
 }
 if(method==='calls')return calls
 if(method==='close'||method==='stop') {await manager?.shutdown();manager=undefined;account=undefined;return true}
 if(!allowed.has(method))throw new Error('Qualification forbids account method: '+method)
 return account[method](...args)
}
let buffer=''
try {
 outer:for await(const chunk of io.in){buffer+=chunk.toString();let end
  while((end=buffer.indexOf('\n'))!==-1){const request=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);let reply
   try{reply={id:request.id,result:(await dispatch(request))??null}}catch(error){reply={id:request.id,error:{code:error.code??error.name,message:error.message}}}
   await new Promise((yes,no)=>io.out.write(JSON.stringify(reply,(_,value)=>typeof value==='bigint'?value.toString():value)+'\n',error=>error?no(error):yes()))
   if(request.method==='stop')break outer
  }
 }
}finally{OnchainWorker.prototype.request=original;await manager?.shutdown()}
if(isBare)Bare.exit(0)
