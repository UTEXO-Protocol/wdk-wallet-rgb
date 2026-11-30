from pathlib import Path
import hashlib,json,subprocess,re
r=Path(__file__).parent;adb='/Users/hardik/Library/Android/sdk/platform-tools/adb';run=lambda args:subprocess.check_output([str(x)for x in args],text=True).strip();sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
path=run([adb,'-s','emulator-5570','shell','pm','path','com.utexo.wdksplitqualification']).removeprefix('package:');apk=r/'android/wdk-split-qualification-release.apk';actual=run([adb,'-s','emulator-5570','shell','sha256sum',path]).split()[0];assert actual==sha(apk)
lib=str(Path(path).parent/'lib/arm64/libutexo__wdk-wallet-rgb.3.0.0-rc.4.so');actualLib=run([adb,'-s','emulator-5570','shell','sha256sum',lib]).split()[0]
pin=json.loads((r/'bundles/staged.json').read_text())['targets']['android-arm64'];assert actualLib==pin['sha256']
dumpsys=run([adb,'-s','emulator-5570','shell','dumpsys','package','com.utexo.wdksplitqualification']);flags=re.search(r'^    flags=\[(.*?)\]',dumpsys,re.M).group(1);assert 'DEBUGGABLE' not in flags and 'ALLOW_BACKUP' not in flags
app=Path(run(['xcrun','simctl','get_app_container','FEEC0867-B673-4B74-83EE-A67889887CA9','com.utexo.wdksplitqualification','app']));source=r/'ios-runtime/WDKSplitQualification.app'
for relative in ['WDKSplitQualification','qualification.bundle','settings.json','Info.plist','Frameworks/utexo__wdk-wallet-rgb.3.0.0-rc.4.framework/utexo__wdk-wallet-rgb.3.0.0-rc.4']:
 assert sha(app/relative)==sha(source/relative),relative
subprocess.run(['codesign','--verify','--deep','--strict',app],check=True)
receipt={'package':'com.utexo.wdksplitqualification','android':{'avd':'WDK_Split_Qualification_20261130','serial':'emulator-5570','sdk':run([adb,'-s','emulator-5570','shell','getprop','ro.build.version.sdk']),'pagesize':run([adb,'-s','emulator-5570','shell','getconf','PAGESIZE']),'apkSha256':actual,'nativeSha256':actualLib,'nonDebuggable':True,'backupDisabled':True},'ios':{'ownedSimulator':'FEEC0867-B673-4B74-83EE-A67889887CA9','executableSha256':sha(app/'WDKSplitQualification'),'nativeSha256':sha(app/'Frameworks/utexo__wdk-wallet-rgb.3.0.0-rc.4.framework/utexo__wdk-wallet-rgb.3.0.0-rc.4'),'signedRelease':True,'installedBytesMatchBuiltApp':True}}
(r/'acceptance/installed-identities.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt))
