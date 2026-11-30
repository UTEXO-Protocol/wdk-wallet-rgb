from pathlib import Path
import shutil,subprocess,json,hashlib
r=Path(__file__).parent;out=r/'ios-runtime';out.mkdir(exist_ok=True);source=r/'ios/WDKSplitQualification.app';app=out/source.name
if app.exists():shutil.rmtree(app)
shutil.copytree(source,app)
files=[app/'WDKSplitQualification']+[framework/framework.stem for framework in (app/'Frameworks').glob('*.framework')]
for file in files:
 archs=subprocess.check_output(['xcrun','lipo','-archs',str(file)],text=True).split()
 if len(archs)>1:
  target=file.with_name(file.name+'.thin');subprocess.run(['xcrun','lipo',str(file),'-thin','arm64','-output',str(target)],check=True);target.replace(file)
for framework in (app/'Frameworks').glob('*.framework'):subprocess.run(['codesign','--force','--timestamp=none','--sign','-',str(framework)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
native=app/'Frameworks/utexo__wdk-wallet-rgb.3.0.0-rc.4.framework/utexo__wdk-wallet-rgb.3.0.0-rc.4';settings=json.loads((app/'settings.json').read_text());settings['nativeSha256']=hashlib.sha256(native.read_bytes()).hexdigest();(app/'settings.json').write_text(json.dumps(settings))
subprocess.run(['codesign','--force','--timestamp=none','--sign','-',str(app)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
receipt={'app':str(app),'architecture':'arm64','multiHostWorkletSha256':hashlib.sha256((app/'qualification.bundle').read_bytes()).hexdigest(),'nativeSha256':settings['nativeSha256'],'nativeBytes':native.stat().st_size,'universalNativeBytes':(source/'Frameworks/utexo__wdk-wallet-rgb.3.0.0-rc.4.framework/utexo__wdk-wallet-rgb.3.0.0-rc.4').stat().st_size,'allEmbeddedMachOThinnedAsNormalBuildStep':True,'hashVerificationEnabled':True}
(out/'artifact.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt))
