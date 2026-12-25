import { dim, yellow } from 'kleur/colors'
import {
    Browser,
    HTTPRequest,
    HTTPResponse,
    Page,
    PDFOptions,
    PuppeteerLifeCycleEvent,
    ScreenshotOptions,
    Viewport
} from 'puppeteer'

import { closePage, newPage } from './browser.js'
import type { Logger } from './logger.js'
import type { PageOptions } from './options.js'
import { createOutputter, type Outputter, resolveOutputEntries, runOutputters, splitOutputOptions } from './output.js'
import { attemptTask } from './runner.js'

function cleanBaseUrl(url: URL) {
    let pathname = url.pathname
    if (!pathname.endsWith('/')) {
        pathname += '/'
    }
    return url.origin + pathname
}

function resolveLocation(location: string, baseUrl: URL | undefined): URL {
    try {
        if (location.startsWith('http:') || location.startsWith('https:') || location.startsWith('file:')) {
            // recognize full urls and file urls
            return new URL(location)
        } else if (baseUrl) {
            // treat the location as a path to append to baseUrl
            const baseHref = cleanBaseUrl(baseUrl)
            if (location.startsWith('/')) {
                location += '.'
            }
            const url = new URL(location, baseHref)
            if (url.href.startsWith(baseHref)) {
                return url
            } else {
                throw new Error('is outside of the base URL')
            }
        }
    } catch {
        // TODO error class
        throw new Error(`invalid location '${location}'`)
    }
    // TODO
    throw new Error('')
}

function cleanRedirectChain(locationsOrRequest: string[] | HTTPRequest, baseUrl: URL | undefined): string[] {
    const urls: string[] = []
    if (locationsOrRequest instanceof HTTPRequest) {
        urls.push(
            ...locationsOrRequest
                .redirectChain()
                .concat(locationsOrRequest)
                .map((r) => r.url())
        )
    } else {
        urls.push(...locationsOrRequest)
    }
    const base = baseUrl ? cleanBaseUrl(baseUrl) : null
    return urls.map((url) => (base && url.startsWith(base) ? url.slice(base.length - 1) : url))
}

function runHook<I extends unknown[], O>(name: string, hook: (...input: I) => O, ...params: I): O {
    try {
        return hook(...params)
    } catch (err) {
        throw new Error(`Failed to run ${name}`, { cause: err })
    }
}

class PageLoadFailed extends Error {
    name = 'PageLoadFailed' as const

    constructor(
        msg: string | null,
        locationsOrRequest: string[] | HTTPRequest,
        baseUrl: URL | undefined,
        options?: ErrorOptions
    ) {
        const locations = cleanRedirectChain(locationsOrRequest, baseUrl)

        let message = `Failed to load ${locations.join(' ➔ ')}`
        if (msg) {
            message += `: ${msg}`
        }
        super(message, options)
    }
}

interface LoadPageResult {
    status: number
    statusText: string
    redirectChain: string[]
}

export async function loadPage(
    page: Page,
    url: URL,
    opts: {
        baseUrl: URL | undefined
        beforeLoad: ((opts: { page: Page }) => Promise<void> | void) | undefined
        afterLoad: ((opts: { page: Page; response: HTTPResponse }) => Promise<void> | void) | undefined
        waitUntil: PuppeteerLifeCycleEvent | PuppeteerLifeCycleEvent[] | undefined
        viewport: Viewport | undefined
        navTimeout: number | undefined
    }
): Promise<LoadPageResult> {
    const { baseUrl, beforeLoad, afterLoad, viewport, navTimeout, waitUntil } = opts

    if (page.url() !== 'about:blank' || page.isClosed()) {
        // TODO is this check necessary?
        throw new Error('internal error: loadPage expects a new page')
    }

    if (viewport) {
        // this is useful for example when loading images
        // where the browser may choose what image to load based on viewport size/density
        await page.setViewport(viewport)
    }

    if (navTimeout !== undefined) {
        page.setDefaultNavigationTimeout(navTimeout)
    }

    if (beforeLoad) {
        await runHook('beforeLoad', beforeLoad, { page })
    }

    const res = await new Promise<HTTPResponse | null>((resolve, reject) => {
        // this handles the following 3 cases separately
        // 1. request failed
        // 2. responds with error code
        // 3. response ok

        page.on('requestfailed', (req) => {
            if (req.isNavigationRequest()) {
                const failure = req.failure()
                if (failure) {
                    reject(new PageLoadFailed(failure.errorText, req, baseUrl))
                }
            }
        })

        page.waitForNavigation({ waitUntil: 'domcontentloaded' })
            .then((res) => {
                if (res && !res.ok()) {
                    resolve(res)
                }
            })
            .catch(() => {
                return
            })

        page.goto(url.href, { waitUntil })
            .then((res) => {
                resolve(res)
            })
            .catch((err: unknown) => {
                const message = err instanceof Error ? err.message : null
                reject(new PageLoadFailed(message, [url.href], baseUrl, { cause: err }))
            })
    })

    if (res === null) {
        throw new PageLoadFailed(`did not navigate`, [url.href], baseUrl)
    } else if (res.status() >= 400) {
        throw new PageLoadFailed(`${res.status().toFixed()} ${res.statusText()}`, res.request(), baseUrl)
    }

    if (afterLoad) {
        await runHook('afterLoad', afterLoad, { page, response: res })
    }

    return {
        status: res.status(),
        statusText: res.statusText(),
        redirectChain: cleanRedirectChain(res.request(), baseUrl)
    }
}

type NonOptional<T> = {
    [K in keyof T & {}]: T[K]
}

async function resolvePageOutputters(
    page: Page,
    pageOptions: Pick<PageOptions, 'pdf' | 'screenshot' | 'throwOnFail'>,
    ctx: { logger: Logger; maxAttempts: number }
) {
    const { pdf, screenshot, throwOnFail } = pageOptions
    const { logger, maxAttempts } = ctx
    const outputters: Outputter[] = []
    const pdfOutputs = await resolveOutputEntries<PDFOptions>(pdf, { page, logger }, { throwOnFail })
    for (const p of pdfOutputs) {
        const { output, options } = splitOutputOptions(p)
        outputters.push(
            createOutputter({
                ...output,
                generate: async (page) => {
                    const [buffer] = await attemptTask(
                        async () => {
                            try {
                                return await page.pdf(options)
                            } catch (err) {
                                const message = err instanceof Error ? ': ' + err.message : ''
                                throw new Error(`Failed to generate PDF${message}`, { cause: err })
                            }
                        },
                        maxAttempts,
                        { logger }
                    )
                    return buffer
                },
                extname: 'pdf'
            })
        )
    }
    const screenshotOutputs = await resolveOutputEntries<ScreenshotOptions>(
        screenshot,
        { page, logger },
        { type: 'png', throwOnFail }
    )
    for (const s of screenshotOutputs) {
        const { output, options } = splitOutputOptions(s)
        const extname = options.type === 'jpeg' ? 'jpg' : (options.type ?? 'png')
        outputters.push(
            createOutputter({
                ...output,
                generate: async (page) => {
                    const [buffer] = await attemptTask(
                        async () => {
                            try {
                                return await page.screenshot(options)
                            } catch (err) {
                                const message = err instanceof Error ? ': ' + err.message : ''
                                throw new Error(`Failed to generate screenshot${message}`, { cause: err })
                            }
                        },
                        maxAttempts,
                        { logger }
                    )
                    return buffer
                },
                extname
            })
        )
    }
    // TODO add `PageOptions.outputs`
    return outputters
}

export interface PageResult {
    outPaths: string[]
}

export async function processPage(
    location: string,
    pageOptions: NonOptional<PageOptions>,
    opts: {
        outDir: URL
        baseUrl: URL
        browser: Browser
        logger: Logger
        signal?: AbortSignal
    }
): Promise<PageResult> {
    const { outDir, browser, baseUrl, logger, signal } = opts
    signal?.throwIfAborted()

    const url = resolveLocation(location, baseUrl)

    logger.debug(`starting processing of ${url.href}`)

    const maxAttempts = Math.max(pageOptions.maxRetries ?? 0, 0) + 1

    // 1. load page
    const [{ page, redirectChain }, loadAttempt] = await attemptTask(
        async () => {
            const page = await newPage(browser, { isolated: pageOptions.isolated })
            try {
                // TODO before/afterLoad
                const result = await loadPage(page, url, {
                    ...pageOptions,
                    baseUrl,
                    beforeLoad: undefined,
                    afterLoad: undefined
                })
                return { page, ...result }
            } catch (err) {
                await closePage(page)
                throw err
            }
        },
        maxAttempts,
        { logger }
    )
    const loadAttemptInfo =
        loadAttempt.attempt > 1
            ? yellow(` (attempt ${loadAttempt.attempt.toFixed()}/${loadAttempt.maxAttempts.toFixed()})`)
            : ''
    logger.info(`Loaded ${redirectChain.join(' ➔ ')} ${dim(`+${loadAttempt.duration.toFixed()}ms`)}${loadAttemptInfo}`)

    // TODO emulate media

    // 2. generate outputs
    const outputters = await resolvePageOutputters(page, pageOptions, { logger, maxAttempts })
    const outPaths = await runOutputters(outputters, { outDir, page, logger, index: 0 })

    return {
        outPaths
    }
}
