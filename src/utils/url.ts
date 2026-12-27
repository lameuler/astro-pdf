import { HTTPRequest } from 'puppeteer'

// TODO actually use this
export function cleanBaseUrl(url: URL) {
    let pathname = url.pathname
    if (!pathname.endsWith('/')) {
        pathname += '/'
    }
    // url origin is only guaranteed to be protocol://host:[port] for ftp:, http:, https:, ws:, and wss: protocols
    if (url.protocol === 'http:' || url.protocol === 'https:') {
        return url.origin + pathname
    } else if (url.protocol === 'file:') {
        return 'file://' + url.host + pathname
    }
    throw new Error(`unexpected url protocol for ${url.href}`)
}

export function resolveLocation(location: string, baseUrl: URL | undefined): URL {
    if (location.startsWith('http:') || location.startsWith('https:') || location.startsWith('file:')) {
        // recognize full urls and file urls
        try {
            return new URL(location)
        } catch {
            throw new Error(`invalid URL '${location}'`)
        }
    } else if (baseUrl) {
        // treat the location as a path to append to baseUrl
        const baseHref = cleanBaseUrl(baseUrl)
        if (location.startsWith('/')) {
            location = '.' + location
        } else {
            // this forces the location to be treated as a path even if it looks like a url
            location = './' + location
        }
        const url = new URL(location, baseHref)
        if (url.href.startsWith(baseHref)) {
            return url
        } else {
            throw new Error(`'${location}' is outside of the base URL`)
        }
    } else {
        throw new Error(`'${location}' is not a full URL but no base URL was provided`)
    }
}

export function cleanRedirectChain(locationsOrRequest: string[] | HTTPRequest, baseUrl: URL | undefined): string[] {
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
