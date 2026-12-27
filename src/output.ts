import { randomUUID } from 'node:crypto'
import { link, mkdir, open, rm, unlink } from 'node:fs/promises'
import { dirname, resolve as nodeResolve, relative } from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { dim } from 'kleur/colors'
import type { Page } from 'puppeteer'

import type { Logger } from './logger.js'

/**
 * @inline
 */
export interface OutputContext {
    page: Page
    resolve: (...paths: string[]) => string
    writeFile: (
        file: string | false | Promise<string | false>,
        data: string | Uint8Array | ReadableStream<Uint8Array>
    ) => Promise<void>
}

export type Outputter = (ctx: OutputContext) => void | Promise<void>

export class PageOutputError extends Error {
    // TODO is this necessary
    // what additional stuff does this need to store
    // or is it just for checking error type
}

export async function openOutFile(file: string, outDir: string) {
    const path = nodeResolve(outDir, file)
    const rel = relative(outDir, path)
    // check if the path is outside the output directory
    if (rel.startsWith('..')) {
        throw new Error(`'${file}' is outside of the output directory`) // TODO
    }
    await mkdir(dirname(path), { recursive: true })
    return { path, handle: await open(path, 'wx') }
}

// TODO consider changing this to use cacheDir instead
export async function openTmpFile(outDir: string) {
    const dir = nodeResolve(outDir, '.astro-pdf')
    await mkdir(dir, { recursive: true })
    // realistically this should never loop as it uses a UUID
    for (let i = 0; i < 8; i++) {
        try {
            const path = nodeResolve(dir, `${randomUUID()}.tmp`)
            return { path, handle: await open(path, 'wx') }
        } catch (err) {
            if (err instanceof Error && 'code' in err) {
                if (err.code === 'EEXIST') {
                    // the only cause to try again is when trying to open a file which already exists
                    continue
                }
            }
            throw err
        }
    }
    throw new Error('Failed to open temporary file after 8 attempts')
}

export function createOutputContext(opts: { outDir: URL; page: Page; logger: Logger }): {
    outputs: () => string[]
    context: OutputContext
} {
    const { page, logger } = opts

    // this measures the time interval between every file output for a specific Page
    const start = Date.now()
    let previous = start
    const timeInterval = () => {
        const interval = Date.now() - previous
        previous = Date.now()
        return interval
    }

    const outputs: string[] = []

    const outDir = fileURLToPath(opts.outDir)

    const resolve = (...paths: string[]) => nodeResolve(outDir, ...paths)

    // writeFile handles
    // 1. data in the form of either a buffer or stream, and
    // 2. asynchronous output paths which may only resolve after the file is written
    //    (which will require writing to a temp file first)
    // it output files in a standardised way that
    // 1. ensures the path is in the astro output directory
    // 2. logs the output with the time interval since the last writeFile
    // 3. records all the outputs
    // 4. handles any errors
    const writeFile = async (
        file: string | false | Promise<string | false>,
        data: string | Uint8Array | ReadableStream<Uint8Array>
    ) => {
        if (file === false) return

        // 1. open file handle
        // if file is a promise, write to a temp file first, then resolve the path and link to the new path
        // TODO consider if tmp files should go to cacheDir
        const { path, handle } = typeof file === 'string' ? await openOutFile(file, outDir) : await openTmpFile(outDir)

        try {
            // 2. write/stream file data
            if (data instanceof ReadableStream) {
                const writeStream = Writable.toWeb(handle.createWriteStream())
                await data.pipeTo(writeStream)
            } else {
                await handle.writeFile(data)
            }

            // it is important to only resolve the promise after all streams are closed
            // as the promise may be dependent on the output being fully generated
            const resolved = await file

            // file can resolve to false to cancel the writing, in which case we delete the (tmp)file
            if (resolved === false) {
                await unlink(path)
                return
            }

            const absolute = nodeResolve(outDir, resolved)
            const rel = relative(outDir, absolute)

            // 3. rename tmp file
            if (absolute !== path) {
                if (rel.startsWith('..')) {
                    throw new Error(`'${resolved}' is outside of the output directory`) // TODO
                }
                await link(path, absolute)
                await unlink(path)
            }

            // 4. store and log path
            outputs.push(absolute)
            const dur = `(+${timeInterval().toFixed()}ms)`
            logger.info(`▶︎ ${rel} ${dim(dur)}`)
        } catch (e) {
            // cleanup
            await rm(path, { force: true })
            throw e
        } finally {
            await handle.close()
        }
    }

    return {
        context: {
            page,
            resolve,
            writeFile
        },
        outputs: () => {
            return [...outputs]
        }
    }
}

export type PathFunction = (ctx: {
    generate: (consumer: (chunk: Uint8Array) => Promise<void> | void) => Promise<void>
    page: Page
    extname: string
}) => string | false | Promise<string | false>

// any new keys added must also be added to the splitOutputOptions function
/**
 * hi
 */
export interface OutputOptions {
    path: string | PathFunction
    beforeOutput?: (ctx: { page: Page }) => Promise<void> | void
    throwOnFail?: boolean
}

type OutputGenerator = (page: Page) => Promise<Uint8Array> | Promise<ReadableStream<Uint8Array>>

export function createOutputter(opts: OutputOptions & { generator: OutputGenerator; extname: string }): Outputter {
    return async ({ page, writeFile }) => {
        try {
            if (typeof opts.beforeOutput === 'function') {
                // TODO error handling (wrap in an error with callback name?) & debug logging
                await opts.beforeOutput({ page })
            }

            if (typeof opts.path === 'string') {
                const bufferOrStream = await opts.generator(page)
                await writeFile(opts.path, bufferOrStream)
            } else if (typeof opts.path === 'function') {
                // in the case of a dynamic path, it can call generate() ahead of time e.g. for hash based path
                // it can start writing to a tempfile first (especially for streams) and rename afterwards
                const { path, extname } = opts
                // need to create the path promise first so that generate can access it if called from path()
                const pathResolver = Promise.withResolvers<string | false>()
                const results: {
                    pathOrPromise: string | false | Promise<string | false>
                    writeFilePromise: Promise<void> | undefined
                } = {
                    pathOrPromise: pathResolver.promise,
                    writeFilePromise: undefined
                }
                const generate = (consumer: (chunk: Uint8Array) => Promise<void> | void) => {
                    if (results.writeFilePromise !== undefined) {
                        throw new Error('generate() can only be called once')
                    }
                    // do not await the buffer promise here
                    // writeFilePromise should be set synchronously by generate() to make sure it is only called once
                    const bufferOrStreamPromise = opts.generator(page)

                    // important: this cannot wait for writeFile
                    // as writeFile waits for pathOrPromise to resolve and
                    // pathPromise may wait for generate() to resolve
                    const { piped, finish } = pipeThroughConsumer(bufferOrStreamPromise, consumer)
                    results.writeFilePromise = piped.then(async (bufferOrStream) => {
                        await writeFile(results.pathOrPromise, bufferOrStream)
                    })
                    // returns a Promise that resolves when the output is fully generated
                    // and throws if any errors occur in the pipeline (from writeFilePromise)
                    return Promise.race([finish, results.writeFilePromise])
                }
                // run path and resolve the promise when done
                try {
                    pathResolver.resolve(await path({ generate, page, extname }))
                } catch (err) {
                    // reject the promise so others awaiting it will interrupt also
                    pathResolver.reject(err)
                    throw err
                }
                // if generate() was not called by path()
                if (results.writeFilePromise === undefined) {
                    results.pathOrPromise = await results.pathOrPromise
                    await generate(() => Promise.resolve())
                }
                await results.writeFilePromise
            }
        } catch (err) {
            if (opts.throwOnFail === false) {
                // TODO proper logging
                console.log(err)
            } else {
                throw err
            }
        }
    }
}

/**
 * attaches the consumer to the asynchronous data source
 * returns a promise for the data ends
 * TODO test if finish always waits for consumer to resolve (because it should!!)
 */
export function pipeThroughConsumer(
    bufferOrStreamPromise: Promise<Uint8Array> | Promise<ReadableStream<Uint8Array>>,
    consumer: (chunk: Uint8Array) => Promise<void> | void
) {
    // promise which resolves when all the data has been transformed/piped through
    const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers()

    const piped = bufferOrStreamPromise.then<Uint8Array | ReadableStream<Uint8Array>>((bufferOrStream) => {
        if (bufferOrStream instanceof ReadableStream) {
            return bufferOrStream.pipeThrough(
                new TransformStream({
                    async transform(chunk, controller) {
                        // await consumer to apply backpressure to control the stream and keeps memory use bounded
                        // this is a simplier lifecycle and has error propagation
                        // consumer receives a copy of the chunk so it cannot mutate it
                        await consumer(chunk.slice())
                        controller.enqueue(chunk)
                    },
                    // flush will be called when all chunks have been transformed
                    flush() {
                        resolve()
                    }
                })
            )
        } else {
            // this treats the buffer promise like a stream with a single chunk
            // there is a possibility to split this into multiple chunks also based on buffer size
            // so that it wont be copying so much at once

            // the streams awaits consumer before passing on the chunks to the writable end
            // so similarly the "piped" promise should await consumer before the data is resolved/made available
            // consumer receives a copy of the buffer so that it cannot mutate it
            return Promise.resolve(consumer(bufferOrStream.slice())).then(() => {
                resolve()
                return bufferOrStream
            })
        }
    })

    return { piped, finish: promise }
}

export async function runOutputters(
    outputters: Outputter[],
    opts: { outDir: URL; page: Page; logger: Logger; index: number }
) {
    const { outputs, context } = createOutputContext(opts)
    // outputters are run sequentially as they all use the same page
    for (const outputter of outputters) {
        await outputter(context)
    }
    return outputs()
}

export type OutputEntries<T extends OutputOptions | string | undefined> =
    | T
    | T[]
    | ((ctx: { page: Page }) => T | T[] | Promise<T | T[]>)

export async function resolveOutputEntries<T>(
    entries: OutputEntries<(T & OutputOptions) | string | undefined>,
    ctx: { page: Page },
    base: T & Omit<OutputOptions, 'path'>
): Promise<(T & OutputOptions)[]> {
    const intermediate = typeof entries === 'function' ? await entries(ctx) : entries
    const list = Array.isArray(intermediate) ? intermediate : [intermediate]
    const resolved: (T & OutputOptions)[] = []
    for (const entry of list) {
        if (entry === undefined) {
            continue
        } else if (typeof entry === 'string') {
            resolved.push({ ...base, path: entry })
        } else {
            resolved.push(entry)
        }
    }
    return resolved
}

/**
 * extracts out the astro-pdf specific output options from the options to pass to puppeteer
 * the `path` will be handled by astro-pdf and should never to passed to puppeteer
 */
export function splitOutputOptions<T>(opts: T & OutputOptions): {
    output: OutputOptions
    options: Omit<T, keyof OutputOptions>
} {
    // all the keys from OutputOptions must be put here
    const { beforeOutput, path, throwOnFail, ...options } = opts
    // and here also
    const output: OutputOptions = { beforeOutput, path, throwOnFail }
    return {
        output,
        options
    }
}
