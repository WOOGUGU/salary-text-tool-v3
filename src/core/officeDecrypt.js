import { read as CFB_read, find as CFB_find } from 'cfb'
import aesjs from 'aes-js'

const PACKAGE_CHUNK_SIZE = 4096
const BLOCK_SIZE = 16

// ── Agile Encryption constants ──────────────────────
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

function arraysEqual(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) return false }
  return true
}

function createUInt32LE(value) {
  const buf = new ArrayBuffer(4)
  new DataView(buf).setUint32(0, value, true)
  return new Uint8Array(buf)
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

function getDataView(data) {
  const u8 = toUint8Array(data)
  return new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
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

// Pure JS AES-ECB via aes-js (Web Crypto doesn't support ECB)
function aesEcbDecrypt(key, data) {
  if (key.length === 32) return new aesjs.AES(key).decrypt(data)
  // aes-js AES() only supports 128/192/256-bit keys, pass raw array
  const aes = new aesjs.AES(Array.from(key))
  return new Uint8Array(aes.decrypt(Array.from(toUint8Array(data))))
}

// ── Version detection ───────────────────────────────

function getEncryptionVersion(encInfoContent) {
  const dv = getDataView(encInfoContent)
  return { Major: dv.getUint16(0, true), Minor: dv.getUint16(2, true) }
}

// ── Standard Encryption (Minor = 0x02) ──────────────

const ITER_COUNT = 50000

function parseStandardEncryptionInfo(content) {
  const dv = getDataView(content)
  // Bytes 0-3: version (already read, skip)
  // Bytes 4-7: EncryptionInfo flags
  const flags = dv.getUint32(4, true)
  if ((flags & 0x3F) !== 0x24) throw new Error('EncryptionInfo mismatch')

  // Bytes 8-11: EncryptionHeader size
  const headerSize = dv.getUint32(8, true)
  const hdrStart = 12

  // Parse EncryptionHeader
  const hdrEnd = hdrStart + headerSize

  // Byte hdrStart + 4: SizeExtra (skip)
  const algID = dv.getUint32(hdrStart + 8, true)
  const algIDHash = dv.getUint32(hdrStart + 12, true)
  const keySize = dv.getUint32(hdrStart + 16, true)
  const providerType = dv.getUint32(hdrStart + 20, true)
  // Skip Reserved1 + Reserved2 (8 bytes after ProviderType)
  // Skip CSPName (utf16le, occupies remaining bytes of header)
  // All fields above total 32 bytes of fixed header

  // Parse EncryptionVerifier (starts at hdrEnd)
  const saltSize = dv.getUint32(hdrEnd, true)
  const saltStart = hdrEnd + 4
  const salt = new Uint8Array(dv.buffer, dv.byteOffset + saltStart, 16)

  const verifierStart = saltStart + 16
  const encryptedVerifier = new Uint8Array(dv.buffer, dv.byteOffset + verifierStart, 16)

  const hashSizeStart = verifierStart + 16
  const verifierHashSize = dv.getUint32(hashSizeStart, true)
  const hashStart = hashSizeStart + 4
  const encryptedVerifierHash = new Uint8Array(dv.buffer, dv.byteOffset + hashStart, verifierHashSize)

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

async function deriveStandardKey(password, salt, keySize) {
  const cbRequiredKeyLength = keySize / 8
  const passwordBuf = utf16leToUint8Array(password)

  // H0 = SHA1(salt + password)
  let saltedHash = await subtleHash('SHA-1', concat(salt, passwordBuf))

  // Hi = SHA1(iterator + Hi-1) for 50,000 iterations
  for (let i = 0; i < ITER_COUNT; i++) {
    const ibytes = createUInt32LE(i)
    saltedHash = await subtleHash('SHA-1', concat(ibytes, saltedHash))
  }

  // Hfinal = SHA1(Hn + 0x00000000)
  const block = new Uint8Array(4)
  const hfinal = await subtleHash('SHA-1', concat(saltedHash, block))

  // HMAC-like final derivation
  const buf1 = new Uint8Array(64).fill(0x36)
  buf1.set(hfinal.slice(0, Math.min(hfinal.length, 64)))
  const x1 = await subtleHash('SHA-1', buf1)

  const buf2 = new Uint8Array(64).fill(0x5C)
  buf2.set(hfinal.slice(0, Math.min(hfinal.length, 64)))
  const x2 = await subtleHash('SHA-1', buf2)

  return concat(x1, x2).slice(0, cbRequiredKeyLength)
}

function verifyStandardKey(key, encryptedVerifier, encryptedVerifierHash) {
  const verifier = aesEcbDecrypt(key, encryptedVerifier)
  const expectedHash = aesjs.utils.sha1(verifier)
  const decryptedHash = aesEcbDecrypt(key, encryptedVerifierHash)
  const verifierHash = decryptedHash.slice(0, expectedHash.length)
  return arraysEqual(expectedHash, new Uint8Array(verifierHash))
}

function decryptStandardPackage(key, encryptedPackage) {
  const input = toUint8Array(encryptedPackage)
  const dv = new DataView(input.buffer, input.byteOffset, input.byteLength)
  const length = dv.getUint32(0, true)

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

    outputChunks.push(aesEcbDecrypt(key, chunk))
  }

  const output = concat(...outputChunks)
  return output.slice(0, length)
}

// ── Agile Encryption (Minor = 0x04) ─────────────────

function base64ToUint8Array(b64) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function parseAgileEncryptionInfo(buffer) {
  const buf = toUint8Array(buffer)
  // Skip 8-byte prefix: version (4) + reserved (4)
  const xmlStr = new TextDecoder().decode(buf.slice(8))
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

  const encPackage = toUint8Array(encryptedPackageContent.slice(8))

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
    const info = parseStandardEncryptionInfo(encryptionInfoEntry.content)
    const key = await deriveStandardKey(password, info.Salt, info.KeySize)
    if (!verifyStandardKey(key, info.EncryptedVerifier, info.EncryptedVerifierHash)) {
      throw new Error('The password is incorrect')
    }
    const decrypted = decryptStandardPackage(key, encryptedPackageEntry.content)
    return decrypted.buffer
  }

  if (version.Minor === 0x04) {
    const encInfo = parseAgileEncryptionInfo(encryptionInfoEntry.content)
    return decryptAgile(encInfo, encryptedPackageEntry.content, password)
  }

  throw new Error(`Unsupported encryption version: ${version.Major}.${version.Minor}`)
}
