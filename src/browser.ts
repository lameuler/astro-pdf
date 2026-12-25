import { launch } from 'puppeteer'
import type { Browser, LaunchOptions, Page } from 'puppeteer'

import type { Logger } from './logger.js'

export async function launchBrowser(opts: {
    launch?: LaunchOptions | (() => Promise<Browser>)
    afterLaunch?: (opts: { browser: Browser; logger: Logger }) => void | Promise<void>
    logger: Logger
}): Promise<Browser> {
    const { afterLaunch, logger } = opts
    const browser = typeof opts.launch === 'function' ? await opts.launch() : await launch(opts.launch)
    logger.info(`launched browser ${await browser.version()}`)
    if (afterLaunch) {
        await afterLaunch({ browser, logger })
    }
    return browser
}

export interface NewPageOptions {
    isolated?: boolean
}

export async function newPage(browser: Browser, opts: NewPageOptions): Promise<Page> {
    const { isolated } = opts
    if (isolated) {
        const context = await browser.createBrowserContext()
        return await context.newPage()
    } else {
        return await browser.newPage()
    }
}

export async function closePage(page: Page): Promise<void> {
    // TODO error handling & debug logging
    await page.close()
    if (page.browser().defaultBrowserContext() !== page.browserContext()) {
        await page.browserContext().close()
    }
}
