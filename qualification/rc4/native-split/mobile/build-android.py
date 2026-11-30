from pathlib import Path
import os,subprocess,shutil,json,hashlib,zipfile
r=Path(__file__).parent;b=r/'android';b.mkdir(exist_ok=True)
if (b/'lib').exists():shutil.rmtree(b/'lib')
sdk=Path('/Users/hardik/Library/Android/sdk');bt=sdk/'build-tools/37.0.0';java=Path('/opt/homebrew/opt/openjdk@17/bin');jar=sdk/'platforms/android-37.0/android.jar'
ndk=sdk/'ndk/28.2.13676358/toolchains/llvm/prebuilt/darwin-x86_64/bin'
ci=r.parents[1]/'first-release-qualification-20261128/ci-artifacts'
run=lambda a:subprocess.run([str(x)for x in a],check=True,cwd=r,env={**os.environ,'JAVA_HOME':'/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home','PATH':str(java)+os.pathsep+os.environ['PATH']})
abis={'arm':('armeabi-v7a','armv7a-linux-androideabi29-clang'),'arm64':('arm64-v8a','aarch64-linux-android29-clang'),'ia32':('x86','i686-linux-android29-clang'),'x64':('x86_64','x86_64-linux-android29-clang')}
for target,(abi,compiler)in abis.items():
 out=b/'lib'/abi;out.mkdir(parents=True,exist_ok=True)
 for file in (r/'bundles/android-libs'/abi).glob('*.so'):shutil.copyfile(file,out/file.name)
 shutil.copyfile(ci/f'bare-android-{target}/libbare-kit.so',out/'libbare-kit.so')
 triple={'arm':'arm-linux-androideabi','arm64':'aarch64-linux-android','ia32':'i686-linux-android','x64':'x86_64-linux-android'}[target]
 shutil.copyfile(ndk.parent/'sysroot/usr/lib'/triple/'libc++_shared.so',out/'libc++_shared.so')
 run([ndk/compiler,'-shared','-fPIC','-O2','-Wl,-z,max-page-size=16384','-I',r,'-L',out,r/'harness.c','-lbare-kit','-llog','-o',out/'libharness.so'])
classes=b/'classes';classes.mkdir(exist_ok=True);dex=b/'dex';dex.mkdir(exist_ok=True)
run([java/'javac','-source','17','-target','17','-classpath',jar,'-d',classes,r/'MainActivity.java'])
run([bt/'d8','--release','--min-api','29','--lib',jar,'--output',dex,*classes.rglob('*.class')])
assets=b/'assets';assets.mkdir(exist_ok=True);shutil.copyfile(r/'bundles/android.bundle',assets/'qualification.bundle')
manifest=json.loads((r/'bundles/staged.json').read_text());(assets/'settings.json').write_text(json.dumps({'nativeSha256':manifest['targets']['android-arm64']['sha256'],'sdkPackageSha256':json.loads((r/'active-distribution.json').read_text())['sdkPackageSha256']}))
# Native hash is target-specific. Host Java selects it for the installed ABI.
(assets/'native-hashes.json').write_text(json.dumps({abi:manifest['targets']['android-'+target]['sha256']for target,(abi,_)in abis.items()}))
unsigned=b/'unsigned.apk';run([bt/'aapt2','link','-I',jar,'--manifest',r/'AndroidManifest.xml','-A',assets,'-o',unsigned])
with zipfile.ZipFile(unsigned,'a')as z:
 z.write(dex/'classes.dex','classes.dex')
 for file in (b/'lib').rglob('*.so'):z.write(file,'lib/'+str(file.relative_to(b/'lib')),compress_type=zipfile.ZIP_DEFLATED)
key=b/'qualification.p12'
if not key.exists():run([java/'keytool','-genkeypair','-keystore',key,'-storepass','disposable-qualification','-keypass','disposable-qualification','-alias','qualification','-dname','CN=WDK Disposable Qualification','-keyalg','RSA','-keysize','2048','-validity','30'])
aligned=b/'aligned.apk';run([bt/'zipalign','-f','-P','16','4',unsigned,aligned]);apk=b/'wdk-split-qualification-release.apk';run([bt/'apksigner','sign','--ks',key,'--ks-pass','pass:disposable-qualification','--out',apk,aligned]);run([bt/'apksigner','verify','--verbose',apk])
print(json.dumps({'apk':str(apk),'sha256':hashlib.sha256(apk.read_bytes()).hexdigest(),'bytes':apk.stat().st_size}))
