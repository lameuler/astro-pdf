import { writeFile as nodeWriteFile } from 'node:fs/promises'
import { resolve as nodeResolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { dim } from 'kleur/colors'
import type { Page } from 'puppeteer'

import type { Logger } from './logger.js'

export interface OutputContext {
    page: Page
    resolve: (...paths: string[]) => string
    writeFile: (file: string, data: Uint8Array) => Promise<void>
}

export type Outputter = (ctx: OutputContext) => void | Promise<void>

export class PageOutputError extends Error {
    // TODO is this necessary
    // what additional stuff does this need to store
    // or is it just for checking error type
}

function createOutputContext(opts: { outDir: URL; page: Page; logger: Logger }): {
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

    const resolve = (...paths: string[]) => nodeResolve(...paths, outDir)

    // this is used by outputters to output files in a standardised way that
    // 1. ensures the path is in the astro output directory
    // 2. logs the output with the time interval since the last writeFile
    // 3. records all the outputs
    // 4. handles any errors
    const writeFile = async (file: string, data: Uint8Array) => {
        const path = resolve(file)
        const rel = relative(outDir, path)
        // check if the path is outside the output directory
        if (rel.startsWith('..')) {
            throw new Error(`'${file}' is outside of the output directory`) // TODO
        }
        try {
            await nodeWriteFile(path, data, { flag: 'wx' })
            outputs.push(path)
            const dur = `(+${timeInterval().toFixed()}ms)`
            logger.info(`▶︎ ${rel} ${dim(dur)}`)
        } catch (err) {
            if (err instanceof Error) {
                // TODO specifically handle EEXIST, EISDIR etc?
                throw new Error(`failed to write ${rel}: ${err.message}`, { cause: err })
            } else {
                throw new Error(`unexpected error while writing ${rel}`, { cause: err })
            }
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
    generate: () => Promise<Uint8Array>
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

export function createOutputter(
    opts: OutputOptions & { generate: (page: Page) => Promise<Uint8Array>; extname: string }
): Outputter {
    return async ({ page, writeFile }) => {
        try {
            if (typeof opts.beforeOutput === 'function') {
                // TODO error handling (wrap in an error with callback name?) & debug logging
                await opts.beforeOutput({ page })
            }
            // normally the output is generate after path is computed
            // as path can be false to skip output generation
            // however in the case that the path needs the output e.g. hash,
            // it can call generate() ahead of time, and the result is stored
            let buffer: Uint8Array | null = null
            const generate = async () => {
                if (buffer !== null) {
                    return buffer
                }
                buffer = await opts.generate(page)
                return buffer
            }
            const path =
                typeof opts.path === 'function' ? await opts.path({ generate, page, extname: opts.extname }) : opts.path
            if (typeof path === 'string') {
                const data = await generate()
                await writeFile(path, data)
            } else {
                // TODO skipped (logging)
            }
        } catch (err) {
            if (opts.throwOnFail) {
                // TODO err handling
                throw err
            } else {
                // TODO logging
            }
        }
    }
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
    | ((ctx: { page: Page; logger: Logger }) => T | T[] | Promise<T | T[]>)

export async function resolveOutputEntries<T>(
    entries: OutputEntries<(T & OutputOptions) | string | undefined>,
    ctx: { page: Page; logger: Logger },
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
