import { Navigate } from 'react-router-dom'
import { useAuthStore } from '../stores/authStore'

/** "/" sends signed-in users to their groups and everyone else to the landing page. */
export default function RootRedirect() {
  const isLoggedIn = useAuthStore((s) => s.user !== null)
  const hydrated = useAuthStore((s) => s.hydrated)
  // With no remembered user, don't hold a blank screen for the background
  // session check (a 401 and a failed refresh, ~200-300ms). If it finds a
  // session, the landing page's nav switches to "Open app".
  if (!hydrated && isLoggedIn) return null
  return <Navigate to={isLoggedIn ? '/groups' : '/home'} replace />
}
