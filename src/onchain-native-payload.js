// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import sdk from '../package.json' with { type: 'json' }
import { WalletRuntimeError } from './onchain-runtime-error.js'

export function nativePayloadName (runtime, target) {
  return sdk.name + '-' + runtime + '-' + target
}

export function verifyNativePayload (metadata, runtime, target, canonical) {
  const name = nativePayloadName(runtime, target)
  const identity = metadata?.utexoNativePayload
  if (metadata?.name !== name || metadata.version !== sdk.version || sdk.dependencies[name] !== sdk.version ||
      identity?.schemaVersion !== 1 || identity.owner !== sdk.name || identity.runtime !== runtime || identity.target !== target ||
      (runtime === 'bare' && (canonical?.name !== sdk.name || canonical.version !== sdk.version))) {
    throw new WalletRuntimeError('NATIVE_IDENTITY_MISMATCH', 'Native payload package does not match this SDK release')
  }
  return Object.freeze({ name, version: sdk.version, owner: sdk.name, runtime, target })
}
