import { read as CFB_read, find as CFB_find } from 'cfb'

const ENCRYPTION_INFO_PREFIX = new Uint8Array([0x04, 0x00, 0x04, 0x00, 0x40, 0x00, 0x00, 0x00])
const PACKAGE_OFFSET = 8
const PACKAGE_CHUNK_SIZE = 4096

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

function base64ToUint8Array(b64) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function subtleHash(algo, ...buffers) {
  const combined = concat(...buffers)
  return new Uint8Array(await crypto.subtle.digest(algo, combined))
}

async function deriveKey(password, salt, spinCount, keyBits, hashAlgo) {
  const enc = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: spinCount, hash: hashAlgo },
    keyMaterial, keyBits
  )
  return new Uint8Array(derived)
}

async function aesDecrypt(key, iv, data) {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'AES-CBC' }, false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cryptoKey, data))
}

async function hmac(algo, key, data) {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: algo }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, data))
}

function createUInt32LE(value) {
  const buf = new ArrayBuffer(4)
  new DataView(buf).setUint32(0, value, true)
  return new Uint8Array(buf)
}

async function createIV(hashAlgo, salt, blockSize, blockKey) {
  if (typeof blockKey === 'number') blockKey = createUInt32LE(blockKey)
  let iv = await subtleHash(hashAlgo, salt, blockKey)
  if (iv.length > blockSize) iv = iv.slice(0, blockSize)
  return iv
}

// Parse the EncryptionInfo XML (namespace-agnostic)
function parseEncryptionInfo(buffer) {
  const buf = toUint8Array(buffer)
  const prefixLen = ENCRYPTION_INFO_PREFIX.length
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

  const encInfo = parseEncryptionInfo(encryptionInfoEntry.content)
  const hashAlgo = HASH_ALGOS[encInfo.encryptedKey.hashAlgorithm] || 'SHA-512'
  const ek = encInfo.encryptedKey

  // Derive key from password
  const key = await deriveKey(password, ek.saltValue, ek.spinCount, ek.keyBits, hashAlgo)

  // Decrypt and verify verifier hash
  const ivHashAlgo = HASH_ALGOS[encInfo.keyData.hashAlgorithm] || 'SHA-512'
  const ivBlockSize = ek.blockSize || 16

  const verifierHashIv = await createIV(ivHashAlgo, ek.saltValue, ivBlockSize, BLOCK_KEYS.verifierHash.input)
  const verifierHashInput = await aesDecrypt(key, verifierHashIv, ek.encryptedVerifierHashInput)
  const verifierHash = await subtleHash(ivHashAlgo, verifierHashInput)

  const verifierHashValueIv = await createIV(ivHashAlgo, ek.saltValue, ivBlockSize, BLOCK_KEYS.verifierHash.value)
  const expectedHash = await aesDecrypt(key, verifierHashValueIv, ek.encryptedVerifierHashValue)

  // Verify password
  if (concat(verifierHash).join() !== concat(expectedHash).join()) {
    throw new Error('The password is incorrect')
  }

  // Decrypt the package key
  const keyIv = await createIV(ivHashAlgo, ek.saltValue, ivBlockSize, BLOCK_KEYS.key)
  const packageKey = await aesDecrypt(key, keyIv, ek.encryptedKeyValue)

  // Decrypt the package
  const encPackage = toUint8Array(encryptedPackageEntry.content.slice(PACKAGE_OFFSET))
  const pkgHashAlgo = HASH_ALGOS[encInfo.keyData.hashAlgorithm] || 'SHA-512'
  const pkgSalt = encInfo.keyData.saltValue
  const pkgBlockSize = encInfo.keyData.blockSize || 16

  const decryptedChunks = []
  for (let i = 0; i < encPackage.length; i += PACKAGE_CHUNK_SIZE) {
    const chunk = encPackage.slice(i, i + PACKAGE_CHUNK_SIZE)
    const iv = await createIV(pkgHashAlgo, pkgSalt, pkgBlockSize, createUInt32LE(Math.floor(i / PACKAGE_CHUNK_SIZE)))
    // PKCS7 padding: last chunk padded, decrypt full chunk and strip padding later
    decryptedChunks.push(await aesDecrypt(packageKey, iv, chunk))
  }
  const decryptedPackage = concat(...decryptedChunks)

  // Strip PKCS7 padding from the last 16 bytes
  const padLen = decryptedPackage[decryptedPackage.length - 1]
  const output = decryptedPackage.slice(0, decryptedPackage.length - padLen)

  // Verify HMAC data integrity
  const hmacAlgo = { 'SHA-1': 'SHA-1', 'SHA-256': 'SHA-256', 'SHA-384': 'SHA-384', 'SHA-512': 'SHA-512' }[encInfo.keyData.hashAlgorithm] || 'SHA-512'
  const hmacKeyIv = await createIV(pkgHashAlgo, pkgSalt, pkgBlockSize, BLOCK_KEYS.dataIntegrity.hmacKey)
  const hmacValueIv = await createIV(pkgHashAlgo, pkgSalt, pkgBlockSize, BLOCK_KEYS.dataIntegrity.hmacValue)

  const decryptedHmacKey = await aesDecrypt(packageKey, hmacKeyIv, encInfo.dataIntegrity.encryptedHmacKey)
  const decryptedHmacValue = await aesDecrypt(packageKey, hmacValueIv, encInfo.dataIntegrity.encryptedHmacValue)

  const computedHmac = await hmac(hmacAlgo, decryptedHmacKey, output)
  if (concat(computedHmac).join() !== concat(decryptedHmacValue).join()) {
    throw new Error('Data integrity check failed')
  }

  return output.buffer
}
