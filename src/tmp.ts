import { launch } from 'puppeteer'

const browser = await launch()
const page = await browser.newPage()

try {
    page.on('requestfailed', (req) => {
        if (req.isNavigationRequest()) {
            console.log(req.url())
            if (req.failure()) {
                console.log(
                    req.failure()?.errorText,
                    req.redirectChain().map((r) => r.url()),
                    req.url()
                )
            }
        }
    })

    page.waitForNavigation({ waitUntil: 'domcontentloaded' })
        .then((res) => {
            console.log('navigated to ', res?.url())
        })
        .catch(() => {
            return
        })

    const res = await page.goto(`http://example.com`, { timeout: 1000 }).catch(console.error)
    console.log(
        res?.url(),
        res?.status(),
        res?.headers(),
        res
            ?.request()
            .redirectChain()
            .map((r) => r.url())
    )
    // await page.pdf({ path: 'dist/idk.pdf' })
    page.waitForNavigation({ waitUntil: 'domcontentloaded' })
        .then((res) => {
            console.log('also navigated to', res?.url())
        })
        .catch(() => {
            return
        })
    const res2 = await page.reload().catch(console.error)
    console.log(res2?.url())

    // void page.goto('docs:what', { waitUntil: 'networkidle2' }).catch((err) => {console.log(Date.now(), err)})

    // await page.waitForNavigation().then((res) => {
    //     console.log(Date.now(), '->', res?.url(), res?.status(), res?.request().redirectChain().map(r => r.url()))
    // })
    // console.log(Date.now(), res?.url(), res?.status(), res?.request().redirectChain().map(r => r.url()))
    await page.close()
    console.log('page closed')
} catch (err) {
    console.log(err)
} finally {
    await browser.close()
}
