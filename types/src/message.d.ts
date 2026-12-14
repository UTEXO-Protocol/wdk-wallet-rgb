export function bip322Network(network: any): import("@scure/btc-signer/utils.js").BTC_NETWORK;
export function bip322MessageBytes(message: any): Uint8Array<ArrayBufferLike> & Uint8Array<ArrayBuffer>;
export function signTaprootBip322(messageBytes: any, script: any, secret: any): string;
export function verifyMessageBip322(message: any, address: any, signature: any, network: any): boolean;
export const BIP322_CAPABILITIES: Readonly<{
    signing: true;
    verification: true;
    protocol: "bip322-simple";
    specVersion: "2.0.0";
    addressTypes: readonly string[];
    verificationAddressTypes: readonly string[];
}>;
