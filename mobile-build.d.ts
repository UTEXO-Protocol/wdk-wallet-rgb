export type MobileTarget =
  | 'android-arm' | 'android-arm64' | 'android-ia32' | 'android-x64'
  | 'ios-arm64' | 'ios-arm64-simulator' | 'ios-x64-simulator'

export interface StagedMobilePayloads {
  readonly canonicalDirectory: string
  readonly packageName: '@utexo/wdk-wallet-rgb'
  readonly version: string
  readonly targets: Readonly<Partial<Record<MobileTarget, {
    readonly path: string
    readonly sha256: string
    readonly byteLength: number
    readonly linkedName: string
  }>>>
}

/**
 * Verify and copy installed mobile payloads to a new canonical addon directory.
 * Build-time Node API; never loads an addon or modifies the installed packages.
 * The parent directory must exist. An existing output is never overwritten.
 */
export function stageMobilePayloads(options: {
  outputDirectory: string
  targets?: readonly MobileTarget[]
}): Promise<StagedMobilePayloads>
