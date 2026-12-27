import { assert, describe, expect, test } from 'vitest'
import { createOutputter, openOutFile, openTmpFile, pipeThroughConsumer } from '../../src/output.js';
import { coerceCall, partial, wait } from '../utils/index.js'
import { createHashedReadableStream, createHashedWritableStream, HASH_ALGORITHM, HASH_ENCODING } from '../utils/stream.js'
import { createHash, randomBytes } from 'node:crypto'
import { types } from 'node:util'

// test openOutFile collision handling
// mock randomUUID to test openTmpFile collision handling

// createOutputContext
// test resolve and writeFile
// test temp files:
// create a temp folder for each test and pass as outDir
// ensure it creates a single tmp file,
// then resolve the path promise
// and ensure it deletes the tmp file
// then delete the temp folder folder

// pipeThroughConsumer test sequential running of transform, order of promises resolving
describe('pipeThroughConsumer', () => {
    test('stream integrity and promise resolve order', async () => {
        const order: string[] = []
        const readable = createHashedReadableStream(6, 5, () => 64)
        void readable.hash.then(() => { order.push('readable') })
        const writable = createHashedWritableStream()
        void writable.hash.then(() => { order.push('writable') })

        const hash = createHash(HASH_ALGORITHM)
        let firstConsumer = true
        const { piped, finish } = pipeThroughConsumer(Promise.resolve(readable.stream), async (chunk) => {
            if (firstConsumer) {
                order.push('consumer')
                firstConsumer = false
            }
            hash.update(chunk)
            await wait(15)
        })
        void piped.then(() => { order.push('piped') })
        void finish.then(() => { order.push('finish') })
        const stream = await piped
        if (stream instanceof ReadableStream) {
            await stream.pipeTo(writable.stream)
        } else {
            throw new Error('expected ReadableStream')
        }
        const consumerHash = hash.digest(HASH_ENCODING)
        const readableHash = await readable.hash
        const writableHash = await writable.hash
        expect(consumerHash).toBe(readableHash)
        expect(consumerHash).toBe(writableHash)
        expect(order).toStrictEqual(['piped', 'consumer', 'readable', 'finish', 'writable'])
    })
    test('buffer integrity and promise resolve order', async () => {
        const order: string[] = []
        const buffer = randomBytes(128)
        const sourceHash = createHash(HASH_ALGORITHM).update(buffer).digest(HASH_ENCODING)

        const hash = createHash(HASH_ALGORITHM)
        let firstConsumer = true
        const { piped, finish } = pipeThroughConsumer(Promise.resolve(buffer), async (chunk) => {
            if (firstConsumer) {
                order.push('consumer')
                firstConsumer = false
            }
            hash.update(chunk)
            await wait(15)
            order.push('consumer.end')
        })
        // piped and finish actually resolve together, but finish should come first
        // piped comes after consumers unlike for streams as it is the only way to ensure
        // data is only available downstream after consumer has handled the data
        void piped.then(() => { order.push('piped') })
        void finish.then(() => { order.push('finish') })
        const result = await piped
        if (!types.isUint8Array(result)) {
            throw new Error('expected Uint8Array')
        }
        const consumerHash = hash.digest(HASH_ENCODING)
        const resultHash = createHash(HASH_ALGORITHM).update(result).digest(HASH_ENCODING)
        expect(consumerHash).toBe(sourceHash)
        expect(consumerHash).toBe(resultHash)
        expect(order).toStrictEqual(['consumer', 'consumer.end', 'finish', 'piped'])
    })
})

describe('createOutputter', () => {
    test('call order with static path and buffer', async () => {
        const callOrder: string[] = []
        const outputter = createOutputter({
            beforeOutput: () => { callOrder.push('beforeOutput') },
            path: '',
            generator: () => {
                callOrder.push('generator')
                return Promise.resolve(new Uint8Array())
            },
            extname: ''
        })
        await coerceCall(outputter, partial({ page: partial({}), writeFile: () => {
            callOrder.push('writeFile')
        } }))
        expect(callOrder).toStrictEqual(['beforeOutput', 'generator', 'writeFile'])
    })
    test('call order with dynamic path and buffer', async () => {
        const callOrder: string[] = []
        const outputter = createOutputter({
            beforeOutput: () => { callOrder.push('beforeOutput') },
            path: async ({ generate }) => {
                callOrder.push('path.start')
                await generate(async () => { 
                    await Promise.resolve()
                    callOrder.push('path.consumer')
                })
                return 'path'
            },
            generator: () => {
                callOrder.push('generator')
                return Promise.resolve(new Uint8Array())
            },
            extname: ''
        })
        await coerceCall(outputter, partial({ page: partial({}), writeFile: async (p: unknown, b: unknown) => {
            callOrder.push('writeFile')
            expect(p).toBeInstanceOf(Promise)
            expect(await p).toBe('path')
            expect(b).toBeInstanceOf(Uint8Array)
            callOrder.push('writeFile.end')
        } }))
        expect(callOrder).toStrictEqual(['beforeOutput', 'path.start', 'generator', 'path.consumer', 'writeFile', 'writeFile.end'])
    })
    test('call order with static path and stream', async () => {
        const callOrder: string[] = []
        const readable = createHashedReadableStream(6, 10, () => 64)
        const outputter = createOutputter({
            beforeOutput: () => { callOrder.push('beforeOutput') },
            path: '',
            generator: () => {
                callOrder.push('generator')
                return Promise.resolve(readable.stream)
            },
            extname: ''
        })
        const writable = createHashedWritableStream()
        await coerceCall(outputter, partial({ page: partial({}), writeFile: async (p: unknown, s: unknown) => {
            callOrder.push('writeFile')
            assert.typeOf(p, 'string')
            assert.instanceOf(s, ReadableStream)
            await s.pipeTo(writable.stream)
            expect(await readable.hash).toBe(await writable.hash)
        } }))
        expect(callOrder).toStrictEqual(['beforeOutput', 'generator', 'writeFile'])
    })
    test('call order with dynamic path and stream', async () => {
        const callOrder: string[] = []
        const readable = createHashedReadableStream(6, 10, () => 64)
        const outputter = createOutputter({
            beforeOutput: () => { callOrder.push('beforeOutput') },
            path: async ({ generate }) => {
                callOrder.push('path.start')
                const hash = createHash(HASH_ALGORITHM)
                let first = true
                await generate(async (chunk) => { 
                    await Promise.resolve()
                    hash.update(chunk)
                    if (first) {
                        callOrder.push('path.consumer')
                        first = false
                    }
                })
                callOrder.push('generated')
                const digest = hash.digest(HASH_ENCODING)
                await wait(15)
                callOrder.push('path.end')
                return digest
            },
            generator: () => {
                callOrder.push('generator')
                return Promise.resolve(readable.stream)
            },
            extname: ''
        })
        const writable = createHashedWritableStream()
        await coerceCall(outputter, partial({ page: partial({}), writeFile: async (p: unknown, s: unknown) => {
            callOrder.push('writeFile')
            assert.instanceOf(p, Promise)
            assert.instanceOf(s, ReadableStream)
            await s.pipeTo(writable.stream)
            callOrder.push('piped') // the order of this relative to path.end (and maybe generated) may not be super reliable
            const hash = await p
            callOrder.push('writeFile.end')
            expect(hash).toBe(await readable.hash)
            expect(hash).toBe(await writable.hash)
        } }))
        expect(callOrder).toStrictEqual(['beforeOutput', 'path.start', 'generator', 'writeFile', 'path.consumer', 'generated', 'piped', 'path.end', 'writeFile.end'])
    })
})

// runOutputters ensure it runs all and in sequence
