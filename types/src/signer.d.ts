export function publicPaymentScript(script: any): boolean;
/**
 * Derive an in-process, revocable BIP86 signer for the on-chain wallet.
 *
 * Accept only normalized 64-byte BIP39 seed material. The caller owns that
 * input buffer and its lifetime. Native receives only identity (public xpubs
 * and fingerprint); it never receives an xpriv, seed or mnemonic. No general
 * PSBT signing surface should be exposed to a dApp. Only a trusted wallet
 * integration may hold this signer and must authorize the reviewed plan.
 *
 * @param {Uint8Array} seedBytes
 * @param {{network: string}} options
 */
export function deriveOnchainSigner(seedBytes: Uint8Array, { network }?: {
    network: string;
}): Readonly<{
    identity: Readonly<{
        network: string;
        accountXpubVanilla: any;
        accountXpubColored: any;
        masterFingerprint: string;
    }>;
    getMessageSigningAddress(): any;
    signMessageBip322(message: any, address: any): string;
    /** @param {string} psbt @param {OnchainSigningExpectation} expectation */
    inspect(psbt: string, expectation: OnchainSigningExpectation): Readonly<{
        kind: "btc-send" | "btc-drain" | "rgb-output" | "rgb-send" | "rgb-burn";
        psbtSha256: string;
        txid: string;
        feeSats: string;
        vsize: number;
        inputs: readonly Readonly<{
            outpoint: string;
            amountSats: string;
            role: string;
        }>[];
        outputs: readonly Readonly<{
            index: number;
            scriptHex: string;
            amountSats: string;
            role: string;
        }>[];
    }>;
    /**
     * Requires the exact in-process plan produced by inspect, after the caller
     * has authorized it. Only final Taproot witnesses are added to original maps.
     * Never sends a transaction or serializes private material.
     *
     * @param {string} psbt
     * @param {OnchainSigningExpectation} expectation
     * @param {{psbtSha256: string}} reviewedPlan
     */
    sign(psbt: string, expectation: OnchainSigningExpectation, reviewedPlan: {
        psbtSha256: string;
    }): string;
    destroy(): void;
}>;
/**
 * Thrown when the signer refuses a psbt or a message. A WDK `AssertionError`, with the refusal's `code`.
 */
export class OnchainSigningError extends AssertionError {
    constructor(code: any, message: any);
    code: any;
}
export type ApprovedOutput = {
    index?: number;
    scriptHex: string;
    amountSats: string;
};
export type OnchainSigningExpectation = {
    kind: "btc-send" | "btc-drain" | "rgb-output" | "rgb-send" | "rgb-burn";
    maxFeeSats: string;
    approvedOutputs: readonly ApprovedOutput[];
    expectedColorableOutputs?: {
        count: number;
        amountSats: string;
    };
};
import { AssertionError } from '@tetherto/wdk-wallet';
