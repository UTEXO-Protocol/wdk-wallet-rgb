from pathlib import Path
import subprocess,shutil,json,hashlib,os,sys
r=Path(__file__).parent;device='--device' in sys.argv;b=r/('ios-device' if device else 'ios');b.mkdir(exist_ok=True);app=b/'WDKSplitQualification.app';app.mkdir(exist_ok=True);frameworks=app/'Frameworks'
if frameworks.exists():shutil.rmtree(frameworks)
frameworks.mkdir(exist_ok=True)
run=lambda a:subprocess.run([str(x)for x in a],check=True,cwd=r)
archive=r.parents[1]/'contract-import-qualification-20261127/iris/BareKit.xcframework.zip'
assert hashlib.sha256(archive.read_bytes()).hexdigest()=='4235e864c74cb66709c3a8de8e68995b03996eb5a0900376fbf947e13e38c97b'
kit=b/'kit'
if not kit.exists():run(['ditto','-x','-k',archive,kit])
slice='ios-arm64' if device else 'ios-arm64_x86_64-simulator'
shutil.copytree(kit/'BareKit.xcframework'/slice/'BareKit.framework',frameworks/'BareKit.framework',dirs_exist_ok=True)
for xc in (r/'bundles/ios-frameworks').glob('*.xcframework'):
 framework=xc/slice/(xc.stem+'.framework');shutil.copytree(framework,frameworks/framework.name,dirs_exist_ok=True)
for framework in frameworks.glob('*.framework'):run(['codesign','--force','--timestamp=none','--sign','-',framework])
sdkname='iphoneos' if device else 'iphonesimulator'
sdk=subprocess.check_output(['xcrun','--sdk',sdkname,'--show-sdk-path'],text=True).strip()
archs=['arm64'] if device else ['arm64','x86_64']
for arch in archs:
 run(['xcrun','--sdk',sdkname,'clang','-fobjc-arc','-O2','-target',arch+'-apple-ios16.0'+('' if device else '-simulator'),'-isysroot',sdk,'-I',r,'-F',frameworks,'-framework','UIKit','-framework','Foundation','-framework','BareKit','-Wl,-rpath,@executable_path/Frameworks',r/'Main.m','-o',b/arch])
run(['xcrun','lipo','-create',*[b/a for a in archs],'-output',app/'WDKSplitQualification'])
shutil.copyfile(r/'Info.plist',app/'Info.plist');shutil.copyfile(r/'bundles/ios.bundle',app/'qualification.bundle')
native=frameworks/'utexo__wdk-wallet-rgb.3.0.0-rc.4.framework/utexo__wdk-wallet-rgb.3.0.0-rc.4'
(app/'settings.json').write_text(json.dumps({'nativeSha256':hashlib.sha256(native.read_bytes()).hexdigest(),'sdkPackageSha256':json.loads((r/'active-distribution.json').read_text())['sdkPackageSha256'],'profiles':['regtest']}))
run(['codesign','--force','--timestamp=none','--sign','-',app]);run(['codesign','--verify','--deep','--strict',app])
receipt={'app':str(app),'executableSha256':hashlib.sha256((app/'WDKSplitQualification').read_bytes()).hexdigest(),'nativeSha256':hashlib.sha256(native.read_bytes()).hexdigest(),'frameworks':{f.name:hashlib.sha256((f/f.stem).read_bytes()).hexdigest()for f in frameworks.glob('*.framework')}}
(b/'artifact.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt))
