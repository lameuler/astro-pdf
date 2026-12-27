import { afterAll, assert, beforeAll, describe, expect, test } from 'vitest'

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { types } from 'node:util'

import {
    createOutputContext,
    createOutputter,
    openOutFile,
    openTmpFile,
    pipeThroughConsumer
} from '../../src/output.js'
import { coerceCall, makeLogger, makeTmpDir, partial, wait } from '../utils/index.js'
import {
    createHashedReadableStream,
    createHashedWritableStream,
    HASH_ALGORITHM,
    HASH_ENCODING
} from '../utils/stream.js'

// test openOutFile collision handling
// mock randomUUID to test openTmpFile collision handling

// TODO test skipping/cancelling, error handling (eg EEXIST EACCES EISDIR) – tbf these are the openXXXFile utils which are tested separately
// error upstream, transform
describe('writeFile', () => {
    const parent = resolve('test', 'fixtures', '.cache', 'output')
    beforeAll(async () => {
        await mkdir(parent, { recursive: true })
    })
    test('creates files from buffers and streams', async () => {
        const outDir = pathToFileURL(await makeTmpDir(parent))
        const { outputs, context } = coerceCall(createOutputContext, {
            outDir,
            logger: makeLogger(),
            page: partial({})
        })
        const { writeFile, resolve } = context

        const one = randomBytes(128)
        const hash1 = createHash(HASH_ALGORITHM).update(one).digest(HASH_ENCODING)
        await writeFile('one', one)
        const read1 = await readFile(resolve('one'))
        expect(createHash(HASH_ALGORITHM).update(read1).digest(HASH_ENCODING)).toBe(hash1)

        const two = createHashedReadableStream(8, 5, () => 64)
        await writeFile('two', two.stream)
        const hash2 = await two.hash
        const read2 = await readFile(resolve('two'))
        expect(createHash(HASH_ALGORITHM).update(read2).digest(HASH_ENCODING)).toBe(hash2)

        expect(outputs()).toStrictEqual([resolve('one'), resolve('two')])
    })

    test('throws for files outside of outDir', async () => {
        const outDir = pathToFileURL(await makeTmpDir(parent))
        const { outputs, context } = coerceCall(createOutputContext, {
            outDir,
            logger: makeLogger(),
            page: partial({})
        })
        const { writeFile } = context
        await expect(writeFile('../outside.pdf', new Uint8Array())).rejects.toThrow(
            ' is outside of the output directory'
        )
        await expect(writeFile(parent, new Uint8Array())).rejects.toThrow(' is outside of the output directory')
        expect(outputs()).toStrictEqual([])
    })

    test('handles async path with buffers and streams', async () => {
        const outDir = pathToFileURL(await makeTmpDir(parent))
        const { outputs, context } = coerceCall(createOutputContext, {
            outDir,
            logger: makeLogger(),
            page: partial({})
        })
        const { writeFile, resolve } = context

        const one = randomBytes(128)
        const hash1 = createHash(HASH_ALGORITHM).update(one).digest(HASH_ENCODING)
        const resolver1 = Promise.withResolvers<string>()
        const write1 = writeFile(resolver1.promise, one)

        const two = createHashedReadableStream(8, 5, () => 64)
        const resolver2 = Promise.withResolvers<string>()
        const { piped, finish } = pipeThroughConsumer(Promise.resolve(two.stream), () => {})
        const write2 = writeFile(resolver2.promise, await piped)

        // write waiting for the transform stream to flush,
        // it is a pretty good signal that the file writing has progressed along
        // but not necessary complete yet
        // also races the write promises in case they throw
        await Promise.race([finish, write1, write2])

        const tmpfiles = await readdir(resolve('.astro-pdf'))
        expect(tmpfiles.length).toBe(2)
        expect(tmpfiles[0]).toMatch(/\.tmp$/)
        expect(tmpfiles[1]).toMatch(/\.tmp$/)

        resolver1.resolve('one1')
        resolver2.resolve('2two')
        await Promise.all([write1, write2])

        const read1 = await readFile(resolve('one1'))
        expect(createHash(HASH_ALGORITHM).update(read1).digest(HASH_ENCODING)).toBe(hash1)
        const read2 = await readFile(resolve('2two'))
        expect(createHash(HASH_ALGORITHM).update(read2).digest(HASH_ENCODING)).toBe(await two.hash)

        const tmpfiles2 = await readdir(resolve('.astro-pdf'))
        expect(tmpfiles2.length).toBe(0)
        await rm(resolve('.astro-pdf'), { recursive: true })

        const outfiles = await readdir(outDir)
        expect(outfiles.length).toBe(2)
        expect(outfiles).toContain('one1')
        expect(outfiles).toContain('2two')

        expect(outputs()).toStrictEqual([resolve('one1'), resolve('2two')])
    })
    test('throws for path collision', async () => {
        const outDir = pathToFileURL(await makeTmpDir(parent))
        const { outputs, context } = coerceCall(createOutputContext, {
            outDir,
            logger: makeLogger(),
            page: partial({})
        })
        const { writeFile, resolve } = context

        const resolver = Promise.withResolvers<string>()
        const write = writeFile(resolver.promise, '')
        await writeFile('same', '')
        await expect(writeFile('same', '')).rejects.toThrow(expect.objectContaining({ code: 'EEXIST' }))
        resolver.resolve('same')
        await expect(write).rejects.toThrow(expect.objectContaining({ code: 'EEXIST' }))

        const tmpfiles = await readdir(resolve('.astro-pdf'))
        expect(tmpfiles).toStrictEqual([])
        await rm(resolve('.astro-pdf'), { recursive: true })

        const outfiles = await readdir(outDir)
        expect(outfiles.length).toBe(1)
        expect(outfiles).toContain('same')

        expect(outputs()).toStrictEqual([resolve('same')])
    })
    test('throws for concurrent async path collision', async () => {
        const outDir = pathToFileURL(await makeTmpDir(parent))
        const { outputs, context } = coerceCall(createOutputContext, {
            outDir,
            logger: makeLogger(),
            page: partial({})
        })
        const { writeFile, resolve } = context

        const { stream, hash } = createHashedReadableStream(8, 5, () => 64)
        const [stream1, stream2] = stream.tee()
        const resolver = Promise.withResolvers<string>()
        const write1 = writeFile(resolver.promise, stream1)
        const write2 = writeFile(resolver.promise, stream2)

        const [result1, result2, result3] = await Promise.allSettled([
            write1,
            write2,
            hash.then(() => {
                resolver.resolve('same')
            })
        ])
        expect(result3).toStrictEqual({ status: 'fulfilled', value: undefined })
        expect([result1, result2]).toContainEqual({ status: 'fulfilled', value: undefined })
        expect([result1, result2]).toContainEqual({
            status: 'rejected',
            reason: expect.objectContaining({ code: 'EEXIST' }) as unknown
        })

        const tmpfiles = await readdir(resolve('.astro-pdf'))
        expect(tmpfiles).toStrictEqual([])
        await rm(resolve('.astro-pdf'), { recursive: true })

        const outfiles = await readdir(outDir)
        expect(outfiles.length).toBe(1)
        expect(outfiles).toContain('same')

        expect(outputs()).toStrictEqual([resolve('same')])
    })

    afterAll(async () => {
        await rm(parent, { recursive: true })
    })
})

// TODO test error handling
describe('pipeThroughConsumer', () => {
    test('stream integrity and promise resolve order', async () => {
        const order: string[] = []
        const readable = createHashedReadableStream(6, 5, () => 64)
        void readable.hash.then(() => {
            order.push('readable')
        })
        const writable = createHashedWritableStream()
        void writable.hash.then(() => {
            order.push('writable')
        })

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
        void piped.then(() => {
            order.push('piped')
        })
        void finish.then(() => {
            order.push('finish')
        })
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
        void piped.then(() => {
            order.push('piped')
        })
        void finish.then(() => {
            order.push('finish')
        })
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
    test('throws errors', () => {})
})

// TODO ensure generate can only called once
// TODO test error handling/propagation
describe('createOutputter', () => {
    test('call order with static path and buffer', async () => {
        const callOrder: string[] = []
        const outputter = createOutputter({
            beforeOutput: () => {
                callOrder.push('beforeOutput')
            },
            path: '',
            generator: () => {
                callOrder.push('generator')
                return Promise.resolve(new Uint8Array())
            },
            extname: ''
        })
        await coerceCall(
            outputter,
            partial({
                page: partial({}),
                writeFile: () => {
                    callOrder.push('writeFile')
                }
            })
        )
        expect(callOrder).toStrictEqual(['beforeOutput', 'generator', 'writeFile'])
    })
    test('call order with dynamic path and buffer', async () => {
        const callOrder: string[] = []
        const outputter = createOutputter({
            beforeOutput: () => {
                callOrder.push('beforeOutput')
            },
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
        await coerceCall(
            outputter,
            partial({
                page: partial({}),
                writeFile: async (p: unknown, b: unknown) => {
                    callOrder.push('writeFile')
                    expect(p).toBeInstanceOf(Promise)
                    expect(await p).toBe('path')
                    expect(b).toBeInstanceOf(Uint8Array)
                    callOrder.push('writeFile.end')
                }
            })
        )
        expect(callOrder).toStrictEqual([
            'beforeOutput',
            'path.start',
            'generator',
            'path.consumer',
            'writeFile',
            'writeFile.end'
        ])
    })
    test('call order with static path and stream', async () => {
        const callOrder: string[] = []
        const readable = createHashedReadableStream(6, 10, () => 64)
        const outputter = createOutputter({
            beforeOutput: () => {
                callOrder.push('beforeOutput')
            },
            path: '',
            generator: () => {
                callOrder.push('generator')
                return Promise.resolve(readable.stream)
            },
            extname: ''
        })
        const writable = createHashedWritableStream()
        await coerceCall(
            outputter,
            partial({
                page: partial({}),
                writeFile: async (p: unknown, s: unknown) => {
                    callOrder.push('writeFile')
                    assert.typeOf(p, 'string')
                    assert.instanceOf(s, ReadableStream)
                    await s.pipeTo(writable.stream)
                    expect(await readable.hash).toBe(await writable.hash)
                }
            })
        )
        expect(callOrder).toStrictEqual(['beforeOutput', 'generator', 'writeFile'])
    })
    test('call order with dynamic path and stream', async () => {
        const callOrder: string[] = []
        const readable = createHashedReadableStream(6, 10, () => 64)
        const outputter = createOutputter({
            beforeOutput: () => {
                callOrder.push('beforeOutput')
            },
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
        await coerceCall(
            outputter,
            partial({
                page: partial({}),
                writeFile: async (p: unknown, s: unknown) => {
                    callOrder.push('writeFile')
                    assert.instanceOf(p, Promise)
                    assert.instanceOf(s, ReadableStream)
                    await s.pipeTo(writable.stream)
                    callOrder.push('piped') // the order of this relative to path.end (and maybe generated) may not be super reliable
                    const hash = await p
                    callOrder.push('writeFile.end')
                    expect(hash).toBe(await readable.hash)
                    expect(hash).toBe(await writable.hash)
                }
            })
        )
        expect(callOrder).toStrictEqual([
            'beforeOutput',
            'path.start',
            'generator',
            'writeFile',
            'path.consumer',
            'generated',
            'piped',
            'path.end',
            'writeFile.end'
        ])
    })
})

// runOutputters ensure it runs all and in sequence
