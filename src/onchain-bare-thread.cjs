// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
const { parentPort } = require('bare-worker')
const binding = require('#onchain-bare-binding')
const { verifyNativePayload } = require('./onchain-native-payload.js')
verifyNativePayload(binding.identity.metadata, 'bare', Bare.Addon.host, binding.identity.canonical)
const native = binding.loadAddon()

const handle = native.create()

parentPort.on('message', request => {
  if (request === null) {
    try {
      native.destroy(handle)
    } finally {
      parentPort.close()
    }
    return
  }
  parentPort.postMessage(native.request(handle, request))
})
