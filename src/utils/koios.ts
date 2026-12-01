import { bech32 } from 'bech32';
import { buildKoiosHeaders, fetchProviderJson } from '@koralabs/kora-labs-common/chain';
import { Err, Ok, Result } from 'ts-res';

import { KOIOS_API_BEARER_TOKEN, NETWORK } from '../configs/index.js';
import { convertError } from '../errors/index.js';

export interface AddressInfo {
  address: string;
  amount: { unit: string; quantity: string }[];
  stake_address?: string | null;
  script: boolean;
}

interface KoiosAsset {
  policy_id: string;
  asset_name: string | null;
  quantity: string;
}

interface KoiosUtxo {
  address: string;
  is_spent: boolean;
  tx_hash: string;
  tx_index: number;
  value: string;
  datum_hash: string | null;
  inline_datum: { bytes: string } | null;
  asset_list: KoiosAsset[];
}

function network(): string {
  const value = NETWORK.toLowerCase();
  if (!['mainnet', 'preprod', 'preview'].includes(value)) throw new Error('Invalid NETWORK');
  return value;
}

function validateAddress(address: string): void {
  const decoded = bech32.decode(address, 200);
  const bytes = bech32.fromWords(decoded.words);
  const expected = network() === 'mainnet' ? 1 : 0;
  if (decoded.prefix !== (expected ? 'addr' : 'addr_test') || !bytes.length || (bytes[0] & 15) !== expected) {
    throw new Error('Address network mismatch');
  }
}

export const getAssetUtxo = async (assetId: string): Promise<Result<{ inline_datum: string | null }, string>> => {
  try {
    if (!/^[0-9a-f]{56}([0-9a-f]{2}){0,32}$/.test(assetId)) throw new Error('Invalid asset ID');
    const policy = assetId.slice(0, 56);
    const name = assetId.slice(56);
    const host = network() === 'mainnet' ? 'api' : network();
    const utxos = await fetchProviderJson<KoiosUtxo[]>({
      provider: 'Koios',
      url: `https://${host}.koios.rest/api/v1/asset_utxos`,
      method: 'POST',
      headers: buildKoiosHeaders(KOIOS_API_BEARER_TOKEN),
      body: JSON.stringify({ _asset_list: [[policy, name]], _extended: true }),
    });
    if (!Array.isArray(utxos) || utxos.length !== 1) throw new Error('Asset has no unique current UTxO');
    const utxo = utxos[0];
    if (utxo.is_spent !== false || !Array.isArray(utxo.asset_list)) throw new Error('Asset UTxO is spent or malformed');
    validateAddress(utxo.address);
    const matching = utxo.asset_list.filter((asset) => asset.policy_id === policy && (asset.asset_name === null ? '' : asset.asset_name) === name);
    if (matching.length !== 1 || matching[0].quantity !== '1') throw new Error('Asset UTxO does not contain exactly one requested token');
    return Ok({ inline_datum: utxo.inline_datum?.bytes ?? null });
  } catch (err) {
    return Err(convertError(err));
  }
};

export const getAddressInfo = async (address: string): Promise<Result<AddressInfo, string>> => {
  try {
    validateAddress(address);
    const host = network() === 'mainnet' ? 'api' : network();
    const rows = await fetchProviderJson<{ address: string; balance: string; stake_address: string | null; script_address: boolean; utxo_set: { asset_list: KoiosAsset[] | null }[] }[]>({
      provider: 'Koios', url: `https://${host}.koios.rest/api/v1/address_info`, method: 'POST',
      headers: buildKoiosHeaders(KOIOS_API_BEARER_TOKEN), body: JSON.stringify({ _addresses: [address] }),
    });
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0].address !== address || !Array.isArray(rows[0].utxo_set)) throw new Error('Invalid address response');
    if (typeof rows[0].balance !== 'string' || !/^(0|[1-9][0-9]*)$/.test(rows[0].balance)) throw new Error('Invalid address balance');
    const amounts = new Map<string, bigint>();
    for (const utxo of rows[0].utxo_set) {
      if (utxo.asset_list === null) continue;
      if (!Array.isArray(utxo.asset_list)) throw new Error('Invalid address assets');
      for (const asset of utxo.asset_list) {
        const name = asset.asset_name === null ? '' : asset.asset_name;
        if (typeof asset.policy_id !== 'string' || !/^[0-9a-f]{56}$/.test(asset.policy_id) || typeof name !== 'string' || !/^([0-9a-f]{2}){0,32}$/.test(name) || typeof asset.quantity !== 'string' || !/^[1-9][0-9]*$/.test(asset.quantity)) throw new Error('Invalid address asset');
        const unit = asset.policy_id + name;
        amounts.set(unit, (amounts.get(unit) ?? 0n) + BigInt(asset.quantity));
      }
    }
    return Ok({ address, amount: [{ unit: 'lovelace', quantity: rows[0].balance }, ...[...amounts].map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }))], stake_address: rows[0].stake_address, script: rows[0].script_address });
  } catch (err) {
    return Err(convertError(err));
  }
};
