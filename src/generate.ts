import type { Page, PDFOptions, ScreenshotOptions } from 'puppeteer'

import type { Logger } from './logger.js'
import type { OutputOptions } from './output.js'
import { attemptTask } from './runner.js'

export function createPdfTask(options: Omit<PDFOptions, keyof OutputOptions>) {
    return (page: Page) => {
        return async () => {
            try {
                return await page.pdf(options)
            } catch (err) {
                const message = err instanceof Error ? ': ' + err.message : ''
                // TODO error class
                throw new Error(`Failed to generate PDF${message}`, { cause: err })
            }
        }
    }
}

export function createScreenshotTask(options: Omit<ScreenshotOptions, keyof OutputOptions>) {
    return (page: Page) => {
        return async () => {
            try {
                return await page.screenshot(options)
            } catch (err) {
                const message = err instanceof Error ? ': ' + err.message : ''
                // TODO error class
                throw new Error(`Failed to generate screenshot${message}`, { cause: err })
            }
        }
    }
}

export function createGenerateFn(
    task: (page: Page) => () => Promise<Uint8Array>,
    opts: { maxAttempts: number; logger: Logger }
) {
    const { maxAttempts, logger } = opts
    return async (page: Page) => {
        const [buffer] = await attemptTask(task(page), maxAttempts, { logger })
        return buffer
    }
}
