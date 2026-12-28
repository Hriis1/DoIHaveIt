import './styles/global.css'
import { Capacitor } from '@capacitor/core'
import { initializeDatabase } from './database.js'
import { mountCollectionsScreen } from './screens/collections/collections.js'
import { mountCollectionScreen } from './screens/collection/collection.js'
import { mountCatalogsScreen } from './screens/catalogs/catalogs.js'
import { mountProductsScreen } from './screens/products/products.js'
import { mountAiProviderScreen } from './screens/aiProvider/aiProvider.js'
import { mountAuthScreen } from './screens/auth/auth.js'
import { mountAccountScreen } from './screens/account/account.js'
import { mountAddCreditScreen } from './screens/addCredit/addCredit.js'
import { auth } from './modules/auth.js'
import { prepareCatalogCache } from './modules/catalog/archive.js'
import { App } from '@capacitor/app'
import { preparePhotoCache, discardCameraResult } from './modules/itemPhotos.js'
import { bannerAds } from './modules/bannerAds.js'
import { createNavigation, dismissActiveOverlay } from './modules/navigation.js'

const app = document.querySelector('#app')
const container = document.querySelector('#screen-content')
const appMenu = document.querySelector('.app-menu')
const creditBadge = document.querySelector('.credit-badge')
const isNative = Capacitor.isNativePlatform()
let databaseReady = isNative ? initializeDatabase() : Promise.resolve()
if (isNative) prepareCatalogCache().catch(error => console.warn('Catalog cache cleanup failed:', error))
if (isNative) {
  preparePhotoCache().catch(error => console.warn('Photo cache cleanup failed:', error))
  // A restored app has no open draft; discard results from the interrupted picker
  void App.addListener('appRestoredResult', result => {
    if (result.pluginId === 'Camera' && ['takePhoto', 'chooseFromGallery'].includes(result.methodName)) {
      void discardCameraResult(result.data).catch(error => console.warn('Restored photo cleanup failed:', error))
    }
  }).catch(error => console.warn('Could not register camera recovery:', error))
}
const screens = { collections: mountCollectionsScreen, collection: mountCollectionScreen, catalogs: mountCatalogsScreen, products: mountProductsScreen, 'ai-provider': mountAiProviderScreen,
  account: mountAccountScreen,
  'add-credit': mountAddCreditScreen,
  login: (container, options) => mountAuthScreen(container, { ...options, mode: 'login' }),
  register: (container, options) => mountAuthScreen(container, { ...options, mode: 'register' }) }
let unmountScreen
let canAccessApp = false
let showAds = true
const navigation = createNavigation(renderScreen)

if (Capacitor.getPlatform() === 'android') {
  void App.addListener('backButton', goBack)
    .catch(error => console.warn('Could not register Android Back navigation:', error))
}

if (isNative) {
  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive && canAccessApp) void auth.refreshCredits().catch(() => {})
  }).catch(error => console.warn('Could not register balance refresh:', error))
}

function updateSessionUser(user) {
  showAds = user?.is_tester !== 1
  creditBadge.hidden = !user
  if (!user) return
  const amount = user.credits.toLocaleString()
  creditBadge.querySelector('.credit-amount').textContent = amount
  creditBadge.ariaLabel = `Credit balance: ${amount}. Add credit`
}

auth.subscribeCreditBalance(user => {
  updateSessionUser(user)
  void bannerAds.setEnabled(canAccessApp && Boolean(user) && showAds)
})

// Dismiss the shared dropdown when leaving it or selecting an entry
document.addEventListener('pointerdown', event => {
  if (!appMenu.contains(event.target)) appMenu.open = false
})
appMenu.addEventListener('focusout', event => {
  if (!appMenu.contains(event.relatedTarget)) appMenu.open = false
})
appMenu.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !appMenu.open) return
  event.preventDefault()
  appMenu.open = false
  appMenu.querySelector('summary').focus()
})
for (const button of appMenu.querySelectorAll('[data-screen]')) {
  button.addEventListener('click', () => {
    showScreen(button.dataset.screen)
    appMenu.querySelector('summary').focus()
  })
}

// Switch screens while retaining the app shell and database connection
export function showScreen(name, parameters = {}) {
  const isAuth = name === 'login' || name === 'register'
  if (!isAuth && !canAccessApp) return
  if (!screens[name]) throw new Error(`Unknown screen: ${name}`)
  // Collections is the app root; entering authentication discards protected routes.
  const reset = name === 'collections' || (isAuth && canAccessApp)
  if (isAuth && canAccessApp) canAccessApp = false
  navigation.navigate(name, parameters, { reset })
}

function goBack() {
  if (dismissActiveOverlay()) return
  if (appMenu.open) {
    appMenu.open = false
    appMenu.querySelector('summary').focus()
    return
  }
  if (navigation.goBack()) return
  if (app.dataset.screen && Capacitor.getPlatform() === 'android') {
    void App.exitApp().catch(error => console.warn('Could not leave the app:', error))
  }
}

function renderScreen(name, parameters) {
  const isAuth = name === 'login' || name === 'register'
  const mountScreen = screens[name]

  if (unmountScreen) unmountScreen()
  appMenu.open = false
  appMenu.hidden = isAuth
  if (isAuth) updateSessionUser(null)
  document.querySelector('.brand').disabled = isAuth
  app.dataset.screen = name
  void bannerAds.setEnabled(!isAuth && showAds)
  unmountScreen = mountScreen(container, { ...parameters, isNative, databaseReady, navigate: showScreen, goBack,
    onAuthenticated: user => {
      navigation.clear()
      canAccessApp = true
      updateSessionUser(user)
    } })
  window.scrollTo(0, 0)
}

document.querySelector('.brand').addEventListener('click', () => showScreen('collections'))
creditBadge.addEventListener('click', () => showScreen('add-credit'))

async function startSession() {
  navigation.clear()
  appMenu.hidden = true
  document.querySelector('.brand').disabled = true
  container.innerHTML = '<section class="auth-startup"><p role="status">Checking your session…</p></section>'
  try {
    if (isNative) databaseReady = initializeDatabase()
    await databaseReady
    const session = await auth.restoreSession()
    canAccessApp = session.state === 'authenticated' || session.state === 'offline'
    updateSessionUser(session.user)
    showScreen(canAccessApp ? 'collections' : 'login', { message: session.message })
  } catch (error) {
    container.innerHTML = '<section class="auth-startup"><p class="error" role="alert"></p><button class="primary-button auth-retry" type="button">Try again</button><button class="secondary-button auth-login" type="button">Log in</button></section>'
    container.querySelector('.error').textContent = error.message
    container.querySelector('.auth-retry').addEventListener('click', () => { void startSession() }, { once: true })
    container.querySelector('.auth-login').addEventListener('click', () => showScreen('login'), { once: true })
  }
}

void startSession()
