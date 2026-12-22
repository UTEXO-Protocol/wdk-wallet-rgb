/**
 * Returns the output script paying to a bitcoin address.
 *
 * @param {string} address - The address.
 * @param {string} network - The bitcoin network ('mainnet', 'testnet', 'testnet4', 'signet' or 'regtest').
 * @returns {string} The output script (hex).
 * @throws {ValueError} If the address is not valid for the network.
 */
export function addressScript(address: string, network: string): string;
/**
 * Lists the outputs of an unsigned PSBT with their owner, as declared by the PSBT itself. The signer verifies every
 * claim before signing; this is only used to build the expectation it checks against.
 *
 * @param {string} psbt - The PSBT (base64).
 * @param {string} network - The bitcoin network.
 * @returns {Array<{ index: number, scriptHex: string, amountSats: string, owner: 'vanilla' | 'colored' | 'commitment' | 'foreign' }>} The outputs.
 */
export function psbtOutputs(psbt: string, network: string): Array<{
    index: number;
    scriptHex: string;
    amountSats: string;
    owner: "vanilla" | "colored" | "commitment" | "foreign";
}>;
/**
 * Lists the inputs of an unsigned PSBT with their keychain, as declared by the PSBT itself.
 *
 * @param {string} psbt - The PSBT (base64).
 * @param {string} network - The bitcoin network.
 * @returns {Array<{ index: number, owner: 'vanilla' | 'colored' | 'foreign' }>} The inputs.
 */
export function psbtInputs(psbt: string, network: string): Array<{
    index: number;
    owner: "vanilla" | "colored" | "foreign";
}>;
/**
 * Returns the fee of an unsigned PSBT whose inputs carry their previous outputs.
 *
 * @param {string} psbt - The PSBT (base64).
 * @returns {bigint} The fee (in satoshis).
 */
export function psbtFee(psbt: string): bigint;
/**
 * Returns the txid of a PSBT (BIP-174 version 0, base64). With segwit inputs, such as the wallet's own, signing does
 * not change it. Use it to keep the txid of a `sendBtcBegin`, `createUtxosBegin` or `drainToBegin` result, or of a
 * PSBT of `signTransaction`, for `abortPendingVanillaTx`.
 *
 * @param {string} psbt - The PSBT (base64).
 * @returns {string} The transaction's id (hex).
 * @throws {ValueError} If `psbt` is not such a PSBT.
 */
export function getPsbtTxid(psbt: string): string;
/**
 * Returns the output script a witness invoice must be paid to, read from its recipient id
 * (`<network>:wvout:<baid64>[+<internal key>]`). The baid64 payload is one address-type byte and the address' hash or
 * taproot output key, followed by a checksum keyed by the "wvout" tag.
 *
 * @param {string} recipientId - The invoice's recipient id.
 * @returns {string} The output script (hex).
 * @throws {ValueError} If the recipient id is not a valid witness recipient id.
 */
export function witnessScript(recipientId: string): string;
