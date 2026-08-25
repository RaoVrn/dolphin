import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

import { AppError } from '@dolphin/shared'

import { env } from '../env.js'

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12
const AUTH_TAG_LENGTH = 16

function encryptionKey(): Buffer {
  if (!env.ENCRYPTION_KEY) {
    throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED', 'ENCRYPTION_KEY is not set')
  }
  const key = Buffer.from(env.ENCRYPTION_KEY, 'base64')
  if (key.length !== 32) {
    throw new AppError(
      500,
      'ENCRYPTION_KEY_INVALID',
      'ENCRYPTION_KEY must be 32 bytes, base64-encoded',
    )
  }
  return key
}

/** AES-256-GCM encrypt; output is base64(iv | authTag | ciphertext). */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

export function decryptSecret(payload: string): string {
  const raw = Buffer.from(payload, 'base64')
  const iv = raw.subarray(0, IV_LENGTH)
  const authTag = raw.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH)
  const ciphertext = raw.subarray(IV_LENGTH + AUTH_TAG_LENGTH)
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), iv)
  decipher.setAuthTag(authTag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

/** SHA-256 hex — used for session tokens; the raw token is never stored. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
