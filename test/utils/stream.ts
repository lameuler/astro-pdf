import { createHash, randomBytes } from 'node:crypto'

import { wait } from './index.js'

export const HASH_ALGORITHM = 'md5'
export const HASH_ENCODING = 'base64'

export function createHashedReadableStream(chunks: number, interval: number, size: (i: number) => number) {
    let i = 0
    const hash = createHash(HASH_ALGORITHM)
    const { promise, resolve, reject } = Promise.withResolvers<string>()
    const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
            if (i < chunks) {
                await wait(interval)
                const bytes = randomBytes(size(i))
                hash.update(bytes)
                controller.enqueue(bytes)
                i++
            } else {
                controller.close()
                resolve(hash.digest(HASH_ENCODING))
            }
        },
        cancel(err) {
            reject(err)
        }
    })
    return { stream, hash: promise }
}

export function createHashedWritableStream() {
    const hash = createHash(HASH_ALGORITHM)
    const { promise, resolve, reject } = Promise.withResolvers<string>()
    const stream = new WritableStream<Uint8Array>({
        write(chunk) {
            hash.update(chunk)
        },
        close() {
            resolve(hash.digest(HASH_ENCODING))
        },
        abort(err) {
            reject(err)
        }
    })
    return { stream, hash: promise }
}
