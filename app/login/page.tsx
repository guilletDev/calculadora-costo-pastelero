'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Script from 'next/script';
import { toast } from 'sonner';
import { Eye, EyeOff } from 'lucide-react';
import { createClient } from '@/utils/supabase/client';
import { FullPageLoader } from '@/components/boot/full-page-loader';
import {
  DUPLICATE_ACCOUNT_MESSAGE,
  translateAuthError,
} from '@/lib/auth-errors';

type AuthMode = 'login' | 'register';

const GOOGLE_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GOOGLE_TIMEOUT_MS = 3000;
const TERMS_VERSION = '2026-09';
const TERMS_ERROR_MESSAGE =
  'Aceptá los Términos y Condiciones y la Política de Privacidad para crear tu cuenta.';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [gisReady, setGisReady] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [entering, setEntering] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsError, setTermsError] = useState('');

  const googleWrapRef = useRef<HTMLDivElement>(null);
  const googleOverlayRef = useRef<HTMLDivElement>(null);

  // Pre-carga del dashboard solo si ya hay sesión: sin sesión, el middleware
  // respondería con un redirect a /login y lo cachearía en el prefetch.
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!cancelled && session) router.prefetch('/dashboard');
    });
    return () => { cancelled = true; };
  }, [router]);

  // Transición única post-autenticación: overlay a pantalla completa (mismo
  // visual que el splash del dashboard) y navegación SPA sin hard-reload.
  // Con la sesión ya creada, el prefetch de /dashboard pasa el middleware sin
  // redirect; la breve espera deja el prefetch listo antes del replace.
  const goToDashboard = useCallback(() => {
    setEntering(true);
    router.prefetch('/dashboard');
    window.setTimeout(() => router.replace('/dashboard'), 120);
  }, [router]);

  // Cambio de modo solo por estado local: no toca la URL ni sus query params.
  const switchMode = useCallback((nextMode: AuthMode) => {
    setMode(nextMode);
    setTermsAccepted(false);
    setTermsError('');
  }, []);

  // Link de autenticación vencido/inválido: mensaje claro y limpieza de la URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('error') === 'link_expired') {
      toast.error('El enlace expiró o ya fue usado. Solicitá un nuevo correo.');
      params.delete('error');
      const qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
    }
  }, []);

  // Google Identity Services: el ID token se valida directo contra Supabase
  // (signInWithIdToken), sin redirect_uri a supabase.co. Así el consentimiento
  // de Google muestra "ir a costorepostero.com".
  const handleGoogleCredential = useCallback(async (response: GoogleCredentialResponse) => {
    if (!response?.credential) {
      toast.error('No pudimos obtener las credenciales de Google.');
      return;
    }
    setGoogleLoading(true);
    const supabase = createClient();

    // Resguardo anti-congelamiento: si la verificación tarda más de 3s,
    // redirigimos si la sesión ya quedó activa o liberamos el botón para
    // que el usuario pueda reintentar. La promesa original sigue corriendo
    // y redirige igual si termina con éxito.
    const guard = window.setTimeout(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
          goToDashboard();
          return;
        }
      } catch {
        // sin sesión: liberamos el botón abajo
      }
      setGoogleLoading(false);
    }, GOOGLE_TIMEOUT_MS);

    try {
      const { error } = await supabase.auth.signInWithIdToken({
        provider: 'google',
        token: response.credential,
      });
      if (error) {
        console.error('[login] signInWithIdToken falló:', error.message);
        toast.error('No pudimos iniciar sesión con Google. Intentá de nuevo.');
        return;
      }
      // Email de bienvenida (idempotente en el server): fire-and-forget,
      // sin await para no demorar la redirección a /dashboard.
      void fetch('/api/auth/welcome', { method: 'POST' }).catch(() => {});
      goToDashboard();
    } catch (err) {
      console.error('[login] Error inesperado con Google:', err);
      toast.error('No pudimos iniciar sesión con Google. Intentá de nuevo.');
    } finally {
      window.clearTimeout(guard);
      setGoogleLoading(false);
    }
  }, [goToDashboard]);

  // Inicializa GIS cuando el script está listo.
  useEffect(() => {
    if (!gisReady) return;
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    const gis = window.google?.accounts?.id;
    if (!clientId || !gis) return;

    gis.initialize({
      client_id: clientId,
      callback: handleGoogleCredential,
      cancel_on_tap_outside: true,
    });
  }, [gisReady, handleGoogleCredential]);

  // Renderiza el botón oficial de Google (invisible) encima del botón custom:
  // el click siempre abre el popup de Google y el look se mantiene. Solo se
  // renderiza en modo login; al volver desde registro el efecto se re-ejecuta.
  useEffect(() => {
    if (!gisReady || mode !== 'login') return;
    const gis = window.google?.accounts?.id;
    const container = googleOverlayRef.current;
    const wrap = googleWrapRef.current;
    if (!gis || !container || !wrap) return;

    let lastWidth = 0;

    const render = () => {
      const width = Math.max(200, Math.min(wrap.offsetWidth, 400));
      // Evita re-renders innecesarios (y posibles bucles de ResizeObserver).
      if (width === lastWidth && container.childElementCount > 0) return;
      lastWidth = width;
      container.innerHTML = '';
      gis.renderButton(container, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'pill',
        logo_alignment: 'center',
        width,
      });
    };

    render();
    const observer = new ResizeObserver(render);
    observer.observe(wrap);

    return () => {
      observer.disconnect();
      container.innerHTML = '';
    };
  }, [gisReady, mode]);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!email.trim() || !password) return;

    if (mode === 'register' && password.length < 6) {
      toast.error('La contraseña debe tener al menos 6 caracteres');
      return;
    }

    if (mode === 'register' && !termsAccepted) {
      setTermsError(TERMS_ERROR_MESSAGE);
      return;
    }

    setLoading(true);
    const supabase = createClient();
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          toast.error(translateAuthError(error));
          return;
        }
        goToDashboard();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: fullName.trim(),
              terms_accepted_at: new Date().toISOString(),
              terms_version: TERMS_VERSION,
            },
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (error) {
          toast.error(translateAuthError(error));
          return;
        }
        if (data.user?.identities?.length === 0) {
          toast.error(DUPLICATE_ACCOUNT_MESSAGE);
          return;
        }
        if (data.session) {
          void fetch('/api/auth/welcome', {
            method: 'POST',
            keepalive: true,
          }).catch(() => {});
          toast.success('¡Cuenta creada! Te enviamos un correo de bienvenida.');
          goToDashboard();
        } else {
          toast.success('Revisá tu correo para confirmar la cuenta.');
          switchMode('login');
        }
      }
    } catch (err) {
      toast.error(translateAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-[#f9f9ff] text-[#151c27] min-h-screen md:h-screen flex flex-col md:flex-row overflow-x-hidden" style={{ fontFamily: 'var(--font-inter), sans-serif' }}>
      <Script
        src={GOOGLE_SCRIPT_SRC}
        strategy="afterInteractive"
        onReady={() => setGisReady(true)}
        onError={() => toast.error('No pudimos cargar Google. Revisá tu conexión e intentá de nuevo.')}
      />
      {entering && <FullPageLoader label="Ingresando…" />}
      {/* Left Panel (Brand/Marketing) */}
      <div className="hidden md:flex flex-col justify-between w-[45%] h-full bg-[#151c27] text-white py-10 px-8 md:px-12 relative overflow-hidden">
        {/* Subtle Radial Gradient */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: 'radial-gradient(circle at 50% 0%, rgba(233, 30, 99, 0.15) 0%, transparent 70%)' }}
        ></div>

        {/* Logo */}
        <div className="z-10 flex items-center gap-2.5">
          <Link href="/" className="flex items-center gap-2.5 hover:opacity-90 transition-opacity">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ee2b6c] text-white shrink-0">
              <span className="material-symbols-outlined" style={{ fontSize: 20 }}>bakery_dining</span>
            </div>
            <span className="text-xl font-extrabold tracking-tight text-white whitespace-nowrap" style={{ fontFamily: 'var(--font-manrope), sans-serif' }}>
              costo repostero
            </span>
          </Link>
        </div>

        {/* Content */}
        <div className="z-10 flex flex-col gap-8 max-w-[480px]">
          <h1 className="text-[48px] leading-[1.1] tracking-tight font-[800] text-white" style={{ fontFamily: 'var(--font-manrope), sans-serif' }}>
            Convierte cada receta en un negocio rentable
          </h1>
          <p className="text-[18px] leading-[1.6] text-[#dce2f3] opacity-90">
            Calcula costos de ingredientes, define precios de venta rentables y organiza tus recetas en un solo lugar.
          </p>
          <ul className="flex flex-col gap-5 mt-4">
            {[
              'Calcula el costo real',
              'Precios de venta sugeridos',
              'Controla márgenes de ganancia',
              'Gestiona ingredientes'
            ].map((item, i) => (
              <li key={i} className="flex items-center gap-4">
                <div className="flex items-center justify-center w-6 h-6 rounded-full bg-[#b80049]/20 text-[#b80049]">
                  <span className="material-symbols-outlined text-[16px]" style={{ fontVariationSettings: "'FILL' 1" }}>check</span>
                </div>
                <span className="text-[16px] text-[#dce2f3]">{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Footer */}
        <div className="z-10 text-[14px] font-[600] tracking-wide text-[#dce2f3]/50">
          © 2026 CostoRepostero
        </div>
      </div>

      {/* Right Panel (Auth Form) */}
      <div className="flex flex-col w-full md:w-[55%] bg-white py-10 px-8 md:px-12 relative">
        {/* Mobile Logo (Visible only on small screens) */}
        <div className="md:hidden flex items-center gap-2 mb-8 shrink-0">
          <Link href="/" className="flex items-center gap-2.5 hover:opacity-90 transition-opacity">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ee2b6c] text-white shrink-0">
              <span className="material-symbols-outlined" style={{ fontSize: 20 }}>bakery_dining</span>
            </div>
            <span className="text-2xl font-extrabold tracking-tight text-[#151c27] whitespace-nowrap" style={{ fontFamily: 'var(--font-manrope), sans-serif' }}>
              costo repostero
            </span>
          </Link>
        </div>

        <div className="flex-1 flex flex-col">
          <div className="w-full max-w-[480px] bg-white rounded-3xl p-6 md:p-7 border border-[#e4bdc2]/30 shadow-sm flex flex-col gap-3.5 m-auto relative">
          {/* Header */}
          <div className="text-center md:text-left flex flex-col gap-2">
            <h2 className="text-[28px] leading-[1.2] font-[700] text-[#151c27] tracking-tight" style={{ fontFamily: 'var(--font-manrope), sans-serif' }}>
              {mode === 'login' ? 'Bienvenido nuevamente' : 'Creá tu cuenta'}
            </h2>
            <p className="text-[15px] text-[#5b3f43]">
              {mode === 'login'
                ? 'Inicia sesión para continuar gestionando tus recetas y costos.'
                : 'Registrate gratis y empezá a calcular el costo real de tus recetas.'}
            </p>
          </div>

          {/* Form */}
          <div className="flex flex-col gap-4">
            {/* Email / Password form */}
            <form onSubmit={handleEmailSubmit} className="flex flex-col gap-3">
              {mode === 'register' && (
                <div>
                  <label className="block text-sm font-semibold text-[#5b3f43] mb-1.5">Nombre completo</label>
                  <input
                    className="w-full px-4 py-3 rounded-xl border border-[#e4bdc2] bg-[#f9f9ff] focus:bg-white text-[#151c27] placeholder:text-[#c5c7c8] focus:ring-2 focus:ring-[#b80049]/20 focus:border-[#b80049] outline-none transition-all text-[15px]"
                    placeholder="Ej: María González"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
              )}
              <div>
                <label className="block text-sm font-semibold text-[#5b3f43] mb-1.5">Email</label>
                <input
                  className="w-full px-4 py-3 rounded-xl border border-[#e4bdc2] bg-[#f9f9ff] focus:bg-white text-[#151c27] placeholder:text-[#c5c7c8] focus:ring-2 focus:ring-[#b80049]/20 focus:border-[#b80049] outline-none transition-all text-[15px]"
                  placeholder="tucorreo@ejemplo.com"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#5b3f43] mb-1.5">Contraseña</label>
                <div className="relative">
                  <input
                    className="w-full px-4 py-3 pr-12 rounded-xl border border-[#e4bdc2] bg-[#f9f9ff] focus:bg-white text-[#151c27] placeholder:text-[#c5c7c8] focus:ring-2 focus:ring-[#b80049]/20 focus:border-[#b80049] outline-none transition-all text-[15px]"
                    placeholder="••••••••"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'register' ? 6 : undefined}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(v => !v)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute inset-y-0 right-0 pr-4 flex items-center text-[#5b3f43] hover:text-[#151c27] transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                {mode === 'login' && (
                  <div className="flex justify-end mt-2">
                    <Link
                      href="/forgot-password"
                      className="text-[12px] text-[#b80049] font-medium hover:underline"
                    >
                      ¿Olvidaste tu contraseña?
                    </Link>
                  </div>
                )}
              </div>
              {mode === 'register' && (
                <div className="space-y-1.5">
                  <div className="flex items-start gap-2.5">
                    <span className="relative mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center">
                      <input
                        id="terms"
                        type="checkbox"
                        checked={termsAccepted}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setTermsAccepted(checked);
                          if (checked) setTermsError('');
                        }}
                        aria-labelledby="terms-label"
                        aria-invalid={termsError ? true : undefined}
                        aria-describedby={termsError ? 'terms-error' : undefined}
                        className="peer h-full w-full cursor-pointer appearance-none rounded-[5px] border-2 border-[#d8c3cb] bg-white transition-colors checked:border-[#be004b] checked:bg-[#be004b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#be004b]/35 focus-visible:ring-offset-2"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 flex items-center justify-center text-white opacity-0 transition-opacity peer-checked:opacity-100"
                      >
                        <svg viewBox="0 0 12 10" className="h-2.5 w-3" fill="none">
                          <path
                            d="M1 5.2L4.2 8.4L11 1.4"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                    </span>
                    <span id="terms-label" className="text-[13px] leading-[1.5] text-[#5b3f43]">
                      <label htmlFor="terms" className="cursor-pointer">Acepto los </label>
                      <a
                        href="/terminos-y-condiciones"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline hover:text-[#b80049] transition-colors"
                      >
                        Términos y Condiciones
                      </a>
                      <label htmlFor="terms" className="cursor-pointer"> y la </label>
                      <a
                        href="/privacidad"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline hover:text-[#b80049] transition-colors"
                      >
                        Política de Privacidad
                      </a>
                    </span>
                  </div>
                  {termsError && (
                    <p
                      id="terms-error"
                      role="alert"
                      className="text-[12px] leading-[1.4] text-[#ba1a1a]"
                    >
                      {termsError}
                    </p>
                  )}
                </div>
              )}
              <button
                type="submit"
                disabled={loading || entering}
                className="w-full flex items-center justify-center gap-2 py-3.5 rounded-full bg-[#b80049] text-white text-[14px] font-bold tracking-wide hover:bg-[#bc004b] transition-colors duration-200 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading && (
                  <span className="material-symbols-outlined animate-spin" style={{ fontSize: 18 }}>progress_activity</span>
                )}
                {loading
                  ? 'Procesando...'
                  : mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}
              </button>
            </form>

            {mode === 'login' && (
              <>
                {/* Separador */}
                <div className="flex items-center gap-3">
                  <div className="flex-1 h-px bg-[#e4bdc2]/50" />
                  <span className="text-[11px] text-[#5b3f43] uppercase tracking-widest font-semibold">
                    O continuar con
                  </span>
                  <div className="flex-1 h-px bg-[#e4bdc2]/50" />
                </div>

                {/* Google Sign In: botón custom (visual) + botón oficial GIS invisible encima */}
                <div>
                  <div ref={googleWrapRef} className="relative w-full">
                    <button
                      type="button"
                      disabled={googleLoading || entering || !gisReady}
                      className="w-full flex items-center justify-center gap-3 py-3 px-6 rounded-full border border-[#e4bdc2] bg-white text-[#151c27] text-[14px] font-[600] tracking-wide hover:bg-[#f0f3ff] transition-colors duration-200 disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {googleLoading ? (
                        <>
                          <span className="material-symbols-outlined animate-spin" style={{ fontSize: 20 }}>progress_activity</span>
                          Conectando...
                        </>
                      ) : (
                        <>
                          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"></path>
                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"></path>
                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"></path>
                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"></path>
                          </svg>
                          Continuar con Google
                        </>
                      )}
                    </button>
                    <div
                      ref={googleOverlayRef}
                      className={`absolute inset-0 flex items-center justify-center overflow-hidden opacity-0 pointer-events-none [&_div]:pointer-events-auto ${
                        gisReady && !googleLoading && !entering ? '' : 'invisible'
                      }`}
                    />
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground text-center">
                    Al continuar con Google, aceptás nuestros{' '}
                    <a
                      href="/terminos-y-condiciones"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-[#b80049] transition-colors"
                    >
                      Términos y Condiciones
                    </a>{' '}
                    y nuestra{' '}
                    <a
                      href="/privacidad"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-[#b80049] transition-colors"
                    >
                      Política de Privacidad
                    </a>
                    .
                  </p>
                </div>
              </>
            )}
          </div>

          <p className="text-center text-[13px] text-[#5b3f43] mt-2">
            {mode === 'login' ? (
              <>
                ¿No tenés cuenta?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="font-semibold text-[#b80049] hover:underline"
                >
                  Crear cuenta
                </button>
              </>
            ) : (
              <>
                ¿Ya tenés cuenta?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-semibold text-[#b80049] hover:underline"
                >
                  Iniciar sesión
                </button>
              </>
            )}
          </p>
          </div>
        </div>
      </div>
    </div>
  );
}