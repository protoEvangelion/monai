import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// The page bakes its own origin into the string; do the same here. The sink
// swallows the handoff so a test can read the payload out of the URL instead of
// navigating into the app (which strips the fragment on hydration).
const SINK = 'http://localhost:3000/fixture'
const RAW_SOURCE = readFileSync(path.resolve(process.cwd(), 'scripts/amazon-bookmarklet.js'), 'utf8')

/** Builds the bookmarklet for a test. `stopBefore` mirrors what the setup page
 * bakes in from the oldest unreviewed Amazon charge with no note. */
function sourceFor(stopBefore: string | null = null) {
  return RAW_SOURCE.replace('"@@MONAI_ORIGIN@@"', JSON.stringify(SINK)).replace(
    '"@@STOP_BEFORE@@"',
    JSON.stringify(stopBefore),
  )
}

const SOURCE = sourceFor()

async function routeSink(page: Page) {
  await page.route('**/fixture/amazon-import*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>sink</title>' }),
  )
}

async function readPayload(page: Page) {
  await expect(page).toHaveURL(/fixture\/amazon-import#/, { timeout: 30_000 })
  const encoded = page.url().split('#')[1] ?? ''
  const json = Buffer.from(
    encoded.replace(/-/g, '+').replace(/_/g, '/'),
    'base64',
  ).toString('utf8')
  return JSON.parse(json) as {
    kind: string
    source?: string
    payments: { order_id: string; amount_cents: number; payment_date: string | null }[]
    orders: { order_id: string; suggestedNote: string | null }[]
    orderDiagnostics?: {
      fetched: number
      withNote: number
      failed: number
      samples: { order_id: string; product_links: number; html_length: number }[]
      errors?: string[]
    }
  }
}

const NEXT_DATA_PAGE = `<!doctype html><html><head><title>Your Payments</title></head><body>
<h1>Your Payments</h1>
<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
  props: {
    pageProps: {
      state: {
        transactionResponseState: {
          hasMore: false,
          visibleTransactionResponse: {
            transactionList: [
              {
                formattedAmount: '-$5.33',
                formattedDate: 'Nov 20, 2026',
                orderData: [
                  {
                    orderDisplayString: 'Order #D01-1935820-8646614',
                    orderDetailsUrl:
                      'https://www.amazon.com/gp/css/order-details?orderID=D01-1935820-8646614',
                  },
                ],
                statementDescriptor: 'Ad free for PrimeVideo',
                paymentMethodDisplayStringData: {
                  paymentMethodName: 'Prime Visa',
                  paymentMethodNumber: { lastDigits: '9835' },
                },
              },
              {
                formattedAmount: '-$212.87',
                formattedDate: 'Nov 18, 2026',
                orderData: [
                  {
                    orderDisplayString: 'Order #112-8969633-0735464',
                    orderDetailsUrl:
                      'https://www.amazon.com/gp/css/summary/edit.html?orderID=112-8969633-0735464',
                  },
                ],
                statementDescriptor: 'AMZN Mktp US',
              },
            ],
          },
        },
      },
    },
  },
})}</script></body></html>`

const ORDER_PAGE = `<html><body>Order placed November 20, 2026
<a href="/gp/product/x?ppx_hzod_title_dt_b_fed_asin_title=1">Test Item</a></body></html>`

const PAYMENTS_TABLE = `<title>Transactions</title><table>
  <tr>
    <td><a href="/gp/css/order-details?orderID=111-2223334-5556667">Order #111-2223334-5556667</a></td>
    <td>Nov 12, 2026</td><td>$42.50</td>
  </tr>
  <tr>
    <td><a href="/gp/css/order-details?orderID=222-3334445-6667778">Order #222-3334445-6667778</a></td>
    <td>Nov 10, 2026</td><td>$15.99</td>
  </tr>
</table>`

/**
 * Serves a stand-in Amazon page at the app's own origin.
 *
 * It has to be a real document, not `setContent`: the app hydrates, and React
 * regenerating the tree wipes any injected markup.
 */
async function openAmazonShell(page: Page, bodyHtml: string) {
  await page.route('**/fixture/shell.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<title>Your Payments</title><h1>Your Payments</h1>${bodyHtml}`,
    }),
  )
  await page.goto('/fixture/shell.html')
}

async function injectBookmarklet(page: Page, source: string = SOURCE) {
  await page.evaluate((source) => {
    const script = document.createElement('script')
    script.textContent = source
    document.body.appendChild(script)
  }, source)
}

test.describe('amazon bookmarklet', () => {
  test('reads a payments table that lives in a same-origin frame', async ({ page }) => {
    await routeSink(page)
    await page.route('**/fixture/payments.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: PAYMENTS_TABLE }),
    )
    await openAmazonShell(page, '<iframe src="/fixture/payments.html"></iframe>')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    expect(payload.payments).toHaveLength(2)
    expect(payload.payments[0].amount_cents).toBe(4250)
  })

  test('hands over the frame URL when the table is behind a cross-origin frame', async ({
    page,
  }) => {
    await page.route('https://payments.example.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: PAYMENTS_TABLE }),
    )
    await openAmazonShell(
      page,
      '<iframe src="https://payments.example.test/yourpayments/transactions"></iframe>',
    )
    await injectBookmarklet(page)

    const link = page.getByRole('link', { name: 'Open payment frame →' })
    await expect(link).toBeVisible({ timeout: 20_000 })
    await expect(link).toHaveAttribute('href', /payments\.example\.test/)
    // A frame it cannot read is not the same as being signed out.
    await expect(page.locator('body')).not.toContainText('no payments found')
  })

  test('reads transactions from the page state, not the markup', async ({ page }) => {
    await routeSink(page)
    await page.route('**/gp/css/order-details**', (route) =>
      route.fulfill({ contentType: 'text/html', body: ORDER_PAGE }),
    )
    await page.route('**/gp/css/summary**', (route) =>
      route.fulfill({ contentType: 'text/html', body: ORDER_PAGE }),
    )
    await page.route('**/fixture/state.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: NEXT_DATA_PAGE }),
    )

    await page.goto('/fixture/state.html')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    expect(payload.kind).toBe('scrape')
    expect(payload.source).toBe('next-data')
    expect(payload.payments).toHaveLength(2)

    // Amazon renders a charge as "-$5.33"; Monai stores it as +533.
    expect(payload.payments[0]).toMatchObject({
      order_id: 'D01-1935820-8646614',
      amount_cents: 533,
      payment_date: 'Nov 20, 2026',
    })
    expect(payload.orders[0]?.suggestedNote).toBe('Amazon: Test Item (ordered Nov 20)')
  })

  test('follows pagination and merges the extra pages', async ({ page }) => {
    await routeSink(page)
    await page.route('**/gp/css/order-details**', (route) =>
      route.fulfill({ contentType: 'text/html', body: ORDER_PAGE }),
    )
    await page.route('**/fixture/api/page2', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            transactionList: [
              {
                formattedAmount: '-$30.00',
                formattedDate: 'Oct 15, 2026',
                orderData: [
                  {
                    orderDetailsUrl:
                      'https://www.amazon.com/gp/css/order-details?orderID=999-0000001-0000002',
                  },
                ],
                statementDescriptor: 'AMZN Mktp US',
              },
              {
                formattedAmount: '-$44.44',
                formattedDate: 'Oct 2, 2026',
                orderData: [
                  {
                    orderDetailsUrl:
                      'https://www.amazon.com/gp/css/order-details?orderID=999-0000003-0000004',
                  },
                ],
                statementDescriptor: 'Amazon.com',
              },
            ],
          },
        }),
      }),
    )

    // One transaction on the page, hasMore, and a control that fetches a page.
    const pageHtml = NEXT_DATA_PAGE.replace('"hasMore":false', '"hasMore":true').replace(
      '</body>',
      `<button aria-label="Next Page">Next Page</button>
       <script>
         let clicks = 0
         document.querySelector('button').addEventListener('click', async () => {
           clicks += 1
           if (clicks > 1) return
           await fetch('/fixture/api/page2').then((response) => response.json())
         })
       </script></body>`,
    )
    await page.route('**/fixture/paged.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: pageHtml }),
    )

    await page.goto('/fixture/paged.html')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    // 2 from the page, 2 captured from the follow-up request.
    expect(payload.payments).toHaveLength(4)
    expect(payload.payments.map((payment) => payment.amount_cents)).toEqual([
      533, 21287, 3000, 4444,
    ])
  })

  test('paginates inside the same frame that holds the payments table', async ({ page }) => {
    await routeSink(page)
    await page.route('**/gp/css/order-details**', (route) =>
      route.fulfill({ contentType: 'text/html', body: ORDER_PAGE }),
    )
    // The whole widget — table and Next Page control — lives in one frame, which
    // is how Amazon mounts it on some accounts. Looking for the control in the
    // top document only would stop after the first 20 payments.
    const frameHtml = `${PAYMENTS_TABLE.split('</table>')[0]}</table>
      <button aria-label="Next Page">Next Page</button>
      <script>
        document.querySelector('button').addEventListener('click', () => {
          document.querySelector('table').innerHTML =
            '<tr><td><a href="/gp/css/order-details?orderID=333-4445556-6667778">Order #333-4445556-6667778</a></td>' +
            '<td>Nov 01, 2026</td><td>$7.77</td></tr>'
          document.querySelector('button').remove()
        })
      </script>`
    await page.route('**/fixture/framed.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: frameHtml }),
    )
    await openAmazonShell(page, '<iframe src="/fixture/framed.html"></iframe>')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    expect(payload.source).toBe('dom')
    expect(payload.payments.map((payment) => payment.amount_cents)).toEqual([4250, 1599, 777])
  })

  test('says so when order pages yield no item titles', async ({ page }) => {
    await routeSink(page)
    await page.route('**/gp/css/order-details**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<title>Order details</title><p>Something Amazon changed.</p>',
      }),
    )
    await page.route('**/fixture/orders.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: PAYMENTS_TABLE }),
    )
    await page.goto('/fixture/orders.html')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    expect(payload.orders.every((order) => order.suggestedNote === null)).toBe(true)
    expect(payload.orderDiagnostics).toMatchObject({ fetched: 2, withNote: 0, failed: 0 })
    expect(payload.orderDiagnostics?.samples[0]?.product_links).toBe(0)
  })

  test('reads the wallet app rows, where the order number is text and href is #', async ({
    page,
  }) => {
    await routeSink(page)
    await page.route('**/gp/css/order-details**', (route) =>
      route.fulfill({ contentType: 'text/html', body: ORDER_PAGE }),
    )
    // Shape taken from a real scrape: React Native Web anchors with href="#",
    // data-testid="transaction-link", the order number in the row text, and the
    // list in its own overflow container that appends more rows on scroll.
    const walletHtml = `<title>Your Payments</title><div id="__next">
      <div data-testid="LoadingViewFacadeTestID"></div>
      <div id="scroller" style="height:160px;overflow-y:auto">
        <div id="list">
          <a href="#" role="link" data-testid="transaction-link" style="display:block;height:120px">
            <span>Dec 20, 2026</span><span>·</span><span>Amazon.com</span>
            <div>Prime Visa</div><div>Order #111-7199840-3145824</div><div>-$23.54</div><div>Charged</div>
          </a>
          <a href="#" role="link" data-testid="transaction-link" style="display:block;height:120px">
            <span>Dec 19, 2026</span><span>·</span><span>Amazon.com</span>
            <div>Visa Signature</div><div>Order #111-1041634-3234644</div><div>-$49.49</div><div>Charged</div>
          </a>
        </div>
      </div>
    </div>
    <script>
      let page = 1
      const scroller = document.getElementById('scroller')
      scroller.addEventListener('scroll', () => {
        if (page >= 2) return
        if (scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4) return
        page += 1
        setTimeout(() => {
          document.getElementById('list').insertAdjacentHTML(
            'beforeend',
            '<a href="#" role="link" data-testid="transaction-link" style="display:block;height:120px">' +
              '<span>Dec 01, 2026</span><span>Amazon.com</span>' +
              '<div>Order #111-0000000-0000001</div><div>-$7.77</div><div>Charged</div></a>',
          )
        }, 150)
      })
    </script>`
    await page.route('**/fixture/wallet.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: walletHtml }),
    )
    await page.goto('/fixture/wallet.html')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    expect(payload.source).toBe('dom')
    expect(payload.payments.map((payment) => payment.amount_cents)).toEqual([2354, 4949, 777])
    expect(payload.payments[0]).toMatchObject({
      order_id: '111-7199840-3145824',
      payment_date: 'Dec 20, 2026',
    })
  })

  test('falls back to the rendered order page when the fetched HTML has no titles', async ({
    page,
  }) => {
    await routeSink(page)
    // /gp/css/order-details now 301s to a client-rendered page. The fetched body
    // can be a shell; the hidden frame loads the same URL and gets the rendered DOM.
    await page.route('**/gp/css/order-details**', (route) => {
      const fetched = route.request().resourceType() === 'fetch'
      return route.fulfill({
        contentType: 'text/html',
        body: fetched
          ? '<title>Your Orders</title><div id="root"></div>'
          : '<title>Your Orders</title><p>Order placed November 20, 2026</p><a href="/gp/product/B0TEST?th=1">Rendered Widget</a>',
      })
    })
    await page.route('**/fixture/order-shell.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: PAYMENTS_TABLE }),
    )
    await page.goto('/fixture/order-shell.html')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    expect(payload.orders.every((order) => order.suggestedNote === 'Amazon: Rendered Widget (ordered Nov 20)')).toBe(
      true,
    )
    expect(payload.orderDiagnostics).toMatchObject({ fetched: 2, withNote: 2, failed: 0 })
  })

  test('records why order pages failed when every fetch errors', async ({ page }) => {
    await routeSink(page)
    await page.route('**/gp/css/order-details**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Amazon Sign-In</title>' }),
    )
    await page.route('**/fixture/order-fail.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: PAYMENTS_TABLE }),
    )
    await page.goto('/fixture/order-fail.html')
    await injectBookmarklet(page)

    const payload = await readPayload(page)
    expect(payload.orderDiagnostics).toMatchObject({ fetched: 0, withNote: 0, failed: 2 })
    expect(payload.orderDiagnostics?.errors?.[0]).toContain('Sign-in page while fetching order details')
  })

  test('stops paging and skips order fetches past the cutoff date', async ({ page }) => {
    await routeSink(page)
    const orderRequests: string[] = []
    await page.route('**/gp/css/order-details**', (route) => {
      orderRequests.push(route.request().url())
      return route.fulfill({ contentType: 'text/html', body: ORDER_PAGE })
    })

    // Page 1 is November, page 2 is October. With a cutoff of 2026-11-01 the
    // script should read page 2 (plus the 4-day bank-posting slack), then stop -
    // and never request order details for the October rows.
    const pageHtml = `<title>Transactions</title><table id="t">
        <tr><td><a href="/gp/css/order-details?orderID=111-1111111-1111111">Order #111-1111111-1111111</a></td><td>Nov 12, 2026</td><td>$10.00</td></tr>
        <tr><td><a href="/gp/css/order-details?orderID=222-2222222-2222222">Order #222-2222222-2222222</a></td><td>Nov 10, 2026</td><td>$20.00</td></tr>
      </table>
      <button name="DefaultNextPageNavigationEvent">Next Page</button>
      <script>
        document.querySelector('button').addEventListener('click', () => {
          document.querySelector('#t').innerHTML =
            '<tr><td><a href="/gp/css/order-details?orderID=333-3333333-3333333">Order #333-3333333-3333333</a></td><td>Oct 20, 2026</td><td>$30.00</td></tr>' +
            '<tr><td><a href="/gp/css/order-details?orderID=444-4444444-4444444">Order #444-4444444-4444444</a></td><td>Oct 15, 2026</td><td>$40.00</td></tr>'
          document.querySelector('button').remove()
        })
      </script>`
    await page.route('**/fixture/cutoff.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: pageHtml }),
    )
    await page.goto('/fixture/cutoff.html')
    await injectBookmarklet(page, sourceFor('2026-11-01'))

    const payload = await readPayload(page)
    // Both pages were read so the cutoff was actually crossed.
    expect(payload.payments).toHaveLength(4)
    // But only the November orders had their detail page fetched.
    expect(payload.orders.map((order) => order.order_id)).toEqual([
      '111-1111111-1111111',
      '222-2222222-2222222',
    ])
    expect(orderRequests.every((url) => !/333|444/.test(url))).toBe(true)
  })

  test('reports what it saw when no frame looks like the payments table', async ({ page }) => {
    await page.route('https://widgets.example.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<p>widget</p>' }),
    )
    await openAmazonShell(
      page,
      '<iframe src="https://widgets.example.test/embed"></iframe><iframe src="https://widgets.example.test/embed2"></iframe>',
    )
    await injectBookmarklet(page)

    // Nothing readable: it hands the diagnostics back instead of guessing.
    const payload = await readPayload(page)
    expect(payload.kind).toBe('diagnostics')
  })
})
