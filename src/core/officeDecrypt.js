import { read as CFB_read, find as CFB_find } from 'cfb'

const PACKAGE_CHUNK_SIZE = 4096
const BLOCK_SIZE = 16

// ── Agile Encryption constants ──────────────────────
const AGILE_PREFIX = new Uint8Array([0x04, 0x00, 0x04, 0x00, 0x40, 0x00, 0x00, 0x00])
const BLOCK_KEYS = {
  dataIntegrity: {
    hmacKey: new Uint8Array([0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6]),
    hmacValue: new Uint8Array([0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33]),
  },
  key: new Uint8Array([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]),
  verifierHash: {
    input: new Uint8Array([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]),
    value: new Uint8Array([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]),
  },
}

const HASH_ALGOS = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA384: 'SHA-384', SHA512: 'SHA-512' }

// ── Helpers ─────────────────────────────────────────

function concat(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0)
  const result = new Uint8Array(total)
  let off = 0
  for (const a of arrays) { result.set(a, off); off += a.length }
  return result
}

function toUint8Array(data) {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (Array.isArray(data)) return new Uint8Array(data)
  throw new Error('Unsupported data type')
}

function createArrayBufferFromUint8Array(data) {
  if (data.buffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) return data.buffer
  return data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : new Uint8Array(data).buffer
}

function createUInt32LE(value) {
  const buf = new ArrayBuffer(4)
  new DataView(buf).setUint32(0, value, true)
  return new Uint8Array(buf)
}

function hexToUint8Array(hex) {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < hex.length; i += 2) bytes[i / 2] = parseInt(hex.substr(i, 2), 16)
  return bytes
}

function utf16leToUint8Array(str) {
  const len = str.length
  const bytes = new Uint8Array(len * 2)
  for (let i = 0; i < len; i++) {
    const code = str.charCodeAt(i)
    bytes[i * 2] = code & 0xFF
    bytes[i * 2 + 1] = (code >> 8) & 0xFF
  }
  return bytes
}

function xorBytes(a, b) {
  const result = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) result[i] = a[i] ^ b[i]
  return result
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) return false }
  return true
}

// ── Web Crypto wrappers ─────────────────────────────

async function subtleHash(algo, data) {
  return new Uint8Array(await crypto.subtle.digest(algo, data))
}

async function hmac(algo, key, data) {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: algo }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, data))
}

async function aesCbcDecrypt(key, iv, data) {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'AES-CBC' }, false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cryptoKey, data))
}

// Simulate AES-ECB by decrypting each 16-byte block with AES-CBC + zero IV
async function aesEcbDecrypt(key, data) {
  if (!key || key.length === 0) throw new Error('Empty key')
  const ab = createArrayBufferFromUint8Array(data)
  const decrypted = new Uint8Array(ab.byteLength)
  const zeroIV = new Uint8Array(BLOCK_SIZE)
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'AES-CBC' }, false, ['decrypt'])
  for (let i = 0; i < ab.byteLength; i += BLOCK_SIZE) {
    const block = new Uint8Array(ab, i, Math.min(BLOCK_SIZE, ab.byteLength - i))
    // Pad short blocks (last block in ECB-encrypted data might not be padded)
    const padded = new Uint8Array(BLOCK_SIZE)
    padded.set(block)
    const decryptedBlock = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: zeroIV }, cryptoKey, padded))
    decrypted.set(decryptedBlock, i)
  }
  return decrypted
}

// ── Version detection ───────────────────────────────

function getEncryptionVersion(encInfoContent) {
  const content = toUint8Array(encInfoContent)
  const view = new DataView(content.buffer, content.byteOffset, content.byteLength)
  return { Major: view.getUint16(0, true), Minor: view.getUint16(2, true) }
}

// ── Standard Encryption (Minor = 2) ─────────────────

const ITER_COUNT = 50000

function parseStandardEncryptionInfo(content) {
  // Version is already read. Now read the binary header.
  // Reset internal position: cfb content is a buf_array with .l property
  if (typeof content.l !== 'undefined') content.l = 4 // skip version bytes
  else content = content.slice(4)

  return parseStandardInfoFromPosition(content)
}

function parseStandardInfoFromPosition(blob) {
  const flags = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, 0)
  if ((flags & 0x3F) !== 0x24) throw new Error('EncryptionInfo mismatch')

  const headerSize = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, 4)
  const hdrStart = typeof blob.l !== 'undefined' ? blob.l : 8

  // Parse EncryptionHeader
  const hdrFlags = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, hdrStart)
  // Skip SizeExtra
  if (typeof blob.read_shift === 'function') blob.l += 4
  const algID = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, hdrStart + 8)
  const algIDHash = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, hdrStart + 12)
  const keySize = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, hdrStart + 16)
  const providerType = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, hdrStart + 20)
  // Skip Reserved1 + Reserved2
  if (typeof blob.read_shift === 'function') blob.l += 8

  // Read CSPName (utf16le, remaining bytes in header)
  const hdrDataStart = typeof blob.l !== 'undefined' ? blob.l - (hdrStart + 32) : 32
  // ... skip CSPName for now, we don't need it for decryption

  const hdrEnd = hdrStart + headerSize
  if (typeof blob.read_shift === 'function') blob.l = hdrEnd

  // Parse EncryptionVerifier
  const saltSize = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, hdrEnd)
  const saltStart = hdrEnd + 4
  const salt = getSlice(blob, saltStart, saltStart + 16)
  const verifierStart = saltStart + 16
  const encryptedVerifier = getSlice(blob, verifierStart, verifierStart + 16)
  const hashSizeStart = verifierStart + 16
  const verifierHashSize = typeof blob.read_shift === 'function' ? blob.read_shift(4) : readUInt32LE(blob, hashSizeStart)
  const hashStart = hashSizeStart + 4
  const encryptedVerifierHash = getSlice(blob, hashStart, hashStart + verifierHashSize)

  return {
    type: 'standard',
    AlgID: algID,
    AlgIDHash: algIDHash,
    KeySize: keySize,
    ProviderType: providerType,
    Salt: salt,
    EncryptedVerifier: encryptedVerifier,
    EncryptedVerifierHash: encryptedVerifierHash,
  }
}

function readUInt32LE(data, offset) {
  const u8 = toUint8Array(data)
  return u8[offset] | (u8[offset + 1] << 8) | (u8[offset + 2] << 16) | (u8[offset + 3] << 24)
}

function getSlice(blob, start, end) {
  if (typeof blob.slice === 'function') {
    const s = blob.slice(start, end)
    return toUint8Array(s)
  }
  return toUint8Array(blob).slice(start, end)
}

function deriveStandardKey(password, salt, keySize) {
  const cbRequiredKeyLength = keySize / 8
  const passwordBuf = utf16leToUint8Array(password)

  // H0 = SHA1(salt + password)
  let hash = subtleHash('SHA-1', concat(salt, passwordBuf))

  // Hi = SHA1(iterator + Hi-1) for ITER_COUNT iterations
  // But subtleHash returns a Promise, so we need to handle this differently
  return hash.then(async (saltedHash) => {
    for (let i = 0; i < ITER_COUNT; i++) {
      const ibytes = createUInt32LE(i)
      saltedHash = await subtleHash('SHA-1', concat(ibytes, saltedHash))
    }

    // Hfinal = SHA1(Hn + 0x00000000)
    const block = new Uint8Array(4)
    const hfinal = await subtleHash('SHA-1', concat(saltedHash, block))

    // HMAC-like key derivation
    const buf1 = new Uint8Array(64)
    buf1.fill(0x36)
    buf1.set(hfinal.slice(0, Math.min(hfinal.length, 64)))
    const x1 = await subtleHash('SHA-1', buf1)

    const buf2 = new Uint8Array(64)
    buf2.fill(0x5C)
    buf2.set(hfinal.slice(0, Math.min(hfinal.length, 64)))
    const x2 = await subtleHash('SHA-1', buf2)

    const x3 = concat(x1, x2)
    return x3.slice(0, cbRequiredKeyLength)
  })
}

async function verifyStandardKey(key, encryptedVerifier, encryptedVerifierHash) {
  const verifier = await aesEcbDecrypt(key, encryptedVerifier)
  const expectedHash = await subtleHash('SHA-1', verifier)

  const decryptedHash = await aesEcbDecrypt(key, encryptedVerifierHash)
  const verifierHash = decryptedHash.slice(0, expectedHash.length)

  return arraysEqual(expectedHash, verifierHash)
}

async function decryptStandardPackage(key, encryptedPackage) {
  const input = toUint8Array(encryptedPackage)
  const length = new DataView(input.buffer, input.byteOffset, 4).getUint32(0, true)

  const outputChunks = []
  for (let i = 0; i < input.length - 8; i += PACKAGE_CHUNK_SIZE) {
    const chunkStart = 8 + i
    const chunkEnd = Math.min(chunkStart + PACKAGE_CHUNK_SIZE, input.length)
    let chunk = input.slice(chunkStart, chunkEnd)

    // Pad to block size multiple
    const remainder = chunk.length % BLOCK_SIZE
    if (remainder) {
      const padded = new Uint8Array(chunk.length + BLOCK_SIZE - remainder)
      padded.set(chunk)
      chunk = padded
    }

    const decrypted = await aesEcbDecrypt(key, chunk)
    outputChunks.push(decrypted)
  }

  const output = concat(...outputChunks)
  return output.slice(0, length)
}

// ── Agile Encryption (Minor = 4) ────────────────────

function base64ToUint8Array(b64) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function parseAgileEncryptionInfo(buffer) {
  const buf = toUint8Array(buffer)
  const prefixLen = AGILE_PREFIX.length
  const xmlStr = new TextDecoder().decode(buf.slice(prefixLen))
  const doc = new DOMParser().parseFromString(xmlStr, 'text/xml')
  const info = {}

  for (const el of doc.getElementsByTagName('*')) {
    const attrs = {}
    for (const a of el.attributes) { attrs[a.localName] = a.value }

    switch (el.localName) {
      case 'keyData':
        info.keyData = {
          saltValue: base64ToUint8Array(attrs.saltValue),
          saltSize: parseInt(attrs.saltSize),
          blockSize: parseInt(attrs.blockSize),
          keyBits: parseInt(attrs.keyBits),
          hashSize: parseInt(attrs.hashSize),
          cipherAlgorithm: attrs.cipherAlgorithm,
          cipherChaining: attrs.cipherChaining,
          hashAlgorithm: attrs.hashAlgorithm,
        }
        break
      case 'dataIntegrity':
        info.dataIntegrity = {
          encryptedHmacKey: base64ToUint8Array(attrs.encryptedHmacKey),
          encryptedHmacValue: base64ToUint8Array(attrs.encryptedHmacValue),
        }
        break
      case 'encryptedKey':
        info.encryptedKey = {
          spinCount: parseInt(attrs.spinCount),
          saltValue: base64ToUint8Array(attrs.saltValue),
          saltSize: parseInt(attrs.saltSize) || 16,
          blockSize: parseInt(attrs.blockSize),
          keyBits: parseInt(attrs.keyBits),
          hashSize: parseInt(attrs.hashSize),
          cipherAlgorithm: attrs.cipherAlgorithm,
          cipherChaining: attrs.cipherChaining,
          hashAlgorithm: attrs.hashAlgorithm,
          encryptedVerifierHashInput: base64ToUint8Array(attrs.encryptedVerifierHashInput),
          encryptedVerifierHashValue: base64ToUint8Array(attrs.encryptedVerifierHashValue),
          encryptedKeyValue: base64ToUint8Array(attrs.encryptedKeyValue),
        }
        break
    }
  }

  if (!info.keyData || !info.encryptedKey) {
    throw new Error('Unsupported encryption format')
  }
  return info
}

async function deriveAgileKey(password, salt, spinCount, keyBits, hashAlgo) {
  const enc = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: spinCount, hash: hashAlgo },
    keyMaterial, keyBits
  )
  return new Uint8Array(derived)
}

async function createAgileIV(hashAlgo, salt, blockSize, blockKey) {
  if (typeof blockKey === 'number') blockKey = createUInt32LE(blockKey)
  let iv = await subtleHash(hashAlgo, concat(salt, blockKey))
  if (iv.length > blockSize) iv = iv.slice(0, blockSize)
  return iv
}

async function decryptAgile(encInfo, encryptedPackageContent, password) {
  const hashAlgo = HASH_ALGOS[encInfo.encryptedKey.hashAlgorithm] || 'SHA-512'
  const ivHashAlgo = HASH_ALGOS[encInfo.keyData.hashAlgorithm] || 'SHA-512'
  const ek = encInfo.encryptedKey
  const ivBlockSize = ek.blockSize || 16

  const key = await deriveAgileKey(password, ek.saltValue, ek.spinCount, ek.keyBits, hashAlgo)

  // Verify password
  const verifierHashIv = await createAgileIV(ivHashAlgo, ek.saltValue, ivBlockSize, BLOCK_KEYS.verifierHash.input)
  const verifierHashInput = await aesCbcDecrypt(key, verifierHashIv, ek.encryptedVerifierHashInput)
  const verifierHash = await subtleHash(ivHashAlgo, verifierHashInput)

  const verifierHashValueIv = await createAgileIV(ivHashAlgo, ek.saltValue, ivBlockSize, BLOCK_KEYS.verifierHash.value)
  const expectedHash = await aesCbcDecrypt(key, verifierHashValueIv, ek.encryptedVerifierHashValue)

  if (!arraysEqual(verifierHash, expectedHash)) {
    throw new Error('The password is incorrect')
  }

  // Decrypt package key
  const keyIv = await createAgileIV(ivHashAlgo, ek.saltValue, ivBlockSize, BLOCK_KEYS.key)
  const packageKey = await aesCbcDecrypt(key, keyIv, ek.encryptedKeyValue)

  // Decrypt package
  const pkgHashAlgo = HASH_ALGOS[encInfo.keyData.hashAlgorithm] || 'SHA-512'
  const pkgSalt = encInfo.keyData.saltValue
  const pkgBlockSize = encInfo.keyData.blockSize || 16

  const encPackage = toUint8Array(encryptedPackageContent.slice ? encryptedPackageContent.slice(8) : encryptedPackageContent.subarray(8))

  const decryptedChunks = []
  for (let i = 0; i < encPackage.length; i += PACKAGE_CHUNK_SIZE) {
    const chunk = encPackage.slice(i, i + PACKAGE_CHUNK_SIZE)
    const iv = await createAgileIV(pkgHashAlgo, pkgSalt, pkgBlockSize, createUInt32LE(Math.floor(i / PACKAGE_CHUNK_SIZE)))
    decryptedChunks.push(await aesCbcDecrypt(packageKey, iv, chunk))
  }
  const decryptedPackage = concat(...decryptedChunks)

  // Strip PKCS7 padding
  const padLen = decryptedPackage[decryptedPackage.length - 1]
  const output = decryptedPackage.slice(0, decryptedPackage.length - padLen)

  // Verify HMAC data integrity
  if (encInfo.dataIntegrity) {
    const hmacAlgo = HASH_ALGOS[encInfo.keyData.hashAlgorithm] || 'SHA-512'
    const hmacKeyIv = await createAgileIV(pkgHashAlgo, pkgSalt, pkgBlockSize, BLOCK_KEYS.dataIntegrity.hmacKey)
    const hmacValueIv = await createAgileIV(pkgHashAlgo, pkgSalt, pkgBlockSize, BLOCK_KEYS.dataIntegrity.hmacValue)

    const decryptedHmacKey = await aesCbcDecrypt(packageKey, hmacKeyIv, encInfo.dataIntegrity.encryptedHmacKey)
    const decryptedHmacValue = await aesCbcDecrypt(packageKey, hmacValueIv, encInfo.dataIntegrity.encryptedHmacValue)

    const computedHmac = await hmac(hmacAlgo, decryptedHmacKey, output)
    if (!arraysEqual(computedHmac, decryptedHmacValue)) {
      throw new Error('Data integrity check failed')
    }
  }

  return output.buffer
}

// ── Public API ──────────────────────────────────────

export function isEncrypted(input) {
  try {
    const data = toUint8Array(input)
    const cfb = CFB_read(data, { type: 'array' })
    return !!(CFB_find(cfb, '/EncryptionInfo') && CFB_find(cfb, '/EncryptedPackage'))
  } catch {
    return false
  }
}

export async function decryptOfficeFile(input, password) {
  const data = toUint8Array(input)
  const cfb = CFB_read(data, { type: 'array' })

  const encryptionInfoEntry = CFB_find(cfb, '/EncryptionInfo')
  const encryptedPackageEntry = CFB_find(cfb, '/EncryptedPackage')

  if (!encryptionInfoEntry || !encryptedPackageEntry) return null

  const version = getEncryptionVersion(encryptionInfoEntry.content)

  if (version.Minor === 0x02 || version.Minor === 0x03) {
    // Standard Encryption (or Extensible, treated as Standard)
    const info = parseStandardEncryptionInfo(encryptionInfoEntry.content)
    const key = await deriveStandardKey(password, info.Salt, info.KeySize)
    const valid = await verifyStandardKey(key, info.EncryptedVerifier, info.EncryptedVerifierHash)
    if (!valid) throw new Error('The password is incorrect')
    const decrypted = await decryptStandardPackage(key, encryptedPackageEntry.content)
    return decrypted.buffer
  }

  if (version.Minor === 0x04) {
    // Agile Encryption
    const encInfo = parseAgileEncryptionInfo(encryptionInfoEntry.content)
    return decryptAgile(encInfo, encryptedPackageEntry.content, password)
  }

  throw new Error(`Unsupported encryption version: ${version.Major}.${version.Minor}`)
}
