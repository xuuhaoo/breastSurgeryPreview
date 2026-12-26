// Playwright's browser.newPage() creates an isolated context. Use the real
// dialog in that context, including on file:// where storage may be temporary.
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const home=pathToFileURL(resolve(__dirname,'../index.html'));

async function acceptDisclaimer(page) {
  const ready=page.locator('#workspace:not([hidden]):not([inert])');
  const button=page.locator('#disclaimerDialog[open] #acceptDisclaimer:enabled:visible');
  // IndexedDB resolves asynchronously. Observe either decision, without
  // requiring a visible bounding box on a display:contents wrapper.
  await ready.or(button).first().waitFor({state:'attached'});
  if (await button.isVisible()) await button.click();
  await ready.waitFor({state:'attached'});
}

async function openPage(page,route='index.html') {
  await page.goto(new URL(route,home).href);
  await acceptDisclaimer(page);
}

module.exports={openPage,acceptDisclaimer};
