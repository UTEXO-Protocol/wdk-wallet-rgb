#!/usr/bin/env python3
"""Read the retained local chain; never mine or submit a transaction."""
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.request import Request, urlopen

prior = json.loads((Path(sys.argv[1]) / 'result.json').read_text())
output = Path(sys.argv[2])
url = os.environ.get('WDK_TEST_BITCOIN_RPC', 'http://127.0.0.1:48443')
assert url == 'http://127.0.0.1:48443', 'Only the retained isolated fixture is authorized'
authorization = base64.b64encode(os.environ['WDK_TEST_BITCOIN_AUTH'].encode()).decode()

def rpc(method, params=None):
    assert method in ('getblockchaininfo', 'getrawtransaction', 'getrawmempool')
    request = Request(url, json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or []}).encode(),
                      {'Content-Type': 'application/json', 'Authorization': 'Basic ' + authorization})
    with urlopen(request, timeout=15) as response:
        value = json.load(response)
    assert value.get('error') is None, value.get('error')
    return value['result']

info = rpc('getblockchaininfo')
assert info['chain'] == 'regtest'
rows = []
for runtime, data in prior['runtimes'].items():
    for kind, transactions in [('send', [data['btcSend'], data['bfaSend'], *data['ordinary']]), ('burn', data['burns'])]:
        for transaction in transactions:
            tx = rpc('getrawtransaction', [transaction['txid'], True])
            assert tx['txid'] == transaction['txid'] and tx['confirmations'] >= 6
            rows.append({'runtime': runtime, 'kind': kind, 'operationId': transaction['operationId'],
                         'txid': tx['txid'], 'confirmations': tx['confirmations'], 'blockHash': tx['blockhash']})
assert len(rows) == 18 and len({row['txid'] for row in rows}) == 18
receipt = {'network': info['chain'], 'height': info['blocks'], 'tip': info['bestblockhash'],
           'mempool': sorted(rpc('getrawmempool')), 'transactions': rows, 'all18OriginalTransactionsConfirmed': True,
           'financialMutationsRequested': False}
with output.open('x') as file:
    json.dump(receipt, file, indent=2)
    file.write('\n')
print(json.dumps({'transactions': len(rows), 'height': info['blocks'], 'receiptSha256': hashlib.sha256(output.read_bytes()).hexdigest()}))
