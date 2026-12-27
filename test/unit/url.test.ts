import { describe, expect, it } from 'vitest'

import { CDPSession, Frame, HTTPRequest, HTTPResponse, Protocol, ResourceType } from 'puppeteer'

import { cleanBaseUrl, cleanRedirectChain, resolveLocation } from '../../src/utils/url.js'

describe('cleanBaseUrl', () => {
    it('preserves url origin', () => {
        expect(cleanBaseUrl(new URL('https://username:password@example.com:1234'))).toBe('https://example.com:1234/')
    })

    it('removes hash and query', () => {
        expect(cleanBaseUrl(new URL('http://example.com/hello?a=b&c=d#hi/'))).toBe('http://example.com/hello/')
    })

    it('ensures trailing slash', () => {
        expect(cleanBaseUrl(new URL('http://localhost:12345'))).toBe('http://localhost:12345/')
        expect(cleanBaseUrl(new URL('https://example.com/path :'))).toBe('https://example.com/path%20:/')
        // this is a bit weird but cleanBaseUrl expects that the url is a directory
        expect(cleanBaseUrl(new URL('https://example.com/something/index.php'))).toBe(
            'https://example.com/something/index.php/'
        )
    })

    it('works with file urls', () => {
        expect(cleanBaseUrl(new URL('file:///Users/user/path/to/dir?sort=a-z#index.html'))).toBe(
            'file:///Users/user/path/to/dir/'
        )
        expect(cleanBaseUrl(new URL('file:///c:/path/folder'))).toBe('file:///c:/path/folder/')
        expect(cleanBaseUrl(new URL('file://server/path'))).toBe('file://server/path/')
        expect(cleanBaseUrl(new URL('file://example.com/C:/path/File.txt'))).toBe(
            'file://example.com/C:/path/File.txt/'
        )
    })

    it('throws for unexpected protocol', () => {
        expect(() => cleanBaseUrl(new URL('ftp://username:password@example.com:1234/path'))).toThrow(
            'unexpected url protocol'
        )
        expect(() => cleanBaseUrl(new URL('chrome://version'))).toThrow('unexpected url protocol')
    })
})

describe('resolveLocation', () => {
    it('recognizes http/https and file urls', () => {
        expect(resolveLocation('https://example.com/hello/there?utm=none#section', undefined).href).toBe(
            'https://example.com/hello/there?utm=none#section'
        )
        expect(resolveLocation('http://localhost:12345?hello =#world', new URL('https://example.com')).href).toBe(
            'http://localhost:12345/?hello%20=#world'
        )
        expect(resolveLocation('file://server/path', undefined).href).toBe('file://server/path')
        expect(resolveLocation('file:///C:/path/to/file.html', undefined).href).toBe('file:///C:/path/to/file.html')
    })

    it('throws for invalid URLs', () => {
        expect(() => resolveLocation('http:???', undefined)).toThrow('invalid URL')
        expect(() => resolveLocation('https://example.com:abcd', undefined)).toThrow('invalid URL')
        expect(() => resolveLocation('https://example.com:abcd', undefined)).toThrow('invalid URL')
    })

    it('treats other urls as paths', () => {
        expect(resolveLocation('chrome://version', new URL('https://example.com')).href).toBe(
            'https://example.com/chrome://version'
        )
    })

    it('appends location to baseUrl path', () => {
        expect(resolveLocation('/somewhere?a=b#c', new URL('https://example.com/path/to')).href).toBe(
            'https://example.com/path/to/somewhere?a=b#c'
        )
        expect(resolveLocation('some/where?a=b#c', new URL('https://example.com/path/to')).href).toBe(
            'https://example.com/path/to/some/where?a=b#c'
        )
        expect(resolveLocation('../../path/to/somewhere?a=b#c', new URL('https://example.com/path/to')).href).toBe(
            'https://example.com/path/to/somewhere?a=b#c'
        )

        expect(resolveLocation('file.txt?raw', new URL('file:///some/path/to')).href).toBe(
            'file:///some/path/to/file.txt?raw'
        )
        expect(resolveLocation('../../b', new URL('file:///C:/')).href).toBe('file:///C:/b')
        expect(resolveLocation('/D:', new URL('file:///C:')).href).toBe('file:///C:/D:')
    })

    it('throws if location resolves outside baseUrl', () => {
        expect(() => resolveLocation('../', new URL('https://example.com/a'))).toThrow('outside of the base URL')
        expect(() => resolveLocation('/somewhere/../../else', new URL('https://example.com/a'))).toThrow(
            'outside of the base URL'
        )
        expect(() => resolveLocation('/somewhere/../../else', new URL('file:///path/to'))).toThrow(
            'outside of the base URL'
        )
        expect(() => resolveLocation('../../C:/folder/file', new URL('file:///C:/folder'))).toThrow(
            'outside of the base URL'
        )
    })

    it('throws if location is not full url but no baseUrl', () => {
        expect(() => resolveLocation('/', undefined)).toThrow('not a full URL but no base URL')
        expect(() => resolveLocation('ftp://username:password@example.com:1234/path', undefined)).toThrow(
            'not a full URL but no base URL'
        )
    })
})

describe('cleanRedirectChain', () => {
    it('strips base URL', () => {
        expect(
            cleanRedirectChain(
                ['http://example.com/base/', 'https://example.com/base/file.txt', 'https://example.com/based'],
                new URL('https://example.com/base')
            ).join(' ')
        ).toBe('http://example.com/base/ /file.txt https://example.com/based')
    })
    it('works with HTTPRequest', () => {
        const req = new MockHTTPRequest('http://localhost:1234', [
            'http://localhost:1234/some/d',
            'http://localhost:12345'
        ])
        expect(cleanRedirectChain(req, new URL('http://localhost:1234')).join(' ')).toBe(
            '/some/d http://localhost:12345/ /'
        )
    })
})

class MockHTTPRequest extends HTTPRequest {
    #url: string
    #redirectChain: HTTPRequest[] = []
    constructor(url: string, redirectChain?: string[]) {
        super()
        // this should simulate how page.url() is formatted
        this.#url = new URL(url).href
        if (redirectChain) {
            this.#redirectChain.push(...redirectChain.map((r) => new MockHTTPRequest(r)))
        }
    }
    url(): string {
        return this.#url
    }
    redirectChain(): HTTPRequest[] {
        return this.#redirectChain
    }
    get client(): CDPSession {
        throw new Error('Method not implemented.')
    }
    resourceType(): ResourceType {
        throw new Error('Method not implemented.')
    }
    method(): string {
        throw new Error('Method not implemented.')
    }
    postData(): string | undefined {
        throw new Error('Method not implemented.')
    }
    hasPostData(): boolean {
        throw new Error('Method not implemented.')
    }
    fetchPostData(): Promise<string | undefined> {
        throw new Error('Method not implemented.')
    }
    headers(): Record<string, string> {
        throw new Error('Method not implemented.')
    }
    response(): HTTPResponse | null {
        throw new Error('Method not implemented.')
    }
    frame(): Frame | null {
        throw new Error('Method not implemented.')
    }
    isNavigationRequest(): boolean {
        throw new Error('Method not implemented.')
    }
    initiator(): Protocol.Network.Initiator | undefined {
        throw new Error('Method not implemented.')
    }
    failure(): { errorText: string } | null {
        throw new Error('Method not implemented.')
    }
}
