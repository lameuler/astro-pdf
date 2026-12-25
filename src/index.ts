/**
 * This is the documentation for the `astro-pdf` Astro integration.
 *
 * For more infomation on how to install and use `astro-pdf`, refer to the {@link https://ler.quest/astro-pdf/ | Getting Started guide}.
 * @module
 */
import EventEmitter from 'node:events'
import { fileURLToPath } from 'node:url'
import { type AstroConfig, type AstroIntegration } from 'astro'
import { bgBlue, blue, bold, dim, green, red, yellow } from 'kleur/colors'
import pMap from 'p-map'
import { launch } from 'puppeteer'

import { makeLogger } from './logger.js'
import {
    defaultPageOptions,
    getPageOptions,
    mergePages,
    ResolvedPageOptions,
    type Options,
    type PageOptions,
    type ServerOutput
} from './options.js'
import { processPage } from './page.js'
import { astroPreview } from './server.js'
import { VERSION } from './version.js'

export type { Options, PageOptions, ServerOutput }
export type { PagesEntry, PagesFunction, PagesMap } from './options.js'
export type { OutputEntries, OutputOptions, PathFunction, Outputter } from './output.js'

/**
 * Creates the `astro-pdf` integration.
 *
 * @param options - `astro-pdf` configuration options
 *
 * @example
 * ```ts
 * import { defineConfig } from 'astro/config'
 * import pdf from 'astro-pdf'
 *
 * export default defineConfig({
 *     integrations: [pdf({
 *         pages: {
 *             '/': 'home.pdf'
 *         }
 *     })]
 * })
 * ```
 */
export default function pdf(options: Options): AstroIntegration {
    // TODO remove cacheDir
    let cacheDir: string
    let astroConfig: AstroConfig
    return {
        name: 'astro-pdf',
        hooks: {
            'astro:config:done': ({ config }) => {
                astroConfig = config
                cacheDir = fileURLToPath(config.cacheDir)
            },
            'astro:build:done': async (opts) => {
                /*
                broad overview of what needs to happen here. try to make all of them functions.
                1. beforeAll hook
                2. start preview server (make into a function)
                3. launch browser (TODO change browser callback to allow returning custom browser)
                4. resolve options, at least up to all the urls to load
                5. for each page:
                    a. run beforeLoad hook
                    b. load the page, retry if necessary (with logging)
                    c. run afterLoad hook
                    d. resolve all the outputs with the loaded page
                    e. for each output:
                        i. run beforeOutput hook
                        ii. run path function
                        iii. generate the output (if not already generated in path), retrying as necessary
                        iv. write the output to file (with logging)
                        v. run afterOutput hook (maybe)
                    f. return a list of outputs
                6. run afterAll hook with generated pages
                */
                const { dir, pages } = opts
                const logger = makeLogger(opts.logger)

                if (typeof cacheDir !== 'string') {
                    // TODO REMOVE
                    logger.error('cacheDir is undefined. ending execution...')
                    return
                }

                const basePageOptions = {
                    ...defaultPageOptions,
                    ...options.baseOptions
                }

                const startTime = Date.now()
                const versionColour = VERSION.includes('-') ? yellow : green
                logger.info(`\r${bold(bgBlue(' astro-pdf '))} ${versionColour('v' + VERSION)} – generating pdf files`)

                try {
                    if (typeof options.runBefore === 'function') {
                        logger.info(dim('running runBefore hook...'))
                        const runStart = Date.now()
                        await options.runBefore(dir)
                        logger.debug(`finished running runBefore hook in ${(Date.now() - runStart).toFixed()}ms`)
                    }

                    // TODO refactor out the server stuff into a separate fn
                    // run astro preview
                    let serverFn = options.server
                    if (serverFn === false) {
                        logger.debug('running without server')
                    } else if (typeof serverFn !== 'function') {
                        logger.debug('running astro preview server')
                        serverFn = astroPreview
                    } else {
                        logger.debug('running custom server')
                    }
                    let baseUrl: URL | undefined = undefined
                    let close: ServerOutput['close'] = undefined
                    if (serverFn) {
                        try {
                            const server = await serverFn(astroConfig)
                            // TODO change how base is handled
                            baseUrl = server.url
                            close = server.close
                        } catch (e) {
                            throw new Error(`error when setting up server: ` + String(e), { cause: e })
                        }
                        if (baseUrl) {
                            logger.info(`using server at ${blue(baseUrl.href)}`)
                        } else {
                            logger.warn(`no url returned from server. all locations must be full urls.`)
                        }
                    }
                    // TODO append base to baseUrl (depending on opts)

                    // TODO allow launch to also a be function for cases needing to fully control the browser instance
                    const browser = await launch(options.launch)
                    logger.debug(`launched browser ${await browser.version()}`)

                    const controller = new AbortController()

                    await Promise.all((await browser.pages()).map((page) => page.close()))

                    const { locations, map, fallback } = mergePages(pages, options.pages)

                    const queue: { location: string; pageOptions: ResolvedPageOptions }[] = []
                    locations.forEach((location) => {
                        const arr = getPageOptions(location, basePageOptions, map, fallback)
                        queue.push(...arr.map((pageOptions) => ({ location, pageOptions })))
                    })

                    const concurrency = Math.max(options.maxConcurrent ?? 3, 1)

                    const signal = controller.signal
                    EventEmitter.setMaxListeners(Math.min(queue.length, concurrency) + 1, signal)

                    const generated: string[] = []
                    try {
                        if (typeof options.browserCallback === 'function') {
                            await options.browserCallback(browser)
                        }
                        const results = await pMap(
                            queue,
                            ({ location, pageOptions }) =>
                                processPage(location, pageOptions, { outDir: dir, baseUrl, browser, logger, signal }),
                            { concurrency, signal }
                        )
                        generated.push(...results.flatMap((res) => res.outPaths))
                    } catch (err) {
                        if (!signal.aborted) {
                            controller.abort(err)
                        }
                        throw err
                    } finally {
                        await browser.close()
                        if (typeof close === 'function') {
                            await close()
                        }
                    }

                    if (typeof options.runAfter === 'function') {
                        logger.info(dim('running runAfter hook...'))
                        const runStart = Date.now()
                        await options.runAfter(dir, generated)
                        logger.debug(`finished running runAfter hook in ${(Date.now() - runStart).toFixed()}ms`)
                    }

                    logger.info(green(`✓ Completed in ${(Date.now() - startTime).toFixed()}ms.\n`))
                } catch (error) {
                    logger.info(red(`✖︎ Failed after ${(Date.now() - startTime).toFixed()}ms.\n`))
                    if (options.throwErrors ?? true) {
                        throw error
                    } else if (error instanceof Error && error.stack) {
                        if (error.cause instanceof Error && error.cause.stack) {
                            logger.error(`${error.stack}\n\n${bold('Caused by:')}\n${error.cause.stack}\n`)
                        } else {
                            logger.error(error.stack + '\n')
                        }
                    } else {
                        logger.error(String(error) + '\n')
                    }
                }
            }
        }
    }
}
