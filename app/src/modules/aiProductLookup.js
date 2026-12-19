import { getAiProviderSettings } from './aiProviderSettings.js'
import { getApiKey } from './apiKeyStorage.js'
import { lookupProduct } from './ai/directProductLookup.js'
import { auth } from './auth.js'
import { lookUpProductGemini } from '../creditCosts.js'
import { getSessionToken } from './sessionStorage.js'

export async function lookupProductWithAi(barcode, { signal } = {}) {
  signal?.throwIfAborted()
  let settings
  try {
    settings = getAiProviderSettings()
  } catch {
    throw new Error('Could not read your AI Search settings. Open AI Search from the app menu and try again.')
  }
  let product
  if (!settings.useAppKey) {
    let apiKey
    try {
      apiKey = await getApiKey(settings.provider)
    } catch {
      signal?.throwIfAborted()
      throw new Error('Could not read your saved API key. Please check your AI Search settings and try again.')
    }
    signal?.throwIfAborted()
    if (typeof apiKey !== 'string' || !apiKey.trim()) {
      throw new Error('No API key saved for the selected provider. Check your AI Search settings from the app menu and try again.')
    }
    product = await lookupProduct({
      barcode, model: settings.provider, apiKey: apiKey.trim(), signal,
    })
    if (product === null) throw new Error('Product not found')
  } else {
    let user
    try {
      user = await auth.getCurrentUser()
    } catch {
      signal?.throwIfAborted()
      throw new Error('Could not read your credit balance. Please try again.')
    }
    signal?.throwIfAborted()
    if ((user?.credits ?? 0) < lookUpProductGemini) {
      const error = new Error('Not enough credits')
      error.code = 'INSUFFICIENT_CREDITS'
      throw error
    }
    const token = await getSessionToken()
    signal?.throwIfAborted()
    if (!token) throw new Error('Please log in again to use app credits.')
    let response
    try {
      response = await fetch('https://doihaveit-api.hrishd.workers.dev/products/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ barcode }),
        signal,
      })
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw error
      throw new Error('Could not search for the product. Please try again.')
    }

    try {
      product = await response.json()
    } catch {
      throw new Error('Could not read the AI search response. Please try again.')
    }
    signal?.throwIfAborted()
    if (Object.hasOwn(product ?? {}, 'credits')) {
      try {
        await auth.updateCredits(user.id, product.credits)
      } catch {
        throw new Error('Could not update your saved credit balance. Reopen the app to refresh it.')
      }
    } else if (response.ok) {
      throw new Error('AI search returned invalid product data.')
    }
    if (!response.ok) {
      const error = new Error(typeof product?.error === 'string' && product.error.trim()
        ? product.error : 'AI search failed. Please try again.')
      if (product?.code === 'INSUFFICIENT_CREDITS') error.code = 'INSUFFICIENT_CREDITS'
      throw error
    }
  }
  signal?.throwIfAborted()

  // Normalize only valid product fields before they reach the repository
  const isText = value => typeof value === 'string' && value.trim().length > 0
  if (!product || Array.isArray(product) || !isText(product.brand) || !isText(product.name)
      || !(product.size === null || isText(product.size))) {
    throw new Error('AI search returned invalid product data.')
  }
  return {
    brand: product.brand.trim().toLowerCase(),
    name: product.name.trim().toLowerCase(),
    size: product.size === null ? null : product.size.trim().toLowerCase(),
    sources: {
      citations: Array.isArray(product.sources?.citations) ? product.sources.citations : [],
      searchSuggestionsHtml: isText(product.sources?.searchSuggestionsHtml) ? product.sources.searchSuggestionsHtml : null,
    },
  }
}
