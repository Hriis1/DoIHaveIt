import './auth.css'
import html from './auth.html?raw'
import { auth } from '../../modules/auth.js'
import { testerRegistrationEnabled } from '../../modules/authApi.js'
import { validateCredentials } from '../../modules/authValidation.js'
import { createPopup } from '../../modules/popup.js'

export function mountAuthScreen(container, { navigate, mode = 'login', message = '', onAuthenticated } = {}) {
  container.innerHTML = html
  const screen = container.querySelector('.auth-screen')
  const registering = mode === 'register'
  const events = new AbortController()
  const request = new AbortController()
  const form = screen.querySelector('.auth-form')
  const fields = screen.querySelector('.auth-fields')
  const email = screen.querySelector('#auth-email')
  const password = screen.querySelector('#auth-password')
  const confirm = screen.querySelector('#auth-confirm-password')
  const error = screen.querySelector('#auth-error')
  const status = screen.querySelector('.auth-status')
  const submit = screen.querySelector('.auth-submit')
  const switchButton = screen.querySelector('.auth-switch')
  const testerButton = screen.querySelector('.auth-tester')
  const testerDialog = screen.querySelector('.auth-tester-dialog')
  const testerEmail = testerDialog.querySelector('.auth-tester-email')
  const testerPassword = testerDialog.querySelector('.auth-tester-password')
  const title = registering ? 'Register' : 'Log in'
  let active = true
  let busy = false
  let testerUser
  const testerPopup = createPopup(testerDialog, {
    closeButtons: [testerDialog.querySelector('.auth-tester-continue')],
    onClose: () => {
      if (active && testerUser) finishSignIn(testerUser)
    },
  })

  screen.querySelector('#auth-title').textContent = title
  screen.querySelector('.auth-confirm').hidden = !registering
  screen.querySelector('.auth-password-help').hidden = !registering
  confirm.disabled = !registering
  confirm.required = registering
  password.autocomplete = registering ? 'new-password' : 'current-password'
  submit.textContent = title
  testerButton.hidden = registering || !testerRegistrationEnabled
  switchButton.textContent = registering ? 'Already have an account? Log in' : 'Create an account'
  if (message) { error.textContent = message; error.hidden = false }

  switchButton.addEventListener('click', () => {
    if (!busy) navigate(registering ? 'login' : 'register')
  }, { signal: events.signal })

  function finishSignIn(user) {
    onAuthenticated(user)
    navigate('collections')
  }

  async function signIn(start, pendingMessage, onSuccess) {
    busy = fields.disabled = switchButton.disabled = testerButton.disabled = true
    status.textContent = pendingMessage
    try {
      const result = await start()
      if (!active) return
      password.value = ''
      confirm.value = ''
      onSuccess(result)
    } catch (failure) {
      if (active) { error.textContent = failure.message; error.hidden = false }
    } finally {
      if (active && !testerDialog.open) {
        busy = fields.disabled = switchButton.disabled = testerButton.disabled = false
        status.textContent = ''
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    if (busy || !active) return
    error.hidden = true
    for (const input of [email, password, confirm]) input.removeAttribute('aria-invalid')
    const invalid = validateCredentials({ email: email.value, password: password.value, confirmPassword: confirm.value }, registering)
    if (invalid) {
      error.textContent = invalid.message
      error.hidden = false
      const input = screen.querySelector(`#auth-${invalid.field}`)
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      return
    }
    const credentials = { email: email.value.trim().toLowerCase(), password: password.value }
    return signIn(() => auth.signIn(mode, credentials, { signal: request.signal }),
      registering ? 'Creating your account…' : 'Logging in…', finishSignIn)
  }, { signal: events.signal })

  testerButton.addEventListener('click', () => {
    if (busy || !active || testerButton.hidden) return
    error.hidden = true
    return signIn(() => auth.signInAsTester({ signal: request.signal }), 'Logging in as tester…', result => {
      if (!result.password) {
        finishSignIn(result.user)
        return
      }
      testerUser = result.user
      status.textContent = ''
      testerDialog.querySelector('#auth-tester-title').textContent = `You have logged in to a tester account with ${testerUser.credits} credits.`
      testerEmail.textContent = testerUser.email
      testerPassword.textContent = result.password
      if (result.credentialsSaved === false) {
        testerDialog.querySelector('#auth-tester-description').textContent =
          'This device could not save your tester credentials. Please save them before continuing.'
      }
      testerPopup.open()
    })
  }, { signal: events.signal })

  return () => {
    active = false
    events.abort()
    request.abort()
    testerPopup.destroy()
    testerPassword.textContent = ''
    testerEmail.textContent = ''
    password.value = ''
    confirm.value = ''
    screen.remove()
  }
}
