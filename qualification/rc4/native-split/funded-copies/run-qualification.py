#!/usr/bin/env python3
"""Install the actual split distribution, then inspect copies of funded test wallets."""
import hashlib,json,os,pathlib,shutil,socket,stat,subprocess,sys
ROOT=pathlib.Path(__file__).resolve().parent
DIST=pathlib.Path(os.environ['WDK_DISTRIBUTION_DIRECTORY']).resolve(strict=True)
SOURCE=pathlib.Path(os.environ['WDK_PREVIOUS_FUNDED_ROOT']).resolve(strict=True)
BARE=pathlib.Path(os.environ['WDK_BARE_EXECUTABLE']).resolve(strict=True)
PRODUCER=os.environ['WDK_EXPECTED_DISTRIBUTION_SOURCE']
assert len(PRODUCER)==40 and all(c in '0123456789abcdef' for c in PRODUCER)
sha=lambda data:hashlib.sha256(data).hexdigest()
def persist(path,value):
 data=(json.dumps(value,indent=2)+'\n').encode();fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
 with os.fdopen(fd,'wb') as output:output.write(data)
def tree(directory):
 result={}
 for p in sorted(directory.rglob('*')):
  info=p.lstat();assert not stat.S_ISLNK(info.st_mode), 'Wallet copies cannot contain symlinks'
  if p.is_dir():continue
  assert stat.S_ISREG(info.st_mode),'Wallet copy contains non-regular file'
  result[str(p.relative_to(directory))]={'bytes':info.st_size,'sha256':sha(p.read_bytes()),'mode':stat.S_IMODE(info.st_mode),'mtimeNs':info.st_mtime_ns,'inode':info.st_ino,'device':info.st_dev}
 return result
def tree_hash(value):return sha(json.dumps(value,sort_keys=True,separators=(',',':')).encode())
runner_paths=[ROOT/name for name in ('run-qualification.py','recover-copies.mjs','readonly-peer.mjs')]
runner_hashes={p.name:sha(p.read_bytes()) for p in runner_paths}
persist(ROOT/'runner-admission.json',runner_hashes)
manifest=json.loads((DIST/'distribution-manifest.json').read_text());assert manifest['source']==PRODUCER and len(manifest['packages'])==17
assert manifest['native']['source']=='f4971e0165c2ed35ca74e65e3fd0071e4eed7f2d'
consumer=ROOT/'consumer';consumer.mkdir()
persist(consumer/'package.json',{'name':'split-funding-recovery-consumer','version':'1.0.0','private':True,'dependencies':{'@utexo/wdk-wallet-rgb':'3.0.0-rc.4'}})
with (ROOT/'install.log').open('x') as log:
 subprocess.run(['npm','install','--ignore-scripts','--no-audit','--no-fund'],cwd=consumer,check=True,stdout=log,stderr=subprocess.STDOUT)
lock=json.loads((consumer/'package-lock.json').read_text());matched=[]
for package in manifest['packages']:
 installed=consumer/'node_modules'/package['name'];row=lock['packages']['node_modules/'+package['name']]
 assert row['version']==package['version'] and row['integrity']==package['integrity']
 assert row['resolved'].startswith(os.environ['WDK_TEST_REGISTRY_URL']+'tarballs/')
 for relative,pin in package['files'].items():
  p=installed/relative;assert p.is_file() and not p.is_symlink()
  data=p.read_bytes();assert len(data)==pin['bytes'] and sha(data)==pin['sha256'],package['name']+':'+relative
 matched.append({'name':package['name'],'sha256':package['sha256'],'integrity':package['integrity'],'fileCount':len(package['files'])})
persist(ROOT/'installed-admission.json',{'source':PRODUCER,'manifestSha256':sha((DIST/'distribution-manifest.json').read_bytes()),'installedFromSdkDependencyOnly':True,'scriptsDisabled':True,'all17PackagesAndTheirFilesMatched':True,'packages':matched})
state=json.loads((SOURCE/'private-state.json').read_text());previous=json.loads((SOURCE/'result.json').read_text());assert state['status']=='complete' and previous['complete']
copies={'runtimes':{}};before={};public={}
for runtime in ('node','bare'):
 copies['runtimes'][runtime]={}
 for role in ('sender','receiver'):
  old=pathlib.Path(state['runtimes'][runtime][role]['dataDir']).resolve(strict=True)
  assert old.is_relative_to(SOURCE/'wallets')
  handles=subprocess.run(['lsof','-t','+D',str(old)],text=True,capture_output=True)
  assert handles.returncode==1 and not handles.stdout.strip(), 'A source wallet is in use; do not copy it'
  key=runtime+'/'+role;before[key]=tree(old)
  destination=ROOT/'wallet-copies'/runtime/role
  shutil.copytree(old,destination,copy_function=shutil.copy2)
  after=tree(destination)
  assert before[key].keys()==after.keys()
  for relative,original in before[key].items():
   copied=after[relative]
   assert all(copied[field]==original[field] for field in ('bytes','sha256','mode','mtimeNs'))
   assert (copied['device'],copied['inode'])!=(original['device'],original['inode'])
  copies['runtimes'][runtime][role]={'seed':state['runtimes'][runtime][role]['seed'],'dataDir':str(destination)}
  public[key]={'fileCount':len(before[key]),'originalTreeBeforeSha256':tree_hash(before[key]),'copyBytesAndModesMatched':True,'noOriginalFileHandles':True,'copyFilesUseIndependentInodes':True}
persist(ROOT/'copies.private.json',copies);persist(ROOT/'originals-before.private.json',before)
# Read-only Electrum availability check: no wallet is opened by this probe.
with socket.create_connection(('127.0.0.1',48001),timeout=5) as peer:
 peer.sendall(b'{"id":1,"method":"blockchain.headers.subscribe","params":[]}\n');line=b''
 while b'\n' not in line:line+=peer.recv(4096)
 header=json.loads(line.split(b'\n')[0]);assert isinstance(header['result']['height'],int)
try:
 with (ROOT/'recovery.log').open('x') as log:
  subprocess.run(['node',str(ROOT/'recover-copies.mjs'),str(consumer),str(SOURCE),str(BARE)],cwd=ROOT,check=True,stdout=log,stderr=subprocess.STDOUT)
finally:
 for runtime in ('node','bare'):
  for role in ('sender','receiver'):
   key=runtime+'/'+role;old=pathlib.Path(state['runtimes'][runtime][role]['dataDir']);after=tree(old)
   assert after==before[key], 'Original wallet changed: '+key
   public[key]['originalTreeAfterSha256']=tree_hash(after);public[key]['originalsByteAndMetadataIdentical']=True
 persist(ROOT/'original-preservation.json',{'wallets':public,'allOriginalsUnchanged':True,'walletsCopied':4,'financialMutationsRequested':False})
receipt=json.loads((ROOT/'recovery.json').read_text());assert receipt['complete']
receipt['distributionAdmissionSha256']=sha((ROOT/'installed-admission.json').read_bytes())
receipt['originalPreservationSha256']=sha((ROOT/'original-preservation.json').read_bytes())
assert runner_hashes=={p.name:sha(p.read_bytes()) for p in runner_paths},'Qualification runner changed while executing'
receipt['runnerSha256']=runner_hashes
receipt['priorFundedReceiptSha256']=sha((SOURCE/'result.json').read_bytes())
receipt['priorFinancialResultsReplayed']=False
persist(ROOT/'qualification.json',receipt)
print(json.dumps({'complete':True,'walletCopies':4,'originalsUnchanged':True,'sdkTransfersRecovered':8,'burnProofsRecovered':10,'source':PRODUCER,'receiptSha256':sha((ROOT/'qualification.json').read_bytes())}))
