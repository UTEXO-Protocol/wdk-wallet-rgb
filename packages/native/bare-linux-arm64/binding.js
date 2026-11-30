// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import metadata from './package.json' with { type: 'json' }
import canonical from './native/package.json' with { type: 'json' }

export const identity = Object.freeze({ metadata, canonical })
// Resolution is separate from loading so the SDK verifies the native bytes first.
export const resolveAddon = () => import.meta.addon.resolve('./native')
export const loadAddon = () => import.meta.addon('./native')
