function getWebUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url
  } catch {}
  return null
}

function createSearchSuggestions(document, html) {
  const frame = document.createElement('iframe')
  frame.className = 'scan-search-suggestions'
  frame.title = 'Google Search suggestions'
  // Keep the widget's styles while blocking scripts, nested frames, and automatic navigation.
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https://www.gstatic.com">
    <style>body { margin: 0; }</style>${html}`
  frame.addEventListener('load', () => {
    const widget = frame.contentDocument
    if (!widget?.body) return
    frame.style.height = `${widget.body.offsetHeight}px`
    widget.addEventListener('click', event => {
      const link = event.target.closest?.('a[href]')
      if (!link) return
      event.preventDefault()
      const url = getWebUrl(link.getAttribute('href'))
      if (url?.protocol !== 'https:' || !['www.google.com', 'google.com'].includes(url.host) || url.pathname !== '/search') return

      // Use the main document's external navigation so Android can open the browser.
      const externalLink = document.createElement('a')
      externalLink.href = url.href
      externalLink.rel = 'noreferrer'
      document.body.append(externalLink)
      externalLink.click()
      externalLink.remove()
    })
  }, { once: true })
  return frame
}

export function renderLookupSources(panel, { citations = [], searchSuggestionsHtml } = {}) {
  panel.replaceChildren()
  panel.hidden = true
  if (!searchSuggestionsHtml && !citations.length) return
  const document = panel.ownerDocument
  if (searchSuggestionsHtml) {
    panel.append(createSearchSuggestions(document, searchSuggestionsHtml))
    panel.hidden = false
    return
  }

  const list = document.createElement('ul')
  const shown = new Set()
  for (const citation of citations) {
    const url = getWebUrl(citation?.url)
    if (!url || shown.has(url.href)) continue
    shown.add(url.href)
    const link = document.createElement('a')
    link.href = url.href
    link.rel = 'noreferrer'
    link.textContent = (typeof citation.title === 'string' && citation.title.trim()) || url.hostname
    const item = document.createElement('li')
    item.append(link)
    list.append(item)
  }
  if (!shown.size) return
  const label = document.createElement('p')
  label.textContent = 'Sources'
  panel.append(label, list)
  panel.hidden = false
}
