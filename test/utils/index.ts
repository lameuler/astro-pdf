import { Mock, vi } from 'vitest'

import { mkdir } from 'node:fs/promises'
import * as path from 'node:path'
import { AstroIntegrationLogger, build, preview, type AstroInlineConfig, type PreviewServer } from 'astro'
import PDFParser, { Output } from 'pdf2json'

export interface TestFixture {
    root: string
    resolveOutput: (p?: string) => string
    build: (config?: AstroInlineConfig) => Promise<void>
    preview: (config?: AstroInlineConfig, restart?: boolean) => Promise<PreviewServer>
    previewUrl: string | undefined
    previewServer: PreviewServer | undefined
}

export function loadFixture(fixture: string) {
    const root = path.resolve('./test', 'fixtures', fixture)

    const self: TestFixture = {
        root,
        resolveOutput: (p) => path.resolve(root, './dist', p ?? ''),
        build: async (config) => {
            await build({
                logLevel: 'silent',
                mode: 'production',
                ...config,
                // override root and outDir options
                root,
                outDir: self.resolveOutput()
            })
        },
        preview: async (config, restart = false) => {
            if (self.previewServer) {
                if (restart) {
                    await self.previewServer.closed()
                } else {
                    return self.previewServer
                }
            }
            const server = await preview({
                logLevel: 'silent',
                mode: 'production',
                ...config,
                root
            })
            void server.closed().then(() => {
                self.previewServer = undefined
                self.previewUrl = undefined
            })
            self.previewServer = server
            self.previewUrl = 'http://' + (server.host ?? 'localhost') + ':' + server.port
            return server
        },
        previewUrl: undefined,
        previewServer: undefined
    }
    return self
}

export function parsePdf(path: string) {
    const parser = new PDFParser()
    const promise = new Promise<Output>((resolve, reject) => {
        parser.on('pdfParser_dataReady', (data) => {
            resolve(data)
        })
        parser.on('pdfParser_dataError', (err) => {
            reject(err instanceof Error ? err : err.parserError)
        })
    })
    // instead of awaiting this function, await the pdfParser_dataReady event
    void parser.loadPDF(path)
    return promise
}

interface MockedLogger {
    label: string
    fork: Mock<(label: string) => MockedLogger>
    info: Mock<(message: string) => void>
    warn: Mock<(message: string) => void>
    error: Mock<(message: string) => void>
    debug: Mock<(message: string) => void>
}

export interface Logger extends AstroIntegrationLogger {
    fork: Mock<(label: string) => Logger>
    info: Mock<(message: string) => void>
    warn: Mock<(message: string) => void>
    error: Mock<(message: string) => void>
    debug: Mock<(message: string) => void>
}

export function makeLogger(): Logger {
    const logger: MockedLogger = {
        label: '',
        fork: vi.fn(() => logger),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn()
    }
    return logger as Logger
}

/**
 * creates a proxy of the object where only some properties are expected to be used
 * this can be used with coerceCall to provide partial parameters to functions
 */
export function partial<T extends object>(obj: T): T {
    return new Proxy(obj, {
        get(target, prop, receiver) {
            if (prop in target) {
                return Reflect.get(target, prop, receiver)
            }

            throw new Error(`property ${String(prop)} is not supported in the test environment`)
        }
    })
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function coerceCall<P extends unknown[], R>(fn: (...args: P) => R, ...args: unknown[]): R {
    return fn(...(args as P))
}

export function wait(timeout: number) {
    return new Promise((resolve) => setTimeout(resolve, timeout))
}

export async function makeTmpDir(parent: string) {
    // assume that UUID will never have collision
    const dir = path.resolve(parent, crypto.randomUUID())
    await mkdir(dir, { recursive: false })
    return dir
}
