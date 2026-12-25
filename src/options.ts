import type { AstroConfig } from 'astro'
import type {
    Page,
    PDFOptions,
    ScreenshotOptions,
    LaunchOptions,
    PuppeteerLifeCycleEvent,
    Viewport,
    Browser
} from 'puppeteer'

import type { OutputEntries, OutputOptions, Outputter } from './output.js'

/**
 * Specifies options for `astro-pdf`.
 */
export interface Options {
    /**
     * Specifies which pages in the site to convert to PDF and the options for each page.
     *
     * @remarks
     * This is the only required option.
     */
    pages: PagesFunction | PagesMap
    /**
     * Set the maximum number of pages to load and process at once.
     *
     * @remarks
     * By default, all pages will be loaded in parallel, which may result in a Puppeteer navigation timeout if there are too many pages.
     * If set to `null` or `undefined`, there will be no limit (which is the default behaviour).
     */
    maxConcurrent?: number | null
    /**
     * Options to pass to {@link https://pptr.dev/api/puppeteer.puppeteernode.launch | Puppeteer `launch`} for launching the browser.
     */
    launch?: LaunchOptions
    /**
     * Function to launch a custom server which will be used to serve the built pages.
     *
     * @remarks
     * By default, {@link https://docs.astro.build/en/reference/cli-reference/#astro-preview | `astro preview` } will be used.
     * However, if you are using an adapter, you will likely need to use a custom server as currently only the {@link https://docs.astro.build/en/guides/integrations-guide/node/ | `@astrojs/node` adapter} supports `astro preview`.
     *
     * The `server` function will be called with the project's {@link https://docs.astro.build/en/reference/configuration-reference/ | Astro config}.
     *
     * This can also be set to `false` to not run any server. If `server` is set to `false` or returns no URL, then only pages with a full URL specified for the location in {@link PagesMap | `PagesMap`} will work.
     *
     * @returns
     * The URL of the server, and optionally a function to close the server. Note that only the origin of the URL will be used.
     */
    server?: ((config: AstroConfig) => ServerOutput | Promise<ServerOutput>) | false
    // TODO change how pdf and screenshot are handled
    /**
     * Default options to use for each page.
     *
     * @remarks
     * This will override the default options of {@link PageOptions | `PageOptions`}.
     */
    baseOptions?: Partial<PageOptions>
    /**
     * Set to `false` to prevent `astro-pdf` from throwing any errors.
     *
     * @remarks
     * This will cause `astro-pdf` to exit gracefully when it encounters errors, instead of the default behaviour of causing the whole Astro build to fail.
     */
    throwErrors?: boolean
    /**
     * Callback to run before `astro-pdf` has started running anything, but after the Astro build has completed.
     *
     * @remarks
     * The function will be called with the file URL of the output directory.
     *
     * @param dir - The file URL of the output directory
     */
    runBefore?: (dir: URL) => void | Promise<void>
    /**
     * Callback to run after `astro-pdf` has finishing running and has generated all the PDFs.
     *
     * @remarks
     * The function will be called with the file URL of the output directory, and a list of the pathnames of the generated PDFs.
     *
     * The full file URL of each PDF can be resolved using the URL constructor:
     *
     * ```ts
     * const pdfUrl = new URL(pathnames[0], dir)
     * ```
     *
     * @param dir - The file URL of the output directory
     * @param pathnames - Array of the pathnames of PDF files generated
     */
    runAfter?: (dir: URL, pathnames: string[]) => void | Promise<void>
    /**
     * Receives the {@link https://pptr.dev/api/puppeteer.browser | Puppeteer `Browser`} after it is launched.
     *
     * @remarks
     * This can be used to configure the browser before any pages are processed.
     *
     * @param browser - The {@link https://pptr.dev/api/puppeteer.browser | Puppeteer `Browser`} used by `astro-pdf`
     */
    browserCallback?: (browser: Browser) => void | Promise<void>
}

// TODO need to relook at the default behaviours for entries
// TODO `true` doesnt make sense anymore since `path` cannot be `true` anymore
// TODO `string` maybe also not. perhaps keep but have warning
/**
 * Defines the options for generating a single PDF file in a {@link PagesMap | `PagesMap`} or {@link PagesFunction | `PagesFunction`}.
 *
 * @remarks
 * This is a type alias to allow more flexibility when defining page options.
 *
 * `PagesEntry` can be an object to specify {@link PageOptions | `PageOptions`}.
 * Any missing options will inherit from the {@link Options.baseOptions | `baseOptions`} if given, otherwise the default options of `PageOptions` will be used.
 *
 * If a `PagesEntry` is a `string`, it will be used as the {@link OutputOptions.path | `path`} option for generating a PDF.
 *
 * If it is `true`, then the page will be generated completely using the base or default options.
 *
 * If it is falsy (i.e. `null`, `undefined`, or `false`), then it will be ignored and no PDF file will be generated.
 */
export type PagesEntry = Partial<PageOptions> | string | boolean | null | undefined

/**
 * Defines the pages generated by `astro-pdf` using a callback, rather than listing all the pages in {@link PagesMap | `PagesMap`}.
 *
 * @remarks
 * The callback will be called with each of the pathnames of the pages generated by Astro, and should return the options of the PDF file(s) to generate.
 * If the return value is falsy, then no PDF files will be generated for that page. See {@link PagesEntry | `PagesEntry`} for more details.
 *
 * The pathnames are normalised to have a leading slash. Whether the pathnames have a trailing slash will depend on {@link https://docs.astro.build/en/reference/configuration-reference/#buildformat | `build.format`} in your Astro config.
 *
 * Using `PagesFunction` alone will only allow generated PDF files from pages which are within your Astro site.
 * For more flexibility, instead use the `fallback` option in {@link PagesMap | `PagesMap`} to define a `PagesFunction` in addition to the other locations, which can include other websites.
 *
 * @example
 * ```js
 * {
 *     pages: (pathname) => {
 *         if (pathname === '/specific/page') {
 *             return {
 *                 path: 'specific-page.pdf',
 *                 throwOnFail: true
 *             }
 *         }
 *         if (pathname.startsWith('/documents/')) {
 *             return `/generated/${pathname.substring(11)}.pdf`
 *         }
 *     }
 * }
 * ```
 */
export type PagesFunction = (pathname: string) => PagesEntry | PagesEntry[]

/**
 * Specifies the locations of pages to use for generating PDF files.
 *
 * @remarks
 * The locations can be absolute pathnames to use pages within your Astro site, or full URLs for using other websites.
 *
 * Optionally provide a `fallback` {@link PagesFunction | `PagesFunction`} which will be called with the pagenames of pages generated by Astro which are not already in the map.
 *
 * If the pathname is in the map, but the maps to `null`, `undefined`, or an empty array, it will treated as if it is not in the map, meaning the pathname will still be passed to `fallback`. If the pathname maps to `false`, then the page is skipped.
 *
 * @example
 * ```js
 * {
 *     pages: {
 *         'https://example.com': 'example.pdf',
 *         '/specific/page': [
 *             {
 *                 path: 'specific-page.pdf'
 *             },
 *             {
 *                 path: 'specific-page-screen.pdf',
 *                 screen: true,
 *                 pdf: {
 *                     printBackground: true
 *                 }
 *             }
 *         ],
 *         '/documents/dynamic': false, // will not be passed to fallback
 *         fallback: (pathname) => {
 *             if (pathname.startsWith('/documents/')) {
 *                 return `/generated/${pathname.substring(11)}.pdf`
 *             }
 *         }
 *     }
 * }
 * ```
 *
 * Given the following project structure:
 *
 * ```
 * pages/
 * ├── documents/
 * │   ├── index.astro
 * │   ├── static1.astro
 * │   ├── static2.astro
 * │   └── dynamic.astro
 * ├── specific/
 * │   └── page.astro
 * └── other/
 *     └── page.astro
 * ```
 *
 * The above config will generate:
 *
 * ```
 * example.pdf
 * specific-page.pdf
 * specific-page-screen.pdf
 * generated/
 * ├── static1.pdf
 * └── static2.pdf
 * ```
 *
 * with the `fallback` function being called with:
 *
 * ```
 * /documents
 * /documents/static1
 * /documents/static2
 * /other/page
 * ```
 *
 * assuming that your {@link https://docs.astro.build/en/reference/configuration-reference/#buildformat | `build.format`} is set to `file`.
 */
export type PagesMap = Record<string, PagesEntry | PagesEntry[]> & {
    fallback?: PagesFunction
}

/**
 * Specifies options for generating each PDF.
 *
 * @remarks
 * All options are optional when specifying pages in a {@link PagesMap | `PagesMap`} or {@link PagesFunction | `PagesFunction`}.
 * See {@link PagesEntry | `PagesEntry`} for more details.
 *
 * {@link Options.baseOptions | `baseOptions`} can be used to specify options to apply to all pages, otherwise the default options will be used for options which are not specified.
 */
export interface PageOptions {
    /**
     * Use the CSS {@link https://developer.mozilla.org/en-US/docs/Web/CSS/@media#media_types | `screen` media type} instead of the default `print`.
     *
     * @remarks
     * This is set before `callback` is run.
     *
     * @defaultValue `false`
     */
    screen?: boolean
    /**
     * Used when Puppeteer is loading the page in {@link https://pptr.dev/api/puppeteer.page.goto | `Page.goto`}.
     *
     * @defaultValue `'networkidle2'`
     */
    waitUntil?: PuppeteerLifeCycleEvent | PuppeteerLifeCycleEvent[]
    /**
     * {@link https://pptr.dev/api/puppeteer.page.setviewport | Set the viewport} for Puppeteer.
     *
     * @remarks
     * This may be useful to set `deviceScaleFactor`.
     * Read {@link https://github.com/puppeteer/puppeteer/issues/3910 | this Puppeteer issue} for more info.
     */
    viewport?: Viewport
    /**
     * {@link https://pptr.dev/api/puppeteer.page.setdefaultnavigationtimeout | Set the default navigation timeout} (in milliseconds) for Puppeteer.
     *
     * @remarks
     * This timeout applies when the page and all its contents are being loaded.
     * A separate timeout is used when generating the PDF after the page is loaded. This can be set using the {@link pdf | `pdf` option}.
     *
     * The default used by Puppeteer is 30 seconds. This can be set to 0 to have no timeout.
     */
    navTimeout?: number
    /**
     * Specifies PDF file(s) to generate. Each PDF is described by an object
     * including the path and {@link https://pptr.dev/api/puppeteer.pdfoptions | other options to pass to Puppeteer}.
     * Alternatively, a string can be used as a short form to specify the output path of the PDF.
     * 
     * To specify the output path, you can either provide a string,
     * or a function to dynamically set the path based on the page or PDF contents,
     * and can return `false` to skip the output.
     * 
     * See {@link OutputOptions | `OutputOptions`} for more details on the astro-pdf specific options,
     * including a callback to run before output generation and error handling options.
     *
     * @remarks
     * If you pass a callback, it will be called with the {@link https://pptr.dev/api/puppeteer.page | Puppeteer `Page`} once it is loaded.
     * You can use this to dynamically specify the outputs based on the page contents.
     */
    pdf?: OutputEntries<(PDFOptions & OutputOptions) | string | undefined>
    /**
     * Specifies screenshot(s) to generate. Each screenshot is described by an object
     * including the path and {@link https://pptr.dev/api/puppeteer.screenshotoptions | other options to pass to Puppeteer}.
     * Alternatively, a string can be used as a short form to specify the output path of the screenshot.
     * 
     * To specify the output path, you can either provide a string,
     * or a function to dynamically set the path based on the page or image contents,
     * and can return `false` to skip the output.
     * 
     * See {@link OutputOptions | `OutputOptions`} for more details on the astro-pdf specific options,
     * including a callback to run before output generation and error handling options.
     *
     * @remarks
     * If you pass a callback, it will be called with the {@link https://pptr.dev/api/puppeteer.page | Puppeteer `Page`} once it is loaded.
     * You can use this to dynamically specify the outputs based on the page contents.
     */
    screenshot?: OutputEntries<(ScreenshotOptions & OutputOptions) | string | undefined>
    /**
     * Specifies custom {@link Outputter | outputter functions } to generate outputs for the page.
     * 
     * These can be used to generate any output from the page beyond the built-in
     * {@link PageOptions.pdf | pdf} and {@link PageOptions.screenshot | screenshot} outputs
     */
    outputs?: Outputter[]
    /**
     * The maximum number of times to retry loading and processing a page if there is an error.
     *
     * @defaultValue `0`
     */
    maxRetries?: number
    /**
     * Set to throw errors encountered when loading and processing the page.
     *
     * @remarks
     * This will cause the build of your site to fail when `astro-pdf` fails to generate the PDF for the page if {@link Options.throwErrors | `Options.throwErrors`} is set to `true` (which is the default).
     *
     * By default, errors for failed pages will be logged and the Astro build will still successfully complete.
     *
     * @defaultValue `false`
     */
    throwOnFail?: boolean
    /**
     * If set to `true`, a new {@link https://pptr.dev/api/puppeteer.browsercontext | `BrowserContext`} will be created every time the page is loaded.
     *
     * @remarks
     * This is like opening the page in a new incognito window, and `isolated` pages will not share any cookies or cache with the other pages.
     *
     * Otherwise, all other pages (with `isolated: false`) will be opened in the same browser context.
     *
     * @defaultValue `false`
     */
    isolated?: boolean
    /**
     * Receives a {@link https://pptr.dev/api/puppeteer.page | Puppeteer `Page`} before any navigation is done.
     *
     * @remarks
     * This can be used, for example, to {@link https://pptr.dev/api/puppeteer.page.setuseragent | set the user agent},
     * or {@link https://pptr.dev/api/puppeteer.page.setextrahttpheaders | HTTP headers} for the request.
     *
     * Note that the contents of the page will not be available as this is run before the page is loaded.
     * If you need to access or modify the page contents, use the {@link afterLoad | `afterLoad` option }
     *
     * @param page - The {@link https://pptr.dev/api/puppeteer.page | Puppeteer `Page`}
     */
    beforeLoad?: (page: Page) => void | Promise<void>
    /**
     * @deprecated
     * Alias for {@link beforeLoad}
     */
    preCallback?: PageOptions['beforeLoad']
    /**
     * Receives a {@link https://pptr.dev/api/puppeteer.page | Puppeteer `Page`} after the page has loaded.
     *
     * @remarks
     * This callback is run right after the page is loaded and before any outputs are generated.
     *
     * This can be used to modify the loaded page before any outputs are generated, for example to remove certain elements, or {@link https://ler.quest/astro-pdf/loading-images/#lazily-loaded-images | eagerly load all images}.
     *
     * @param page - The {@link https://pptr.dev/api/puppeteer.page | Puppeteer `Page`}
     */
    afterLoad?: (page: Page) => void | Promise<void>
    /**
     * @deprecated
     * Alias for {@link afterLoad}
     */
    callback?: PageOptions['afterLoad']
}

/**
 * The return type of the {@link Options.server | `server` option}.
 */
export interface ServerOutput {
    /**
     * The URL of the server.
     *
     * @remarks
     * Only the origin of the server (e.g. `http://localhost:4321`) will be used.
     *
     * If the URL is undefined, `astro-pdf` will not attempt to load local pages.
     */
    url?: URL
    /**
     * Function to close the server.
     *
     * @remarks
     * This will be called after `astro-pdf` has finished loading and processing all pages.
     *
     * If the function returns a promise, it will be awaited. Otherwise the return value is ignored.
     */
    close?: () => void | Promise<void>
}

type NonOptional<T> = {
    [K in keyof T & {}]: T[K]
}

// the deprecated properties should be removed when resolving page options
export type ResolvedPageOptions = Omit<NonOptional<PageOptions>, 'callback' | 'preCallback'>

export const defaultPageOptions = {
    screen: false,
    waitUntil: 'networkidle2',
    maxRetries: 0,
    throwOnFail: false,
    isolated: false,
    navTimeout: undefined,
    viewport: undefined,
    pdf: undefined,
    screenshot: undefined,
    outputs: undefined,
    beforeLoad: undefined,
    afterLoad: undefined
} satisfies ResolvedPageOptions

export type CleanedMap = Record<string, Exclude<PagesEntry, null | undefined>[]>

export function mergePages(builtPages: { pathname: string }[], pages: PagesFunction | PagesMap) {
    const map: CleanedMap = {}
    if (typeof pages === 'object') {
        for (const key in pages) {
            if (key !== 'fallback') {
                const url = new URL(key, 'base://')
                const options = pages[key]
                const arr = Array.isArray(options) ? options : [options]
                const result: CleanedMap[string] = []
                for (const opts of arr) {
                    if (opts !== null && opts !== undefined) {
                        result.push(opts)
                    }
                }
                if (result.length > 0) {
                    const cleanKey =
                        url.protocol === 'http:' || url.protocol === 'https:' ? url.href : url.pathname + url.search
                    // it is possible for there to be duplicate keys as the original key is cleaned/normalized
                    // e.g. '/path' and 'path' are both valid keys which will both become '/path'
                    if (cleanKey in map) {
                        map[cleanKey].push(...result)
                    } else {
                        map[cleanKey] = result
                    }
                }
            }
        }
    }
    const locations = new Set<string>(Object.keys(map))

    for (const { pathname } of builtPages) {
        locations.add(new URL(pathname, 'base://').pathname)
    }

    const fallback =
        (typeof pages === 'function' ? pages : pages.fallback) ??
        function () {
            return
        }

    return { map, fallback, locations: Array.from(locations) }
}

export function getPageOptions(
    location: string,
    baseOptions: ResolvedPageOptions,
    map: CleanedMap,
    fallback: PagesFunction
): ResolvedPageOptions[] {
    const pageOptions = map[location] ?? fallback(location)
    const arr = Array.isArray(pageOptions) ? pageOptions : [pageOptions]
    const result: ResolvedPageOptions[] = []
    for (const opts of arr) {
        if (opts) {
            const partial = typeof opts === 'object' ? opts : typeof opts === 'string' ? { path: opts } : {}
            // TODO extract out the deprecated alias properties: preCallback callback
            // TODO and log depr warning + assign it back to beforeLoad afterLoad
            const options = {
                ...baseOptions,
                ...partial
            }
            result.push(options)
        }
    }
    return result
}

export function defaultPathFunction(path: string) {
    return (url: URL) => {
        const pathname = url.pathname.replace(/\/+$/, '') || '/index'
        return path.replace('[pathname]', pathname)
    }
}
