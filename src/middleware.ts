import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // Signup is invite-only unless explicitly opened up — gate it here,
  // before the "already logged in" check below, so it applies
  // regardless of auth state.
  if (request.nextUrl.pathname === '/signup' && process.env.SIGNUP_ENABLED !== 'true') {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('message', 'signup_disabled')
    return NextResponse.redirect(url)
  }

  // Auth pages - redirect to dashboard if already logged in
  if (user && (
    request.nextUrl.pathname === '/login' ||
    request.nextUrl.pathname === '/signup' ||
    request.nextUrl.pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard'
    return NextResponse.redirect(url)
  }

  // Protected pages - redirect to login if not authenticated.
  // Deliberately excludes /auth/callback, /auth/confirm, /accept-invite
  // and /reset-password: each of those is visited with no session yet
  // by design (that's the point of a token_hash/code email link), and
  // getUser() above correctly returns null for them — adding any of
  // these prefixes here would bounce the link straight to /login
  // before the route handler/page ever gets to establish a session.
  const protectedPaths = ['/dashboard', '/inbox', '/contacts', '/pipelines', '/broadcasts', '/automations', '/settings', '/admin']
  if (!user && protectedPaths.some(path => request.nextUrl.pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // /admin is platform-admin only (M1-2). A signed-in non-admin gets a
  // plain 404 — never a 403/redirect that would reveal the route
  // exists. Checked from the session email alone (PLATFORM_ADMIN_EMAILS),
  // no DB round trip needed.
  if (user && request.nextUrl.pathname.startsWith('/admin') && !isPlatformAdminEmail(user.email)) {
    return new NextResponse('Not Found', { status: 404 })
  }

  // API routes that need auth — except the webhook (Meta calls it with
  // no session, verified by hub.verify_token/signature) and the T6
  // broadcast worker (hit by an external cron pinger with no session,
  // verified by CRON_SECRET in checkCronSecret — see
  // src/app/api/whatsapp/broadcast/worker/route.ts).
  if (!user && request.nextUrl.pathname.startsWith('/api/whatsapp/') &&
      !request.nextUrl.pathname.includes('/webhook') &&
      !request.nextUrl.pathname.includes('/broadcast/worker')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
