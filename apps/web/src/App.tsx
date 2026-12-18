import SettingsPage from './pages/merchant/SettingsPage'

import CheckoutPage from './pages/checkout/[sessionId]'

export default function App() {
  const checkout = /^\/checkout\/([^/]+)\/?$/.exec(window.location.pathname)
  if (checkout) return <CheckoutPage sessionId={checkout[1]} key={checkout[1]} />
  return (
    <div className="app">
      <SettingsPage />
    </div>
  )
}
