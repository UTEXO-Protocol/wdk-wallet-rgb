from pathlib import Path
import subprocess,json,sys
r=Path(__file__).parent;phase=sys.argv[1];out=r/'acceptance';out.mkdir(exist_ok=True)
adb='/Users/hardik/Library/Android/sdk/platform-tools/adb'
pid=subprocess.check_output([adb,'-s','emulator-5570','shell','pidof','com.utexo.wdksplitqualification'],text=True).strip()
text=subprocess.check_output([adb,'-s','emulator-5570','logcat','-d','--pid='+pid,'-v','raw','-s','WDKSplitReceipt:I'],text=True)
d=json.JSONDecoder();objects=[];at=0
while at<len(text):
 i=text.find('{',at)
 if i<0:break
 try:o,n=d.raw_decode(text[i:]);objects.append(o);at=i+n
 except json.JSONDecodeError:at=i+1
android=objects[-1];assert android['result']=='PASS',android
container=Path(subprocess.check_output(['xcrun','simctl','get_app_container','FEEC0867-B673-4B74-83EE-A67889887CA9','com.utexo.wdksplitqualification','data'],text=True).strip())
ios=json.loads((container/'Documents/receipt.json').read_text());assert ios['result']=='PASS',ios
assert ios['sdkPackageSha256']==android['sdkPackageSha256']==json.loads((r/'active-distribution.json').read_text())['sdkPackageSha256']
assert set(ios['networks'])=={'regtest'}; assert ios['networks']['regtest']==android['networks']['regtest'];assert all(ios['contract'][k]==android['contract'][k]for k in ['assetId','sourceSha256','exportSha256'])
for name,receipt in [('android',android),('ios',ios)]:
 (out/(name+'-'+phase+'.json')).write_text(json.dumps(receipt,indent=2))
 if phase=='restart':
  previous=json.loads((out/(name+'-initial.json')).read_text());assert all(previous[key]==receipt[key]for key in ['nativeSha256','sdkPackageSha256','result'])
  assert all(previous['networks']['regtest'][k]==receipt['networks']['regtest'][k]for k in ['addressSha256','publicKeysSha256'])
  assert all(previous['contract'][k]==receipt['contract'][k]for k in ['assetId','sourceSha256','exportSha256'])
  assert receipt['identityComparison']['namedFieldsEqual'] and receipt['contractChecks']['retainedContractRequired'] and not receipt['contractChecks']['copyImported']
print(json.dumps({'phase':phase,'android':'PASS','ios':'PASS','samePublicIdentitiesAndContract':True}))
