import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { stageMobilePayloads } from '@utexo/wdk-wallet-rgb/mobile-build'
const require=createRequire(import.meta.url),root=process.cwd(),out=path.join(root,'bundles')
fs.mkdirSync(out,{recursive:true})
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const Bundle=require('bare-bundle')
const staged=fs.existsSync(path.join(out,'staged.json'))?JSON.parse(fs.readFileSync(path.join(out,'staged.json'))):await stageMobilePayloads({outputDirectory:path.join(root,'canonical-mobile')})
fs.writeFileSync(path.join(out,'staged.json'),JSON.stringify(staged,null,2))
const android=['android-arm','android-arm64','android-ia32','android-x64'],ios=['ios-arm64','ios-arm64-simulator','ios-x64-simulator']
const receipts={hosts:{},staged},inventory={}
function pack(hosts,mode,name){const file=path.join(out,name+'.bundle');execFileSync(path.join(root,'node_modules/.bin/bare-pack'),[...hosts.flatMap(h=>['--host',h]),'--imports',require.resolve('bare-node-runtime/imports'),mode,'--out',file,path.join(root,'worklet.mjs')],{cwd:root,stdio:'inherit'});return fs.readFileSync(file)}
function inv(bytes){const result={};for(const item of Bundle.from(bytes).addons){if(!item.endsWith('.bare'))continue;assert(item.startsWith('/node_modules/')||item.startsWith('/../node_modules/'),item);const binary=path.resolve(root,item.replace(/^\/\.\.\//,'').replace(/^\//,''));const base=path.dirname(path.dirname(path.dirname(binary))),pkg=JSON.parse(fs.readFileSync(path.join(base,'package.json'))),name=pkg.name.replace(/^@/,'').replaceAll('/','__'),stem=name+'.'+pkg.version;const host=path.basename(path.dirname(binary));assert.equal(path.basename(binary),name+'.bare');result[stem]={base,pkg,name,binary,host};}return result}
for(const host of [...android,...ios]){const linked=pack([host],'--linked',host+'-linked'),offloaded=pack([host],'--offload-addons',host+'-offload'),addons=inv(offloaded);inventory[host]=addons;const sdk=addons['utexo__wdk-wallet-rgb.3.0.0-rc.4'];assert(sdk);const pin=staged.targets[host];assert.equal(hash(fs.readFileSync(sdk.binary)),pin.sha256);assert.equal(fs.statSync(sdk.binary).size,pin.byteLength);const expected=Object.keys(addons).map(stem=>host.startsWith('ios')?'linked:'+stem+'.framework/'+stem:'linked:lib'+stem+'.so').sort();assert.deepEqual([...Bundle.from(linked).addons].sort(),expected);receipts.hosts[host]={bundleSha256:hash(linked),addonCount:Object.keys(addons).length,nativeSha256:pin.sha256,nativeBytes:pin.byteLength,linkedName:pin.linkedName}}
for(const [platform,hosts]of [['android',android],['ios',ios]]){const bytes=pack(hosts,'--linked',platform);receipts[platform+'BundleSha256']=hash(bytes)}
// Android original addon bytes are staged directly, without the bare-link ELF rewrite.
for(const name of ['android-libs','ios-frameworks'])fs.rmSync(path.join(out,name),{recursive:true,force:true})
const abis={'android-arm':'armeabi-v7a','android-arm64':'arm64-v8a','android-ia32':'x86','android-x64':'x86_64'}
for(const host of android){const dir=path.join(out,'android-libs',abis[host]);fs.mkdirSync(dir,{recursive:true});for(const [stem,item]of Object.entries(inventory[host])){fs.copyFileSync(item.binary,path.join(dir,'lib'+stem+'.so'))}}
const linkApple=require(path.join(path.dirname(require.resolve('bare-link/package')),'lib/platform/apple'))
for(const [stem,item]of Object.entries(inventory[ios[0]])){const base=stem==='utexo__wdk-wallet-rgb.3.0.0-rc.4'?staged.canonicalDirectory:item.base;const pkg=JSON.parse(fs.readFileSync(path.join(base,'package.json')));for await(const resource of linkApple(base,pkg,item.name,pkg.version,{hosts:ios,out:path.join(out,'ios-frameworks')}))assert(fs.existsSync(resource))}
fs.writeFileSync(path.join(out,'qualification.json'),JSON.stringify(receipts,null,2))
console.log(JSON.stringify({hosts:7,androidABIs:4,iosSlices:3,addonCount:Object.keys(inventory[ios[0]]).length}))
