from pathlib import Path
import hashlib,json,zipfile,subprocess,struct
r=Path(__file__).parent;stage=json.loads((r/'bundles/staged.json').read_text());out=r/'artifact-verification';out.mkdir(exist_ok=True)
sha=lambda b:hashlib.sha256(b).hexdigest()
result={'sdkDistribution':'split mandatory native payloads','android':{},'ios':{},'scope':'Android four ABI packaging; iOS all three slices. Separate installed ARM64 runtime receipts required.'}
apk=r/'android/wdk-split-qualification-release.apk'
with zipfile.ZipFile(apk)as z:
 result['android']['sha256']=sha(apk.read_bytes());result['android']['bytes']=apk.stat().st_size
 for target,abi in [('android-arm','armeabi-v7a'),('android-arm64','arm64-v8a'),('android-ia32','x86'),('android-x64','x86_64')]:
  pin=stage['targets'][target];data=z.read('lib/'+abi+'/'+pin['linkedName']);assert sha(data)==pin['sha256'] and len(data)==pin['byteLength'];result['android'][target]={'sha256':sha(data),'bytes':len(data),'originalBytes':True}
def sections(path):
 data=path.read_bytes();assert data[:4]==b'\xcf\xfa\xed\xfe';ncmds=struct.unpack_from('<I',data,16)[0];pos=32;output={}
 for _ in range(ncmds):
  cmd,size=struct.unpack_from('<II',data,pos)
  if cmd==0x19:
   count=struct.unpack_from('<I',data,pos+64)[0]
   for i in range(count):
    at=pos+72+80*i;name=data[at:at+16].split(b'\0')[0].decode();seg=data[at+16:at+32].split(b'\0')[0].decode();addr,length=struct.unpack_from('<QQ',data,at+32);offset=struct.unpack_from('<I',data,at+48)[0];flags=struct.unpack_from('<I',data,at+64)[0]
    if flags&255 not in (1,12,18)and length:output[seg+'/'+name]={'address':addr,'bytes':length,'sha256':sha(data[offset:offset+length])}
  pos+=size
 return output
for target,arch,directory in [('ios-arm64','arm64','ios-device'),('ios-arm64-simulator','arm64','ios'),('ios-x64-simulator','x86_64','ios')]:
 pin=stage['targets'][target];raw=Path(pin['path']);assert sha(raw.read_bytes())==pin['sha256'];framework=r/directory/'WDKSplitQualification.app/Frameworks'/pin['linkedName'];thin=out/(target+'.macho')
 if directory=='ios-device':thin.write_bytes(framework.read_bytes())
 else:subprocess.run(['xcrun','lipo',str(framework),'-thin',arch,'-output',str(thin)],check=True)
 assert sections(raw)==sections(thin),(target,'stored sections changed')
 for flag in ['-nm','-gUj','-um']:
  assert subprocess.check_output(['xcrun','nm',flag,str(raw)])==subprocess.check_output(['xcrun','nm',flag,str(thin)]),(target,flag)
 result['ios'][target]={'sourceSha256':pin['sha256'],'frameworkSha256':sha(framework.read_bytes()),'storedSections':len(sections(raw)),'allStoredSectionsAndSymbolsUnchanged':True}
(out/'receipt.json').write_text(json.dumps(result,indent=2));print(json.dumps(result))
