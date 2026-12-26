import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

import { existsSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AstroIntegration } from 'astro'

import pdf from '../dist/index.js'
import { loadFixture, makeLogger, parsePdf, type TestFixture, type Logger, coerceCall, partial } from './utils/index.js'
import { start } from './utils/server.js'

describe('custom server', () => {
    let fixture: TestFixture
    let close: () => unknown

    beforeAll(async () => {
        fixture = loadFixture('custom-server')
        if (existsSync(resolve(fixture.root, 'node_modules/.astro'))) {
            await rm(resolve(fixture.root, 'node_modules/.astro'), {
                recursive: true
            })
        }
        await fixture.build({
            integrations: [
                pdf({
                    pages: {
                        '': true,
                        page: true
                    },
                    async server(config) {
                        const server = await start(new URL('dist/', config.root))
                        const address = server.address()
                        const url =
                            typeof address === 'object' ? new URL(`http://localhost:${address!.port}`) : undefined
                        close = vi.fn(() => server.stop())
                        return {
                            url,
                            close
                        }
                    }
                })
            ]
        })
    }, 30_000)

    test('close called once', () => {
        expect(close).toHaveBeenCalledOnce()
    })
    test('index generated', async () => {
        const data = await parsePdf(fixture.resolveOutput('index.pdf'))
        expect(data.Meta.Title).toBe('index.astro')
        const texts: string[] = []
        data.Pages[0].Texts.forEach((t) => {
            t.R.forEach((r) => texts.push(decodeURIComponent(r.T)))
        })
        expect(texts).toContain('index.astro')
        expect(texts).toContain('@test/custom-server')
    })
    test('page generated', async () => {
        const data = await parsePdf(fixture.resolveOutput('page.pdf'))
        expect(data.Meta.Title).toBe('page.astro')
        const texts: string[] = []
        data.Pages[0].Texts.forEach((t) => {
            t.R.forEach((r) => texts.push(decodeURIComponent(r.T)))
        })
        expect(texts).toContain('page.astro')
        expect(texts).toContain('@test/custom-server')
    })

    describe('no server', () => {
        let logger: Logger
        const root = new URL('./fixtures/tmp/no-server/', import.meta.url)

        beforeAll(async () => {
            const integration = pdf({
                server: false,
                pages: {
                    'https://example.com': 'example.pdf'
                }
            })

            logger = makeLogger()
            await coerceCall(
                integration.hooks['astro:config:done']!,
                partial({ config: partial({ root, cacheDir: new URL('node_modules/.astro', root) }), logger })
            )
            await coerceCall(
                integration.hooks['astro:build:done']!,
                partial({ dir: new URL('dist', root), pages: [], logger })
            )
        }, 15000)

        test('no warning or error', () => {
            expect(logger.warn).not.toHaveBeenCalled()
            expect(logger.error).not.toHaveBeenCalled()
        })

        test('file generated', async () => {
            const path = fileURLToPath(new URL('dist/example.pdf', root))
            const buffer = await readFile(path)
            expect(buffer.length).toBeGreaterThan(0)
        })
    })

    describe('server with empty return', () => {
        let logger: Logger
        const root = new URL('./fixtures/tmp/server-empty/', import.meta.url)

        beforeAll(async () => {
            const integration = pdf({
                server: () => ({}),
                pages: {
                    'https://example.com': 'example.pdf'
                }
            })

            logger = makeLogger()
            await coerceCall(
                integration.hooks['astro:config:done']!,
                partial({ config: partial({ root, cacheDir: new URL('node_modules/.astro', root) }), logger })
            )
            await coerceCall(
                integration.hooks['astro:build:done']!,
                partial({ dir: new URL('dist', root), pages: [], logger })
            )
        }, 15000)

        test('warning', () => {
            expect(logger.warn).toHaveBeenCalled()
            expect(logger.error).not.toHaveBeenCalled()
        })

        test('file generated', async () => {
            const path = fileURLToPath(new URL('dist/example.pdf', root))
            const buffer = await readFile(path)
            expect(buffer.length).toBeGreaterThan(0)
        })
    })

    describe('server with error', () => {
        let logger: Logger
        let integration: AstroIntegration
        const root = new URL('./fixtures/tmp/server-error/', import.meta.url)

        beforeAll(async () => {
            integration = pdf({
                server: () => {
                    throw new Error('failed to start server')
                },
                pages: {
                    'https://example.com': 'example.pdf'
                }
            })

            logger = makeLogger()
            await coerceCall(
                integration.hooks['astro:config:done']!,
                partial({ config: partial({ root, cacheDir: new URL('node_modules/.astro', root) }), logger })
            )
        }, 15000)

        test('throws error', async () => {
            expect(logger.warn).not.toHaveBeenCalled()
            const promise = coerceCall(
                integration.hooks['astro:build:done']!,
                partial({ dir: new URL('dist', root), pages: [], logger })
            )
            await expect(promise).rejects.toThrow('error when setting up server')
            expect(logger.warn).not.toHaveBeenCalled()
        })

        test('no files generated', async () => {
            let result: string[]
            try {
                result = await readdir(fileURLToPath(new URL('dist', root)))
            } catch {
                result = []
            }
            expect(result.length).toBe(0)
        })
    })

    afterAll(async () => {
        const root = new URL('./fixtures/tmp/', import.meta.url)
        await rm(fileURLToPath(root), { recursive: true, force: true })
    })
})
