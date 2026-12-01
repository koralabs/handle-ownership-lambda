import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bech32 } from 'bech32';

process.env.NETWORK = 'preprod';
process.env.KOIOS_API_BEARER_TOKEN = 'test-token';
const { getAssetUtxo, getAddressInfo } = await import('../src/utils/koios.ts');
const address = bech32.encode('addr_test', bech32.toWords(Uint8Array.from([0x60, ...new Array(28).fill(1)])), 200);
const policy = 'ab'.repeat(28);
const name = '1234';
const asset = { policy_id: policy, asset_name: name, quantity: '1' };
const utxo = { address, is_spent: false, asset_list: [asset], inline_datum: { bytes: 'd87980' } };

test('current unique asset output supplies its datum; absent, ambiguous and wrong-policy outputs fail', async () => {
  const original = globalThis.fetch;
  let response = [utxo];
  let requestedName = name;
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, 'https://preprod.koios.rest/api/v1/asset_utxos');
      assert.deepEqual(JSON.parse(init.body), { _asset_list: [[policy, requestedName]], _extended: true });
      assert.equal(init.headers.Authorization, 'Bearer test-token');
      return Response.json(response);
    };
    const result = await getAssetUtxo(policy + name);
    assert.equal(result.ok, true);
    assert.deepEqual(result.data, { inline_datum: 'd87980' });
    for (const invalid of [[], [utxo, utxo], [{ ...utxo, is_spent: true }], [{ ...utxo, is_spent: null }], [{ ...utxo, is_spent: undefined }], [{ ...utxo, asset_list: [{ ...asset, policy_id: 'cd'.repeat(28) }] }]]) {
      response = invalid;
      assert.equal((await getAssetUtxo(policy + name)).ok, false);
    }
    requestedName = '';
    response = [{ ...utxo, asset_list: [{ ...asset, asset_name: null }] }];
    assert.equal((await getAssetUtxo(policy)).ok, true);
    response = [{ ...utxo, asset_list: [{ ...asset, asset_name: undefined }] }];
    assert.equal((await getAssetUtxo(policy)).ok, false);
    requestedName = name;
    response = [{ ...utxo, address: bech32.encode('addr', bech32.toWords(Uint8Array.from([0x61, ...new Array(28).fill(1)])), 200) }];
    assert.equal((await getAssetUtxo(policy + name)).ok, false);
  } finally { globalThis.fetch = original; }
});

test('Koios rate limits hold retries and other ownership reads until Retry-After expires', async () => {
  const original = globalThis.fetch;
  const dispatchTimes = [];
  let firstDispatch;
  const dispatched = new Promise((resolve) => { firstDispatch = resolve; });
  try {
    globalThis.fetch = async (url) => {
      dispatchTimes.push(Date.now());
      if (dispatchTimes.length === 1) {
        firstDispatch();
        return new Response('{}', { status: 429, headers: { 'Retry-After': '1' } });
      }
      return Response.json(url.includes('/asset_utxos') ? [utxo] : [{ address, balance: '0', utxo_set: [] }]);
    };
    const assetRead = getAssetUtxo(policy + name);
    await dispatched;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const addressRead = getAddressInfo(address);
    const [assetResult, addressResult] = await Promise.all([assetRead, addressRead]);
    assert.equal(assetResult.ok, true);
    assert.equal(addressResult.ok, true);
    assert.deepEqual(addressResult.data.amount, [{ unit: 'lovelace', quantity: '0' }]);
    assert.equal(dispatchTimes.length, 3);
    assert.ok(dispatchTimes.slice(1).every((time) => time - dispatchTimes[0] >= 1000), `Koios was called before the one-second hold expired: ${dispatchTimes}`);
  } finally { globalThis.fetch = original; }
});

test('address balance reflects current assets and rejects missing or failed reads', async () => {
  const original = globalThis.fetch;
  let response = [{ address, balance: '4200000', utxo_set: [{ asset_list: [asset, { ...asset, asset_name: null }] }, { asset_list: [{ ...asset, quantity: '2' }] }, { asset_list: null }] }];
  try {
    globalThis.fetch = async () => Response.json(response);
    const result = await getAddressInfo(address);
    assert.equal(result.ok, true);
    assert.deepEqual(result.data.amount, [{ unit: 'lovelace', quantity: '4200000' }, { unit: policy + name, quantity: '3' }, { unit: policy, quantity: '1' }]);
    response = [];
    assert.equal((await getAddressInfo(address)).ok, false);
    response = [{ address, balance: '1', utxo_set: [{ asset_list: null }] }];
    assert.deepEqual((await getAddressInfo(address)).data.amount, [{ unit: 'lovelace', quantity: '1' }]);
    response = [{ address, balance: '1', utxo_set: [{}] }];
    assert.equal((await getAddressInfo(address)).ok, false);
    response = [{ address, balance: null, utxo_set: [] }];
    assert.equal((await getAddressInfo(address)).ok, false);
    globalThis.fetch = async () => new Response('failure', { status: 400 });
    assert.equal((await getAddressInfo(address)).ok, false);
    assert.equal((await getAddressInfo('not-an-address')).ok, false);
  } finally { globalThis.fetch = original; }
});
