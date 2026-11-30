from pathlib import Path
import runpy,subprocess,json,hashlib,contextlib
r=Path(__file__).parent
with (r/'artifact-verification/static-verification.log').open('w')as log,contextlib.redirect_stdout(log):ns=runpy.run_path(str(r/'verify-artifacts.py'))
stage=json.loads((r/'bundles/staged.json').read_text());pin=stage['targets']['ios-arm64-simulator'];raw=Path(pin['path']);runtime=r/'ios-runtime/WDKSplitQualification.app/Frameworks'/pin['linkedName']
assert ns['sections'](raw)==ns['sections'](runtime)
for flag in ['-nm','-gUj','-um']:assert subprocess.check_output(['xcrun','nm',flag,str(raw)])==subprocess.check_output(['xcrun','nm',flag,str(runtime)])
record=json.loads((r/'artifact-verification/receipt.json').read_text());record['iosRuntime']={'sourceSha256':pin['sha256'],'signedEmbeddedFrameworkSha256':hashlib.sha256(runtime.read_bytes()).hexdigest(),'bytes':runtime.stat().st_size,'allStoredSectionsAndSymbolsUnchanged':True,'allThreeHostJavaScriptBundleRetained':True}
(r/'artifact-verification/receipt.json').write_text(json.dumps(record,indent=2));print(json.dumps(record['iosRuntime']))
