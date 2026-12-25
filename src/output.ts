import { writeFile as nodeWriteFile } from 'node:fs/promises'
import { resolve as nodeResolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { blue, cyan, dim, green, magenta, red, yellow } from 'kleur/colors'
import type { Page } from 'puppeteer'

import type { Logger } from './logger.js'

const colours = [red, yellow, green, cyan, blue, magenta]

interface OutputContext {
    page: Page
    logger: Logger
    resolve: (...paths: string[]) => string
    writeFile: (file: string, data: Uint8Array) => Promise<void>
}

export type Outputter = (ctx: OutputContext) => void | Promise<void>

function createOutputContext(opts: { dir: URL; page: Page; logger: Logger; index: number }): OutputContext {
    const { dir, page, logger, index: i } = opts

    const start = Date.now()
    const outDir = fileURLToPath(dir)

    const resolve = (...paths: string[]) => nodeResolve(...paths, outDir)

    const writeFile = async (file: string, data: Uint8Array) => {
        const path = resolve(file)
        const rel = relative(outDir, path)
        // check if the path is outside the output directory
        if (rel.startsWith('..')) {
            throw new Error() // TODO
        }
        try {
            await nodeWriteFile(path, data, { flag: 'wx' })
            const index = typeof i === 'number' && i >= 0 ? `[${i.toFixed()}]` : ''
            const dur = `(+${(Date.now() - start).toFixed()}ms)`
            const colour = colours[i % colours.length]
            // the duration doesnt really make sense if writeFile is called multiple times (but does it matter)
            logger.info(`${dim(colour(index))} ${colour('▶︎')} ${rel} ${dim(dur)}`)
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
        page,
        logger,
        resolve,
        writeFile
    }
}

export type PathFunction = (ctx: {
    generate: () => Promise<Uint8Array>
    page: Page
    logger: Logger
    extname: string
}) => string | false | Promise<string | false>
export interface OutputOptions {
    path: string | PathFunction
    beforeOutput?: (ctx: { page: Page; logger: Logger }) => Promise<void> | void
}

export function createOutputter(
    opts: OutputOptions & { generate: (page: Page) => Promise<Uint8Array>; extname: string }
): Outputter {
    return async ({ page, logger, writeFile }) => {
        if (typeof opts.beforeOutput === 'function') {
            // TODO error handling & debug logging
            await opts.beforeOutput({ page, logger })
        }
        let buffer: Uint8Array | null = null
        const generate = async () => {
            if (buffer !== null) {
                return buffer
            }
            buffer = await opts.generate(page)
            return buffer
        }
        const path =
            typeof opts.path === 'function'
                ? await opts.path({ generate, page, logger, extname: opts.extname })
                : opts.path
        if (typeof path === 'string') {
            const data = await generate()
            await writeFile(path, data)
        } else {
            // TODO skipped
        }
    }
}

export async function runOutputters(
    outputters: Outputter[],
    opts: { dir: URL; page: Page; logger: Logger; index: number }
) {
    // outputters are run sequentially as they all use the same page
    for (const outputter of outputters) {
        await outputter(createOutputContext(opts))
    }
}

export type OutputEntries<T extends OutputOptions | string | undefined> =
    | T
    | T[]
    | ((ctx: { page: Page; logger: Logger }) => T | T[] | Promise<T | T[]>)

export async function resolveOutputEntries<T extends OutputOptions>(
    entries: OutputEntries<OutputOptions | string | undefined>,
    ctx: { page: Page; logger: Logger },
    base: T
): Promise<T[]> {
    const intermediate = typeof entries === 'function' ? await entries(ctx) : entries
    const list = Array.isArray(intermediate) ? intermediate : [intermediate]
    const resolved: T[] = []
    for (const entry of list) {
        if (entry === undefined) {
            continue
        } else if (typeof entry === 'string') {
            resolved.push({ ...base, path: entry })
        }
    }
    return resolved
}
